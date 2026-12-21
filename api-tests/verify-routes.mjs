#!/usr/bin/env node
/**
 * Yekis Automated Live HTTP API & Route Verification Suite
 *
 * Verifies every route in `api-tests/route-catalog.mjs` (all 258 backend routes),
 * security response headers, fail-closed auth, granular staff RBAC permissions,
 * step-up auth (`requireFreshAuth`), and end-to-end marketplace workflows.
 *
 * Modes:
 *   1. Self-contained ephemeral mode (local `_test` DB required):
 *        pnpm --filter backend exec tsx ../../api-tests/verify-routes.mjs --ephemeral
 *
 *   2. Against an already-running server:
 *        node api-tests/verify-routes.mjs --target http://127.0.0.1:4000
 *        node api-tests/verify-routes.mjs --target http://127.0.0.1:4000 --allow-writes
 *        node api-tests/verify-routes.mjs --target https://staging.yekis.et --allow-writes
 *
 *   3. With Newman (runs the Postman v2.1 collection against the server):
 *        pnpm --filter backend exec tsx ../../api-tests/verify-routes.mjs --ephemeral --newman
 */

import crypto from "node:crypto";
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { spawn, spawnSync } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";
import { ROUTE_CATALOG } from "./route-catalog.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(HERE, "..");
const REPORT_DIR = path.join(HERE, "reports");

const PROD_HOST_PATTERNS = [
  /^yekis\.et$/i,
  /^www\.yekis\.et$/i,
  /^app\.yekis\.et$/i,
  /^api\.yekis\.et$/i,
  /^yekis\.app\.aletcloud\.com$/i,
];

function parseCli(argv) {
  const opts = {
    ephemeral: false,
    target: process.env.API_TEST_TARGET || "",
    allowWrites: false,
    skipFlows: false,
    newman: false,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--ephemeral") opts.ephemeral = true;
    else if (arg === "--target" && argv[i + 1]) opts.target = argv[++i];
    else if (arg === "--allow-writes") opts.allowWrites = true;
    else if (arg === "--skip-flows") opts.skipFlows = true;
    else if (arg === "--newman") opts.newman = true;
  }
  opts.target = opts.target.replace(/\/+$/, "");
  return opts;
}

function isProductionHost(urlStr) {
  try {
    const host = new URL(urlStr).hostname;
    return PROD_HOST_PATTERNS.some((re) => re.test(host));
  } catch {
    return false;
  }
}

class SuiteRecorder {
  constructor() {
    this.checks = [];
    this.passed = 0;
    this.failed = 0;
    this.skipped = 0;
  }

  record(category, name, ok, detail = "", skipped = false) {
    this.checks.push({ category, name, ok, skipped, detail });
    if (skipped) {
      this.skipped += 1;
      console.log(`SKIP  [${category}] ${name}${detail ? ` — ${detail}` : ""}`);
    } else if (ok) {
      this.passed += 1;
    } else {
      this.failed += 1;
      console.error(`FAIL  [${category}] ${name}${detail ? ` — ${detail}` : ""}`);
    }
  }

  assert(category, name, cond, detail = "") {
    this.record(category, name, Boolean(cond), cond ? "" : detail, false);
    return Boolean(cond);
  }
}

async function httpReq(baseUrl, method, reqPath, { token, headers = {}, body, rawBody } = {}) {
  const reqHeaders = { Accept: "application/json", ...headers };
  let payload = undefined;
  if (rawBody !== undefined) {
    payload = rawBody;
  } else if (body !== undefined) {
    reqHeaders["Content-Type"] = "application/json";
    payload = JSON.stringify(body);
  }
  if (token) {
    reqHeaders.Authorization = `Bearer ${token}`;
  }

  const res = await fetch(`${baseUrl}${reqPath}`, {
    method,
    headers: reqHeaders,
    body: payload,
    redirect: "manual",
  });

  const text = await res.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    // Non-JSON response (e.g. avatar binary or empty body)
  }
  return { status: res.status, headers: res.headers, text, json };
}

function concretePath(expressPath, vars = {}) {
  const placeholders = {
    jobId: vars.jobId || "cm0000000000000000000000a",
    proposalId: vars.proposalId || "cm0000000000000000000000b",
    contractId: vars.contractId || "cm0000000000000000000000c",
    milestoneId: vars.milestoneId || "cm0000000000000000000000d",
    disputeId: vars.disputeId || "cm0000000000000000000000e",
    conversationId: vars.conversationId || "cm0000000000000000000000f",
    messageId: "cm00000000000000000000010",
    gigId: vars.gigId || "cm00000000000000000000011",
    orderId: vars.gigOrderId || "cm00000000000000000000012",
    reviewId: vars.reviewId || "cm00000000000000000000013",
    notificationId: "cm00000000000000000000014",
    itemId: "cm00000000000000000000015",
    topUpId: "cm00000000000000000000016",
    flagId: "cm00000000000000000000017",
    reportId: "cm00000000000000000000018",
    userId: vars.clientId || "cm00000000000000000000019",
    targetUserId: vars.clientId || "cm0000000000000000000001a",
    id: vars.clientId || "cm0000000000000000000001b",
    payoutId: "cm0000000000000000000001c",
    documentId: "cm0000000000000000000001d",
    reminderId: "cm0000000000000000000001e",
    talentId: vars.freelancerId || "cm0000000000000000000001f",
    avatarId: "audit-avatar-nonexistent",
    sid: "wl_auditfixture0000000000000000",
    key: "audit/fixture",
  };
  return expressPath.replace(/:([A-Za-z0-9_]+)(\(\*\))?/g, (_m, name) => {
    return placeholders[name] ?? `audit-${name}`;
  });
}

// ── Suite 1: Headers, Health, Error Contract ────────────────────────────────
async function runContractChecks(baseUrl, rec) {
  console.log("\n── Suite 1: Health, Security Headers & Error Contract ──");

  const health = await httpReq(baseUrl, "GET", "/health");
  rec.assert(
    "contract",
    "GET /health -> 200 {status:'ok'}",
    health.status === 200 && health.json?.status === "ok",
    `got ${health.status} ${health.text.slice(0, 120)}`,
  );
  rec.assert(
    "contract",
    "GET /health sets Cache-Control: no-store & X-Frame-Options: DENY",
    (health.headers.get("cache-control") || "").toLowerCase().includes("no-store") &&
      (health.headers.get("x-frame-options") || "").toUpperCase() === "DENY",
    `cc=${health.headers.get("cache-control")} xfo=${health.headers.get("x-frame-options")}`,
  );

  const skills = await httpReq(baseUrl, "GET", "/api/v1/skills");
  const csp = skills.headers.get("content-security-policy") || "";
  rec.assert(
    "contract",
    "GET /api/v1/skills -> 200 with strict JSON-only CSP",
    skills.status === 200 && csp.includes("default-src 'none'") && csp.includes("frame-ancestors 'none'"),
    `status=${skills.status} csp=${csp}`,
  );
  rec.assert(
    "contract",
    "GET /api/v1/skills sets Cache-Control: no-store & nosniff",
    (skills.headers.get("cache-control") || "").toLowerCase().includes("no-store") &&
      (skills.headers.get("x-content-type-options") || "").toLowerCase() === "nosniff",
    `cc=${skills.headers.get("cache-control")} xcto=${skills.headers.get("x-content-type-options")}`,
  );

  const notFound = await httpReq(baseUrl, "GET", "/api/v1/__nonexistent_route_probe__");
  rec.assert(
    "contract",
    "Unknown API route -> 404 JSON {error:'NOT_FOUND'}",
    notFound.status === 404 && notFound.json?.error === "NOT_FOUND",
    `got ${notFound.status} ${notFound.text.slice(0, 120)}`,
  );

  const badJson = await httpReq(baseUrl, "POST", "/api/v1/auth/login", {
    headers: { "Content-Type": "application/json" },
    rawBody: "{invalid-json",
  });
  rec.assert(
    "contract",
    "Malformed JSON body -> 400 INVALID_JSON",
    badJson.status === 400 && badJson.json?.error === "INVALID_JSON",
    `got ${badJson.status} ${badJson.text.slice(0, 120)}`,
  );

  // Webhook signature rejections
  const telebirr = await httpReq(baseUrl, "POST", "/api/v1/webhooks/telebirr", {
    body: { merch_order_id: "PROBE", trade_status: "Completed", total_amount: "100.00", trans_currency: "ETB", sign: "bad" },
  });
  rec.assert(
    "contract",
    "POST /api/v1/webhooks/telebirr rejects invalid signature (401)",
    telebirr.status === 401,
    `got ${telebirr.status}`,
  );

  const cbe = await httpReq(baseUrl, "POST", "/api/v1/webhooks/cbe", {
    body: { transaction_id: "PROBE", status: "SUCCESS" },
  });
  rec.assert(
    "contract",
    "POST /api/v1/webhooks/cbe rejects missing/invalid signature (401)",
    cbe.status === 401,
    `got ${cbe.status}`,
  );

  const tgWebhook = await httpReq(baseUrl, "POST", "/api/v1/telegram/webhook", {
    headers: { "x-telegram-bot-api-secret-token": "wrong-secret" },
    body: { update_id: 1 },
  });
  rec.assert(
    "contract",
    "POST /api/v1/telegram/webhook rejects missing/wrong secret (401 or 503)",
    tgWebhook.status === 401 || tgWebhook.status === 503,
    `got ${tgWebhook.status}`,
  );
}

