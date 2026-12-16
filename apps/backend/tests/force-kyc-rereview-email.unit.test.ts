import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  findKycUnique: vi.fn(),
  updateKyc: vi.fn(),
  findRecipient: vi.fn(),
  transaction: vi.fn(),
  recordAuditEvent: vi.fn(),
  sendKycRereviewEmail: vi.fn(),
  isErasedUserEmail: vi.fn(),
  committedTransactions: 0,
}));

vi.mock("../src/lib/prisma.js", () => ({
  prisma: {
    kycRecord: {
      findUnique: mocks.findKycUnique,
    },
    user: {
      findUnique: mocks.findRecipient,
    },
    $transaction: mocks.transaction,
  },
}));

vi.mock("../src/lib/audit.js", () => ({
  recordAuditEvent: mocks.recordAuditEvent,
}));

vi.mock("../src/lib/email/email.service.js", () => ({
  sendKycRereviewEmail: mocks.sendKycRereviewEmail,
}));

vi.mock("../src/modules/privacy/privacy.service.js", () => ({
  isErasedUserEmail: mocks.isErasedUserEmail,
}));

vi.mock("../src/lib/logger.js", () => ({
  logger: {
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    debug: vi.fn(),
  },
}));

const { requestForceKycRereview } = await import(
  "../src/modules/admin/forceKycRereview.service.js"
);

const actor = {
  userId: "staff-1",
  role: "COMPLIANCE_ADMIN",
  requestId: "request-1",
  ipAddress: "127.0.0.1",
};

const verifiedRecipient = {
  id: "member-1",
  email: "member@example.test",
  emailVerifiedAt: new Date("2026-01-01T00:00:00.000Z"),
  displayName: "Member Example",
  firstName: "Member",
};

beforeEach(() => {
  mocks.findKycUnique.mockReset();
  mocks.updateKyc.mockReset();
  mocks.findRecipient.mockReset();
  mocks.transaction.mockReset();
  mocks.recordAuditEvent.mockReset();
  mocks.sendKycRereviewEmail.mockReset();
  mocks.isErasedUserEmail.mockReset();
  mocks.committedTransactions = 0;

  mocks.findKycUnique.mockResolvedValue({ id: "kyc-1" });
  mocks.updateKyc.mockResolvedValue({
    id: "kyc-1",
    periodicReviewPending: true,
    nextReviewDueAt: new Date("2026-12-14T12:00:00.000Z"),
  });
  mocks.findRecipient.mockResolvedValue({ ...verifiedRecipient });

  // The callback's writes only count as committed after it resolves. This
  // mirrors Prisma's rollback semantics closely enough to prove that a
  // request-audit failure cannot leave the KycRecord marker behind.
  mocks.transaction.mockImplementation(
    async (
      callback: (tx: {
        kycRecord: { update: typeof mocks.updateKyc };
      }) => Promise<unknown>,
    ) => {
      const result = await callback({
        kycRecord: { update: mocks.updateKyc },
      });
      mocks.committedTransactions += 1;
      return result;
    },
  );

  mocks.recordAuditEvent.mockResolvedValue({ id: "audit-1" });
  mocks.sendKycRereviewEmail.mockResolvedValue({ success: true });
  mocks.isErasedUserEmail.mockImplementation((email: string) =>
    email.endsWith("@erased.invalid"),
  );
});

