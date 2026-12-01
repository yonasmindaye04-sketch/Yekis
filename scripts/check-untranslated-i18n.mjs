#!/usr/bin/env node
/**
 * Lists every frontend translation key where `am`, `om`, or `ti` equals the
 * corresponding `en` text (excluding exact product/brand names).
 *
 * Usage:
 *   node scripts/check-untranslated-i18n.mjs
 */
import { readFileSync, readdirSync, statSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, "..");
const frontendSrc = join(repoRoot, "apps/frontend/src");

const frontendRequire = createRequire(
  join(repoRoot, "apps/frontend/package.json"),
);
const ts = frontendRequire("typescript");

const PRODUCT_NAMES = new Set([
  "Yekis",
  "Telebirr",
  "CBE Birr",
  "Safaricom M-Pesa",
  "M-Pesa",
  "Chapa",
  "Fayda",
]);

function walkTsFiles(dir) {
  const out = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) out.push(...walkTsFiles(full));
    else if (full.endsWith(".ts") || full.endsWith(".tsx")) out.push(full);
  }
  return out;
}

function getPropName(nameNode) {
  if (ts.isIdentifier(nameNode) || ts.isStringLiteral(nameNode) || ts.isNumericLiteral(nameNode)) {
    return nameNode.text;
  }
  return null;
}

function unwrapExpr(node) {
  let cur = node;
  while (
    cur &&
    (ts.isAsExpression(cur) ||
      ts.isSatisfiesExpression(cur) ||
      ts.isTypeAssertionExpression(cur) ||
      ts.isParenthesizedExpression(cur))
  ) {
    cur = cur.expression;
  }
  return cur;
}

function extractTextValue(node) {
  const expr = unwrapExpr(node);
  if (!expr) return null;
  if (ts.isStringLiteral(expr) || ts.isNoSubstitutionTemplateLiteral(expr)) {
    return expr.text;
  }
  return null;
}

function collectLeaves(node, prefix = "", out = new Map()) {
  const expr = unwrapExpr(node);
  if (!expr) return out;

  const text = extractTextValue(expr);
  if (text !== null) {
    out.set(prefix, text);
    return out;
  }

  if (ts.isObjectLiteralExpression(expr)) {
    for (const prop of expr.properties) {
      if (ts.isPropertyAssignment(prop)) {
        const key = getPropName(prop.name);
        if (!key) continue;
        const nextPrefix = prefix ? `${prefix}.${key}` : key;
        collectLeaves(prop.initializer, nextPrefix, out);
      }
    }
    return out;
  }

  if (ts.isArrayLiteralExpression(expr)) {
    expr.elements.forEach((el, idx) => {
      collectLeaves(el, `${prefix}[${idx}]`, out);
    });
    return out;
  }

  return out;
}

const TARGET_LANGS = ["am", "om", "ti"];
const matches = [];
const countsByLang = { am: 0, om: 0, ti: 0 };
let objectsChecked = 0;

for (const file of walkTsFiles(frontendSrc)) {
  const src = readFileSync(file, "utf8");
  const sf = ts.createSourceFile(file, src, ts.ScriptTarget.Latest, true);
  const rel = relative(repoRoot, file).replace(/\\/g, "/");

  function visit(node) {
    if (ts.isVariableDeclaration(node) && node.initializer) {
      const obj = unwrapExpr(node.initializer);
      if (obj && ts.isObjectLiteralExpression(obj)) {
        const propMap = new Map();
        for (const prop of obj.properties) {
          if (ts.isPropertyAssignment(prop)) {
            const name = getPropName(prop.name);
            if (name) propMap.set(name, prop.initializer);
          }
        }
        if (
          propMap.has("en") &&
          TARGET_LANGS.every((lang) => propMap.has(lang))
        ) {
          objectsChecked += 1;
          const dictName = ts.isIdentifier(node.name) ? node.name.text : "<object>";
          const enLeaves = collectLeaves(propMap.get("en"));
          for (const lang of TARGET_LANGS) {
            const langLeaves = collectLeaves(propMap.get(lang));
            for (const [key, enVal] of enLeaves.entries()) {
              const langVal = langLeaves.get(key);
              if (langVal === undefined) continue;
              const trimmed = enVal.trim();
              if (!trimmed || PRODUCT_NAMES.has(trimmed)) continue;
              if (langVal === enVal) {
                countsByLang[lang] += 1;
                matches.push({
                  file: rel,
                  dict: dictName,
                  lang,
                  key,
                  value: enVal,
                });
              }
            }
          }
        }
      }
    }
    ts.forEachChild(node, visit);
  }

  visit(sf);
}

console.log(`Checked ${objectsChecked} multi-locale dictionary object(s) across ${relative(repoRoot, frontendSrc).replace(/\\/g, "/")}`);
console.log(`Excluded product names: ${[...PRODUCT_NAMES].join(", ")}`);
console.log(
  `Matches equal to English: total=${matches.length} (am=${countsByLang.am}, om=${countsByLang.om}, ti=${countsByLang.ti})`,
);
console.log("");

for (const m of matches) {
  console.log(`  [${m.lang}] ${m.file} :: ${m.dict}.${m.key} => ${JSON.stringify(m.value)}`);
}
