import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  findKycUnique: vi.fn(),
  findKycOrThrow: vi.fn(),
  updateKyc: vi.fn(),
  createKyc: vi.fn(),
  createDocument: vi.fn(),
  createReviewEvent: vi.fn(),
  findUserUnique: vi.fn(),
  findUserFirst: vi.fn(),
  updateUser: vi.fn(),
  createUser: vi.fn(),
  transaction: vi.fn(),
  recordAuditEvent: vi.fn(),
  notifyStaffOfEvent: vi.fn(),
  uploadKycDocument: vi.fn(),
  verifyWithFayda: vi.fn(),
  track: vi.fn(),
}));

vi.mock("../src/lib/prisma.js", () => ({
  prisma: {
    kycRecord: {
      findUnique: mocks.findKycUnique,
      findUniqueOrThrow: mocks.findKycOrThrow,
      update: mocks.updateKyc,
      create: mocks.createKyc,
    },
    kycDocument: { create: mocks.createDocument },
    kycReviewEvent: { create: mocks.createReviewEvent },
    user: {
      findUnique: mocks.findUserUnique,
      findFirst: mocks.findUserFirst,
      update: mocks.updateUser,
      create: mocks.createUser,
    },
    $transaction: mocks.transaction,
  },
}));

vi.mock("../src/lib/audit.js", () => ({
  recordAuditEvent: mocks.recordAuditEvent,
}));

vi.mock("../src/lib/staffAlerts.js", () => ({
  notifyStaffOfEvent: mocks.notifyStaffOfEvent,
}));

vi.mock("../src/lib/objectStore.js", () => ({
  uploadKycDocument: mocks.uploadKycDocument,
  getKycDocumentUrl: vi.fn(),
  getKycDocumentStream: vi.fn(),
}));

vi.mock("../src/lib/engagement/events.js", () => ({
  track: mocks.track,
}));

vi.mock("../src/modules/kyc/fayda.client.js", () => ({
  verifyWithFayda: mocks.verifyWithFayda,
}));

vi.mock("../src/modules/kyc/pep.client.js", () => ({
  screenForPep: vi.fn(),
  PepProviderUnavailableError: class PepProviderUnavailableError extends Error {},
}));

vi.mock("../src/modules/kyc/esignet.client.js", () => ({
  initiatePar: vi.fn(),
  exchangeCodeForTokens: vi.fn(),
  fetchAndDecryptUserInfo: vi.fn(),
}));

vi.mock("../src/lib/logger.js", () => ({
  logger: {
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    debug: vi.fn(),
  },
}));

const { getKycStatus, reviewKycRecord, submitKycDocument } = await import(
  "../src/modules/kyc/kyc.service.js"
);

const verifiedRecord = {
  id: "kyc-1",
  userId: "member-1",
  tier: "TIER_1" as const,
  status: "VERIFIED" as const,
  highestVerifiedTier: "TIER_1" as const,
  fullName: "Selam Tadesse",
  documentNumber: "FIN-OLD",
  tin: null,
  businessRegNumber: null,
  isPepMatch: false,
  pepScreenedAt: null,
  faydaVerificationAttempted: true,
  faydaVerificationSucceeded: true,
  esignetVerifiedAt: null,
  reviewedByStaffId: "staff-old",
  rejectionReason: null,
  lastVerifiedAt: new Date("2026-01-01T00:00:00.000Z"),
  nextReviewDueAt: new Date("2026-02-01T00:00:00.000Z"),
  periodicReviewPending: false,
  createdAt: new Date("2026-01-01T00:00:00.000Z"),
  updatedAt: new Date("2026-01-01T00:00:00.000Z"),
};

beforeEach(() => {
  mocks.findKycUnique.mockReset();
  mocks.findKycOrThrow.mockReset();
  mocks.updateKyc.mockReset();
  mocks.createKyc.mockReset();
  mocks.createDocument.mockReset();
  mocks.createReviewEvent.mockReset();
  mocks.findUserUnique.mockReset();
  mocks.findUserFirst.mockReset();
  mocks.updateUser.mockReset();
  mocks.createUser.mockReset();
  mocks.transaction.mockReset();
  mocks.recordAuditEvent.mockReset();
  mocks.notifyStaffOfEvent.mockReset();
  mocks.uploadKycDocument.mockReset();
  mocks.verifyWithFayda.mockReset();
  mocks.track.mockReset();

  mocks.findKycUnique.mockResolvedValue({ ...verifiedRecord });
  mocks.findKycOrThrow.mockResolvedValue({ ...verifiedRecord });
  mocks.updateKyc.mockImplementation(
    async ({ data }: { data: Record<string, unknown> }) => ({
      ...verifiedRecord,
      ...data,
    }),
  );
  mocks.createDocument.mockResolvedValue({ id: "document-1" });
  mocks.createReviewEvent.mockResolvedValue({ id: "review-event-1" });
  mocks.findUserUnique.mockResolvedValue({
    id: "member-1",
    staffRole: "COMPLIANCE_ADMIN",
    isGuestContact: false,
  });
  mocks.updateUser.mockResolvedValue({
    id: "member-1",
    cachedKycStatus: "VERIFIED",
    cachedKycTier: "TIER_1",
  });
  mocks.transaction.mockImplementation(async (operations: unknown[]) =>
    Promise.all(operations),
  );
  mocks.recordAuditEvent.mockResolvedValue({ id: "audit-1" });
  mocks.notifyStaffOfEvent.mockResolvedValue(1);
  mocks.uploadKycDocument.mockResolvedValue(
    "kyc-documents/member-1/NATIONAL_ID/fresh-evidence.png",
  );
});

