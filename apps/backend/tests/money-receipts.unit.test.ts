// Every money movement has to carry a receipt the member can find again.
// These tests pin the parts of that promise that do not need a database: the
// receipt number is deterministic across renders, and every money event
// actually asks for a receipt email instead of the generic movement letter.
// Prisma, the transport and the two other delivery channels are mocked; the
// rules under test are the real ones.
import { beforeEach, describe, expect, it, vi } from "vitest";

const { mockPrisma, mockSendReceipt, mockSendMovementEmail, mockEnv } =
  vi.hoisted(() => {
    const env = { FRONTEND_URL: "https://app.yekis.test/" };
    return {
      mockEnv: env,
      mockSendReceipt: vi.fn(),
      mockSendMovementEmail: vi.fn(),
      mockPrisma: {
        user: { findUnique: vi.fn() },
        notification: { create: vi.fn() },
        walletTopUp: { findUnique: vi.fn() },
        payoutTransaction: { findUnique: vi.fn() },
        milestone: { findUnique: vi.fn() },
        gigOrder: { findUnique: vi.fn() },
        ledgerJournal: { findUnique: vi.fn(), findFirst: vi.fn() },
        ledgerEntry: { findUnique: vi.fn() },
      },
    };
  });

vi.mock("../src/config/env.js", () => ({ env: mockEnv }));
vi.mock("../src/lib/prisma.js", () => ({ prisma: mockPrisma }));
vi.mock("../src/lib/logger.js", () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));
vi.mock("../src/lib/email/email.service.js", () => ({
  sendMoneyReceiptEmail: mockSendReceipt,
  sendPlatformMovementEmail: mockSendMovementEmail,
}));
vi.mock("../src/modules/notifications/sms.client.js", () => ({
  sendSms: vi.fn().mockResolvedValue({ sent: false }),
}));
vi.mock("../src/modules/notifications/telegram.client.js", () => ({
  sendTelegramPush: vi.fn().mockResolvedValue({ sent: false }),
}));

const { formatReceiptNumber, businessDateStamp, referenceSuffix } = await import(
  "../src/modules/finance/receiptNumber.js"
);
const { emailsForNotificationType, processNotification } = await import(
  "../src/modules/notifications/notification.service.js"
);

beforeEach(() => {
  vi.clearAllMocks();
});

describe("receipt numbers", () => {
  // 21:30 UTC is already 00:30 the next day in Addis Ababa (UTC+3); 20:59 UTC
  // is still 23:59 the same evening there. A receipt dated on the UTC day
  // would print yesterday's date on a payment made at 00:30 local time.
  const afterMidnightAddis = new Date("2026-12-16T21:30:00.000Z");
  const beforeMidnightAddis = new Date("2026-12-16T20:59:00.000Z");

  it("dates the receipt by the Addis Ababa business day, not UTC", () => {
    expect(businessDateStamp(afterMidnightAddis)).toBe("20261217");
    expect(businessDateStamp(beforeMidnightAddis)).toBe("20261216");
  });

  it("returns the same number every time the same movement is rendered", () => {
    const params = {
      category: "MILESTONE_RELEASE" as const,
      issuedAt: afterMidnightAddis,
      reference: "escrow-release-cmk3xw47ikooipywsoxjbmbkzh",
    };
    const first = formatReceiptNumber(params);
    // A second render, a different screen, a re-run: the printed number a
    // member holds must still resolve to the same money.
    expect(formatReceiptNumber(params)).toBe(first);
    expect(first).toBe("YK-MR-20261217-XJBMBKZH");
  });

  it("keeps two movements of one category on one day apart", () => {
    const base = { category: "ESCROW_LOCK" as const, issuedAt: afterMidnightAddis };
    const a = formatReceiptNumber({ ...base, reference: "escrow-fund-milestone-a" });
    const b = formatReceiptNumber({ ...base, reference: "escrow-fund-milestone-b" });
    expect(a).not.toBe(b);
  });

  it("codes the category so a reader can tell the kind of money at a glance", () => {
    const codes = [
      ["TOP_UP", "TU"],
      ["ESCROW_LOCK", "EF"],
      ["MILESTONE_RELEASE", "MR"],
      ["PAYOUT", "PY"],
      ["REFUND", "RF"],
    ] as const;
    for (const [category, code] of codes) {
      expect(
        formatReceiptNumber({
          category,
          issuedAt: afterMidnightAddis,
          reference: "x-abcdefgh12",
        }),
      ).toContain(`-${code}-`);
    }
  });

  it("survives a missing reference instead of emitting a blank tail", () => {
    expect(referenceSuffix(undefined)).toBe("UNKNOWN");
    expect(referenceSuffix("-- --")).toBe("UNKNOWN");
    expect(
      formatReceiptNumber({
        category: "OTHER",
        issuedAt: afterMidnightAddis,
        reference: null,
      }),
    ).toBe("YK-TX-20261217-UNKNOWN");
  });
});