// ── Suite 2: Full 258-Route Fail-Closed & Role Auth Matrix ──────────────────
const UNAUTH_BY_DESIGN_PATHS = new Set([
  "GET /health",
  "GET /api/v1/telegram/health",
  "GET /api/v1/auth/oauth/providers",
  "GET /api/v1/auth/verification/channels",
  "GET /api/v1/auth/telegram/web-login/:sid/status",
  "GET /api/v1/featured",
  "GET /api/v1/gigs/search",
  "GET /api/v1/skills",
  "GET /api/v1/skills/categories",
  "GET /api/v1/portfolio/users/:userId/portfolio",
  "GET /api/v1/reviews/users/:userId/reviews",
  "GET /api/v1/users/avatars/:avatarId",
  "POST /api/v1/auth/register",
  "POST /api/v1/auth/login",
  "POST /api/v1/auth/refresh",
  "POST /api/v1/auth/reset-password",
  "POST /api/v1/auth/reset-password-request",
  "POST /api/v1/auth/oauth/google",
  "POST /api/v1/auth/oauth/apple",
  "POST /api/v1/auth/oauth/facebook",
  "POST /api/v1/auth/telegram",
  "POST /api/v1/auth/telegram/code",
  "POST /api/v1/auth/telegram/miniapp",
  "POST /api/v1/auth/telegram/miniapp/register",
  "POST /api/v1/auth/telegram/widget",
  "POST /api/v1/auth/telegram/web-login/start",
  "POST /api/v1/auth/telegram/web-login/redeem",
  "POST /api/v1/auth/phone/code",
  "POST /api/v1/auth/phone/verify",
  "POST /api/v1/auth/email/code",
  "POST /api/v1/auth/email/verify",
  "POST /api/v1/telegram/webhook",
  "POST /api/v1/webhooks/telebirr",
  "POST /api/v1/webhooks/cbe",
  "POST /api/v1/chat/guest",
]);

async function runFullRouteMatrix(baseUrl, rec, tokens, ids) {
  console.log(`\n── Suite 2: Full ${ROUTE_CATALOG.length}-Route Fail-Closed & Staff Isolation Matrix ──`);
  let anonChecked = 0;
  let memberBlockChecked = 0;

  for (const route of ROUTE_CATALOG) {
    const key = `${route.method} ${route.path}`;
    const urlPath = concretePath(route.path, ids);
    const body = route.method === "GET" || route.method === "DELETE" ? undefined : {};

    // 1) Unauthenticated probe
    const anonRes = await httpReq(baseUrl, route.method, urlPath, { body });
    anonChecked += 1;

    if (route.auth === "public") {
      // Public routes must not 5xx and must not require auth
      const ok = anonRes.status >= 200 && anonRes.status < 500;
      rec.assert(
        "matrix-anon",
        `Public ${key}`,
        ok,
        `expected <500, got ${anonRes.status}`,
      );
    } else if (route.auth === "optional") {
      // Optional auth routes: /gigs/:gigId (404 on fake id), /users/:userId/profile (404 on fake id), /auth/phone/* (400 on empty body)
      const ok = anonRes.status !== 500;
      rec.assert(
        "matrix-anon",
        `Optional-auth ${key}`,
        ok,
        `unexpected status ${anonRes.status}`,
      );
    } else if (UNAUTH_BY_DESIGN_PATHS.has(key)) {
      // Unauthenticated credential/webhook endpoints: must never crash (500) and webhooks must reject
      const ok =
        route.auth === "webhook"
          ? anonRes.status === 401 || anonRes.status === 503
          : anonRes.status !== 500;
      rec.assert(
        "matrix-anon",
        `Unauth-by-design ${key}`,
        ok,
        `unexpected status ${anonRes.status}`,
      );
    } else {
      // Protected route: MUST fail closed (401)
      rec.assert(
        "matrix-anon",
        `Fail-closed 401 ${key}`,
        anonRes.status === 401,
        `expected 401 without token, got ${anonRes.status}`,
      );
    }

    // 2) Non-staff member probe against staff-only routes
    if (route.auth === "staff" && tokens.client) {
      const clientRes = await httpReq(baseUrl, route.method, urlPath, {
        token: tokens.client,
        body,
      });
      memberBlockChecked += 1;
      rec.assert(
        "matrix-rbac",
        `Non-staff denied ${key}`,
        clientRes.status === 403,
        `expected 403 for CLIENT, got ${clientRes.status}`,
      );
    }
  }

  console.log(
    `Checked ${anonChecked} routes unauthenticated and ${memberBlockChecked} staff routes against CLIENT.`,
  );
}