function submitFreshEvidence() {
  return submitKycDocument({
    userId: "member-1",
    documentType: "NATIONAL_ID",
    fileBuffer: Buffer.from("fresh-kyc-evidence"),
    contentType: "image/png",
    fullName: "Selam Tadesse",
    dateOfBirth: "1995-03-04",
    documentNumber: "FIN-FRESH",
  });
}

describe("forced KYC re-review member lifecycle", () => {
  it("exposes periodicReviewPending and returns false when no record exists", async () => {
    mocks.findKycUnique.mockResolvedValueOnce(null);
    mocks.findUserUnique.mockResolvedValueOnce({ id: "member-1" });

    const withoutRecord = await getKycStatus("member-1");
    expect(withoutRecord.periodicReviewPending).toBe(false);

    mocks.findKycUnique.mockResolvedValueOnce({
      ...verifiedRecord,
      periodicReviewPending: true,
      documents: [],
    });
    const withPendingReview = await getKycStatus("member-1");
    expect(withPendingReview.periodicReviewPending).toBe(true);
  });

  it("routes fresh evidence from a verified member to manual review without changing their standing", async () => {
    mocks.findKycUnique.mockResolvedValue({
      ...verifiedRecord,
      periodicReviewPending: true,
    });

    const result = await submitFreshEvidence();

    expect(result.status).toBe("UNDER_REVIEW");
    expect(result.periodicReviewPending).toBe(true);
    expect(mocks.verifyWithFayda).not.toHaveBeenCalled();
    expect(mocks.updateKyc).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: "kyc-1" },
        data: expect.objectContaining({
          status: "UNDER_REVIEW",
          periodicReviewPending: true,
        }),
      }),
    );
    expect(mocks.updateUser).toHaveBeenCalledWith({
      where: { id: "member-1" },
      data: {},
    });
    expect(mocks.notifyStaffOfEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        eventType: "kyc-pending-review",
        metadata: expect.objectContaining({
          targetUserId: "member-1",
          periodicReviewPending: true,
        }),
      }),
    );
  });

  it("clears the pending flag on approval and applies the existing next-review policy", async () => {
    mocks.findKycUnique.mockResolvedValue({
      ...verifiedRecord,
      status: "UNDER_REVIEW",
      periodicReviewPending: true,
      user: { isGuestContact: false },
      _count: { documents: 1 },
    });
    const expectedNextReview = new Date();
    expectedNextReview.setMonth(expectedNextReview.getMonth() + 12);

    const result = await reviewKycRecord({
      staffUserId: "staff-1",
      staffRole: "COMPLIANCE_ADMIN",
      targetUserId: "member-1",
      decision: "VERIFIED",
    });

    expect(result.status).toBe("VERIFIED");
    expect(result.periodicReviewPending).toBe(false);
    expect(
      Math.abs(result.nextReviewDueAt!.getTime() - expectedNextReview.getTime()),
    ).toBeLessThan(5_000);
    expect(mocks.updateKyc).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ periodicReviewPending: false }),
      }),
    );
  });

  it("clears the pending flag on rejection without changing the existing next-review date", async () => {
    mocks.findKycUnique.mockResolvedValue({
      ...verifiedRecord,
      status: "UNDER_REVIEW",
      periodicReviewPending: true,
      user: { isGuestContact: false },
      _count: { documents: 1 },
    });

    const result = await reviewKycRecord({
      staffUserId: "staff-1",
      staffRole: "COMPLIANCE_ADMIN",
      targetUserId: "member-1",
      decision: "REJECTED",
      rejectionReason: "The refreshed evidence needs correction.",
    });

    expect(result.status).toBe("REJECTED");
    expect(result.periodicReviewPending).toBe(false);
    expect(result.nextReviewDueAt).toEqual(verifiedRecord.nextReviewDueAt);
    expect(mocks.updateKyc).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          periodicReviewPending: false,
          nextReviewDueAt: verifiedRecord.nextReviewDueAt,
        }),
      }),
    );
  });

  it("keeps the normal already-verified upload path unchanged when no review is pending", async () => {
    const result = await submitFreshEvidence();

    expect(result.status).toBe("VERIFIED");
    expect(result.periodicReviewPending).toBe(false);
    expect(mocks.notifyStaffOfEvent).not.toHaveBeenCalled();
    expect(mocks.verifyWithFayda).not.toHaveBeenCalled();
  });
});