describe("which notifications email a receipt", () => {
  it("emails the money events a member's balance moves on", () => {
    for (const type of [
      "topup-success",
      "topup-approved",
      "topup-rejected",
      "topup-failed",
      "escrow-funded",
      "payment-debited",
      "escrow-released",
      "gig-order-funded",
      "gig-order-completed",
      "payout-completed",
      "payout-failed",
    ]) {
      expect(emailsForNotificationType(type)).toBe(true);
    }
  });

  it("does not email the chat line-per-message", () => {
    expect(emailsForNotificationType("new-message")).toBe(false);
  });

  it("emails a breach notice to the member, even though staff also have a queue for it", () => {
    // `security-breach` is both a staff queue event and the member-facing
    // notice. Exempting it as a staff alert would leave the person whose
    // account was breached with nothing but an in-app row.
    expect(emailsForNotificationType("security-breach")).toBe(true);
  });

  it("tells the member to press the button the wallet actually shows", async () => {
    // The letter used to send members to a "Statement" button after the wallet
    // had relabelled it "Receipt", so the instructions pointed at a control
    // that no longer existed. The email service is mocked in this file, so the
    // copy is read from the shipped source rather than from a render.
    const { readFile } = await import("node:fs/promises");
    const source = await readFile(
      new URL("../src/lib/email/email.service.ts", import.meta.url),
      "utf8",
    );
    const receiptEmail = source.slice(source.indexOf("export async function sendMoneyReceiptEmail"));
    expect(receiptEmail).toContain("<strong>Receipt</strong> button");
    expect(receiptEmail).toContain("Receipt button on this movement");
    expect(receiptEmail).not.toContain("Statement");
  });
});

describe("processNotification money fan-out", () => {
  const member = {
    id: "user-1",
    email: "member@example.com",
    phone: "+251911000000",
    displayName: "Hanna",
    firstName: "Hanna",
  };

  beforeEach(() => {
    mockPrisma.user.findUnique.mockResolvedValue(member);
    mockPrisma.notification.create.mockResolvedValue({ id: "notif-1" });
    mockSendReceipt.mockResolvedValue({ success: true });
    mockSendMovementEmail.mockResolvedValue({ success: true });
  });

  it("sends a numbered receipt for a credited top-up", async () => {
    mockPrisma.walletTopUp.findUnique.mockResolvedValue({
      id: "topup-abc12345",
      userId: "user-1",
      amountMinor: 125000,
      provider: "TELEBIRR",
      status: "APPROVED",
      referenceNumber: "FT-123",
      providerTransactionId: null,
      receiptImagePath: null,
      createdAt: new Date("2026-12-16T08:00:00.000Z"),
      reviewedAt: new Date("2026-12-16T09:00:00.000Z"),
    });
    // An approved top-up has posted its journal, so the wallet lists it under
    // the ledger entry id rather than the top-up id.
    mockPrisma.ledgerJournal.findFirst.mockResolvedValue({
      entries: [{ id: "entry-77", debitMinor: 0 }],
    });

    await processNotification({
      userId: "user-1",
      type: "topup-approved",
      message: "Your top-up has been approved and credited to your wallet.",
      metadata: { topUpId: "topup-abc12345" },
    });
    // The transport is awaited through Promise.allSettled; let it settle.
    await vi.waitFor(() => expect(mockSendReceipt).toHaveBeenCalled());

    const sent = mockSendReceipt.mock.calls[0][0];
    expect(sent.email).toBe("member@example.com");
    expect(sent.receiptNumber).toBe("YK-TU-20261216-ABC12345");
    expect(sent.amountEtb).toBe(1250);
    // The letter has to open the movement it is about, not the wallet page.
    const [path, query] = sent.receiptUrl.split("?");
    expect(path.endsWith("/#/wallet")).toBe(true);
    expect(new URLSearchParams(query).get("walletMovementId")).toBe("ledger-entry-77");
    // A credited top-up is a receipt, never the generic movement letter.
    expect(mockSendMovementEmail).not.toHaveBeenCalled();
  });

  it("falls back to the top-up id when the journal has not posted yet", async () => {
    mockPrisma.walletTopUp.findUnique.mockResolvedValue({
      id: "topup-abc12345",
      userId: "user-1",
      amountMinor: 125000,
      provider: "TELEBIRR",
      status: "REJECTED",
      rejectionReason: "The reference did not match the amount",
      referenceNumber: "FT-123",
      providerTransactionId: null,
      receiptImagePath: null,
      createdAt: new Date("2026-12-16T08:00:00.000Z"),
      reviewedAt: new Date("2026-12-16T09:00:00.000Z"),
    });
    mockPrisma.ledgerJournal.findFirst.mockResolvedValue(null);

    await processNotification({
      userId: "user-1",
      type: "topup-rejected",
      message: "Your top-up could not be verified.",
      metadata: { topUpId: "topup-abc12345" },
    });
    await vi.waitFor(() => expect(mockSendReceipt).toHaveBeenCalled());

    // A rejected top-up never posted, so the unjournaled id is the real one.
    const sent = mockSendReceipt.mock.calls[0][0];
    expect(sent.receiptUrl).toContain("walletMovementId=topup-topup-abc12345");
  });

  it("still reaches the member when the movement behind the event has been deleted", async () => {
    mockPrisma.payoutTransaction.findUnique.mockResolvedValue(null);

    await processNotification({
      userId: "user-1",
      type: "payout-completed",
      message: "Your withdrawal was sent.",
      metadata: { payoutId: "payout-gone" },
    });
    await vi.waitFor(() => expect(mockSendMovementEmail).toHaveBeenCalled());

    // No amount could be read back, so the honest answer is the plain notice.
    expect(mockSendReceipt).not.toHaveBeenCalled();
    expect(mockSendMovementEmail.mock.calls[0][0].email).toBe("member@example.com");
  });

  it("does not send a receipt to a placeholder address", async () => {
    mockPrisma.user.findUnique.mockResolvedValue({
      ...member,
      email: "deleted+1@yekis.local",
    });

    await processNotification({
      userId: "user-1",
      type: "topup-approved",
      message: "credited",
      metadata: { topUpId: "topup-abc12345" },
    });
    await Promise.resolve();

    expect(mockSendReceipt).not.toHaveBeenCalled();
    expect(mockSendMovementEmail).not.toHaveBeenCalled();
  });
});
