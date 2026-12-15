// The per-event metadata allowlist (D10): only the keys an event is declared
// to carry are ever written, whatever the key is called.
import { describe, expect, it, vi } from "vitest";

vi.mock("../src/config/env.js", () => ({ env: {} }));
vi.mock("../src/lib/prisma.js", () => ({ prisma: {} }));
vi.mock("../src/lib/redis.js", () => ({ redis: {} }));
vi.mock("../src/lib/logger.js", () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));

import {
  EVENT_METADATA_ALLOWED_KEYS,
  sanitizeMetadata,
} from "../src/lib/engagement/events.js";

describe("the per-event metadata allowlist", () => {
  it("keeps only the keys the event is declared to carry", () => {
    expect(
      sanitizeMetadata(
        { jobId: "job_1", category: "WEB_APP_DEVELOPMENT", statusCode: "200", note: "hello" },
        "job.posted",
      ),
    ).toEqual({ jobId: "job_1", category: "WEB_APP_DEVELOPMENT" });
  });

  it("drops an unlisted key even when it looks harmless", () => {
    expect(
      sanitizeMetadata({ milestoneId: "m1", statusCode: "200", documentType: "passport" }, "milestone.submitted"),
    ).toEqual({ milestoneId: "m1" });
  });

  it("stores nothing for an event with no allowed keys", () => {
    expect(sanitizeMetadata({ documentType: "passport" }, "kyc.submitted")).toBeUndefined();
    expect(sanitizeMetadata({ anything: "x" }, "auth.login")).toBeUndefined();
    expect(sanitizeMetadata({ arbitrary: "value" }, "not-a-real-event")).toBeUndefined();
  });

  it("keeps the declared id and enum fields for a counterparty event", () => {
    expect(
      sanitizeMetadata(
        { milestoneId: "m1", contractId: "c1", freelancerId: "f1", comment: "nice" },
        "milestone.accepted",
      ),
      // contractId is not a key this event declares, so it is dropped too.
    ).toEqual({ milestoneId: "m1", freelancerId: "f1" });
  });

  it("still caps the length of an allowed value", () => {
    const result = sanitizeMetadata({ jobId: "x".repeat(500) }, "job.posted");
    expect(result?.jobId).toHaveLength(200);
  });

  it("declares no identity-document keys for the KYC events", () => {
    expect(EVENT_METADATA_ALLOWED_KEYS["kyc.submitted"]).toEqual([]);
    expect(EVENT_METADATA_ALLOWED_KEYS["kyc.started"]).toEqual([]);
    expect(EVENT_METADATA_ALLOWED_KEYS["kyc.verified"]).toEqual([]);
  });
});