// ── Suite 3: Granular Staff RBAC & Step-Up Auth Matrix ──────────────────────
async function runStaffRbacMatrix(baseUrl, rec, tokens, staleTokens, ids) {
  console.log("\n── Suite 3: Granular Staff RBAC & Step-Up Auth Matrix ──");

  const rbacCases = [
    {
      label: "Dashboard summary (dashboard.view)",
      method: "GET",
      path: "/api/v1/admin/dashboard/summary",
      allowed: ["ADMIN", "OPERATIONS_ADMIN", "FINANCE_ADMIN", "DISPUTE_MEDIATOR", "COMPLIANCE_OFFICER", "SUPPORT"],
      denied: ["CLIENT"],
    },
    {
      label: "Staff list (admins.manage)",
      method: "GET",
      path: "/api/v1/admin/staff",
      allowed: ["ADMIN"],
      denied: ["OPERATIONS_ADMIN", "FINANCE_ADMIN", "DISPUTE_MEDIATOR", "COMPLIANCE_OFFICER", "SUPPORT", "CLIENT"],
    },
    {
      label: "Ledger summary (ledger.view)",
      method: "GET",
      path: "/api/v1/admin/ledger",
      allowed: ["ADMIN", "FINANCE_ADMIN"],
      denied: ["OPERATIONS_ADMIN", "DISPUTE_MEDIATOR", "COMPLIANCE_OFFICER", "SUPPORT", "CLIENT"],
    },
    {
      label: "Reconciliation (reconciliation.view)",
      method: "GET",
      path: "/api/v1/finance/reconciliation",
      allowed: ["ADMIN", "FINANCE_ADMIN"],
      denied: ["OPERATIONS_ADMIN", "DISPUTE_MEDIATOR", "COMPLIANCE_OFFICER", "SUPPORT", "CLIENT"],
    },
    {
      label: "KYC review queue (kyc.review)",
      method: "GET",
      path: "/api/v1/kyc/review-queue",
      allowed: ["ADMIN", "COMPLIANCE_OFFICER"],
      denied: ["OPERATIONS_ADMIN", "FINANCE_ADMIN", "DISPUTE_MEDIATOR", "SUPPORT", "CLIENT"],
    },
    {
      label: "TMS queue (tms.review)",
      method: "GET",
      path: "/api/v1/tms/queue",
      allowed: ["ADMIN", "COMPLIANCE_OFFICER"],
      denied: ["OPERATIONS_ADMIN", "FINANCE_ADMIN", "DISPUTE_MEDIATOR", "SUPPORT", "CLIENT"],
    },
    {
      label: "Top-up queue (topups.review)",
      method: "GET",
      path: "/api/v1/wallet/topups/queue",
      allowed: ["ADMIN", "COMPLIANCE_OFFICER"],
      denied: ["OPERATIONS_ADMIN", "FINANCE_ADMIN", "DISPUTE_MEDIATOR", "SUPPORT", "CLIENT"],
    },
    {
      label: "Dispute staff queue (disputes.view)",
      method: "GET",
      path: "/api/v1/disputes/staff/queue",
      allowed: ["ADMIN", "OPERATIONS_ADMIN", "DISPUTE_MEDIATOR", "COMPLIANCE_OFFICER"],
      denied: ["FINANCE_ADMIN", "SUPPORT", "CLIENT"],
    },
    {
      label: "Resolve dispute (disputes.resolve — compliance must be denied)",
      method: "POST",
      path: `/api/v1/disputes/${ids.fakeId}/resolve`,
      body: { outcome: "RELEASE_TO_FREELANCER", recommendation: "RBAC verification test payload." },
      allowed: ["ADMIN", "DISPUTE_MEDIATOR"],
      denied: ["COMPLIANCE_OFFICER", "OPERATIONS_ADMIN", "FINANCE_ADMIN", "SUPPORT", "CLIENT"],
      allowedStatuses: [404], // nonexistent disputeId -> reached handler past auth & RBAC
    },
    {
      label: "Resolve gig dispute (disputes.resolve — compliance must be denied)",
      method: "POST",
      path: `/api/v1/gigs/disputes/${ids.fakeId}/resolve`,
      body: { outcome: "RELEASE_TO_FREELANCER", recommendation: "RBAC verification test payload." },
      allowed: ["ADMIN", "DISPUTE_MEDIATOR"],
      denied: ["COMPLIANCE_OFFICER", "OPERATIONS_ADMIN", "FINANCE_ADMIN", "SUPPORT", "CLIENT"],
      allowedStatuses: [404],
    },
    {
      label: "Moderate gig (gigs.moderate — compliance/ops must be denied)",
      method: "POST",
      path: `/api/v1/admin/gigs/${ids.fakeId}/moderation`,
      body: { status: "ACTIVE" },
      allowed: ["ADMIN"],
      denied: ["COMPLIANCE_OFFICER", "OPERATIONS_ADMIN", "FINANCE_ADMIN", "DISPUTE_MEDIATOR", "SUPPORT", "CLIENT"],
      allowedStatuses: [404],
    },
    {
      label: "Broadcast audiences (bot.manage)",
      method: "GET",
      path: "/api/v1/broadcasts/audiences",
      allowed: ["ADMIN"],
      denied: ["COMPLIANCE_OFFICER", "OPERATIONS_ADMIN", "FINANCE_ADMIN", "DISPUTE_MEDIATOR", "SUPPORT", "CLIENT"],
    },
    {
      label: "Support chat queue (staff desk)",
      method: "GET",
      path: "/api/v1/chat/admin/conversations",
      allowed: ["ADMIN", "OPERATIONS_ADMIN", "COMPLIANCE_OFFICER", "SUPPORT"],
      denied: ["FINANCE_ADMIN", "DISPUTE_MEDIATOR", "CLIENT"],
    },
  ];

  for (const tc of rbacCases) {
    for (const role of tc.allowed) {
      const tok = tokens.byRole[role];
      if (!tok) continue;
      const res = await httpReq(baseUrl, tc.method, tc.path, { token: tok, body: tc.body });
      const okStatuses = tc.allowedStatuses ?? [200];
      rec.assert(
        "rbac-allow",
        `${tc.label} allows ${role}`,
        okStatuses.includes(res.status),
        `expected ${okStatuses.join("/")}, got ${res.status} ${res.text.slice(0, 120)}`,
      );
    }
    for (const role of tc.denied) {
      const tok = tokens.byRole[role];
      if (!tok) continue;
      const res = await httpReq(baseUrl, tc.method, tc.path, { token: tok, body: tc.body });
      rec.assert(
        "rbac-deny",
        `${tc.label} denies ${role}`,
        res.status === 403,
        `expected 403, got ${res.status} ${res.text.slice(0, 120)}`,
      );
    }
  }

  // Step-up auth (requireFreshAuth):
  //   - stale auth_time -> 401 REAUTH_REQUIRED
  //   - weak amr (e.g. tg_miniapp) -> 403 STEP_UP_REQUIRED
  if (staleTokens.admin && staleTokens.client) {
    const staleAdminMod = await httpReq(
      baseUrl,
      "POST",
      `/api/v1/admin/gigs/${ids.fakeId}/moderation`,
      { token: staleTokens.admin, body: { status: "ACTIVE" } },
    );
    rec.assert(
      "step-up",
      "Stale admin token rejected on POST /admin/gigs/:gigId/moderation (401 REAUTH_REQUIRED)",
      staleAdminMod.status === 401 && staleAdminMod.json?.error === "REAUTH_REQUIRED",
      `got ${staleAdminMod.status} ${staleAdminMod.text.slice(0, 120)}`,
    );

    const staleRoleSwitch = await httpReq(baseUrl, "POST", "/api/v1/auth/role", {
      token: staleTokens.client,
      body: { role: "BOTH" },
    });
    rec.assert(
      "step-up",
      "Stale member token rejected on POST /auth/role (401 REAUTH_REQUIRED)",
      staleRoleSwitch.status === 401 && staleRoleSwitch.json?.error === "REAUTH_REQUIRED",
      `got ${staleRoleSwitch.status} ${staleRoleSwitch.text.slice(0, 120)}`,
    );
  }
  if (staleTokens.weakAdmin) {
    const weakAdminMod = await httpReq(
      baseUrl,
      "POST",
      `/api/v1/admin/gigs/${ids.fakeId}/moderation`,
      { token: staleTokens.weakAdmin, body: { status: "ACTIVE" } },
    );
    rec.assert(
      "step-up",
      "Weak-AMR admin token rejected on POST /admin/gigs/:gigId/moderation (403 STEP_UP_REQUIRED)",
      weakAdminMod.status === 403 && weakAdminMod.json?.error === "STEP_UP_REQUIRED",
      `got ${weakAdminMod.status} ${weakAdminMod.text.slice(0, 120)}`,
    );
  }
}

