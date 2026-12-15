#!/usr/bin/env node
/**
 * Verifies 100% parity between:
 *   1. `docs/hardening/route-baseline.json` (committed 232-route inventory)
 *   2. `api-tests/route-catalog.mjs`
 *   3. `api-tests/postman/Yekis.postman_collection.json`
 *   4. `api-tests/bruno/` (.bru files)
 *
 * Exits 1 if any baseline route is missing from any of the three artifacts,
 * or if the catalog contains a route that does not exist in the baseline.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { ROUTE_CATALOG } from "../api-tests/route-catalog.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "..");

const BASELINE_PATH = path.join(ROOT, "docs", "hardening", "route-baseline.json");
const POSTMAN_PATH = path.join(ROOT, "api-tests", "postman", "Yekis.postman_collection.json");
const BRUNO_DIR = path.join(ROOT, "api-tests", "bruno");

function normalizePostmanPath(urlObj) {
  const segs = Array.isArray(urlObj?.path) ? urlObj.path : [];
  let p = `/${segs.join("/")}`;
  // Restore `:key(*)` wildcard syntax for comparison with Express baseline
  if (p === "/api/v1/chat/attachments/:key") {
    p = "/api/v1/chat/attachments/:key(*)";
  }
  return p;
}

function collectPostmanRoutes(items, out = new Set()) {
  for (const entry of items || []) {
    if (Array.isArray(entry.item)) {
      collectPostmanRoutes(entry.item, out);
    } else if (entry.request) {
      const method = String(entry.request.method || "").toUpperCase();
      const p = normalizePostmanPath(entry.request.url);
      out.add(`${method} ${p}`);
    }
  }
  return out;
}

function walkBruFiles(dir, out = []) {
  for (const name of fs.readdirSync(dir)) {
    const full = path.join(dir, name);
    const stat = fs.statSync(full);
    if (stat.isDirectory()) {
      if (name === "environments") continue;
      walkBruFiles(full, out);
    } else if (name.endsWith(".bru") && name !== "folder.bru" && name !== "collection.bru") {
      out.push(full);
    }
  }
  return out;
}

function collectBrunoRoutes() {
  const files = walkBruFiles(BRUNO_DIR);
  const out = new Set();
  for (const f of files) {
    const content = fs.readFileSync(f, "utf8");
    const match = content.match(/^(get|post|put|patch|delete)\s*\{\s*\n\s*url:\s*\{\{baseUrl\}\}([^\s?]+)/m);
    if (!match) continue;
    const method = match[1].toUpperCase();
    let p = match[2];
    if (p === "/api/v1/chat/attachments/:key") {
      p = "/api/v1/chat/attachments/:key(*)";
    }
    out.add(`${method} ${p}`);
  }
  return out;
}

function diffSets(expected, actual) {
  const missing = [...expected].filter((x) => !actual.has(x)).sort();
  const extra = [...actual].filter((x) => !expected.has(x)).sort();
  return { missing, extra };
}

export function verifyApiCollectionParity() {
  const baseline = JSON.parse(fs.readFileSync(BASELINE_PATH, "utf8"));
  const expectedSet = new Set(baseline.routes);

  const catalogSet = new Set(ROUTE_CATALOG.map((r) => `${r.method} ${r.path}`));
  const postmanJson = JSON.parse(fs.readFileSync(POSTMAN_PATH, "utf8"));
  const postmanSet = collectPostmanRoutes(postmanJson.item);
  const brunoSet = collectBrunoRoutes();

  const results = [
    ["api-tests/route-catalog.mjs", catalogSet],
    ["Postman collection", postmanSet],
    ["Bruno collection", brunoSet],
  ].map(([label, set]) => ({
    label,
    actualCount: set.size,
    expectedCount: expectedSet.size,
    ...diffSets(expectedSet, set),
  }));

  return {
    ok: results.every((r) => r.missing.length === 0 && r.extra.length === 0),
    results,
  };
}

const isCli =
  process.argv[1] &&
  import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;

if (isCli) {
  const report = verifyApiCollectionParity();
  for (const r of report.results) {
    if (r.missing.length || r.extra.length) {
      console.error(`FAIL  ${r.label} drifted from route-baseline.json:`);
      if (r.missing.length) console.error(`  missing (${r.missing.length}): ${r.missing.slice(0, 10).join(", ")}`);
      if (r.extra.length) console.error(`  extra   (${r.extra.length}): ${r.extra.slice(0, 10).join(", ")}`);
    } else {
      console.log(`PASS  ${r.label}: ${r.actualCount}/${r.expectedCount} routes match baseline`);
    }
  }
  if (!report.ok) {
    console.error("\nRe-generate collections with: node api-tests/generate-collections.mjs");
    process.exit(1);
  }
}
