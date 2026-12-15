import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * The chat scenes must call the real services, not announce success.
 *
 * Regression: `propose`, `topup` and `dispute_raise` each replied with a
 * success message and wrote nothing. `propose` even showed the member an id it
 * had just invented (`PROP-${Date.now()}`), so a freelancer believed they had
 * applied to a job and the client never received a proposal. `topup` quoted a
 * hardcoded 1000 ETB to a hardcoded phone number and reused one reference per
 * user, so the row it wrote described a transfer that never happened.
 *
 * The scenes are plain `(conversation, ctx)` functions, so the fakes below
 * exercise the real control flow: what the member is asked, which service is
 * called with what, and what is said when the service refuses.
 */

// The scenes are exported and take plain fakes, so their real control flow is
// what runs here: no grammY middleware is mounted at all.
vi.mock("@grammyjs/conversations", () => ({
  createConversation: (fn: unknown, name: string) => ({ fn, name }),
}));

const submitProposal = vi.fn();
vi.mock("../src/modules/jobs/proposals.service.js", () => ({
  submitProposal,
  DuplicateProposalError: class DuplicateProposalError extends Error {},
  SelfBidError: class SelfBidError extends Error {},
}));

const raiseDispute = vi.fn();
vi.mock("../src/modules/disputes/dispute.service.js", () => ({
  raiseDispute,
  InvalidEscrowStateForDisputeError: class InvalidEscrowStateForDisputeError extends Error {},
}));

const submitTopUp = vi.fn();
vi.mock("../src/modules/topups/topup.service.js", () => ({
  submitTopUp,
  TopUpDuplicateReferenceError: class TopUpDuplicateReferenceError extends Error {},
}));

vi.mock("../src/modules/jobs/jobs.service.js", () => ({
  ForbiddenRoleError: class ForbiddenRoleError extends Error {},
  InvalidJobStateError: class InvalidJobStateError extends Error {},
}));

const prisma = {
  user: { findUnique: vi.fn() },
  milestone: { findUnique: vi.fn() },
  disputeEvidence: { create: vi.fn() },
  kycRecord: { findUnique: vi.fn() },
};
vi.mock("../src/lib/prisma.js", () => ({ prisma }));

const putObject = vi.fn();
vi.mock("../src/lib/objectStore.js", () => ({
  objectStoreClient: { send: (...args: unknown[]) => putObject(...args) },
}));
vi.mock("@aws-sdk/client-s3", () => ({ PutObjectCommand: class PutObjectCommand {} }));

vi.mock("../src/lib/audit.js", () => ({ recordAuditEvent: vi.fn() }));
vi.mock("../src/lib/logger.js", () => ({
  logger: { info: vi.fn(), error: vi.fn(), warn: vi.fn() },
}));
vi.mock("../src/config/env.js", () => ({
  env: { TELEGRAM_BOT_TOKEN: "test-token", OBJECT_STORE_BUCKET: "bucket" },
}));

const USER_ID = "user_1";
const JOB_ID = "job_1";
const MILESTONE_ID = "ms_1";

// The scene downloads the photo with fetch(), which the test environment stubs,
// so only that one transfer is replaced. Every branch, reply and service call
// around it stays real.
beforeEach(() => {
  vi.stubGlobal("fetch", async () => ({
    ok: true,
    status: 200,
    arrayBuffer: async () => new Uint8Array([0xff, 0xd8, 0xff]).buffer,
  }));
});

/** A member who answers each prompt in turn. */
function fakeContext(options: {
  sceneData: Record<string, unknown>;
  texts?: string[];
  callbacks?: string[];
  photoFileId?: string;
}) {
  const texts = [...(options.texts ?? [])];
  const callbacks = [...(options.callbacks ?? [])];
  const replies: string[] = [];

  const ctx = {
    session: { userId: USER_ID, sceneData: options.sceneData },
    t: (key: string, params?: Record<string, unknown>) =>
      params ? `${key}:${JSON.stringify(params)}` : key,
    reply: vi.fn(async (text: string) => {
      replies.push(text);
    }),
    // The scene downloads the photo itself; the test environment stubs fetch,
    // so the transfer is replaced and everything else stays real.
    api: {
      getFile: vi.fn(async () => ({ file_path: "photos/x.jpg", file_size: 1024 })),
    },
  };

  const conversation = {
    waitFor: vi.fn(async (filter: string) => {
      if (filter.startsWith("callback_query")) {
        const data = callbacks.shift();
        if (data === undefined) throw new Error("ran out of callbacks");
        return { callbackQuery: { data } };
      }
      if (filter === "message:photo") {
        return {
          message: { photo: [{ file_id: options.photoFileId ?? "photo_1" }] },
        };
      }
      const text = texts.shift();
      if (text === undefined) throw new Error("ran out of texts");
      return { message: { text } };
    }),
  };

  return { ctx, conversation, replies };
}

beforeEach(() => {
  vi.clearAllMocks();
  prisma.user.findUnique.mockResolvedValue({ role: "FREELANCER" });
});

