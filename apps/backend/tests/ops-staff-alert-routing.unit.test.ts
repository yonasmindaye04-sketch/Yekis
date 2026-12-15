import { beforeEach, describe, expect, it, vi } from "vitest";

const { mockFindMany, mockQueueAdd } = vi.hoisted(() => ({
  mockFindMany: vi.fn(),
  mockQueueAdd: vi.fn(),
}));

vi.mock("../src/lib/prisma.js", () => ({
  prisma: {
    user: {
      findMany: mockFindMany,
    },
  },
}));

vi.mock("../src/queue/queues.js", () => ({
  notificationQueue: {
    add: mockQueueAdd,
  },
}));

const { ROLE_PERMISSIONS } = await import("../src/modules/admin/permissions.js");
const { notifyStaffOfEvent } = await import("../src/lib/staffAlerts.js");
const { staffRecipientsForEvent } = await import(
  "../src/modules/bot/handlers/notifications.js"
);

const ALL_ROLES_STAFF = [
  { id: "u-super", staffRole: "SUPER_ADMIN" },
  { id: "u-admin", staffRole: "ADMIN" },
  { id: "u-ops", staffRole: "OPERATIONS_ADMIN" },
  { id: "u-fin", staffRole: "FINANCE_ADMIN" },
  { id: "u-med", staffRole: "DISPUTE_MEDIATOR" },
  { id: "u-comp-adm", staffRole: "COMPLIANCE_ADMIN" },
  { id: "u-comp", staffRole: "COMPLIANCE_OFFICER" },
  { id: "u-sup", staffRole: "SUPPORT" },
];

describe("OPS-13b: notifyStaffOfEvent routes queue alerts only to permitted staff roles", () => {
  beforeEach(() => {
    mockFindMany.mockReset();
    mockQueueAdd.mockReset();
    mockFindMany.mockResolvedValue(ALL_ROLES_STAFF);
    mockQueueAdd.mockResolvedValue({ id: "job-1" });
  });

  it("delivers topup-pending-review only to Compliance/Admin (never Finance, Support, Ops, or Mediator)", async () => {
    const count = await notifyStaffOfEvent({
      eventType: "topup-pending-review",
      message: "Top-up awaiting verification",
    });

    expect(count).toBe(4);
    const notifiedIds = mockQueueAdd.mock.calls.map((c) => c[1].userId);
    expect(notifiedIds).toEqual(["u-super", "u-admin", "u-comp-adm", "u-comp"]);
    expect(ROLE_PERMISSIONS.FINANCE_ADMIN).not.toContain("topups.review");
    expect(ROLE_PERMISSIONS.COMPLIANCE_OFFICER).toContain("topups.review");
  });

  it("delivers kyc-* and tms-* alerts only to Compliance/Admin", async () => {
    for (const evt of [
      "kyc-pending-review",
      "kyc-resubmission-pending-review",
      "kyc-duplicate-identity-pending-review",
      "kyc-upgrade-pending-review",
      "kyc-duplicate-detected",
      "kyc-rereview-requested",
      "tms-flag-raised",
      "str-sla-breach",
    ]) {
      mockQueueAdd.mockClear();
      const count = await notifyStaffOfEvent({ eventType: evt, message: evt });
      expect(count).toBe(4);
      const ids = mockQueueAdd.mock.calls.map((c) => c[1].userId);
      expect(ids).toEqual(["u-super", "u-admin", "u-comp-adm", "u-comp"]);
    }
  });

  it("delivers dispute-raised-staff only to roles that can open the dispute queue", async () => {
    const count = await notifyStaffOfEvent({
      eventType: "dispute-raised-staff",
      message: "Dispute raised",
    });

    expect(count).toBe(6);
    const ids = mockQueueAdd.mock.calls.map((c) => c[1].userId);
    expect(ids).toEqual([
      "u-super",
      "u-admin",
      "u-ops",
      "u-med",
      "u-comp-adm",
      "u-comp",
    ]);
    expect(ids).not.toContain("u-fin");
    expect(ids).not.toContain("u-sup");
  });

  it("delivers SUPPORT_REQUEST_CREATED only to roles with support.handle", async () => {
    const count = await notifyStaffOfEvent({
      eventType: "SUPPORT_REQUEST_CREATED",
      message: "Help needed",
    });

    expect(count).toBe(6);
    const ids = mockQueueAdd.mock.calls.map((c) => c[1].userId);
    expect(ids).toEqual([
      "u-super",
      "u-admin",
      "u-ops",
      "u-comp-adm",
      "u-comp",
      "u-sup",
    ]);
    expect(ids).not.toContain("u-fin");
    expect(ids).not.toContain("u-med");
  });

  it("delivers PAYMENT_RECEIVED_FOR_UNFUNDABLE_MILESTONE only to reconciliation/payment reviewers", async () => {
    const count = await notifyStaffOfEvent({
      eventType: "PAYMENT_RECEIVED_FOR_UNFUNDABLE_MILESTONE",
      message: "Late payment orphaned",
    });

    expect(count).toBe(4);
    const ids = mockQueueAdd.mock.calls.map((c) => c[1].userId);
    expect(ids).toEqual(["u-super", "u-admin", "u-ops", "u-fin"]);
  });

  it("preserves backward compatibility for legacy test stubs that omit staffRole", async () => {
    mockFindMany.mockResolvedValue([{ id: "legacy-stub-1" }, { id: "u-fin", staffRole: "FINANCE_ADMIN" }]);
    const count = await notifyStaffOfEvent({
      eventType: "topup-pending-review",
      message: "Legacy test",
    });

    expect(count).toBe(1);
    expect(mockQueueAdd).toHaveBeenCalledTimes(1);
    expect(mockQueueAdd.mock.calls[0][1].userId).toBe("legacy-stub-1");
  });

  it("carries the event type in the payload, not only in the job name", async () => {
    // `notification.worker.ts` reads `job.data.type` when present. Without it
    // the persisted row fell back to the title "Account Movement Update", so a
    // support request reached the inbox looking like a wallet notification.
    await notifyStaffOfEvent({
      eventType: "SUPPORT_REQUEST_CREATED",
      message: "Help needed",
    });

    for (const call of mockQueueAdd.mock.calls) {
      expect(call[1].type).toBe("SUPPORT_REQUEST_CREATED");
      expect(call[0]).toBe("SUPPORT_REQUEST_CREATED");
    }
  });

  it("telegram staff alerts select recipients from the same permission map", async () => {
    // Regression: `notifyStaff` hardcoded ["COMPLIANCE_OFFICER", "ADMIN"], so
    // SUPPORT was never told about a support ticket over Telegram even though
    // the in-app inbox reached them.
    mockFindMany.mockResolvedValue([
      ...ALL_ROLES_STAFF,
      { id: "u-sup", staffRole: "SUPPORT" },
    ]);

    const ids = await staffRecipientsForEvent("SUPPORT_REQUEST_CREATED");
    expect(ids).toContain("u-sup");
    expect(ids).toContain("u-admin");
    expect(ids).not.toContain("u-fin");

    const topupIds = await staffRecipientsForEvent("topup-pending-review");
    expect(topupIds).not.toContain("u-sup");
    expect(topupIds).toContain("u-comp");

    // An event with no mapping reaches nobody rather than everybody.
    expect(await staffRecipientsForEvent("some-unmapped-event")).toEqual([]);
  });
});