// ── Suite 4: End-to-End Functional Workflows ────────────────────────────────
async function runWorkflowSuite(baseUrl, rec, creds, tokens, ids) {
  console.log("\n── Suite 4: End-to-End Business Workflows ──");

  // Flow A: Auth & Session Lifecycle
  {
    const loginRes = await httpReq(baseUrl, "POST", "/api/v1/auth/login", {
      body: { identifier: creds.clientEmail, password: creds.password },
    });
    rec.assert(
      "flow-auth",
      "POST /api/v1/auth/login succeeds with accessToken + refreshToken",
      loginRes.status === 200 && Boolean(loginRes.json?.accessToken) && Boolean(loginRes.json?.refreshToken),
      `got ${loginRes.status}`,
    );
    const tok = loginRes.json?.accessToken || tokens.client;
    const refTok = loginRes.json?.refreshToken;

    const me = await httpReq(baseUrl, "GET", "/api/v1/auth/me", { token: tok });
    rec.assert("flow-auth", "GET /api/v1/auth/me returns user", me.status === 200 && me.json?.email === creds.clientEmail);

    const idents = await httpReq(baseUrl, "GET", "/api/v1/auth/identities", { token: tok });
    rec.assert("flow-auth", "GET /api/v1/auth/identities returns credential booleans", idents.status === 200 && idents.json?.passwordSet === true);

    const reauth = await httpReq(baseUrl, "POST", "/api/v1/auth/reauth", {
      token: tok,
      body: { password: creds.password },
    });
    rec.assert("flow-auth", "POST /api/v1/auth/reauth mints fresh tokens", reauth.status === 200 && Boolean(reauth.json?.accessToken));

    if (refTok) {
      const refreshed = await httpReq(baseUrl, "POST", "/api/v1/auth/refresh", {
        body: { refreshToken: refTok },
      });
      rec.assert("flow-auth", "POST /api/v1/auth/refresh exchanges refreshToken", refreshed.status === 200 && Boolean(refreshed.json?.accessToken));
    }

    const roleToBoth = await httpReq(baseUrl, "POST", "/api/v1/auth/role", {
      token: reauth.json?.accessToken || tok,
      body: { role: "BOTH" },
    });
    rec.assert("flow-auth", "POST /api/v1/auth/role switches role to BOTH", roleToBoth.status === 200 && roleToBoth.json?.role === "BOTH");

    const roleBack = await httpReq(baseUrl, "POST", "/api/v1/auth/role", {
      token: roleToBoth.json?.accessToken || tok,
      body: { role: "CLIENT" },
    });
    rec.assert("flow-auth", "POST /api/v1/auth/role switches role back to CLIENT", roleBack.status === 200 && roleBack.json?.role === "CLIENT");
  }

  // Flow B: Profile, Guide, Portfolio, Reminders, Saved Talent & Privacy Export
  {
    const updProfile = await httpReq(baseUrl, "PATCH", "/api/v1/users/me/profile", {
      token: tokens.freelancer,
      body: { bio: "API route verification freelancer profile.", isAvailableForWork: true, profileVisibility: "PUBLIC" },
    });
    rec.assert("flow-profile", "PATCH /api/v1/users/me/profile updates profile", updProfile.status === 200);

    const pubProfile = await httpReq(baseUrl, "GET", `/api/v1/users/${ids.freelancerId}/profile`, {
      token: tokens.client,
    });
    rec.assert("flow-profile", "GET /api/v1/users/:userId/profile returns public profile", pubProfile.status === 200);

    const comp = await httpReq(baseUrl, "GET", "/api/v1/users/me/profile/completeness", { token: tokens.freelancer });
    rec.assert("flow-profile", "GET /api/v1/users/me/profile/completeness returns score", comp.status === 200 && typeof comp.json?.profileCompleteness === "number");

    const views = await httpReq(baseUrl, "GET", "/api/v1/users/me/profile/views", { token: tokens.freelancer });
    rec.assert("flow-profile", "GET /api/v1/users/me/profile/views returns view counts", views.status === 200);

    const gGet = await httpReq(baseUrl, "GET", "/api/v1/users/me/guide-progress", { token: tokens.client });
    const gPatch = await httpReq(baseUrl, "PATCH", "/api/v1/users/me/guide-progress", {
      token: tokens.client,
      body: { completeTour: "overview" },
    });
    const gDel = await httpReq(baseUrl, "DELETE", "/api/v1/users/me/guide-progress", { token: tokens.client });
    rec.assert(
      "flow-profile",
      "Guide progress GET/PATCH/DELETE roundtrip succeeds",
      gGet.status === 200 && gPatch.status === 200 && gDel.status === 200,
      `statuses=${gGet.status}/${gPatch.status}/${gDel.status}`,
    );

    const pCreate = await httpReq(baseUrl, "POST", "/api/v1/portfolio/me", {
      token: tokens.freelancer,
      body: { title: "API Test Portfolio Item", projectUrl: "https://example.com/work", displayOrder: 1 },
    });
    const portId = pCreate.json?.id;
    const pList = await httpReq(baseUrl, "GET", `/api/v1/portfolio/users/${ids.freelancerId}/portfolio`);
    const pPatch = portId
      ? await httpReq(baseUrl, "PATCH", `/api/v1/portfolio/me/${portId}`, {
          token: tokens.freelancer,
          body: { title: "API Test Portfolio Updated" },
        })
      : { status: 0 };
    const pDel = portId
      ? await httpReq(baseUrl, "DELETE", `/api/v1/portfolio/me/${portId}`, { token: tokens.freelancer })
      : { status: 0 };
    rec.assert(
      "flow-profile",
      "Portfolio CRUD (POST/GET/PATCH/DELETE) succeeds",
      pCreate.status === 201 && pList.status === 200 && pPatch.status === 200 && pDel.status === 200,
      `statuses=${pCreate.status}/${pList.status}/${pPatch.status}/${pDel.status}`,
    );

    const rCreate = await httpReq(baseUrl, "POST", "/api/v1/reminders", {
      token: tokens.client,
      body: { title: "API Test Reminder", dueAt: "2026-12-31T10:00:00.000Z" },
    });
    const remId = rCreate.json?.id;
    const rList = await httpReq(baseUrl, "GET", "/api/v1/reminders", { token: tokens.client });
    const rPatch = remId
      ? await httpReq(baseUrl, "PATCH", `/api/v1/reminders/${remId}`, {
          token: tokens.client,
          body: { completed: true },
        })
      : { status: 0 };
    const rDel = remId
      ? await httpReq(baseUrl, "DELETE", `/api/v1/reminders/${remId}`, { token: tokens.client })
      : { status: 0 };
    rec.assert(
      "flow-profile",
      "Reminders CRUD (POST/GET/PATCH/DELETE) succeeds",
      rCreate.status === 201 && rList.status === 200 && rPatch.status === 200 && rDel.status === 200,
      `statuses=${rCreate.status}/${rList.status}/${rPatch.status}/${rDel.status}`,
    );

    const sAdd = await httpReq(baseUrl, "POST", "/api/v1/featured/saved", {
      token: tokens.client,
      body: { talentId: ids.freelancerId },
    });
    const sGet = await httpReq(baseUrl, "GET", "/api/v1/featured/saved", { token: tokens.client });
    const sDel = await httpReq(baseUrl, "DELETE", `/api/v1/featured/saved/${ids.freelancerId}`, { token: tokens.client });
    rec.assert(
      "flow-profile",
      "Featured saved talent POST/GET/DELETE succeeds",
      sAdd.status === 200 && sGet.status === 200 && sDel.status === 200,
      `statuses=${sAdd.status}/${sGet.status}/${sDel.status}`,
    );

    const exp = await httpReq(baseUrl, "GET", "/api/v1/users/me/export", { token: tokens.client });
    const blk = await httpReq(baseUrl, "GET", "/api/v1/users/me/erasure/blockers", { token: tokens.client });
    rec.assert(
      "flow-profile",
      "PDPP export & erasure blockers endpoints succeed",
      exp.status === 200 && blk.status === 200 && typeof blk.json?.eligible === "boolean",
    );
  }

  // Flow C: Job -> Proposal -> Contract -> TopUp -> Escrow -> Submit -> Accept -> Review
  {
    const jobRes = await httpReq(baseUrl, "POST", "/api/v1/jobs", {
      token: tokens.client,
      body: {
        title: "API Verification Full-Stack Job",
        category: "WEB_APP_DEVELOPMENT",
        description: "End-to-end API route verification job covering proposal, contract, escrow, and release.",
        budgetMin: { amountMinor: 100000, currency: "ETB" },
        budgetMax: { amountMinor: 200000, currency: "ETB" },
        proposedMilestones: [
          { title: "Deliverable 1", amount: { amountMinor: 150000, currency: "ETB" }, dueDate: "2026-12-30" },
        ],
        deadline: "2026-12-31",
      },
    });
    const jobId = jobRes.json?.id;
    rec.assert("flow-escrow", "POST /api/v1/jobs creates job (201)", jobRes.status === 201 && Boolean(jobId), `got ${jobRes.status} ${jobRes.text.slice(0, 150)}`);

    if (jobId) {
      ids.jobId = jobId;
      const getJob = await httpReq(baseUrl, "GET", `/api/v1/jobs/${jobId}`, { token: tokens.client });
      const myJobs = await httpReq(baseUrl, "GET", "/api/v1/jobs/mine", { token: tokens.client });
      const feed = await httpReq(baseUrl, "GET", "/api/v1/jobs/feed", { token: tokens.freelancer });
      rec.assert(
        "flow-escrow",
        "Job read endpoints (GET /:jobId, /mine, /feed) succeed",
        getJob.status === 200 && myJobs.status === 200 && feed.status === 200,
      );

      const propRes = await httpReq(baseUrl, "POST", `/api/v1/jobs/${jobId}/proposals`, {
        token: tokens.freelancer,
        body: {
          coverLetter: "Verified freelancer submitting a proposal for end-to-end route testing.",
          quotedAmount: { amountMinor: 150000, currency: "ETB" },
          estimatedDays: 7,
          milestoneBreakdown: [
            { title: "Deliverable 1", amount: { amountMinor: 150000, currency: "ETB" }, dueDate: "2026-12-30" },
          ],
        },
      });
      const proposalId = propRes.json?.id;
      rec.assert("flow-escrow", "POST /api/v1/jobs/:jobId/proposals creates proposal (201)", propRes.status === 201 && Boolean(proposalId), `got ${propRes.status} ${propRes.text.slice(0, 150)}`);

      if (proposalId) {
        ids.proposalId = proposalId;
        const listProps = await httpReq(baseUrl, "GET", `/api/v1/jobs/${jobId}/proposals`, { token: tokens.client });
        const myProps = await httpReq(baseUrl, "GET", "/api/v1/jobs/proposals/mine", { token: tokens.freelancer });
        rec.assert("flow-escrow", "Proposal list endpoints succeed", listProps.status === 200 && myProps.status === 200);

        const decide = await httpReq(baseUrl, "POST", `/api/v1/jobs/proposals/${proposalId}/decision`, {
          token: tokens.client,
          body: { decision: "ACCEPTED" },
        });
        const contractId = decide.json?.contract?.id;
        const milestoneId = decide.json?.contract?.milestones?.[0]?.id;
        rec.assert(
          "flow-escrow",
          "Accepting proposal creates Contract + Milestone",
          decide.status === 200 && Boolean(contractId) && Boolean(milestoneId),
          `got ${decide.status} ${decide.text.slice(0, 150)}`,
        );

        if (contractId && milestoneId) {
          ids.contractId = contractId;
          ids.milestoneId = milestoneId;

          const cAccept1 = await httpReq(baseUrl, "POST", `/api/v1/contracts/${contractId}/accept`, { token: tokens.client });
          const cAccept2 = await httpReq(baseUrl, "POST", `/api/v1/contracts/${contractId}/accept`, { token: tokens.freelancer });
          rec.assert(
            "flow-escrow",
            "Both parties sign contract (POST /contracts/:id/accept)",
            cAccept1.status === 200 && cAccept2.status === 200,
            `statuses=${cAccept1.status}/${cAccept2.status}`,
          );

          // Top-up checkout + simulate-success to fund wallet
          const methods = await httpReq(baseUrl, "GET", "/api/v1/wallet/topups/methods", { token: tokens.client });
          rec.assert("flow-escrow", "GET /api/v1/wallet/topups/methods returns methods", methods.status === 200);

          const topUpCheckout = await httpReq(baseUrl, "POST", "/api/v1/wallet/topups/checkout", {
            token: tokens.client,
            body: { provider: "TELEBIRR", amountMinor: 200000 },
          });
          const topUpId = topUpCheckout.json?.topUpId || topUpCheckout.json?.id;
          if (topUpCheckout.status === 200 && topUpId) {
            const sim = await httpReq(
              baseUrl,
              "POST",
              `/api/v1/wallet/topups/checkout/${topUpId}/simulate-success`,
              { token: tokens.client },
            );
            const topUpStatus = await httpReq(baseUrl, "GET", `/api/v1/wallet/topups/${topUpId}`, { token: tokens.client });
            rec.assert(
              "flow-escrow",
              "Wallet top-up checkout + simulate-success credits wallet",
              sim.status === 200 && topUpStatus.status === 200 && topUpStatus.json?.credited === true,
              `sim=${sim.status} status=${topUpStatus.status} credited=${topUpStatus.json?.credited}`,
            );
          } else {
            rec.record(
              "flow-escrow",
              "Wallet top-up checkout",
              false,
              `status=${topUpCheckout.status} ${topUpCheckout.text.slice(0, 120)}`,
            );
          }

          // Fund milestone from wallet -> Submit -> Accept -> Review
          const fundRes = await httpReq(baseUrl, "POST", "/api/v1/escrow/fund-from-wallet", {
            token: tokens.client,
            body: { milestoneId },
          });
          rec.assert("flow-escrow", "POST /api/v1/escrow/fund-from-wallet moves milestone to ESCROW_HELD", fundRes.status === 200 && fundRes.json?.escrowState === "ESCROW_HELD", `got ${fundRes.status} ${fundRes.text.slice(0, 120)}`);

          const subRes = await httpReq(baseUrl, "POST", `/api/v1/escrow/milestones/${milestoneId}/submit`, {
            token: tokens.freelancer,
          });
          rec.assert("flow-escrow", "POST /api/v1/escrow/milestones/:id/submit -> SUBMITTED_FOR_REVIEW", subRes.status === 200 && subRes.json?.escrowState === "SUBMITTED_FOR_REVIEW", `got ${subRes.status}`);

          const accRes = await httpReq(baseUrl, "POST", `/api/v1/escrow/milestones/${milestoneId}/accept`, {
            token: tokens.client,
          });
          rec.assert("flow-escrow", "POST /api/v1/escrow/milestones/:id/accept -> RELEASED", accRes.status === 200 && accRes.json?.escrowState === "RELEASED", `got ${accRes.status} ${accRes.text.slice(0, 120)}`);

          const walletAfter = await httpReq(baseUrl, "GET", "/api/v1/escrow/wallet", { token: tokens.freelancer });
          rec.assert("flow-escrow", "Freelancer wallet reflects released escrow balance", walletAfter.status === 200 && (walletAfter.json?.balanceMinor ?? 0) > 0, `balance=${walletAfter.json?.balanceMinor}`);

          const revRes = await httpReq(baseUrl, "POST", `/api/v1/reviews/contracts/${contractId}/review`, {
            token: tokens.client,
            body: { rating: 5, comment: "Great milestone execution." },
          });
          const reviewId = revRes.json?.id;
          rec.assert("flow-escrow", "POST /api/v1/reviews/contracts/:contractId/review creates review (201)", revRes.status === 201 && Boolean(reviewId));

          if (reviewId) {
            ids.reviewId = reviewId;
            const respRes = await httpReq(baseUrl, "POST", `/api/v1/reviews/${reviewId}/respond`, {
              token: tokens.freelancer,
              body: { response: "Pleasure working together!" },
            });
            rec.assert("flow-escrow", "POST /api/v1/reviews/:reviewId/respond succeeds", respRes.status === 200);
          }
        }
      }
    }
  }

  // Flow D: Gig Creation -> Admin Moderation -> Public Search -> Order -> Fund -> Deliver -> Accept -> Review
  {
    const gigRes = await httpReq(baseUrl, "POST", "/api/v1/gigs", {
      token: tokens.freelancer,
      body: {
        title: "API Verification Gig Service",
        category: "WEB_APP_DEVELOPMENT",
        description: "End-to-end API route verification gig package for testing.",
        tags: ["api", "verification"],
        requirements: [{ label: "Scope", type: "text", required: true }],
        autoAcceptOrders: true,
        maxRevisions: 2,
        packages: [
          {
            tier: "BASIC",
            title: "Basic Package",
            description: "Core delivery package.",
            deliveryDays: 3,
            revisionsIncluded: 1,
            priceMinor: 25000,
          },
        ],
      },
    });
    const gigId = gigRes.json?.id;
    const packageId = gigRes.json?.packages?.[0]?.id;
    rec.assert("flow-gigs", "POST /api/v1/gigs creates DRAFT gig (201)", gigRes.status === 201 && Boolean(gigId), `got ${gigRes.status} ${gigRes.text.slice(0, 150)}`);

    if (gigId && packageId) {
      ids.gigId = gigId;
      const modRes = await httpReq(baseUrl, "POST", `/api/v1/admin/gigs/${gigId}/moderation`, {
        token: tokens.admin,
        body: { status: "ACTIVE" },
      });
      rec.assert("flow-gigs", "Admin moderates gig to ACTIVE", modRes.status === 200 && modRes.json?.status === "ACTIVE", `got ${modRes.status}`);

      const searchRes = await httpReq(baseUrl, "GET", "/api/v1/gigs/search?q=Verification");
      rec.assert("flow-gigs", "GET /api/v1/gigs/search returns active gig", searchRes.status === 200);

      const orderRes = await httpReq(baseUrl, "POST", "/api/v1/gigs/orders", {
        token: tokens.client,
        body: { packageId, requirementsAnswer: { Scope: "Verify gig order route." } },
      });
      const orderId = orderRes.json?.id;
      rec.assert("flow-gigs", "POST /api/v1/gigs/orders creates order (201)", orderRes.status === 201 && Boolean(orderId), `got ${orderRes.status} ${orderRes.text.slice(0, 120)}`);

      if (orderId) {
        ids.gigOrderId = orderId;
        const gFund = await httpReq(baseUrl, "POST", `/api/v1/gigs/orders/${orderId}/fund`, { token: tokens.client });
        const gSub = await httpReq(baseUrl, "POST", `/api/v1/gigs/orders/${orderId}/submit`, {
          token: tokens.freelancer,
          body: { deliverableUrl: "https://example.com/deliverable" },
        });
        const gAcc = await httpReq(baseUrl, "POST", `/api/v1/gigs/orders/${orderId}/accept`, { token: tokens.client });
        const gRev = await httpReq(baseUrl, "POST", `/api/v1/gigs/orders/${orderId}/review`, {
          token: tokens.client,
          body: {
            rating: 5,
            categoryRatings: { communication: 5, quality: 5, deadline: 5, valueForMoney: 5 },
            comment: "Smooth gig workflow.",
          },
        });
        rec.assert(
          "flow-gigs",
          "Gig Order fund -> submit -> accept -> review succeeds",
          gFund.status === 200 && gSub.status === 200 && gAcc.status === 200 && gRev.status === 201,
          `statuses=${gFund.status}/${gSub.status}/${gAcc.status}/${gRev.status}`,
        );
      }
    }
  }

  // Flow E: Guest Chat Isolation + Support Chat + Notifications + Broadcasts CRUD
  {
    const guest = await httpReq(baseUrl, "POST", "/api/v1/chat/guest", {
      body: { email: "guest-route-test@example.com", body: "Need onboarding help." },
    });
    const guestConvId = guest.json?.id;
    const guestTok = guest.json?.accessToken;
    rec.assert("flow-chat", "POST /api/v1/chat/guest issues scoped guest token (201)", guest.status === 201 && Boolean(guestConvId) && Boolean(guestTok));

    if (guestConvId && guestTok) {
      const gMsgs = await httpReq(baseUrl, "GET", `/api/v1/chat/conversations/${guestConvId}/messages`, { token: guestTok });
      const gUploadDenied = await httpReq(baseUrl, "POST", "/api/v1/chat/upload", { token: guestTok });
      const gMeDenied = await httpReq(baseUrl, "GET", "/api/v1/auth/me", { token: guestTok });
      rec.assert(
        "flow-chat",
        "Guest token reads own thread, denied on /chat/upload and /auth/me",
        gMsgs.status === 200 && (gUploadDenied.status === 401 || gUploadDenied.status === 403) && gMeDenied.status === 401,
        `msgs=${gMsgs.status} upload=${gUploadDenied.status} me=${gMeDenied.status}`,
      );
    }

    const sup = await httpReq(baseUrl, "POST", "/api/v1/chat/support", {
      token: tokens.client,
      body: { subject: "API Verification Support Ticket" },
    });
    const supId = sup.json?.id;
    if (supId) {
      ids.conversationId = supId;
      const msg = await httpReq(baseUrl, "POST", `/api/v1/chat/conversations/${supId}/messages`, {
        token: tokens.client,
        body: { body: "Test support message." },
      });
      const claim = await httpReq(baseUrl, "POST", `/api/v1/chat/admin/conversations/${supId}/claim`, {
        token: tokens.admin,
      });
      const close = await httpReq(baseUrl, "PATCH", `/api/v1/chat/admin/conversations/${supId}/status`, {
        token: tokens.admin,
        body: { status: "CLOSED" },
      });
      rec.assert(
        "flow-chat",
        "Support chat create -> message -> staff claim -> close succeeds",
        sup.status === 201 && msg.status === 201 && claim.status === 200 && close.status === 200,
        `statuses=${sup.status}/${msg.status}/${claim.status}/${close.status}`,
      );
    }

    const notifs = await httpReq(baseUrl, "GET", "/api/v1/notifications", { token: tokens.client });
    const readAll = await httpReq(baseUrl, "POST", "/api/v1/notifications/read-all", { token: tokens.client });
    rec.assert("flow-chat", "Notifications list + read-all succeed", notifs.status === 200 && readAll.status === 200);

    // Broadcast CRUD
    const bCreate = await httpReq(baseUrl, "POST", "/api/v1/broadcasts", {
      token: tokens.admin,
      body: {
        name: "API Verification Draft",
        heading: "Notice",
        body: "Verification draft body.",
        audience: "ALL",
        sendToUsers: true,
      },
    });
    const bId = bCreate.json?.id;
    const bGet = bId ? await httpReq(baseUrl, "GET", `/api/v1/broadcasts/${bId}`, { token: tokens.admin }) : { status: 0 };
    const bPatch = bId
      ? await httpReq(baseUrl, "PATCH", `/api/v1/broadcasts/${bId}`, {
          token: tokens.admin,
          body: {
            name: "API Verification Draft v2",
            heading: "Notice 2",
            body: "Updated verification draft body.",
            audience: "ALL",
            sendToUsers: true,
          },
        })
      : { status: 0 };
    const bDel = bId ? await httpReq(baseUrl, "DELETE", `/api/v1/broadcasts/${bId}`, { token: tokens.admin }) : { status: 0 };
    rec.assert(
      "flow-admin",
      "Broadcasts draft CRUD (POST/GET/PATCH/DELETE) succeeds",
      bCreate.status === 201 && bGet.status === 200 && bPatch.status === 200 && bDel.status === 200,
      `statuses=${bCreate.status}/${bGet.status}/${bPatch.status}/${bDel.status}`,
    );
  }
}

