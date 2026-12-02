import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { buildActionItems } from "../src/pages/ops/components/actionCenter";
import type { ReconSummary } from "../src/pages/ops/opsTypes";

describe("Phase B Commit 1 frontend contracts", () => {
  const opsDir = path.resolve(__dirname, "../src/pages/ops");

  it("WithholdingReports reads res.items rather than undefined res.data", () => {
    const src = fs.readFileSync(path.join(opsDir, "pages/WithholdingReports.tsx"), "utf8");
    expect(src).toContain("res.items");
    expect(src).not.toContain("res.data");
  });

  it("Overview and Reports read live GL 4000 / 4010 and contain no Math.round(vol * rate) revenue fallback", () => {
    const overviewSrc = fs.readFileSync(path.join(opsDir, "pages/Overview.tsx"), "utf8");
    const reportsSrc = fs.readFileSync(path.join(opsDir, "pages/Reports.tsx"), "utf8");

    expect(overviewSrc).toContain("Platform fees (4000)");
    expect(overviewSrc).toContain("Disbursement fees (4010)");
    expect(overviewSrc).not.toContain("Math.round(totalSuccessMinor * feeRate)");
    expect(reportsSrc).toContain("Platform fees (4000)");
    expect(reportsSrc).toContain("Disbursement fees (4010)");
  });

  it("Action Center produces ONE item per payment from reconSummary.exceptions listing all reasons", () => {
    const summary: ReconSummary = {
      totalCount: 3,
      matchedCount: 1,
      mismatchCount: 1,
      pendingCount: 1,
      failedCount: 0,
      exceptionCount: 1,
      totalAbsoluteVarianceMinor: 2_600_000,
      staleThresholdHours: 24,
      computedAt: "2026-12-01T12:00:00.000Z",
      exceptions: [
        {
          id: "seed-pay-pending",
          txId: "DEMO-PAY-0009",
          provider: "TELEBIRR",
          amt: 3_500_000,
          expectedMinor: 900_000,
          rec: "PENDING",
          diff: 2_600_000,
          reasons: ["PENDING_OVERDUE", "AMOUNT_VARIANCE"],
          isException: true,
          esc: "DISPUTED",
        },
      ],
    };

    const items = buildActionItems({
      disputes: [],
      riskFlags: [],
      health: { checks: {}, ledger: { dr: 0, cr: 0, bal: true }, checkedAt: summary.computedAt },
      recon: [],
      reconSummary: summary,
      payouts: [],
      kyc: [],
      reports: [],
    });

    const reconItems = items.filter((x) => x.tag === "RECON");
    expect(reconItems).toHaveLength(1);
    expect(reconItems[0]!.t).toBe("Reconcile DEMO-PAY-0009");
    expect(reconItems[0]!.why).toContain("PENDING OVERDUE + AMOUNT VARIANCE");
  });
});
