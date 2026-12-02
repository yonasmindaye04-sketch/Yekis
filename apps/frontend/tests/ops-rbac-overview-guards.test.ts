import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { buildActionItems } from "../src/pages/ops/components/actionCenter";

describe("OPS-03 & OPS-09 frontend guards", () => {
  it("raises a critical sev=3 Action Center alert when ledger is out of balance and permits ledger navigation when monitoring.view is absent", () => {
    const finAlerts = buildActionItems({
      disputes: [],
      riskFlags: [],
      health: { checks: {}, ledger: { dr: 500_000, cr: 450_000, bal: false }, checkedAt: "" },
      ledgerRestricted: false,
      canMonitor: false,
      recon: [],
      payouts: [],
      kyc: [],
      reports: [],
    });

    expect(finAlerts).toHaveLength(1);
    expect(finAlerts[0]!.sev).toBe(3);
    expect(finAlerts[0]!.tag).toBe("LEDGER");
    expect(finAlerts[0]!.page).toBe("ledger");
    expect(finAlerts[0]!.why).toContain("discrepancy");

    // Roles with restricted ledger access must NOT emit an out-of-balance alert
    const restrictedAlerts = buildActionItems({
      disputes: [],
      riskFlags: [],
      health: { checks: {}, ledger: { dr: 100, cr: 0, bal: false }, checkedAt: "" },
      ledgerRestricted: true,
      canMonitor: false,
      recon: [],
      payouts: [],
      kyc: [],
      reports: [],
    });
    expect(restrictedAlerts).toHaveLength(0);
  });

  it("Overview gates Inspect Escrow button, ledger trial balance, and restricted KPIs", () => {
    const src = fs.readFileSync(
      path.resolve(__dirname, "../src/pages/ops/pages/Overview.tsx"),
      "utf8",
    );
    expect(src).toContain("canEscrow ? (");
    expect(src).toContain("isLedgerRestricted");
    expect(src).toContain("Restricted");
    expect(src).toContain("DISCREPANCY");
  });
});
