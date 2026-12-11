// Editing a published brief is the one write in this module that rewrites
// something other people are already bidding on, so these tests pin the rules
// that keep the marketplace honest: only the owner, only while OPEN, only a
// plan that still fits the (merged) budget and deadline, and a failed bidder
// notification that must not undo a committed edit. Prisma, the audit log, the
// socket broadcast, the search index and the queue are mocked; the rules under
// test are the real ones.
import { beforeEach, describe, expect, it, vi } from "vitest";

const {
  mockPrisma,
  mockRecordAuditEvent,
  mockBroadcastToChannel,
  mockIndexJob,
  mockQueueAdd,
  mockLogger,
} = vi.hoisted(() => ({
  mockPrisma: {
    job: { findUnique: vi.fn(), update: vi.fn() },
    proposal: { findMany: vi.fn() },
  },
  mockRecordAuditEvent: vi.fn(),
  mockBroadcastToChannel: vi.fn(),
  mockIndexJob: vi.fn(),
  mockQueueAdd: vi.fn(),
  mockLogger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));

vi.mock("../src/lib/prisma.js", () => ({ prisma: mockPrisma }));
vi.mock("../src/lib/audit.js", () => ({
  recordAuditEvent: mockRecordAuditEvent,
}));
vi.mock("../src/lib/socket.js", () => ({
  broadcastToChannel: mockBroadcastToChannel,
}));
vi.mock("../src/lib/logger.js", () => ({ logger: mockLogger }));
vi.mock("../src/queue/queues.js", () => ({
  notificationQueue: { add: mockQueueAdd },
}));
vi.mock("../src/modules/search/searchIndex.service.js", () => ({
  isSearchConfigured: () => false,
  indexJob: mockIndexJob,
  searchText: vi.fn(),
}));

const { updateJob, ForbiddenRoleError, InvalidJobStateError, JobValidationError } =
  await import("../src/modules/jobs/jobs.service.js");

const dueSoon = "2027-01-05";
const dueLater = "2027-01-20";

function storedJob(overrides: Record<string, unknown> = {}) {
  return {
    id: "job-1",
    clientId: "client-1",
    title: "Build an inventory dashboard",
    category: "WEB_APP_DEVELOPMENT",
    description: "A description comfortably longer than the schema minimum.",
    budgetMinMinor: 100_000,
    budgetMaxMinor: 300_000,
    deadline: new Date("2027-01-31T00:00:00.000Z"),
    status: "OPEN",
    proposedMilestones: [
      {
        title: "Design",
        amount: { amountMinor: 100_000, currency: "ETB" },
        dueDate: dueSoon,
      },
      {
        title: "Build",
        amount: { amountMinor: 100_000, currency: "ETB" },
        dueDate: dueLater,
      },
    ],
    createdAt: new Date("2027-01-01T00:00:00.000Z"),
    ...overrides,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  mockPrisma.job.update.mockImplementation(async ({ data }) => ({
    ...storedJob(),
    ...data,
  }));
  mockPrisma.proposal.findMany.mockResolvedValue([]);
  mockQueueAdd.mockResolvedValue(undefined);
});

describe("updateJob", () => {
  it("rejects a caller who does not own the brief", async () => {
    mockPrisma.job.findUnique.mockResolvedValue(storedJob());

    await expect(
      updateJob({
        jobId: "job-1",
        requestingUserId: "someone-else",
        input: { title: "A different title" },
      }),
    ).rejects.toBeInstanceOf(ForbiddenRoleError);
    expect(mockPrisma.job.update).not.toHaveBeenCalled();
  });

  it("rejects edits once the brief is no longer OPEN", async () => {
    mockPrisma.job.findUnique.mockResolvedValue(
      storedJob({ status: "IN_PROGRESS" }),
    );

    await expect(
      updateJob({
        jobId: "job-1",
        requestingUserId: "client-1",
        input: { title: "A different title" },
      }),
    ).rejects.toBeInstanceOf(InvalidJobStateError);
    expect(mockPrisma.job.update).not.toHaveBeenCalled();
  });

  it("rejects raising a ceiling above or below the stored milestone plan", async () => {
    // The stored plan totals 200,000. Lowering the ceiling to 150,000 leaves
    // it out of range even though the patch itself only touches budgetMax.
    mockPrisma.job.findUnique.mockResolvedValue(storedJob());

    await expect(
      updateJob({
        jobId: "job-1",
        requestingUserId: "client-1",
        input: { budgetMax: { amountMinor: 150_000, currency: "ETB" } },
      }),
    ).rejects.toBeInstanceOf(JobValidationError);
    expect(mockPrisma.job.update).not.toHaveBeenCalled();
  });

  it("rejects a deadline that lands before a milestone is due", async () => {
    mockPrisma.job.findUnique.mockResolvedValue(storedJob());

    await expect(
      updateJob({
        jobId: "job-1",
        requestingUserId: "client-1",
        input: { deadline: "2027-01-10" },
      }),
    ).rejects.toBeInstanceOf(JobValidationError);
    expect(mockPrisma.job.update).not.toHaveBeenCalled();
  });

  it("applies a valid patch, audits it, reindexes and broadcasts", async () => {
    mockPrisma.job.findUnique.mockResolvedValue(storedJob());
    mockPrisma.proposal.findMany.mockResolvedValue([
      { freelancerId: "freelancer-1" },
      { freelancerId: "freelancer-1" },
      { freelancerId: "freelancer-2" },
    ]);

    const updated = await updateJob({
      jobId: "job-1",
      requestingUserId: "client-1",
      input: {
        title: "Build an inventory and invoicing dashboard",
        proposedMilestones: [
          {
            title: "Design",
            amount: { amountMinor: 80_000, currency: "ETB" },
            dueDate: dueSoon,
          },
          {
            title: "Build",
            amount: { amountMinor: 120_000, currency: "ETB" },
            dueDate: dueLater,
          },
        ],
      },
    });

    expect(updated.title).toBe("Build an inventory and invoicing dashboard");
    expect(mockPrisma.job.update).toHaveBeenCalledWith({
      where: { id: "job-1" },
      data: {
        title: "Build an inventory and invoicing dashboard",
        proposedMilestones: [
          {
            title: "Design",
            amount: { amountMinor: 80_000, currency: "ETB" },
            dueDate: dueSoon,
          },
          {
            title: "Build",
            amount: { amountMinor: 120_000, currency: "ETB" },
            dueDate: dueLater,
          },
        ],
      },
    });
    expect(mockRecordAuditEvent).toHaveBeenCalledWith(
      expect.objectContaining({ eventType: "JOB_UPDATED", entityId: "job-1" }),
    );
    expect(mockIndexJob).toHaveBeenCalledWith(updated);
    expect(mockBroadcastToChannel).toHaveBeenCalledWith(
      "jobs",
      "jobs:updated",
      expect.objectContaining({ job: expect.objectContaining({ id: "job-1" }) }),
    );
    // Two distinct bidders, not three queue entries for one person.
    expect(mockQueueAdd).toHaveBeenCalledTimes(2);
    expect(mockQueueAdd).toHaveBeenCalledWith(
      "job-updated",
      expect.objectContaining({ userId: "freelancer-1", type: "job-updated" }),
    );
  });

  it("keeps the edit committed when notifying a bidder fails", async () => {
    mockPrisma.job.findUnique.mockResolvedValue(storedJob());
    mockPrisma.proposal.findMany.mockResolvedValue([
      { freelancerId: "freelancer-1" },
    ]);
    mockQueueAdd.mockRejectedValue(new Error("redis down"));

    await expect(
      updateJob({
        jobId: "job-1",
        requestingUserId: "client-1",
        input: { title: "A clearer title" },
      }),
    ).resolves.toMatchObject({ title: "A clearer title" });

    expect(mockLogger.error).toHaveBeenCalled();
  });
});