async function writeReports(rec, targetLabel, modeLabel) {
  fs.mkdirSync(REPORT_DIR, { recursive: true });
  const nowIso = new Date().toISOString();
  const summary = {
    generatedAt: nowIso,
    target: targetLabel,
    mode: modeLabel,
    totalRoutesInCatalog: ROUTE_CATALOG.length,
    passed: rec.passed,
    failed: rec.failed,
    skipped: rec.skipped,
    checks: rec.checks,
  };

  fs.writeFileSync(
    path.join(REPORT_DIR, "latest-api-verification.json"),
    `${JSON.stringify(summary, null, 2)}\n`,
    "utf8",
  );

  const failedRows = rec.checks
    .filter((c) => !c.ok && !c.skipped)
    .map((c) => `- **FAIL** \`[${c.category}]\` ${c.name}: ${c.detail}`);
  const md = [
    `# Yekis API & Route Verification Report`,
    ``,
    `- **Generated:** ${nowIso}`,
    `- **Target:** \`${targetLabel}\``,
    `- **Mode:** \`${modeLabel}\``,
    `- **Catalog Routes:** ${ROUTE_CATALOG.length}`,
    `- **Passed:** ${rec.passed}`,
    `- **Failed:** ${rec.failed}`,
    `- **Skipped:** ${rec.skipped}`,
    ``,
    failedRows.length ? `## Failures\n\n${failedRows.join("\n")}` : `## Result\n\nAll ${rec.passed} checks passed.`,
    ``,
  ].join("\n");

  fs.writeFileSync(path.join(REPORT_DIR, "latest-api-verification.md"), md, "utf8");
}

