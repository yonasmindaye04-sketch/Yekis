import { describe, it, expect } from "vitest";
import path from "node:path";
import { pathToFileURL } from "node:url";

describe("API collection & route baseline parity", () => {
  it("covers every route in docs/hardening/route-baseline.json in catalog, Bruno, and Postman", async () => {
    const scriptUrl = pathToFileURL(
      path.resolve(__dirname, "../../../scripts/check-api-collection-parity.mjs"),
    ).href;
    const mod = (await import(scriptUrl)) as {
      verifyApiCollectionParity: () => {
        ok: boolean;
        results: Array<{
          label: string;
          actualCount: number;
          expectedCount: number;
          missing: string[];
          extra: string[];
        }>;
      };
    };

    const report = mod.verifyApiCollectionParity();
    for (const r of report.results) {
      expect(r.missing, `${r.label} missing routes`).toEqual([]);
      expect(r.extra, `${r.label} extra routes`).toEqual([]);
      expect(r.actualCount).toBe(r.expectedCount);
    }
    expect(report.ok).toBe(true);
  });
});
