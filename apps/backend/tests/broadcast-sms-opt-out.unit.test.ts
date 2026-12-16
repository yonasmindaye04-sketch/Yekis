import { beforeEach, describe, expect, it, vi } from "vitest";
import express from "express";
import request from "supertest";

const mocks = vi.hoisted(() => ({
  findUnique: vi.fn(),
  update: vi.fn(),
  recordAuditEvent: vi.fn(),
}));

vi.mock("../src/lib/prisma.js", () => ({
  prisma: {
    user: {
      findUnique: mocks.findUnique,
      update: mocks.update,
    },
  },
}));

vi.mock("../src/lib/audit.js", () => ({
  recordAuditEvent: mocks.recordAuditEvent,
}));

process.env.RATE_LIMIT_DISABLED = "true";

const { createBroadcastSmsUnsubscribeToken } = await import(
  "../src/modules/bot/broadcast.sms.js"
);
const { emailRouter } = await import("../src/modules/email/email.routes.js");

const app = express();
app.use(express.json());
app.use("/api/v1/email", emailRouter);

beforeEach(() => {
  mocks.findUnique.mockReset();
  mocks.update.mockReset();
  mocks.recordAuditEvent.mockReset();
  mocks.findUnique.mockResolvedValue({
    id: "member-1",
    emailBroadcastOptOutAt: null,
    smsBroadcastOptOutAt: null,
  });
  mocks.update.mockResolvedValue({ id: "member-1" });
  mocks.recordAuditEvent.mockResolvedValue({ id: "audit-1" });
});

describe("public SMS broadcast opt-out", () => {
  it("sets only the SMS preference flag", async () => {
    const token = createBroadcastSmsUnsubscribeToken("member-1");

    const response = await request(app)
      .post("/api/v1/email/unsubscribe")
      .send({ token, scope: "sms" });

    expect(response.status).toBe(200);
    expect(response.body).toEqual({ unsubscribed: true, scope: "sms" });
    expect(mocks.update).toHaveBeenCalledWith({
      where: { id: "member-1" },
      data: { smsBroadcastOptOutAt: expect.any(Date) },
    });
    expect(mocks.update.mock.calls[0]?.[0].data).not.toHaveProperty(
      "emailBroadcastOptOutAt",
    );
    expect(mocks.recordAuditEvent).toHaveBeenCalledWith(
      expect.objectContaining({ eventType: "sms.broadcast_unsubscribed" }),
    );
  });

  it("rejects an SMS token when the caller asks for the email scope", async () => {
    const token = createBroadcastSmsUnsubscribeToken("member-1");

    const response = await request(app)
      .post("/api/v1/email/unsubscribe")
      .send({ token, scope: "broadcast" });

    expect(response.status).toBe(400);
    expect(response.body).toEqual({ error: "INVALID_TOKEN" });
    expect(mocks.update).not.toHaveBeenCalled();
  });
});