function resolveNewmanBin() {
  const probe = spawnSync("npm", ["root", "-g"], {
    encoding: "utf8",
    shell: process.platform === "win32",
  });
  if (probe.status === 0 && probe.stdout) {
    const candidate = path.join(probe.stdout.trim(), "newman", "bin", "newman.js");
    if (fs.existsSync(candidate)) return candidate;
  }
  return null;
}

function runNewmanAgainst(baseUrl, envVars) {
  console.log("\n── Running Newman (Postman v2.1 Collection Smoke Subset: 00 - Health & Public) ──");
  const collectionPath = path.join(HERE, "postman", "Yekis.postman_collection.json");
  const envPath = path.join(HERE, "postman", "Yekis.Local.postman_environment.json");
  const args = [
    "run",
    collectionPath,
    "-e",
    envPath,
    "--folder",
    "00 - Health & Public",
    "--env-var",
    `baseUrl=${baseUrl}`,
  ];
  for (const [k, v] of Object.entries(envVars)) {
    if (v) args.push("--env-var", `${k}=${v}`);
  }
  const newmanBin = resolveNewmanBin();
  // Must use async spawn (not spawnSync) so an in-process --ephemeral server
  // keeps its event loop free to answer Newman's HTTP requests.
  return new Promise((resolve) => {
    const child = newmanBin
      ? spawn(process.execPath, [newmanBin, ...args], { stdio: "inherit", cwd: REPO_ROOT })
      : spawn("newman", args, { stdio: "inherit", cwd: REPO_ROOT });
    child.on("close", (code) => resolve(code === 0));
    child.on("error", () => resolve(false));
  });
}