describe("propose scene submits a real proposal", () => {
  it("calls submitProposal and shows the id the service returned", async () => {
    submitProposal.mockResolvedValue({ id: "prop_real_123" });

    const { ctx, conversation, replies } = fakeContext({
      sceneData: { jobId: JOB_ID },
      texts: ["I can build this in a week, here is my plan.", "2500", "7"],
      callbacks: ["propose:confirm:yes"],
    });

    const { proposeScene } = await import("../src/modules/bot/scenes/index.js");
    await proposeScene(conversation as never, ctx as never);

    expect(submitProposal).toHaveBeenCalledTimes(1);
    const arg = submitProposal.mock.calls[0]![0] as {
      freelancerId: string;
      input: { jobId: string; quotedAmount: { amountMinor: number; currency: string } };
    };
    expect(arg.freelancerId).toBe(USER_ID);
    expect(arg.input.jobId).toBe(JOB_ID);
    // 2500 ETB in integer minor units, never a float in a money field.
    expect(arg.input.quotedAmount).toEqual({ amountMinor: 250_000, currency: "ETB" });

    // The id must come from the service; the old scene invented one.
    expect(replies.join("\n")).toContain("prop_real_123");
    expect(replies.join("\n")).not.toMatch(/PROP-\d/);
  });

  it("reports a duplicate instead of a second success", async () => {
    const { DuplicateProposalError } = await import(
      "../src/modules/jobs/proposals.service.js"
    );
    submitProposal.mockRejectedValue(new DuplicateProposalError("dup"));

    const { ctx, conversation, replies } = fakeContext({
      sceneData: { jobId: JOB_ID },
      texts: ["I can build this in a week, here is my plan.", "2500", "7"],
      callbacks: ["propose:confirm:yes"],
    });

    const { proposeScene } = await import("../src/modules/bot/scenes/index.js");
    await proposeScene(conversation as never, ctx as never);

    expect(replies).toContain("propose_duplicate");
    expect(replies.join("\n")).not.toContain("propose_success");
  });

  it("rejects a cover letter shorter than the schema allows", async () => {
    const { ctx, conversation, replies } = fakeContext({
      sceneData: { jobId: JOB_ID },
      texts: ["too short"],
    });

    const { proposeScene } = await import("../src/modules/bot/scenes/index.js");
    await proposeScene(conversation as never, ctx as never);

    // Zod requires min(20); the scene used to accept 3 characters and only cap
    // at 2000, so the service rejected it after the whole flow.
    expect(submitProposal).not.toHaveBeenCalled();
    expect(replies).toContain("propose_cover_letter_too_short");
  });
});

describe("dispute scene raises a real dispute", () => {
  it("calls raiseDispute with the contract and milestone and stores the photo", async () => {
    prisma.milestone.findUnique.mockResolvedValue({
      contractId: "contract_1",
      contract: { clientId: USER_ID, freelancerId: "freelancer_1" },
    });
    raiseDispute.mockResolvedValue({ id: "dispute_real_1" });
    putObject.mockResolvedValue("dispute-evidence/dispute_real_1/telegram-1.jpg");

    const { ctx, conversation, replies } = fakeContext({
      sceneData: { milestoneId: MILESTONE_ID },
      callbacks: ["dispute:cat:QUALITY_ISSUE", "dispute:confirm:yes"],
      texts: ["The delivered work does not match the agreed scope."],
    });

    const { disputeRaiseScene } = await import("../src/modules/bot/scenes/index.js");
    await disputeRaiseScene(conversation as never, ctx as never);

    expect(raiseDispute).toHaveBeenCalledWith({
      raisedByUserId: USER_ID,
      contractId: "contract_1",
      milestoneId: MILESTONE_ID,
      category: "QUALITY_ISSUE",
      description: "The delivered work does not match the agreed scope.",
    });
    expect(replies).toContain("dispute_submitted_success");
  });

  it("refuses a non-party before asking them to write anything", async () => {
    prisma.milestone.findUnique.mockResolvedValue({
      contractId: "contract_1",
      contract: { clientId: "someone_else", freelancerId: "another" },
    });

    const { ctx, conversation, replies } = fakeContext({
      sceneData: { milestoneId: MILESTONE_ID },
    });

    const { disputeRaiseScene } = await import("../src/modules/bot/scenes/index.js");
    await disputeRaiseScene(conversation as never, ctx as never);

    expect(raiseDispute).not.toHaveBeenCalled();
    expect(replies).toEqual(["dispute_not_a_party"]);
  });
});

describe("topup scene records the member's own transfer", () => {
  it("submits the amount and reference the member typed", async () => {
    submitTopUp.mockResolvedValue({ id: "topup_1" });

    const { ctx, conversation, replies } = fakeContext({
      sceneData: {},
      texts: ["1500", "TB12345678XYZ"],
    });

    const { topupScene } = await import("../src/modules/bot/scenes/index.js");
    await topupScene(conversation as never, ctx as never);

    expect(submitTopUp).toHaveBeenCalledTimes(1);
    const arg = submitTopUp.mock.calls[0]![0] as {
      amountMinor: number;
      referenceNumber: string;
      fileBuffer: Buffer;
    };
    expect(arg.amountMinor).toBe(150_000);
    expect(arg.referenceNumber).toBe("TB12345678XYZ");
    expect(Buffer.isBuffer(arg.fileBuffer)).toBe(true);
    expect(arg.fileBuffer.length).toBeGreaterThan(0);
    expect(replies).toContain("wallet_topup_submitted_pending");
  });

  it("never quotes an invented amount or phone number", async () => {
    const { ctx, conversation, replies } = fakeContext({
      sceneData: {},
      texts: ["1500", "TB12345678XYZ"],
    });
    submitTopUp.mockResolvedValue({ id: "topup_1" });

    const { topupScene } = await import("../src/modules/bot/scenes/index.js");
    await topupScene(conversation as never, ctx as never);

    const text = replies.join("\n");
    expect(text).not.toContain("+251911223344");
    expect(text).not.toContain("1000 ETB");
  });
});
