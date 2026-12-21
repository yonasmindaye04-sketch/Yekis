import fs from "node:fs";
import path from "node:path";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { api } from "../src/api/client";
import { mockStore } from "../src/api/mockData";
import { toUser, withUserDetail } from "../src/pages/ops/opsApi";
import type { User } from "../src/pages/ops/opsTypes";
import { resolveMemberDisplayName } from "../src/lib/memberDisplayName";
import { OpsActionModal, Rail } from "../src/pages/ops/components/ui";
import { installMockDom, type MockElement } from "./helpers/domHarness";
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

describe("OPS admin targeted message and compliant account erasure", () => {
  const usersSource = fs.readFileSync(
    path.resolve(__dirname, "../src/pages/ops/pages/Users.tsx"),
    "utf8",
  );
  const permsSource = fs.readFileSync(
    path.resolve(__dirname, "../src/pages/ops/opsPerms.ts"),
    "utf8",
  );
  const payoutsSource = fs.readFileSync(
    path.resolve(__dirname, "../src/pages/ops/pages/Payouts.tsx"),
    "utf8",
  );
  const reportsSource = fs.readFileSync(
    path.resolve(__dirname, "../src/pages/ops/pages/ReportsQueue.tsx"),
    "utf8",
  );
  const disputesSource = fs.readFileSync(
    path.resolve(__dirname, "../src/pages/ops/pages/DisputeQueue.tsx"),
    "utf8",
  );
  const mockUserId = "usr-free-01";
  const originalWindow = globalThis.window;
  const originalDocument = (globalThis as Record<string, unknown>).document;
  let activeRoot: Root | null = null;

  const clearMockUserState = () => {
    delete mockStore.erasedUsers[mockUserId];
    const storeWithSuspension = mockStore as unknown as {
      suspendedUsers?: Record<string, boolean>;
    };
    delete storeWithSuspension.suspendedUsers?.[mockUserId];
    mockStore.adminAuditLogs = mockStore.adminAuditLogs.filter((entry) => {
      const metadata = entry.metadata as Record<string, unknown> | null | undefined;
      return (
        entry.entityId !== mockUserId && metadata?.targetUserId !== mockUserId
      );
    });
  };

  const reactProps = (element: MockElement): Record<string, unknown> => {
    const propsKey = Object.keys(element).find((key) =>
      key.startsWith("__reactProps$"),
    );
    if (!propsKey) throw new Error("React props were not attached to the element");
    return (element as unknown as Record<string, unknown>)[propsKey] as Record<
      string,
      unknown
    >;
  };

  beforeEach(() => clearMockUserState());

  afterEach(async () => {
    if (activeRoot) {
      await act(async () => activeRoot!.unmount());
      activeRoot = null;
    }
    api.clearToken();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    clearMockUserState();
    if (originalWindow === undefined) {
      delete (globalThis as unknown as { window?: unknown }).window;
    } else {
      globalThis.window = originalWindow;
    }
    if (originalDocument === undefined) {
      delete (globalThis as Record<string, unknown>).document;
    } else {
      globalThis.document = originalDocument;
    }
  });

  it("gates messaging, deletion, and deletion evidence on the signed-in staff identity", () => {
    expect(usersSource).toMatch(
      /const canMessage\s*=\s*Boolean\(\s*ui\.account\s*&&\s*ui\.hasPermission\("users\.message"\)\s*\);/,
    );
    expect(usersSource).toMatch(
      /const canDelete\s*=\s*Boolean\(\s*ui\.account\s*&&\s*ui\.hasPermission\("users\.delete"\)\s*\);/,
    );
    expect(usersSource).toMatch(
      /const canViewAuditEvidence\s*=\s*Boolean\(\s*ui\.account\s*&&\s*ui\.hasPermission\("audit\.view"\)\s*,?\s*\);/,
    );
    expect(usersSource).not.toMatch(
      /const can(?:Message|Delete|ViewAuditEvidence)\s*=\s*!ui\.account/,
    );

    expect(usersSource).toContain(
      "disabled={userActionBusy || !canMessage || isErased}",
    );
    expect(usersSource).toContain(
      "disabled={modBusy || userActionBusy || !canDelete || isStaffAccount || isErased}",
    );
    expect(usersSource).toContain("Requires users.message permission");
    expect(usersSource).toContain("Requires users.delete permission");

    const reason = usersSource.slice(
      usersSource.indexOf("const reason ="),
      usersSource.indexOf(": null;", usersSource.indexOf("const reason =")),
    );
    expect(reason).toContain("canViewAuditEvidence && isDeletionEvidence");
    expect(reason).toContain('typeof a.metadata?.reason === "string"');

    // The offline fallback can message members in support/compliance roles,
    // but account erasure stays limited to full-access roles.
    const complianceFallback = permsSource.slice(
      permsSource.indexOf("COMPLIANCE_ADMIN:"),
      permsSource.indexOf("COMPLIANCE_OFFICER:"),
    );
    expect(complianceFallback).toContain('"users.message"');
    expect(complianceFallback).not.toContain('"users.delete"');
  });

  it("fails closed for sensitive controls when staff context is unavailable", () => {
    expect(payoutsSource).toMatch(
      /const canSettlePayout\s*=\s*Boolean\(\s*ui\.account\s*&&\s*ui\.hasPermission\("payouts\.settle"\)\s*,?\s*\);/,
    );
    expect(payoutsSource).not.toMatch(
      /const canSettlePayout\s*=\s*!ui\.account/,
    );

    expect(reportsSource).toContain(
      'ui.account && ui.hasPermission("featured.manage")',
    );
    expect(reportsSource).not.toContain(
      '!ui.account || ui.hasPermission("featured.manage")',
    );

    expect(disputesSource).toMatch(
      /const canMediate\s*=\s*Boolean\(\s*ui\.account\s*&&\s*ui\.hasPermission\("disputes\.mediate"\)\s*,?\s*\);/,
    );
    expect(disputesSource).toMatch(
      /const canResolve\s*=\s*Boolean\(\s*ui\.account\s*&&\s*ui\.hasPermission\("disputes\.resolve"\)\s*,?\s*\);/,
    );
    expect(disputesSource).not.toMatch(
      /const can(?:Mediate|Resolve)\s*=\s*!hasAccount/,
    );
  });

  it("keeps action failures inside the open native dialog and uses compliant deletion wording", () => {
    const sendStart = usersSource.indexOf("const sendMessage");
    const deleteStart = usersSource.indexOf("const deleteUser");
    const detailStart = usersSource.indexOf("if (detailId)");
    expect(sendStart).toBeGreaterThan(-1);
    expect(deleteStart).toBeGreaterThan(sendStart);
    expect(detailStart).toBeGreaterThan(deleteStart);

    const sendBlock = usersSource.slice(sendStart, deleteStart);
    const sendCatch = sendBlock.slice(
      sendBlock.indexOf("} catch"),
      sendBlock.indexOf("} finally"),
    );
    expect(sendCatch).toContain("setUserActionError(message)");
    expect(sendCatch).not.toContain("toast(");
    expect(sendCatch).not.toContain("setUserDialog(null)");

    const deleteBlock = usersSource.slice(deleteStart, detailStart);
    const deleteCatch = deleteBlock.slice(
      deleteBlock.indexOf("} catch"),
      deleteBlock.indexOf("} finally"),
    );
    expect(deleteCatch).toContain("setUserActionError(message)");
    expect(deleteCatch).not.toContain("toast(");
    expect(deleteCatch).not.toContain("setUserDialog(null)");
    expect(deleteBlock).toContain(
      'toast(`${u.email} closed; eligible personal data and credentials erased.`);',
    );
    expect(usersSource).toContain(
      'error={userDialog === "delete" ? userActionError : null}',
    );
    expect(usersSource).toContain(
      'error={userDialog === "message" ? userActionError : null}',
    );
  });

  it("labels the native deletion dialog and exposes its reason constraints and inline server error", () => {
    const html = renderToStaticMarkup(
      createElement(OpsActionModal, {
        open: true,
        title: "Close and erase member@example.com?",
        description: "This cannot be undone.",
        fields: [
          {
            name: "reason",
            label: "Deletion reason (required)",
            placeholder: "Explain why this account is being deleted…",
            multiline: true,
            required: true,
            minLength: 20,
            maxLength: 1000,
          },
        ],
        confirmLabel: "Close account & erase",
        tone: "danger",
        error: "A deletion reason between 20 and 1,000 characters is required.",
        onConfirm: () => {},
        onCancel: () => {},
      }),
    );

    const dialogStart = html.indexOf("<dialog");
    const dialogEnd = html.indexOf("</dialog>");
    expect(dialogStart).toBeGreaterThan(-1);
    expect(dialogEnd).toBeGreaterThan(dialogStart);
    expect(html).not.toContain('role="dialog"');
    expect(html).not.toContain("aria-modal=");

    const labelledBy = html.match(
      /<dialog[^>]*aria-labelledby="([^"]+)"/,
    )?.[1];
    expect(labelledBy).toBeTruthy();
    expect(html).toContain(`id="${labelledBy}"`);
    expect(html).toContain("Close and erase member@example.com?");

    const labelFor = html.match(
      /<label[^>]*for="([^"]+)"[^>]*>[\s\S]*?Deletion reason \(required\)[\s\S]*?<\/label>/,
    )?.[1];
    expect(labelFor).toBeTruthy();
    const textareaTag = html.match(/<textarea[^>]*>/)?.[0];
    expect(textareaTag).toBeTruthy();
    expect(textareaTag).toContain(`id="${labelFor}"`);
    expect(textareaTag).toMatch(/\brequired(?:="")?/);
    expect(textareaTag).toMatch(/\bminlength="20"/i);
    expect(textareaTag).toMatch(/\bmaxlength="1000"/i);

    const errorPosition = html.indexOf('role="alert"');
    expect(errorPosition).toBeGreaterThan(dialogStart);
    expect(errorPosition).toBeLessThan(dialogEnd);
    expect(html).toContain(
      "A deletion reason between 20 and 1,000 characters is required.",
    );
  });

  it("rejects a deletion reason below 20 trimmed characters and submits the trimmed boundary value", async () => {
    const { container } = installMockDom();
    // The minimal DOM harness has no id lookup; the component only uses this
    // to move focus back to the invalid field after validation.
    (globalThis.document as unknown as {
      getElementById: (id: string) => MockElement | null;
    }).getElementById = () => null;
    activeRoot = createRoot(container as unknown as Element);
    const onConfirm = vi.fn();

    await act(async () => {
      activeRoot!.render(
        createElement(OpsActionModal, {
          open: true,
          title: "Close and erase member@example.com?",
          fields: [
            {
              name: "reason",
              label: "Deletion reason (required)",
              multiline: true,
              required: true,
              minLength: 20,
              maxLength: 1000,
            },
          ],
          confirmLabel: "Close account & erase",
          tone: "danger",
          onConfirm,
          onCancel: () => {},
        }),
      );
    });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    const textarea = container.querySelector("textarea");
    const form = container.querySelector("form");
    expect(textarea).toBeTruthy();
    expect(form).toBeTruthy();

    const textareaProps = reactProps(textarea!) as {
      onChange?: (event: { target: { value: string } }) => void;
    };
    await act(async () => {
      textareaProps.onChange?.({
        target: { value: "   1234567890123456789   " },
      });
    });

    await act(async () => {
      const formProps = reactProps(form!) as {
        onSubmit?: (event: { preventDefault: () => void }) => void;
      };
      formProps.onSubmit?.({ preventDefault: () => {} });
    });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    expect(onConfirm).not.toHaveBeenCalled();
    const inlineError = container.querySelector(".ops-dlg-err");
    expect(inlineError?.getAttribute("role")).toBe("alert");
    expect(inlineError?.textContent).toContain(
      "Deletion reason (required) must be at least 20 characters.",
    );
    expect(textarea!.getAttribute("aria-invalid")).toBe("true");
    expect(textarea!.getAttribute("aria-describedby")).toBe(inlineError?.id);
    expect(inlineError?.id).toBeTruthy();

    const updatedTextareaProps = reactProps(textarea!) as {
      onChange?: (event: { target: { value: string } }) => void;
    };
    await act(async () => {
      updatedTextareaProps.onChange?.({
        target: { value: "  12345678901234567890  " },
      });
    });
    await act(async () => {
      const formProps = reactProps(form!) as {
        onSubmit?: (event: { preventDefault: () => void }) => void;
      };
      formProps.onSubmit?.({ preventDefault: () => {} });
    });

    expect(onConfirm).toHaveBeenCalledWith({
      values: { reason: "12345678901234567890" },
      checked: false,
    });
  });

  it("uses the dedicated targeted-message and account-erasure API contracts", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            id: "usr-1",
            targetUserId: "usr-1",
            queued: true,
            type: "admin-message",
          }),
          {
            status: 202,
            headers: { "Content-Type": "application/json" },
          },
        ),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            id: "usr-1",
            accountClosed: true,
            performedAt: "2026-12-15T00:00:00.000Z",
            retained: ["Financial and AML records required by law"],
          }),
          {
            status: 200,
            headers: { "Content-Type": "application/json" },
          },
        ),
      );
    vi.stubGlobal("fetch", fetchMock);
    api.setToken("real-session-token");

    await api.adminMessageUser(
      "usr-1",
      "Please contact support about your account.",
      "Action required",
    );
    await api.adminDeleteUser(
      "usr-1",
      "Identity theft confirmed by the account owner.",
    );

    expect(fetchMock).toHaveBeenCalledTimes(2);
    const [messageUrl, messageInit] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(messageUrl).toContain("/api/v1/admin/users/usr-1/message");
    expect(messageInit.method).toBe("POST");
    expect(JSON.parse(messageInit.body as string)).toEqual({
      message: "Please contact support about your account.",
      subject: "Action required",
    });

    const [deleteUrl, deleteInit] = fetchMock.mock.calls[1] as [string, RequestInit];
    expect(deleteUrl).toContain("/api/v1/admin/users/usr-1");
    expect(deleteInit.method).toBe("DELETE");
    expect(JSON.parse(deleteInit.body as string)).toEqual({
      reason: "Identity theft confirmed by the account owner.",
    });
  });

  it("keeps targeted messaging available to support/compliance roles while erasure remains full-access only", async () => {
    api.setToken("mock-jwt-access-token");
    const matrix = await api.getPermissionMatrix();

    expect(matrix.permissions).toEqual(
      expect.arrayContaining(["users.message", "users.delete"]),
    );
    expect(matrix.roles.ADMIN).toContain("*");
    expect(matrix.roles.SUPER_ADMIN).toContain("*");
    expect(matrix.roles.SUPPORT).toContain("users.message");
    expect(matrix.roles.SUPPORT).not.toContain("users.delete");
    expect(matrix.roles.COMPLIANCE_ADMIN).toContain("users.message");
    expect(matrix.roles.COMPLIANCE_ADMIN).not.toContain("users.delete");
    expect(matrix.roles.OPERATIONS_ADMIN).toContain("users.message");
    expect(matrix.roles.OPERATIONS_ADMIN).not.toContain("users.delete");
  });

  it("marks the mock user erased and suspended in later list/detail calls and rejects a second deletion", async () => {
    api.setToken("mock-jwt-access-token");

    await expect(
      api.adminDeleteUser(mockUserId, "                   too short"),
    ).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
    expect(mockStore.erasedUsers[mockUserId]).toBeUndefined();

    const reason = "Identity theft confirmed by the account owner.";
    const deleted = await api.adminDeleteUser(
      mockUserId,
      `  ${reason}  `,
    );
    expect(deleted).toMatchObject({
      id: mockUserId,
      accountClosed: true,
    });
    expect(deleted.retained).toContain("Financial and AML records required by law");

    const list = (await api.adminListUsers({})) as {
      items: Array<{
        id: string;
        isErased?: boolean;
        isSuspended: boolean;
      }>;
    };
    const listed = list.items.find((user) => user.id === mockUserId);
    expect(listed).toMatchObject({ isErased: true, isSuspended: true });

    const detail = (await api.adminGetUser(mockUserId)) as {
      user: {
        id: string;
        email: string;
        isErased?: boolean;
        isSuspended: boolean;
      };
      recentAudit: Array<{
        eventType: string;
        metadata?: Record<string, unknown> | null;
      }>;
    };
    expect(detail.user).toMatchObject({
      id: mockUserId,
      isErased: true,
      isSuspended: true,
    });
    expect(detail.user.email).toBe("erased-YEK-FL-2089@erased.invalid");
    const deletionEvidence = detail.recentAudit.filter((entry) =>
      [
        "ADMIN_USER_DELETION_REQUESTED",
        "ADMIN_USER_DELETED",
        "PRIVACY_DATA_ERASED",
      ].includes(entry.eventType),
    );
    expect(deletionEvidence.map((entry) => entry.eventType)).toEqual(
      expect.arrayContaining([
        "ADMIN_USER_DELETION_REQUESTED",
        "ADMIN_USER_DELETED",
        "PRIVACY_DATA_ERASED",
      ]),
    );
    expect(
      deletionEvidence.every(
        (entry) => entry.metadata?.targetUserId === mockUserId &&
          entry.metadata?.reason === reason,
      ),
    ).toBe(true);

    await expect(api.adminDeleteUser(mockUserId, reason)).rejects.toMatchObject({
      code: "ACCOUNT_ALREADY_CLOSED",
    });
  });

  it("returns the admin-message notification type from the mock message endpoint", async () => {
    api.setToken("mock-jwt-access-token");
    const response = await api.adminMessageUser(
      mockUserId,
      "Please contact support about your account.",
      "Action required",
    );

    expect(response).toEqual({
      id: mockUserId,
      targetUserId: mockUserId,
      queued: true,
      type: "admin-message",
    });
  });
});