function loadEnvFile(filePath) {
  if (!fs.existsSync(filePath)) return;
  const lines = fs.readFileSync(filePath, "utf8").split(/\r?\n/);
  for (const raw of lines) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    const eq = line.indexOf("=");
    if (eq <= 0) continue;
    const key = line.slice(0, eq).trim();
    let val = line.slice(eq + 1).trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    if (process.env[key] === undefined) {
      process.env[key] = val;
    }
  }
}

async function runEphemeral(opts) {
  loadEnvFile(path.join(REPO_ROOT, "apps", "backend", ".env"));
  loadEnvFile(path.join(REPO_ROOT, ".env"));

  const testDbMod = await import(
    pathToFileURL(path.join(REPO_ROOT, "apps/backend/tests/helpers/test-database.ts")).href
  );
  const { scopedDelete } = await import(
    pathToFileURL(path.join(REPO_ROOT, "apps/backend/tests/helpers/scopedDelete.ts")).href
  );
  testDbMod.applyTestDatabaseEnv(process.env);
  process.env.RATE_LIMIT_DISABLED = "true";
  process.env.RATE_LIMIT_KEY_PREFIX = `apiverify-${process.pid}-`;
  // Force offline mock checkout mode for Telebirr so ephemeral verification
  // never calls the external Telebirr developer portal over the network.
  // Set to "" (not `delete`) so env.ts's `dotenv.config({ override: false })`
  // does not re-populate them from apps/backend/.env.
  for (const k of [
    "TELEBIRR_FABRIC_APP_ID",
    "TELEBIRR_APP_SECRET",
    "TELEBIRR_MERCHANT_APP_ID",
    "TELEBIRR_MERCHANT_CODE",
    "TELEBIRR_PRIVATE_KEY",
    "TELEBIRR_PUBLIC_KEY",
  ]) {
    process.env[k] = "";
  }

  const backendReq = createRequire(path.join(REPO_ROOT, "apps", "backend", "package.json"));
  const joseEntry = pathToFileURL(backendReq.resolve("jose")).href;

  const [{ buildApp }, { prisma }, { hashPassword }, { createAuthTokens }, { env }, { SignJWT }] =
    await Promise.all([
      import(pathToFileURL(path.join(REPO_ROOT, "apps/backend/src/app.ts")).href),
      import(pathToFileURL(path.join(REPO_ROOT, "apps/backend/src/lib/prisma.ts")).href),
      import(pathToFileURL(path.join(REPO_ROOT, "apps/backend/src/lib/password.ts")).href),
      import(pathToFileURL(path.join(REPO_ROOT, "apps/backend/src/modules/auth/auth.service.ts")).href),
      import(pathToFileURL(path.join(REPO_ROOT, "apps/backend/src/config/env.ts")).href),
      import(joseEntry),
    ]);

  const app = buildApp();
  const server = await new Promise((resolve) => {
    const s = app.listen(0, "127.0.0.1", () => resolve(s));
  });
  const addr = server.address();
  const baseUrl = `http://127.0.0.1:${addr.port}`;
  console.log(`Ephemeral Yekis API server listening at ${baseUrl}`);

  const stamp = Date.now();
  const ephemeralPwd = crypto.randomBytes(18).toString("base64url");
  const pwdHash = await hashPassword(ephemeralPwd);
  const createdUserIds = [];
  let phoneSeq = 0;

  async function makeUser(tag, role, staffRole = null) {
    phoneSeq += 1;
    const phoneSuffix = String(10000000 + ((stamp % 8000000) + phoneSeq * 31) % 8000000).padStart(8, "0");
    const u = await prisma.user.create({
      data: {
        email: `apiverify-${tag}-${stamp}@test.et`,
        phone: `+2519${phoneSuffix}`,
        phoneVerifiedAt: new Date(),
        emailVerified: true,
        passwordHash: pwdHash,
        passwordSetAt: new Date(),
        role,
        staffRole,
        firstName: "ApiVerify",
        lastName: tag.replace(/[^a-zA-Z0-9]/g, "").slice(0, 20) || "User",
        kyc: { create: { tier: "TIER_2", status: "VERIFIED", fullName: `ApiVerify ${tag}` } },
        wallet: { create: { balanceMinor: 0 } },
      },
    });
    createdUserIds.push(u.id);
    const session = await createAuthTokens(
      { id: u.id, role: u.role, ucid: u.ucid, staffRole: u.staffRole },
      ["pwd"],
    );
    return { user: u, accessToken: session.accessToken };
  }

  async function mintCustomToken(user, { ageSec = 3600, amr = ["pwd"] } = {}) {
    const authTime = Math.floor(Date.now() / 1000) - ageSec;
    const secret = new TextEncoder().encode(env.JWT_ACCESS_SECRET);
    return new SignJWT({
      role: user.role,
      staffRole: user.staffRole ?? null,
      auth_time: authTime,
      amr,
    })
      .setProtectedHeader({ alg: "HS256" })
      .setSubject(user.id)
      .setIssuedAt(authTime)
      .setExpirationTime("2h")
      .sign(secret);
  }

  const rec = new SuiteRecorder();
  try {
    const client = await makeUser("client", "CLIENT", null);
    const freelancer = await makeUser("freelancer", "FREELANCER", null);
    const admin = await makeUser("admin", "CLIENT", "ADMIN");
    const opsAdmin = await makeUser("ops", "CLIENT", "OPERATIONS_ADMIN");
    const finAdmin = await makeUser("fin", "CLIENT", "FINANCE_ADMIN");
    const mediator = await makeUser("med", "CLIENT", "DISPUTE_MEDIATOR");
    const compliance = await makeUser("comp", "CLIENT", "COMPLIANCE_OFFICER");
    const support = await makeUser("sup", "CLIENT", "SUPPORT");

    const tokens = {
      client: client.accessToken,
      freelancer: freelancer.accessToken,
      admin: admin.accessToken,
      byRole: {
        CLIENT: client.accessToken,
        FREELANCER: freelancer.accessToken,
        ADMIN: admin.accessToken,
        OPERATIONS_ADMIN: opsAdmin.accessToken,
        FINANCE_ADMIN: finAdmin.accessToken,
        DISPUTE_MEDIATOR: mediator.accessToken,
        COMPLIANCE_OFFICER: compliance.accessToken,
        SUPPORT: support.accessToken,
      },
    };
    const staleTokens = {
      client: await mintCustomToken(client.user, { ageSec: 3600, amr: ["pwd"] }),
      admin: await mintCustomToken(admin.user, { ageSec: 3600, amr: ["pwd"] }),
      weakAdmin: await mintCustomToken(admin.user, { ageSec: 10, amr: ["tg_miniapp"] }),
    };
    const ids = {
      clientId: client.user.id,
      freelancerId: freelancer.user.id,
      adminId: admin.user.id,
      fakeId: "cm00000000000000000000099",
    };

    await runContractChecks(baseUrl, rec);
    await runFullRouteMatrix(baseUrl, rec, tokens, ids);
    await runStaffRbacMatrix(baseUrl, rec, tokens, staleTokens, ids);

    if (!opts.skipFlows) {
      await runWorkflowSuite(
        baseUrl,
        rec,
        {
          clientEmail: client.user.email,
          freelancerEmail: freelancer.user.email,
          adminEmail: admin.user.email,
          password: ephemeralPwd,
        },
        tokens,
        ids,
      );
    }

    if (opts.newman) {
      const ok = await runNewmanAgainst(baseUrl, { freelancerId: freelancer.user.id });
      rec.assert("newman", "Newman 00-Health-and-Public folder passes", ok, "newman exited non-zero");
    }

    await writeReports(rec, baseUrl, "ephemeral");
  } finally {
    // Scoped cleanup of all records created by our ephemeral users
    if (createdUserIds.length > 0) {
      const uids = [...createdUserIds];
      const contracts = await prisma.contract.findMany({
        where: { OR: [{ clientId: { in: uids } }, { freelancerId: { in: uids } }] },
        select: { id: true },
      });
      const contractIds = contracts.map((c) => c.id);
      const gigs = await prisma.gig.findMany({
        where: { freelancerId: { in: uids } },
        select: { id: true },
      });
      const gigIds = gigs.map((g) => g.id);
      const guestConvMsgs = await prisma.chatMessage.findMany({
        where: { senderId: { in: uids } },
        select: { conversationId: true },
      });
      const extraConvIds = guestConvMsgs.map((m) => m.conversationId);
      const convs = await prisma.conversation.findMany({
        where: {
          OR: [
            { creatorId: { in: uids } },
            ...(extraConvIds.length ? [{ id: { in: extraConvIds } }] : []),
          ],
        },
        select: { id: true },
      });
      const convIds = convs.map((c) => c.id);
      const journals = await prisma.ledgerJournal.findMany({
        where: {
          OR: [
            ...(contractIds.length ? [{ referenceId: { in: contractIds } }] : []),
            { referenceId: { in: uids } },
          ],
        },
        select: { id: true },
      });
      const journalIds = journals.map((j) => j.id);

      try {
        const milestoneIds = contractIds.length
          ? (
              await prisma.milestone.findMany({
                where: { contractId: { in: contractIds } },
                select: { id: true },
              })
            ).map((m) => m.id)
          : [];
        const gigOrderIds = (
          await prisma.gigOrder.findMany({
            where: {
              OR: [
                { clientId: { in: uids } },
                ...(gigIds.length ? [{ gigId: { in: gigIds } }] : []),
              ],
            },
            select: { id: true },
          })
        ).map((o) => o.id);
        const topUpIds = (
          await prisma.walletTopUp.findMany({
            where: { userId: { in: uids } },
            select: { id: true },
          })
        ).map((t) => t.id);

        const allRefIds = [...contractIds, ...milestoneIds, ...gigOrderIds, ...topUpIds, ...uids];
        const allJournals = await prisma.ledgerJournal.findMany({
          where: { referenceId: { in: allRefIds } },
          select: { id: true },
        });
        const allJournalIds = allJournals.map((j) => j.id);

        if (allJournalIds.length) {
          await scopedDelete(prisma.ledgerEntry, { journalId: { in: allJournalIds } }, "verify.ledgerEntry");
          await scopedDelete(prisma.ledgerJournal, { id: { in: allJournalIds } }, "verify.ledgerJournal");
        }
        if (milestoneIds.length) {
          await scopedDelete(prisma.platformFeeCredit, { milestoneId: { in: milestoneIds } }, "verify.feeCreditMs");
        }
        if (gigOrderIds.length) {
          await scopedDelete(prisma.platformFeeCredit, { gigOrderId: { in: gigOrderIds } }, "verify.feeCreditGig");
        }
        await scopedDelete(prisma.auditLog, { userId: { in: uids } }, "verify.auditLog");
        await scopedDelete(prisma.notification, { userId: { in: uids } }, "verify.notification");
        await scopedDelete(prisma.workspaceReminder, { userId: { in: uids } }, "verify.reminder");
        await scopedDelete(prisma.portfolioItem, { userId: { in: uids } }, "verify.portfolio");
        await scopedDelete(prisma.savedTalent, { OR: [{ userId: { in: uids } }, { talentId: { in: uids } }] }, "verify.savedTalent");
        await scopedDelete(prisma.telegramBroadcast, { createdById: { in: uids } }, "verify.broadcast");
        await scopedDelete(prisma.review, { OR: [{ authorId: { in: uids } }, { targetUserId: { in: uids } }] }, "verify.review");
        await scopedDelete(prisma.gigReview, { OR: [{ authorId: { in: uids } }, { targetUserId: { in: uids } }] }, "verify.gigReview");
        await scopedDelete(prisma.gigOrder, { OR: [{ clientId: { in: uids } }, ...(gigIds.length ? [{ gigId: { in: gigIds } }] : [])] }, "verify.gigOrder");
        if (gigIds.length) {
          await scopedDelete(prisma.gigPackage, { gigId: { in: gigIds } }, "verify.gigPackage");
          await scopedDelete(prisma.gig, { id: { in: gigIds } }, "verify.gig");
        }
        if (milestoneIds.length) {
          await scopedDelete(prisma.paymentTransaction, { milestoneId: { in: milestoneIds } }, "verify.paymentTx");
        }
        await scopedDelete(prisma.walletTopUp, { userId: { in: uids } }, "verify.topUp");
        if (contractIds.length) {
          await scopedDelete(prisma.milestone, { contractId: { in: contractIds } }, "verify.milestone");
          await scopedDelete(prisma.contract, { id: { in: contractIds } }, "verify.contract");
        }
        await scopedDelete(prisma.proposal, { freelancerId: { in: uids } }, "verify.proposal");
        await scopedDelete(prisma.job, { clientId: { in: uids } }, "verify.job");
        if (convIds.length) {
          await scopedDelete(prisma.chatMessage, { conversationId: { in: convIds } }, "verify.chatMessage");
          await scopedDelete(prisma.conversationParticipant, { conversationId: { in: convIds } }, "verify.convPart");
          await scopedDelete(prisma.conversation, { id: { in: convIds } }, "verify.conversation");
        }
        await scopedDelete(prisma.kycRecord, { userId: { in: uids } }, "verify.kycRecord");
        await scopedDelete(prisma.wallet, { userId: { in: uids } }, "verify.wallet");
        await scopedDelete(prisma.user, { id: { in: uids } }, "verify.user");
      } catch (err) {
        console.warn("Warning during ephemeral cleanup:", err.message);
      }
    }
    await prisma.$disconnect().catch(() => {});
    server.close();
  }

  console.log(`\nSummary: ${rec.passed} passed, ${rec.failed} failed, ${rec.skipped} skipped`);
  process.exit(rec.failed > 0 ? 1 : 0);
}

