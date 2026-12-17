// Step 6.2 aggregate-rate rules, without a database:
//   * a zero denominator is null (rendered as an em dash), never 0%;
//   * failure rate is terminal rows only: FAILED / (SENT + FAILED), so
//     SENDING and dry-run SKIPPED rows cannot dilute or inflate it.
import { describe, expect, it, vi } from "vitest";

vi.mock("../src/lib/prisma.js", () => ({ prisma: {} }));
vi.mock("../src/lib/engagement/lifecycle.messaging.js", () => ({
  STALE_SENDING_AFTER_MINUTES: 30,
}));
vi.mock("../src/lib/engagement/lifecycle.runTelemetry.js", () => ({
  readLifecycleRunTelemetry: vi.fn(),
}));

import {
  rateOrNull,
  terminalFailureRate,
} from "../src/lib/engagement/lifecycleMetrics.js";

describe("lifecycle metrics rates", () => {
  it("returns null instead of 0 when the population is zero", () => {
    expect(rateOrNull(0, 0)).toBeNull();
    expect(rateOrNull(4, 0)).toBeNull();
    expect(rateOrNull(0, -3)).toBeNull();
    expect(rateOrNull(Number.NaN, 10)).toBeNull();
  });

  it("computes the failure rate over terminal SENT + FAILED rows only", () => {
    expect(terminalFailureRate(0, 0)).toBeNull();
    expect(terminalFailureRate(3, 1)).toBe(0.25);
    expect(terminalFailureRate(0, 5)).toBe(1);
    expect(terminalFailureRate(5, 0)).toBe(0);
    // The function's contract has no SENDING/SKIPPED input at all: the
    // caller passes only SENT and FAILED counts.
    expect(terminalFailureRate.length).toBe(2);
  });
});
