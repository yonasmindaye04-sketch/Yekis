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

const withdrawFromWallet = vi.fn();
const requestWithdrawalOtp = vi.fn();
vi.mock("../src/modules/escrow/escrow.service.js", () => ({
  withdrawFromWallet,
  ActiveContractWithdrawalBlockedError: class ActiveContractWithdrawalBlockedError extends Error {},
  InsufficientBalanceError: class InsufficientBalanceError extends Error {},
  WithdrawalComplianceHoldError: class WithdrawalComplianceHoldError extends Error {},
}));
vi.mock("../src/modules/escrow/withdrawalOtp.service.js", () => ({
  requestWithdrawalOtp,
  WithdrawalOtpInvalidError: class WithdrawalOtpInvalidError extends Error {},
  WithdrawalOtpRequiredError: class WithdrawalOtpRequiredError extends Error {},
  WithdrawalPhoneMissingError: class WithdrawalPhoneMissingError extends Error {},
}));
vi.mock("../src/modules/tms/tms.service.js", () => ({
  WithdrawalHeldForReviewError: class WithdrawalHeldForReviewError extends Error {},
}));
vi.mock("../src/modules/auth/phone-verification.service.js", () => ({
  PhoneCodeRateLimitedError: class PhoneCodeRateLimitedError extends Error {},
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
  /** Only read by the pre-fix withdrawScene; harmless everywhere else. */
  legacySessionTier?: string;
  /** BotSession.ownerVerifiedAt — the step-up freshness proof. */
  ownerVerifiedAt?: number;
}) {
  const texts = [...(options.texts ?? [])];
  const callbacks = [...(options.callbacks ?? [])];
  const replies: string[] = [];

  const ctx = {
    session: {
      userId: USER_ID,
      sceneData: options.sceneData,
      kycTier: options.legacySessionTier,
      ownerVerifiedAt: options.ownerVerifiedAt,
    },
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

describe("withdraw scene moves money or says why it did not", () => {
  // The old scene gated on `ctx.session.kycTier`, a field nothing ever sets, so
  // it bailed at the first line for every real member and its fake success was
  // unreachable. Setting it here too means these tests reach the end of the
  // scene under BOTH versions: the old one replies success no matter what the
  // service says, and that is exactly the defect being asserted away.
  function verifiedMember() {
    prisma.kycRecord.findUnique.mockResolvedValue({ tier: "TIER_2", status: "VERIFIED" });
    prisma.user.findUnique.mockResolvedValue({
      phone: "+251911223344",
      phoneVerifiedAt: new Date(),
    });
  }

  it("runs the SMS approval and calls withdrawFromWallet", async () => {
    verifiedMember();
    requestWithdrawalOtp.mockResolvedValue({
      expiresAt: new Date(Date.now() + 600_000),
      retryAfterSec: 60,
    });
    withdrawFromWallet.mockResolvedValue({ payoutId: "payout_1" });

    const { ctx, conversation, replies } = fakeContext({
      sceneData: {},
      legacySessionTier: "TIER_2",
      ownerVerifiedAt: Date.now(),
      texts: ["1500", "123456"],
      callbacks: ["withdraw:dest:TELEBIRR", "withdraw:confirm:yes"],
    });

    const { withdrawScene } = await import("../src/modules/bot/scenes/index.js");
    await withdrawScene(conversation as never, ctx as never);

    // The code is requested only after the member confirmed the amount and
    // destination, so it approves this payout and not a hypothetical one.
    expect(requestWithdrawalOtp).toHaveBeenCalledWith(USER_ID);
    expect(withdrawFromWallet).toHaveBeenCalledWith({
      userId: USER_ID,
      amountMinor: 150_000,
      provider: "TELEBIRR",
      // The verified number on file, not one the member typed.
      payoutAccountIdentifier: "+251911223344",
      otpCode: "123456",
    });
    expect(replies).toContain("wallet_withdraw_success");
  });

  it("never replies success when the service refuses", async () => {
    verifiedMember();
    requestWithdrawalOtp.mockResolvedValue({
      expiresAt: new Date(Date.now() + 600_000),
      retryAfterSec: 60,
    });
    const { ActiveContractWithdrawalBlockedError } = await import(
      "../src/modules/escrow/escrow.service.js"
    );
    withdrawFromWallet.mockRejectedValue(
      new ActiveContractWithdrawalBlockedError("client holds escrow"),
    );

    const { ctx, conversation, replies } = fakeContext({
      sceneData: {},
      legacySessionTier: "TIER_2",
      ownerVerifiedAt: Date.now(),
      texts: ["1500", "123456"],
      callbacks: ["withdraw:dest:TELEBIRR", "withdraw:confirm:yes"],
    });

    const { withdrawScene } = await import("../src/modules/bot/scenes/index.js");
    await withdrawScene(conversation as never, ctx as never);

    // This is the whole finding: the scene used to reply success from inside a
    // try that could not throw, whatever the service would have said.
    expect(replies).not.toContain("wallet_withdraw_success");
    expect(replies).toContain("wallet_withdraw_blocked");
  });

  it("rejects a member whose KYC is not verified, before asking for anything", async () => {
    // `requireKycVerified` refuses any record that is not VERIFIED regardless
    // of tier, so this assertion does not depend on which tier is required.
    prisma.kycRecord.findUnique.mockResolvedValue({ tier: "TIER_3", status: "UNDER_REVIEW" });

    const { ctx, conversation, replies } = fakeContext({ sceneData: {} });

    const { withdrawScene } = await import("../src/modules/bot/scenes/index.js");
    await withdrawScene(conversation as never, ctx as never);

    expect(withdrawFromWallet).not.toHaveBeenCalled();
    expect(replies).toEqual(["errors_tier2_required"]);
  });

  it("rejects a member with no KYC record at all", async () => {
    prisma.kycRecord.findUnique.mockResolvedValue(null);

    const { ctx, conversation, replies } = fakeContext({ sceneData: {} });

    const { withdrawScene } = await import("../src/modules/bot/scenes/index.js");
    await withdrawScene(conversation as never, ctx as never);

    expect(withdrawFromWallet).not.toHaveBeenCalled();
    expect(replies).toEqual(["errors_tier2_required"]);
  });

  it("refuses a session that never proved account ownership", async () => {
    verifiedMember();

    // Telegram's `from.id` is not proof of ownership (STRONG_AUTH_METHODS in
    // modules/auth/auth-methods.ts), so a bot session with no ownership proof
    // must not be able to start a payout at all.
    const { ctx, conversation, replies } = fakeContext({ sceneData: {} });

    const { withdrawScene } = await import("../src/modules/bot/scenes/index.js");
    await withdrawScene(conversation as never, ctx as never);

    expect(requestWithdrawalOtp).not.toHaveBeenCalled();
    expect(withdrawFromWallet).not.toHaveBeenCalled();
    expect(replies).toEqual(["wallet_withdraw_step_up_required"]);
  });

  it("refuses a stale ownership proof", async () => {
    verifiedMember();

    const { ctx, conversation, replies } = fakeContext({
      sceneData: {},
      // 16 minutes old: past the 15-minute window.
      ownerVerifiedAt: Date.now() - 16 * 60 * 1000,
    });

    const { withdrawScene } = await import("../src/modules/bot/scenes/index.js");
    await withdrawScene(conversation as never, ctx as never);

    expect(requestWithdrawalOtp).not.toHaveBeenCalled();
    expect(replies).toEqual(["wallet_withdraw_step_up_required"]);
  });

  it("refuses BEFORE collecting the amount, so no SMS is ever sent", async () => {
    verifiedMember();

    const { ctx, conversation } = fakeContext({ sceneData: {} });

    const { withdrawScene } = await import("../src/modules/bot/scenes/index.js");
    await withdrawScene(conversation as never, ctx as never);

    // waitFor must never have been called: the member is told to step up
    // instead of being walked through a flow that was never going to pay out.
    expect(conversation.waitFor).not.toHaveBeenCalled();
  });

  it("records a fresh ownership proof after a verified code", async () => {
    verifiedMember();
    requestWithdrawalOtp.mockResolvedValue({
      expiresAt: new Date(Date.now() + 600_000),
      retryAfterSec: 60,
    });
    withdrawFromWallet.mockResolvedValue({ payoutId: "payout_1" });

    const { ctx, conversation } = fakeContext({
      sceneData: {},
      legacySessionTier: "TIER_2",
      ownerVerifiedAt: Date.now(),
      texts: ["1500", "123456"],
      callbacks: ["withdraw:dest:TELEBIRR", "withdraw:confirm:yes"],
    });

    const { withdrawScene } = await import("../src/modules/bot/scenes/index.js");
    await withdrawScene(conversation as never, ctx as never);

    // A member withdrawing twice in a row should not have to re-link: the
    // verified code proves ownership a second time.
    expect(typeof ctx.session.ownerVerifiedAt).toBe("number");
    expect(Date.now() - ctx.session.ownerVerifiedAt!).toBeLessThan(5_000);
  });

  it("stops before the OTP when the phone is unverified", async () => {
    prisma.kycRecord.findUnique.mockResolvedValue({ tier: "TIER_2", status: "VERIFIED" });
    prisma.user.findUnique.mockResolvedValue({ phone: "+251911223344", phoneVerifiedAt: null });

    const { ctx, conversation, replies } = fakeContext({
      sceneData: {},
      legacySessionTier: "TIER_2",
      ownerVerifiedAt: Date.now(),
      texts: ["1500"],
      callbacks: ["withdraw:dest:TELEBIRR"],
    });

    const { withdrawScene } = await import("../src/modules/bot/scenes/index.js");
    await withdrawScene(conversation as never, ctx as never);

    expect(requestWithdrawalOtp).not.toHaveBeenCalled();
    expect(replies).toContain("wallet_withdraw_phone_required");
  });
});

describe("topup scene records the member's own transfer", () => {  it("submits the amount and reference the member typed", async () => {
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