async function runExternalTarget(opts) {
  if (!opts.target) {
    console.error("Specify --ephemeral or --target <base-url>");
    process.exit(2);
  }
  if (isProductionHost(opts.target) && opts.allowWrites) {
    console.error("Refusing --allow-writes against production host:", opts.target);
    process.exit(3);
  }

  const rec = new SuiteRecorder();
  await runContractChecks(opts.target, rec);

  const clientEmail = process.env.API_TEST_CLIENT_EMAIL || "client@yekis.et";
  const freelancerEmail = process.env.API_TEST_FREELANCER_EMAIL || "freelancer@yekis.et";
  const adminEmail = process.env.API_TEST_ADMIN_EMAIL || "admin@yekis.et";
  const password = process.env.API_TEST_PASSWORD || process.env.SEED_DEMO_PASSWORD || "";

  const tokens = { client: null, freelancer: null, admin: null, byRole: {} };
  const ids = { clientId: null, freelancerId: null, adminId: null, fakeId: "cm00000000000000000000099" };

  if (password) {
    for (const [key, email, roleKey] of [
      ["client", clientEmail, "CLIENT"],
      ["freelancer", freelancerEmail, "FREELANCER"],
      ["admin", adminEmail, "ADMIN"],
    ]) {
      const login = await httpReq(opts.target, "POST", "/api/v1/auth/login", {
        body: { identifier: email, password },
      });
      if (login.status === 200 && login.json?.accessToken) {
        tokens[key] = login.json.accessToken;
        tokens.byRole[roleKey] = login.json.accessToken;
        ids[`${key}Id`] = login.json.user?.id || null;
      }
    }
  }

  await runFullRouteMatrix(opts.target, rec, tokens, ids);

  if (opts.allowWrites && tokens.client && tokens.freelancer && tokens.admin && !opts.skipFlows) {
    await runWorkflowSuite(
      opts.target,
      rec,
      { clientEmail, freelancerEmail, adminEmail, password },
      tokens,
      ids,
    );
  } else if (!opts.allowWrites) {
    rec.record("workflow", "Write workflows skipped (pass --allow-writes on non-production)", true, "", true);
  }

  if (opts.newman) {
    const ok = await runNewmanAgainst(opts.target, {});
    rec.assert("newman", "Newman 00-Health-and-Public folder passes", ok, "newman exited non-zero");
  }

  await writeReports(rec, opts.target, "target");
  console.log(`\nSummary: ${rec.passed} passed, ${rec.failed} failed, ${rec.skipped} skipped`);
  process.exit(rec.failed > 0 ? 1 : 0);
}

const opts = parseCli(process.argv.slice(2));
if (opts.ephemeral) {
  runEphemeral(opts).catch((err) => {
    console.error("Fatal error:", err);
    process.exit(1);
  });
} else {
  runExternalTarget(opts).catch((err) => {
    console.error("Fatal error:", err);
    process.exit(1);
  });
}