describe("forced KYC re-review member email", () => {
  it("commits the marker and request audit atomically before reading the recipient or sending", async () => {
    const result = await requestForceKycRereview({
      targetUserId: "member-1",
      actor,
    });

    expect(mocks.transaction).toHaveBeenCalledTimes(1);
    expect(mocks.committedTransactions).toBe(1);
    expect(mocks.updateKyc).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { userId: "member-1" },
        data: expect.objectContaining({ periodicReviewPending: true }),
      }),
    );

    const requestAudit = mocks.recordAuditEvent.mock.calls[0]?.[0];
    expect(requestAudit).toEqual(
      expect.objectContaining({
        eventType: "KYC_FORCED_REREVIEW",
        tx: expect.objectContaining({
          kycRecord: expect.any(Object),
        }),
      }),
    );
    expect(mocks.updateKyc.mock.invocationCallOrder[0]).toBeLessThan(
      mocks.recordAuditEvent.mock.invocationCallOrder[0]!,
    );
    expect(mocks.recordAuditEvent.mock.invocationCallOrder[0]).toBeLessThan(
      mocks.findRecipient.mock.invocationCallOrder[0]!,
    );
    expect(mocks.findRecipient.mock.invocationCallOrder[0]).toBeLessThan(
      mocks.sendKycRereviewEmail.mock.invocationCallOrder[0]!,
    );

    expect(mocks.sendKycRereviewEmail).toHaveBeenCalledWith({
      email: "member@example.test",
      recipientName: "Member Example",
    });
    expect(result.email).toEqual({
      attempted: true,
      delivered: true,
      error: null,
      reasonCode: "TRANSPORT_ACCEPTED",
    });
    expect(mocks.recordAuditEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        eventType: "KYC_FORCED_REREVIEW_EMAIL_SENT",
        metadata: expect.objectContaining({
          attempted: true,
          delivered: true,
          reasonCode: "TRANSPORT_ACCEPTED",
        }),
      }),
    );
  });

  it("rolls back the marker and prevents email when the request audit fails", async () => {
    mocks.recordAuditEvent.mockRejectedValueOnce(new Error("audit unavailable"));

    await expect(
      requestForceKycRereview({
        targetUserId: "member-1",
        actor,
      }),
    ).rejects.toThrow("audit unavailable");

    expect(mocks.committedTransactions).toBe(0);
    expect(mocks.sendKycRereviewEmail).not.toHaveBeenCalled();
    expect(mocks.recordAuditEvent).toHaveBeenCalledTimes(1);
  });

  it("re-reads the current recipient immediately before the transport attempt", async () => {
    mocks.findRecipient.mockResolvedValue({
      ...verifiedRecipient,
      email: "current-address@example.test",
      displayName: "Current Name",
    });

    await requestForceKycRereview({
      targetUserId: "member-1",
      actor,
    });

    expect(mocks.findRecipient).toHaveBeenCalledWith({
      where: { id: "member-1" },
      select: {
        id: true,
        email: true,
        emailVerifiedAt: true,
        displayName: true,
        firstName: true,
      },
    });
    expect(mocks.sendKycRereviewEmail).toHaveBeenCalledWith({
      email: "current-address@example.test",
      recipientName: "Current Name",
    });
  });

  it("keeps broadcast opt-out irrelevant for this transactional notice", async () => {
    mocks.findRecipient.mockResolvedValue({
      ...verifiedRecipient,
      emailBroadcastOptOutAt: new Date("2026-11-01T00:00:00.000Z"),
    });

    const result = await requestForceKycRereview({
      targetUserId: "member-1",
      actor,
    });

    const select = mocks.findRecipient.mock.calls[0]?.[0]?.select as
      | Record<string, unknown>
      | undefined;
    expect(select).not.toHaveProperty("emailBroadcastOptOutAt");
    expect(mocks.sendKycRereviewEmail).toHaveBeenCalledTimes(1);
    expect(result.email.attempted).toBe(true);
    expect(result.email.delivered).toBe(true);
  });

  it("keeps the saved re-review when the mail transport reports failure", async () => {
    mocks.sendKycRereviewEmail.mockResolvedValue({ success: false });

    const result = await requestForceKycRereview({
      targetUserId: "member-1",
      actor,
    });

    expect(mocks.committedTransactions).toBe(1);
    expect(result.email).toEqual({
      attempted: true,
      delivered: false,
      error: expect.stringContaining("did not accept"),
      reasonCode: "TRANSPORT_FAILED",
    });
    expect(mocks.recordAuditEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        eventType: "KYC_FORCED_REREVIEW_EMAIL_FAILED",
        metadata: expect.objectContaining({
          attempted: true,
          delivered: false,
          reasonCode: "TRANSPORT_FAILED",
        }),
      }),
    );
  });

  it("does not send a KYC notice to an unverified address and does not report a transport failure", async () => {
    mocks.findRecipient.mockResolvedValue({
      ...verifiedRecipient,
      emailVerifiedAt: null,
    });

    const result = await requestForceKycRereview({
      targetUserId: "member-1",
      actor,
    });

    expect(mocks.committedTransactions).toBe(1);
    expect(mocks.sendKycRereviewEmail).not.toHaveBeenCalled();
    expect(result.email).toEqual({
      attempted: false,
      delivered: false,
      error: expect.stringContaining("not verified"),
      reasonCode: "EMAIL_NOT_VERIFIED",
    });
    expect(mocks.recordAuditEvent).not.toHaveBeenCalledWith(
      expect.objectContaining({ eventType: "KYC_FORCED_REREVIEW_EMAIL_FAILED" }),
    );
    expect(mocks.recordAuditEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        eventType: "KYC_FORCED_REREVIEW_EMAIL_NOT_ATTEMPTED",
        metadata: expect.objectContaining({
          attempted: false,
          delivered: false,
          reasonCode: "EMAIL_NOT_VERIFIED",
        }),
      }),
    );
  });

  it.each([
    {
      label: "empty",
      email: "   ",
      reasonCode: "EMAIL_MISSING",
    },
    {
      label: "erased",
      email: "member@erased.invalid",
      reasonCode: "EMAIL_ERASED",
    },
  ])("does not attempt transport for a $label address", async ({ email, reasonCode }) => {
    mocks.findRecipient.mockResolvedValue({
      ...verifiedRecipient,
      email,
    });

    const result = await requestForceKycRereview({
      targetUserId: "member-1",
      actor,
    });

    expect(mocks.sendKycRereviewEmail).not.toHaveBeenCalled();
    expect(result.email.attempted).toBe(false);
    expect(result.email.delivered).toBe(false);
    expect(result.email.reasonCode).toBe(reasonCode);
    expect(mocks.recordAuditEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        eventType: "KYC_FORCED_REREVIEW_EMAIL_NOT_ATTEMPTED",
        metadata: expect.objectContaining({
          attempted: false,
          delivered: false,
          reasonCode,
        }),
      }),
    );
  });

  it("reports a recipient re-read failure as not attempted without reverting the review", async () => {
    mocks.findRecipient.mockRejectedValueOnce(new Error("database unavailable"));

    const result = await requestForceKycRereview({
      targetUserId: "member-1",
      actor,
    });

    expect(mocks.committedTransactions).toBe(1);
    expect(mocks.sendKycRereviewEmail).not.toHaveBeenCalled();
    expect(result.email).toEqual({
      attempted: false,
      delivered: false,
      error: expect.stringContaining("could not be revalidated"),
      reasonCode: "RECIPIENT_READ_FAILED",
    });
    expect(mocks.recordAuditEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        eventType: "KYC_FORCED_REREVIEW_EMAIL_NOT_ATTEMPTED",
        metadata: expect.objectContaining({
          attempted: false,
          delivered: false,
          reasonCode: "RECIPIENT_READ_FAILED",
        }),
      }),
    );
  });

  it("contains an email transport exception without undoing the re-review", async () => {
    mocks.sendKycRereviewEmail.mockRejectedValueOnce(new Error("SMTP unavailable"));

    const result = await requestForceKycRereview({
      targetUserId: "member-1",
      actor,
    });

    expect(mocks.committedTransactions).toBe(1);
    expect(mocks.sendKycRereviewEmail).toHaveBeenCalledTimes(1);
    expect(result.email).toEqual({
      attempted: true,
      delivered: false,
      error: expect.stringContaining("threw an error"),
      reasonCode: "TRANSPORT_ERROR",
    });
    expect(mocks.recordAuditEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        eventType: "KYC_FORCED_REREVIEW_EMAIL_FAILED",
        metadata: expect.objectContaining({
          attempted: true,
          delivered: false,
          reasonCode: "TRANSPORT_ERROR",
        }),
      }),
    );
  });
});
