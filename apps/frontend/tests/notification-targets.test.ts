import { describe, expect, it } from "vitest";
import type { NotificationItem } from "../src/api/client";
import {
  appTargetFor,
  KNOWN_NOTIFICATION_TYPES,
  opsTargetFor,
} from "../src/api/notificationTargets";

describe("notification destinations", () => {
  it("routes a targeted admin message to the member overview without a record focus", () => {
    const notification: NotificationItem = {
      id: "notification-admin-message-1",
      type: "admin-message",
      message: "Please contact support about your account.",
      isRead: false,
      createdAt: "2026-12-15T00:00:00.000Z",
      metadata: { targetUserId: "usr-1" },
    };

    expect(appTargetFor(notification)).toEqual({ page: "overview" });
    expect(opsTargetFor(notification)).toBeNull();
    expect(KNOWN_NOTIFICATION_TYPES).toContain("admin-message");
  });
});
