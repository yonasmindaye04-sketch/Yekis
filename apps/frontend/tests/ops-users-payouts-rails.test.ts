import fs from "node:fs";
import path from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { toUser, withUserDetail } from "../src/pages/ops/opsApi";
import type { User } from "../src/pages/ops/opsTypes";
import { resolveMemberDisplayName } from "../src/lib/memberDisplayName";
import { Rail } from "../src/pages/ops/components/ui";
import { DEMO_PAYMENTS, DEMO_PAYOUTS, DEMO_TOP_UPS } from "../../backend/prisma/demoActivity";

describe("OPS-11 & OPS-16: User detail mapping, Payout terminal controls, and legacy CHAPA rail", () => {
  it("withUserDetail preserves kyc.status and updates suspended from user.isSuspended", () => {
    const baseUser: User = {
      id: "user-1",
      ucid: "YEK-0001",
      email: "user@yekis.et",
      phone: "+251911000001",
      name: "Abebe Bikila",
      role: "FREELANCER",
      kyc: "PENDING",
      created: "2026-01-01T00:00:00.000Z",
      suspended: false,
      completeness: 50,
      wallet: 0,
      act: { jobs: 0, props: 0, cClient: 0, cFree: 0, gigs: 0, orders: 0 },
    };

    const hydrated = withUserDetail(baseUser, {
      user: {
        id: "user-1",
        email: "user@yekis.et",
        phone: "+251911000001",
        displayName: "Abebe Bikila",
        isSuspended: true,
        cachedKycStatus: "VERIFIED",
        profileCompleteness: 95,
      },
      kyc: { tier: "TIER_2", status: "VERIFIED", nextReviewDueAt: null },
      walletBalance: 125_000,
      activity: {
        jobsPosted: 2,
        proposalsSubmitted: 4,
        contractsAsClient: 1,
        contractsAsFreelancer: 3,
        gigsOwned: 1,
        gigOrders: 2,
      },
    });

    expect(hydrated.kyc).toBe("VERIFIED");
    expect(hydrated.suspended).toBe(true);
    expect(hydrated.wallet).toBe(125_000);
    expect(hydrated.completeness).toBe(95);
    expect(hydrated.act).toEqual({
      jobs: 2,
      props: 4,
      cClient: 1,
      cFree: 3,
      gigs: 1,
      orders: 2,
    });

    // If cachedKycStatus is omitted on user, top-level kyc.status still wins over stale row.kyc
    const topLevelOnly = withUserDetail(
      { ...baseUser, kyc: "UNDER_REVIEW", suspended: true },
      {
        user: {
          id: "user-1",
          email: "user@yekis.et",
          phone: "+251911000001",
          displayName: "Abebe Bikila",
          isSuspended: false,
        },
        kyc: { tier: "TIER_3", status: "VERIFIED", nextReviewDueAt: null },
      },
    );
    expect(topLevelOnly.kyc).toBe("VERIFIED");
    expect(topLevelOnly.suspended).toBe(false);
  });

  it("Users.tsx avoids stale [rows] closure in openDetail and refreshes profile on moderate", () => {
    const src = fs.readFileSync(
      path.resolve(__dirname, "../src/pages/ops/pages/Users.tsx"),
      "utf8",
    );
    expect(src).toContain("rowsRef.current");
    expect(src).toContain("detailIdRef.current");
    expect(src).toContain("await openDetail(u.id)");
    // openDetail callback itself must take empty deps [] rather than [rows]
    const openDetailBlock = src.slice(
      src.indexOf("const openDetail = useCallback"),
      src.indexOf("const closeDetail = useCallback"),
    );
    expect(openDetailBlock).toContain("}, []);");
    expect(openDetailBlock).not.toContain("[rows]");
  });

  it("Payouts.tsx disables Confirm Disbursement and Fail & Re-Credit for CONFIRMED, FAILED, and REVERSED", () => {
    const src = fs.readFileSync(
      path.resolve(__dirname, "../src/pages/ops/pages/Payouts.tsx"),
      "utf8",
    );
    expect(src).toContain('sel.status === "CONFIRMED"');
    expect(src).toContain('sel.status === "FAILED"');
    expect(src).toContain('sel.status === "REVERSED"');
    // Both Confirm Disbursement and Fail & Re-Credit Wallet share this guard
    const matches = src.match(/sel\.status === "REVERSED"/g) ?? [];
    expect(matches.length).toBeGreaterThanOrEqual(2);
  });

  it("Rail renders CHAPA (legacy) for legacy/CHAPA providers and demoActivity uses only active rails", () => {
    const chapaHtml = renderToStaticMarkup(Rail({ p: "CHAPA" }));
    const legacyHtml = renderToStaticMarkup(Rail({ p: "LEGACY" }));
    const telebirrHtml = renderToStaticMarkup(Rail({ p: "TELEBIRR" }));

    expect(chapaHtml).toContain("CHAPA (legacy)");
    expect(legacyHtml).toContain("CHAPA (legacy)");
    expect(telebirrHtml).toContain("TELEBIRR");
    expect(telebirrHtml).not.toContain("legacy");

    for (const p of DEMO_PAYMENTS) {
      expect(["TELEBIRR", "CBE_BIRR", "M_PESA"]).toContain(p.provider);
    }
    for (const po of DEMO_PAYOUTS) {
      expect(["TELEBIRR", "CBE_BIRR", "M_PESA"]).toContain(po.provider);
    }
    for (const tu of DEMO_TOP_UPS) {
      expect(["TELEBIRR", "CBE_BIRR", "M_PESA"]).toContain(tu.provider);
    }
  });

  it("resolves filled firstName/lastName over null/empty/Telegram Member displayName in Workspace & Ops Users", () => {
    expect(
      resolveMemberDisplayName({
        displayName: null,
        firstName: "eyuel",
        lastName: "wondimu",
      }),
    ).toBe("eyuel wondimu");
    expect(
      resolveMemberDisplayName({
        displayName: "Telegram Member",
        firstName: "Selam",
        lastName: "Tadesse",
      }),
    ).toBe("Selam Tadesse");

    const row = toUser({
      id: "user-2",
      ucid: "cmwn2p7hd0018hqok0c2kgta9",
      email: "yonasmindaye04@gmail.com",
      phone: "+251718356515",
      firstName: "eyuel",
      lastName: "wondimu",
      displayName: null,
      role: "CLIENT",
      staffRole: null,
      isSuspended: false,
      cachedKycTier: "TIER_1",
      cachedKycStatus: "VERIFIED",
      createdAt: "2026-11-19T00:00:00.000Z",
    });
    expect(row.name).toBe("eyuel wondimu");

    const hydrated = withUserDetail(
      { ...row, name: "" },
      {
        user: {
          id: "user-2",
          email: "yonasmindaye04@gmail.com",
          phone: "+251718356515",
          firstName: "eyuel",
          lastName: "wondimu",
          displayName: null,
          cachedKycTier: "TIER_1",
          cachedKycStatus: "VERIFIED",
          profileCompleteness: 80,
        },
      },
    );
    expect(hydrated.name).toBe("eyuel wondimu");

    const usersSrc = fs.readFileSync(
      path.resolve(__dirname, "../src/pages/ops/pages/Users.tsx"),
      "utf8",
    );
    expect(usersSrc).toContain("u.name.trim() || u.email");
    expect(usersSrc).not.toContain("u.name ?? u.email");
  });
});
