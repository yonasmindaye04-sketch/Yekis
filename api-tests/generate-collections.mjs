#!/usr/bin/env node
/**
 * Generates the Bruno (.bru) collection and Postman v2.1 JSON collection +
 * environments from the canonical `api-tests/route-catalog.mjs`.
 *
 * Usage:
 *   node api-tests/generate-collections.mjs
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { FOLDERS, ROUTE_CATALOG } from "./route-catalog.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const BRUNO_DIR = path.join(HERE, "bruno");
const POSTMAN_DIR = path.join(HERE, "postman");

const DEFAULT_ENV_VARS = [
  { key: "baseUrl", value: "http://127.0.0.1:4000", enabled: true, secret: false },
  { key: "clientEmail", value: "client@yekis.et", enabled: true, secret: false },
  { key: "freelancerEmail", value: "freelancer@yekis.et", enabled: true, secret: false },
  { key: "adminEmail", value: "admin@yekis.et", enabled: true, secret: false },
  { key: "demoPassword", value: "", enabled: true, secret: true },
  { key: "registerEmail", value: "new-member@example.com", enabled: true, secret: false },
  { key: "registerPhone", value: "+251911009988", enabled: true, secret: false },
  { key: "emailOtpCode", value: "000000", enabled: true, secret: false },
  { key: "phoneOtpCode", value: "000000", enabled: true, secret: false },
  { key: "withdrawalOtpCode", value: "000000", enabled: true, secret: false },
  { key: "resetToken", value: "replace-with-reset-token", enabled: true, secret: false },
  { key: "clientToken", value: "", enabled: true, secret: true },
  { key: "freelancerToken", value: "", enabled: true, secret: true },
  { key: "adminToken", value: "", enabled: true, secret: true },
  { key: "refreshToken", value: "", enabled: true, secret: true },
  { key: "guestToken", value: "", enabled: true, secret: true },
  { key: "clientId", value: "cm00000000000000000000001", enabled: true, secret: false },
  { key: "freelancerId", value: "cm00000000000000000000002", enabled: true, secret: false },
  { key: "adminId", value: "cm00000000000000000000003", enabled: true, secret: false },
  { key: "targetUserId", value: "cm00000000000000000000004", enabled: true, secret: false },
  { key: "targetStaffId", value: "cm00000000000000000000005", enabled: true, secret: false },
  { key: "avatarId", value: "sample-avatar-id", enabled: true, secret: false },
  { key: "portfolioId", value: "cm00000000000000000000006", enabled: true, secret: false },
  { key: "reviewId", value: "cm00000000000000000000007", enabled: true, secret: false },
  { key: "reminderId", value: "cm00000000000000000000008", enabled: true, secret: false },
  { key: "kycDocumentId", value: "cm00000000000000000000009", enabled: true, secret: false },
  { key: "jobId", value: "cm0000000000000000000000a", enabled: true, secret: false },
  { key: "proposalId", value: "cm0000000000000000000000b", enabled: true, secret: false },
  { key: "contractId", value: "cm0000000000000000000000c", enabled: true, secret: false },
  { key: "milestoneId", value: "cm0000000000000000000000d", enabled: true, secret: false },
  { key: "topUpId", value: "cm0000000000000000000000e", enabled: true, secret: false },
  { key: "gigId", value: "cm0000000000000000000000f", enabled: true, secret: false },
  { key: "gigPackageId", value: "cm00000000000000000000010", enabled: true, secret: false },
  { key: "gigOrderId", value: "cm00000000000000000000011", enabled: true, secret: false },
  { key: "gigDisputeId", value: "cm00000000000000000000012", enabled: true, secret: false },
  { key: "disputeId", value: "cm00000000000000000000013", enabled: true, secret: false },
  { key: "conversationId", value: "cm00000000000000000000014", enabled: true, secret: false },
  { key: "guestConversationId", value: "cm00000000000000000000015", enabled: true, secret: false },
  { key: "chatAttachmentKey", value: "sample-attachment-key", enabled: true, secret: false },
  { key: "notificationId", value: "cm00000000000000000000016", enabled: true, secret: false },
  { key: "payoutId", value: "cm00000000000000000000017", enabled: true, secret: false },
  { key: "profileReportId", value: "cm00000000000000000000018", enabled: true, secret: false },
  { key: "withholdingReportId", value: "cm00000000000000000000019", enabled: true, secret: false },
  { key: "tmsFlagId", value: "cm0000000000000000000001a", enabled: true, secret: false },
  { key: "broadcastId", value: "cm0000000000000000000001b", enabled: true, secret: false },
  { key: "broadcastDuplicateId", value: "cm0000000000000000000001c", enabled: true, secret: false },
  { key: "studioRevisionId", value: "cm0000000000000000000001d", enabled: true, secret: false },
  { key: "studioMediaId", value: "cm0000000000000000000001e", enabled: true, secret: false },
  { key: "webLoginSid", value: "wl_sample0000000000000000", enabled: true, secret: false },
  { key: "telegramLinkSid", value: "tg_link_sample000000000000", enabled: true, secret: false },
  { key: "telegramWebhookUrl", value: "https://staging.yekis.et/api/v1/telegram/webhook", enabled: true, secret: false },
  { key: "telegramWebhookSecret", value: "", enabled: true, secret: true },
  { key: "cbeWebhookSignature", value: "", enabled: true, secret: true },
];

// Additional login helpers so running the collection logs in all three test roles
// (Client, Freelancer, Admin) without adding routes outside the 232 baseline.
const EXTRA_WORKFLOW_ITEMS = [
  {
    folder: "01-Auth-and-Verification",
    method: "POST",
    path: "/api/v1/auth/login",
    name: "Login (Freelancer)",
    auth: "public",
    permission: null,
    freshAuthSec: null,
    kycTier: null,
    tokenVar: null,
    query: null,
    pathParams: null,
    headers: null,
    bodyType: "json",
    body: {
      identifier: "{{freelancerEmail}}",
      password: "{{demoPassword}}",
    },
    form: null,
    expectedStatuses: [200],
    description: "Helper request: authenticates as freelancer and saves freelancerToken.",
    postScript: `
if (res.status === 200 && res.body?.accessToken) {
  setVar("freelancerToken", res.body.accessToken);
  if (res.body.user?.id) setVar("freelancerId", res.body.user.id);
}`,
    insertAfterName: "Login (Client)",
  },
  {
    folder: "01-Auth-and-Verification",
    method: "POST",
    path: "/api/v1/auth/login",
    name: "Login (Admin)",
    auth: "public",
    permission: null,
    freshAuthSec: null,
    kycTier: null,
    tokenVar: null,
    query: null,
    pathParams: null,
    headers: null,
    bodyType: "json",
    body: {
      identifier: "{{adminEmail}}",
      password: "{{demoPassword}}",
    },
    form: null,
    expectedStatuses: [200],
    description: "Helper request: authenticates as staff ADMIN and saves adminToken.",
    postScript: `
if (res.status === 200 && res.body?.accessToken) {
  setVar("adminToken", res.body.accessToken);
  if (res.body.user?.id) setVar("adminId", res.body.user.id);
}`,
    insertAfterName: "Login (Freelancer)",
  },
];

function buildAllItems() {
  const items = [...ROUTE_CATALOG];
  for (const extra of EXTRA_WORKFLOW_ITEMS) {
    const idx = items.findIndex((x) => x.name === extra.insertAfterName);
    if (idx >= 0) {
      items.splice(idx + 1, 0, extra);
    } else {
      items.push(extra);
    }
  }
  return items;
}

function slugifyFileName(name) {
  return name
    .replace(/[^a-zA-Z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

function normalizeUrlPath(expressPath) {
  // Express wildcard param `:key(*)` -> `:key` for Bruno/Postman path vars.
  return expressPath.replace(/:([A-Za-z0-9_]+)\(\*\)/g, ":$1");
}

function indent(text, spaces = 2) {
  const pad = " ".repeat(spaces);
  return text
    .split("\n")
    .map((line) => (line.length ? `${pad}${line}` : line))
    .join("\n");
}

function buildDocsBlock(item) {
  const lines = [
    `Route: \`${item.method} ${item.path}\``,
    `Auth: \`${item.auth}\``,
  ];
  if (item.permission) lines.push(`Permission: \`${item.permission}\``);
  if (item.freshAuthSec) lines.push(`Step-up auth: \`requireFreshAuth(${item.freshAuthSec})\``);
  if (item.kycTier) lines.push(`KYC gate: \`${item.kycTier}\``);
  if (item.description) lines.push("", item.description);
  return lines.join("\n");
}

function renderBrunoEnv(name, baseUrl) {
  const varsLines = [];
  const secretKeys = [];
  for (const v of DEFAULT_ENV_VARS) {
    const val = v.key === "baseUrl" ? baseUrl : v.value;
    if (v.secret) {
      secretKeys.push(v.key);
    } else {
      varsLines.push(`  ${v.key}: ${val}`);
    }
  }
  return [
    `vars {`,
    ...varsLines,
    `}`,
    `vars:secret [`,
    ...secretKeys.map((k) => `  ${k}`),
    `]`,
    "",
  ].join("\n");
}

function renderBrunoFile(item, seq) {
  const methodLower = item.method.toLowerCase();
  const normPath = normalizeUrlPath(item.path);
  const querySuffix = item.query
    ? `?${Object.entries(item.query)
        .map(([k, v]) => `${k}=${v}`)
        .join("&")}`
    : "";
  const fullUrl = `{{baseUrl}}${normPath}${querySuffix}`;

  const authMode = item.tokenVar ? "bearer" : "none";
  const bodyMode =
    item.bodyType === "json"
      ? "json"
      : item.bodyType === "multipart"
        ? "multipartForm"
        : "none";

  const sections = [];
  sections.push(
    [
      `meta {`,
      `  name: ${item.name}`,
      `  type: http`,
      `  seq: ${seq}`,
      `}`,
      ``,
      `${methodLower} {`,
      `  url: ${fullUrl}`,
      `  body: ${bodyMode}`,
      `  auth: ${authMode}`,
      `}`,
    ].join("\n"),
  );

  if (item.query) {
    const qLines = Object.entries(item.query).map(([k, v]) => `  ${k}: ${v}`);
    sections.push([`params:query {`, ...qLines, `}`].join("\n"));
  }

  if (item.pathParams) {
    const pLines = Object.entries(item.pathParams).map(([k, v]) => `  ${k}: ${v}`);
    sections.push([`params:path {`, ...pLines, `}`].join("\n"));
  }

  if (item.headers) {
    const hLines = Object.entries(item.headers).map(([k, v]) => `  ${k}: ${v}`);
    sections.push([`headers {`, ...hLines, `}`].join("\n"));
  }

  if (item.tokenVar) {
    sections.push([`auth:bearer {`, `  token: {{${item.tokenVar}}}`, `}`].join("\n"));
  }

  if (item.bodyType === "json" && item.body) {
    sections.push(
      [`body:json {`, indent(JSON.stringify(item.body, null, 2), 2), `}`].join("\n"),
    );
  } else if (item.bodyType === "multipart" && item.form) {
    const fLines = Object.entries(item.form).map(([k, v]) => `  ${k}: ${v}`);
    sections.push([`body:multipart-form {`, ...fLines, `}`].join("\n"));
  }

  if (item.postScript) {
    const brunoScript = item.postScript
      .trim()
      .replace(/\bsetVar\(/g, "bru.setEnvVar(")
      .replace(/\bres\.status\b/g, "res.getStatus()")
      .replace(/\bres\.body\b/g, "res.getBody()");
    sections.push([`script:post-response {`, indent(brunoScript, 2), `}`].join("\n"));
  }

  const expectedList = JSON.stringify(item.expectedStatuses);
  const testLines = [
    `test("status is within expected contract", function () {`,
    `  expect(${expectedList}).to.include(res.getStatus());`,
    `});`,
  ];
  if (item.path.startsWith("/api/")) {
    testLines.push(
      ``,
      `test("API response disables shared caching", function () {`,
      `  const cc = (res.getHeader("cache-control") || "").toLowerCase();`,
      `  expect(cc).to.include("no-store");`,
      `});`,
    );
  }
  sections.push([`tests {`, indent(testLines.join("\n"), 2), `}`].join("\n"));

  sections.push([`docs {`, indent(buildDocsBlock(item), 2), `}`].join("\n"));

  return `${sections.join("\n\n")}\n`;
}

function buildPostmanUrl(item) {
  const normPath = normalizeUrlPath(item.path);
  const segments = normPath.replace(/^\/+/, "").split("/").filter(Boolean);
  const query = item.query
    ? Object.entries(item.query).map(([key, value]) => ({ key, value: String(value) }))
    : [];
  const variable = item.pathParams
    ? Object.entries(item.pathParams).map(([key, value]) => ({
        key,
        value: String(value),
      }))
    : [];

  const queryStr = query.length
    ? `?${query.map((q) => `${q.key}=${q.value}`).join("&")}`
    : "";

  return {
    raw: `{{baseUrl}}${normPath}${queryStr}`,
    host: ["{{baseUrl}}"],
    path: segments,
    ...(query.length ? { query } : {}),
    ...(variable.length ? { variable } : {}),
  };
}

function buildPostmanItem(item) {
  const headers = [];
  if (item.bodyType === "json") {
    headers.push({ key: "Content-Type", value: "application/json" });
  }
  if (item.headers) {
    for (const [k, v] of Object.entries(item.headers)) {
      headers.push({ key: k, value: String(v) });
    }
  }

  const request = {
    method: item.method,
    header: headers,
    url: buildPostmanUrl(item),
    description: buildDocsBlock(item),
  };

  if (item.tokenVar) {
    request.auth = {
      type: "bearer",
      bearer: [{ key: "token", value: `{{${item.tokenVar}}}`, type: "string" }],
    };
  } else {
    request.auth = { type: "noauth" };
  }

  if (item.bodyType === "json" && item.body) {
    request.body = {
      mode: "raw",
      raw: JSON.stringify(item.body, null, 2),
      options: { raw: { language: "json" } },
    };
  } else if (item.bodyType === "multipart" && item.form) {
    request.body = {
      mode: "formdata",
      formdata: Object.entries(item.form).map(([key, val]) => {
        const str = String(val);
        if (str.startsWith("@")) {
          return { key, type: "file", src: str.slice(1) };
        }
        return { key, type: "text", value: str };
      }),
    };
  }

  const testScriptLines = [
    `pm.test("Status is within expected contract", function () {`,
    `  pm.expect(${JSON.stringify(item.expectedStatuses)}).to.include(pm.response.code);`,
    `});`,
  ];

  if (item.path.startsWith("/api/")) {
    testScriptLines.push(
      `pm.test("API response sets Cache-Control: no-store", function () {`,
      `  const cc = (pm.response.headers.get("Cache-Control") || "").toLowerCase();`,
      `  pm.expect(cc).to.include("no-store");`,
      `});`,
    );
  }

  if (item.postScript) {
    const pmScript = item.postScript
      .trim()
      .replace(/\bsetVar\(/g, "pm.environment.set(")
      .replace(/\bres\.status\b/g, "pm.response.code")
      .replace(/\bres\.body\b/g, "parsedBody");
    testScriptLines.push(
      `let parsedBody = null;`,
      `try { parsedBody = pm.response.json(); } catch (_) {}`,
      `if (parsedBody) {`,
      indent(pmScript, 2),
      `}`,
    );
  }

  return {
    name: item.name,
    request,
    event: [
      {
        listen: "test",
        script: {
          type: "text/javascript",
          exec: testScriptLines,
        },
      },
    ],
    response: [],
  };
}

function renderPostmanEnvironment(name, baseUrl) {
  return {
    id: `yekis-env-${name.toLowerCase()}`,
    name: `Yekis - ${name}`,
    values: DEFAULT_ENV_VARS.map((v) => ({
      key: v.key,
      value: v.key === "baseUrl" ? baseUrl : v.value,
      type: v.secret ? "secret" : "default",
      enabled: v.enabled,
    })),
    _postman_variable_scope: "environment",
  };
}

function cleanDir(dirPath) {
  if (fs.existsSync(dirPath)) {
    fs.rmSync(dirPath, { recursive: true, force: true });
  }
  fs.mkdirSync(dirPath, { recursive: true });
}

function main() {
  const allItems = buildAllItems();

  // ── 1. Write Bruno collection ─────────────────────────────────────────────
  cleanDir(BRUNO_DIR);
  fs.writeFileSync(
    path.join(BRUNO_DIR, "bruno.json"),
    `${JSON.stringify(
      {
        version: "1",
        name: "Yekis API & Route Suite",
        type: "collection",
        ignore: ["node_modules", ".git"],
      },
      null,
      2,
    )}\n`,
    "utf8",
  );

  fs.writeFileSync(
    path.join(BRUNO_DIR, "collection.bru"),
    [
      `headers {`,
      `  Accept: application/json`,
      `}`,
      ``,
      `docs {`,
      `  # Yekis API & Route Suite`,
      `  Generated from api-tests/route-catalog.mjs covering all ${ROUTE_CATALOG.length} backend routes.`,
      `  Select the Local or Staging environment, set demoPassword (matches SEED_DEMO_PASSWORD locally), and run requests or folders.`,
      `}`,
      ``,
    ].join("\n"),
    "utf8",
  );

  const brunoEnvDir = path.join(BRUNO_DIR, "environments");
  fs.mkdirSync(brunoEnvDir, { recursive: true });
  fs.writeFileSync(
    path.join(brunoEnvDir, "Local.bru"),
    renderBrunoEnv("Local", "http://127.0.0.1:4000"),
    "utf8",
  );
  fs.writeFileSync(
    path.join(brunoEnvDir, "Staging.bru"),
    renderBrunoEnv("Staging", "https://staging.yekis.et"),
    "utf8",
  );

  const postmanFolders = [];
  let folderSeq = 1;

  for (const folder of FOLDERS) {
    const folderDir = path.join(BRUNO_DIR, folder.id);
    fs.mkdirSync(folderDir, { recursive: true });
    fs.writeFileSync(
      path.join(folderDir, "folder.bru"),
      `meta {\n  name: ${folder.name}\n  seq: ${folderSeq++}\n}\n`,
      "utf8",
    );

    const folderItems = allItems.filter((i) => i.folder === folder.id);
    const usedNames = new Set();
    let reqSeq = 1;
    const pmFolderItems = [];

    for (const item of folderItems) {
      let baseSlug = slugifyFileName(item.name);
      if (usedNames.has(baseSlug)) {
        baseSlug = `${baseSlug}-${reqSeq}`;
      }
      usedNames.add(baseSlug);
      const filePath = path.join(folderDir, `${baseSlug}.bru`);
      fs.writeFileSync(filePath, renderBrunoFile(item, reqSeq), "utf8");
      reqSeq += 1;

      pmFolderItems.push(buildPostmanItem(item));
    }

    postmanFolders.push({
      name: folder.name,
      item: pmFolderItems,
    });
  }

  // ── 2. Write Postman v2.1 collection & environments ───────────────────────
  cleanDir(POSTMAN_DIR);
  const postmanCollection = {
    info: {
      _postman_id: "yekis-api-route-suite-v1",
      name: "Yekis API & Route Suite",
      description: `Complete API and route verification collection for Yekis (${ROUTE_CATALOG.length} canonical routes across ${FOLDERS.length} modules).`,
      schema: "https://schema.getpostman.com/json/collection/v2.1.0/collection.json",
    },
    item: postmanFolders,
  };

  fs.writeFileSync(
    path.join(POSTMAN_DIR, "Yekis.postman_collection.json"),
    `${JSON.stringify(postmanCollection, null, 2)}\n`,
    "utf8",
  );
  fs.writeFileSync(
    path.join(POSTMAN_DIR, "Yekis.Local.postman_environment.json"),
    `${JSON.stringify(renderPostmanEnvironment("Local", "http://127.0.0.1:4000"), null, 2)}\n`,
    "utf8",
  );
  fs.writeFileSync(
    path.join(POSTMAN_DIR, "Yekis.Staging.postman_environment.json"),
    `${JSON.stringify(renderPostmanEnvironment("Staging", "https://staging.yekis.et"), null, 2)}\n`,
    "utf8",
  );

  console.log(
    `Generated Bruno (${allItems.length} requests) and Postman v2.1 (${allItems.length} requests) covering ${ROUTE_CATALOG.length} canonical routes.`,
  );
}

main();
