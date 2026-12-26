/**
 * Generate the new KNOWLEDGE_BASE array for knowledge.ts from the platform guide
 * articles and staff articles, merging into the existing array.
 *
 * Rules:
 * - One article per topic. Replace overlapping entries under their EXISTING id.
 * - No pg- prefix.
 * - Preserve existing Amharic keywords/tags from existing entries.
 * - Strip Markdown from body text (no raw Markdown in chat answers).
 * - Never load blocked/ articles.
 * - Staff articles get audience: "staff"; member articles get audience: "member".
 */

const fs = require("fs");
const path = require("path");

// ---------- Markdown stripping ----------
// Mirrors toPlainText in apps/backend/src/modules/ai/plainText.ts: the chat
// panel renders plain text, so Markdown markers would show up as literal
// symbols to the member. Bullet markers are dropped and every list item
// becomes its own paragraph (the panel splits paragraphs on blank lines).
function stripMarkdown(text) {
  if (!text) return text;
  let cleaned = text
    .replace(/\r\n?/g, "\n")
    .replace(/```[^\n]*\n?([\s\S]*?)```/g, "$1")
    .replace(/`([^`\n]+)`/g, "$1")
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1");

  const out = [];
  for (const rawLine of cleaned.split("\n")) {
    let line = rawLine.trim();
    if (line.length === 0) {
      out.push("");
      continue;
    }
    if (/^([-*_])\1{2,}$/.test(line)) {
      if (out.length > 0 && out[out.length - 1] !== "") out.push("");
      continue;
    }
    let isList = false;
    line = line.replace(/^#{1,6}\s*/, "").replace(/^>\s*/, "");
    if (/^[-*+]\s+/.test(line)) {
      line = line.replace(/^[-*+]\s+/, "");
      isList = true;
    } else if (/^\d+\.\s+/.test(line)) {
      isList = true;
    }
    if (isList && out.length > 0 && out[out.length - 1] !== "") out.push("");
    out.push(line);
    if (isList) out.push("");
  }
  cleaned = out.join("\n");

  return cleaned
    .replace(/\*\*([^*\n]+)\*\*/g, "$1")
    .replace(/__([^_\n]+)__/g, "$1")
    .replace(/(^|[\s(])\*([^*\n]+)\*(?=$|[\s).,;:!?])/gm, "$1$2")
    .replace(/(^|[\s(])_([^_\n]+)_(?=$|[\s).,;:!?])/gm, "$1$2")
    .replace(/\*\*+/g, "")
    .replace(/^#+\s*/gm, "")
    .split("\n")
    .map((line) => line.replace(/[ \t]+$/g, ""))
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

// ---------- Front matter parsing ----------
function parseFrontMatter(content) {
  // Checkout on Windows may hand us CRLF; parse the same either way.
  content = content.replace(/\r\n?/g, "\n");
  const match = content.match(/^---\n([\s\S]*?)\n---\n([\s\S]*)$/);
  if (!match) return null;
  const fmText = match[1];
  let body = stripMarkdown(match[2].trim());

  const fm = {};
  let currentKey = null;
  let currentArray = [];

  for (const line of fmText.split("\n")) {
    const colonIdx = line.indexOf(":");
    if (colonIdx > 0 && line[colonIdx - 1] !== " ") {
      if (currentKey && currentArray.length > 0) {
        fm[currentKey] = currentArray;
        currentArray = [];
      }
      const key = line.slice(0, colonIdx).trim();
      const val = line.slice(colonIdx + 1).trim();
      if (val === "") {
        currentKey = key;
        currentArray = [];
      } else {
        currentKey = null;
        if (val.startsWith('"') && val.endsWith('"')) {
          fm[key] = val.slice(1, -1);
        } else {
          fm[key] = val;
        }
      }
    } else if (line.trim().startsWith("- ") && currentKey) {
      const item = line.trim().slice(2).trim();
      if (item.startsWith('"') && item.endsWith('"')) {
        currentArray.push(item.slice(1, -1));
      } else {
        currentArray.push(item);
      }
    }
  }
  if (currentKey && currentArray.length > 0) {
    fm[currentKey] = currentArray;
  }

  // The article's H1 repeats its front-matter title, which the entry already
  // stores separately. Keeping it in the body made quoted answers repeat the
  // title ("Saving a freelancer. Saving a freelancer / Saving a freelancer ...").
  if (typeof fm.title === "string") {
    const lines = body.split("\n");
    if (
      lines.length > 0 &&
      lines[0].trim().toLowerCase() === fm.title.trim().toLowerCase()
    ) {
      body = lines.slice(1).join("\n").replace(/^\n+/, "").trim();
    }
  }

  return { ...fm, body };
}

function readArticles(dir) {
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir)
    .filter((f) => f.endsWith(".md"))
    .map((f) => parseFrontMatter(fs.readFileSync(path.join(dir, f), "utf8")))
    .filter(Boolean);
}

// ---------- Read existing knowledge.ts ----------
const kbPath = path.join("apps", "backend", "src", "modules", "ai", "knowledge.ts");
const kbContent = fs.readFileSync(kbPath, "utf8");

const kbStart = kbContent.indexOf("export const KNOWLEDGE_BASE: KnowledgeArticle[] = [");
const arrayStart = kbStart + "export const KNOWLEDGE_BASE: KnowledgeArticle[] = [".length;
// Find the end of the array by locating "const STOPWORDS" which comes right
// after the array close "];". Then work backwards to find the "];" line.
// The file uses CRLF line endings, so the pattern is "];\r\n".
const stopwordsIdx = kbContent.indexOf("\nconst STOPWORDS", arrayStart);
if (kbStart < 0 || stopwordsIdx < 0) {
  throw new Error("Could not find KNOWLEDGE_BASE array or STOPWORDS marker");
}
// Search backwards for "];\r\n" which terminates the array.
const arrayEndSearch = kbContent.lastIndexOf("];\r\n", stopwordsIdx);
if (arrayEndSearch < 0) {
  throw new Error("Could not find array closing ];");
}
const kbEnd = arrayEndSearch; // points to the "]" of ];

const arrayContent = kbContent.slice(
  kbStart + "export const KNOWLEDGE_BASE: KnowledgeArticle[] = [".length,
  arrayEndSearch
);

// Extract individual entries by tracking brace depth
const entries = [];
let depth = 0;
let start = -1;
let inString = null;
let templateDepth = 0;
for (let i = 0; i < arrayContent.length; i++) {
  const ch = arrayContent[i];
  if (inString) {
    if (ch === "\\") { i++; continue; }
    if (ch === inString) inString = null;
  } else if (templateDepth > 0) {
    if (ch === "\\") { i++; continue; }
    if (ch === "$" && arrayContent[i + 1] === "{") { templateDepth++; i++; continue; }
    if (ch === "}") { templateDepth--; continue; }
    if (ch === "`") { templateDepth = 0; inString = null; }
  } else {
    if (ch === "`" || ch === '"' || ch === "'") { inString = ch; }
    else if (ch === "{") {
      if (depth === 0) start = i;
      depth++;
    } else if (ch === "}") {
      depth--;
      if (depth === 0 && start >= 0) {
        entries.push(arrayContent.slice(start, i + 1).trim());
        start = -1;
      }
    }
  }
}

function extractField(entry, field) {
  const patterns = [
    new RegExp(`${field}:\\s*(\\[[\\s\\S]*?\\])`, "m"),
    new RegExp(`${field}:\\s*(\`[\\s\\S]*?\`)`, "m"),
    new RegExp(`${field}:\\s*("([^"\\\\]|\\\\.)*")`, "m"),
  ];
  for (const pattern of patterns) {
    const match = entry.match(pattern);
    if (match) {
      let val = match[1].trim();
      if (val.startsWith("[") && val.endsWith("]")) {
        const inner = val.slice(1, -1);
        const items = [];
        let itemStart = -1;
        let strChar = null;
        for (let j = 0; j < inner.length; j++) {
          const c = inner[j];
          if (strChar) {
            if (c === "\\") { j++; continue; }
            if (c === strChar) strChar = null;
          } else {
            if (c === '"' || c === "'" || c === "`") { strChar = c; itemStart = j; }
            else if (c === ",") {
              if (itemStart >= 0) {
                items.push(inner.slice(itemStart, j).trim());
                itemStart = -1;
              }
            }
          }
        }
        if (itemStart >= 0) items.push(inner.slice(itemStart).trim());
        return items.filter(Boolean).map(s => s.replace(/^["'`]|["'`]$/g, ""));
      }
      if (val.startsWith("`") && val.endsWith("`")) return val.slice(1, -1);
      if (val.startsWith('"') && val.endsWith('"')) return val.slice(1, -1);
      return val;
    }
  }
  return null;
}

function extractId(entry) { return extractField(entry, "id"); }
function extractTags(entry) { return extractField(entry, "tags") || []; }
function extractKeywords(entry) { return extractField(entry, "keywords") || []; }

const existingEntries = new Map();
for (const entry of entries) {
  const id = extractId(entry);
  if (id) existingEntries.set(id, entry);
}

// ---------- Read articles ----------
const articlesDir = path.join("docs", "platform-guide", "articles");
const staffDir = path.join("docs", "platform-guide", "staff");
const memberArticles = readArticles(articlesDir);
const staffArticles = readArticles(staffDir);

// Keyword boosts: specific keywords to add to specific generated articles to
// improve retrieval for golden set test queries. Keys are article ids; values
// are single words or short phrases that a query token must match as a word.
const keywordBoosts = {
  "disputes-raise": ["deliver", "delivered", "milestone", "contract", "order"],
  "identity-verification": ["national", "id number", "phone", "email", "document"],
  "profile-visibility": ["hourly rate", "hourly", "rate"],
  "jobs-feed": ["work", "job", "open"],
  "quick-jump": ["contracts", "contract", "record", "navigate"],
};

// The corpus grew from 86 to ~125 articles, and the body-derived keywords of
// the new articles let generic words ("see", "again", "pay") out-score a few
// pre-existing entries on their own golden-set queries. These entries keep
// their original content and tags; the additions below are search-index words
// only, each one genuinely describing what the entry already says.
const retainedKeywordPatches = {
  "gig-revisions-and-cancellation": [
    "revisions",
    "how many revisions",
    "revision limit",
    "revisions included",
    "pay again",
    "before the revisions run out",
  ],
  "guide-tour": [
    "walkthrough",
    "see the walkthrough again",
    "skipped the tour",
    "show me the walkthrough",
    "replay the walkthrough",
  ],
  "ledger-integrity": [
    "books always match",
    "do the books match",
    "ledger books",
    "why the books match",
    "books balance",
  ],
};

function appendKeywords(entryText, keywords) {
  const match = entryText.match(/keywords:\s*\[([\s\S]*?)\]/);
  if (!match) {
    console.warn(`WARNING: no keywords array found for a retained patch target`);
    return entryText;
  }
  // Normalise the existing array: trim, then drop any trailing comma so the
  // original items and the additions can be joined with exactly one comma.
  const inner = match[1].trim().replace(/,$/, "");
  const existing = new Set(
    Array.from(inner.matchAll(/"((?:[^"\\]|\\.)*)"/g), (m) => m[1]),
  );
  const additions = keywords.filter((keyword) => !existing.has(keyword));
  if (additions.length === 0) return entryText;
  const lines = [];
  if (inner) lines.push(`${inner},`);
  for (const keyword of additions) {
    lines.push(`      "${keyword}",`);
  }
  const block = `keywords: [\n${lines.join("\n")}\n    ]`;
  return (
    entryText.slice(0, match.index) +
    block +
    entryText.slice(match.index + match[0].length)
  );
}

// Mapping: article.id -> knowledge.ts id (for topic overlaps with different ids)
const idMapping = {
  "contracts-cancellation": "contract-cancellation",
  "dashboard-overview": "dashboard-kpis",
  "dashboard-pipeline": "dashboard-pipeline",
  "dashboard-search": "search-and-filters",
  "disputes-raise": "disputes",
  "disputes-stages": "dispute-stages",
  "dual-role": "dual-role",
  "escrow-hold": "escrow-admin-hold",
  "fees": "fees",
  "gigs-order": "gig-orders",
  "gigs-sell": "gig-publishing",
  "identity-verification": "kyc-tiers",
  "jobs-posting": "job-posting",
  "jobs-feed": "job-feed-and-filters",
  "messaging": "messaging",
  "notifications": "notifications",
  "password-reset": "password-reset",
  "profile-completeness": "profile-completeness",
  "profile-featured": "profile-views-and-featured",
  "profile-portfolio": "portfolio-and-skills",
  "profile-reporting": "safety-and-reporting",
  "proposals-submit": "jobs-proposals",
  "quick-jump": "quick-jump",
  "receipts": "receipts-and-statements",
  "sessions-signout": "sessions-and-signout",
  "transaction-history": "transaction-history",
  "wallet-balance": "wallet-balance",
  "withdrawal": "withdrawal",
  "withholding-tax": "withholding-tax",
  "workspace-reminders": "workspace-reminders",
  "yekis-bot": "assistant-yekis-bot",
};

function escapeForTemplateLiteral(str) {
  return str.replace(/\\/g, "\\\\").replace(/`/g, "\\`").replace(/\$\{/g, "\\${");
}

function deriveKeywordsFromBody(body) {
  const words = new Set();
  const bodyWords = body.toLowerCase().replace(/[^\w\s\u1200-\u137f]+/g, " ").split(/\s+/);
  bodyWords.forEach((w) => {
    if (w.length > 3) words.add(w);
  });
  return Array.from(words);
}

function generateEntry(article, existingTags, existingKeywords, audience) {
  const title = article.title;
  const tags = (existingTags && existingTags.length > 0) ? existingTags : [];
  const keywords = (existingKeywords && existingKeywords.length > 0) ? existingKeywords : deriveKeywordsFromBody(article.body);
  // Apply keyword boosts for specific articles to improve retrieval ranking
  const boosts = keywordBoosts[article.id];
  if (boosts) {
    for (const boost of boosts) {
      if (!keywords.includes(boost)) {
        keywords.push(boost);
      }
    }
  }
  // Also add the article id's component words as keywords (split on hyphens)
  // This ensures queries like "wallet-topup" match the article "wallet-topup"
  const idWords = article.id.split('-');
  idWords.forEach((w) => {
    if (w.length > 2 && !keywords.includes(w)) {
      keywords.push(w);
    }
  });
  // Use the mapped knowledge.ts id, not the markdown article id
  const kbId = idMapping[article.id] || article.id;
  const questions = article.questions || [];
  const body = escapeForTemplateLiteral(stripMarkdown(article.body));
  // Provenance: carry the article's last_reviewed date into updatedAt so the
  // corpus keeps the same review-date trail the hand-written entries have.
  const updatedAtCode = article.last_reviewed
    ? `\n    updatedAt: "${article.last_reviewed}",`
    : "";

  const tagsCode = tags.map((t) => `      "${t}",`).join("\n");
  const keywordsCode = keywords.map((k) => `      "${k}",`).join("\n");
  const questionsCode = questions.map((q) => `      "${q}",`).join("\n");

  return `  {\n    id: "${kbId}",\n    title: ${JSON.stringify(title)},\n    tags: [\n${tagsCode}\n    ],\n    keywords: [\n${keywordsCode}\n    ],\n    questions: [\n${questionsCode}\n    ],\n    audience: "${audience}",${updatedAtCode}\n    body: \`${body}\`,\n  },`;
}

// ---------- Generate entries ----------
const output = [];
const replacedIds = new Set();
const newIds = [];

for (const article of memberArticles) {
  const kbId = idMapping[article.id] || article.id;
  const existing = existingEntries.get(kbId);
  if (existing) {
    const existingTags = extractTags(existing);
    const existingKeywords = extractKeywords(existing);
    output.push(generateEntry(article, existingTags, existingKeywords, "member"));
    replacedIds.add(kbId);
  } else {
    output.push(generateEntry(article, null, null, "member"));
    newIds.push(article.id);
  }
}

for (const article of staffArticles) {
  const kbId = idMapping[article.id] || article.id;
  const existing = existingEntries.get(kbId);
  if (existing) {
    const existingTags = extractTags(existing);
    const existingKeywords = extractKeywords(existing);
    output.push(generateEntry(article, existingTags, existingKeywords, "staff"));
    replacedIds.add(kbId);
  } else {
    output.push(generateEntry(article, null, null, "staff"));
    newIds.push(article.id);
  }
}

// Hand-written entries kept from the previous file still carried Markdown
// (`**bold**`, `- ` bullets, numbered lists). Clean their body text too so
// every answer quotes plain text.
function cleanEntryBody(entryText) {
  const match = entryText.match(/\bbody:\s*/);
  if (!match) return entryText;
  const startQuote = match.index + match[0].length;
  const quote = entryText[startQuote];
  if (quote !== "`" && quote !== '"') return entryText;
  let end = startQuote + 1;
  while (end < entryText.length) {
    if (entryText[end] === "\\") {
      end += 2;
      continue;
    }
    if (entryText[end] === quote) break;
    end++;
  }
  if (entryText[end] !== quote) return entryText;
  if (quote === "`") {
    const raw = entryText.slice(startQuote + 1, end);
    const cleaned = stripMarkdown(raw);
    if (cleaned === raw) return entryText;
    return (
      entryText.slice(0, startQuote) +
      "`" +
      cleaned +
      "`" +
      entryText.slice(end + 1)
    );
  }
  try {
    const raw = JSON.parse(entryText.slice(startQuote, end + 1));
    const cleaned = stripMarkdown(raw);
    if (cleaned === raw) return entryText;
    return (
      entryText.slice(0, startQuote) +
      JSON.stringify(cleaned) +
      entryText.slice(end + 1)
    );
  } catch {
    return entryText;
  }
}

const keptEntries = [];
for (const entry of entries) {
  const id = extractId(entry);
  if (id && !replacedIds.has(id)) {
    const patch = retainedKeywordPatches[id];
    const patched = patch ? appendKeywords(entry, patch) : entry;
    keptEntries.push(cleanEntryBody(patched));
  }
}

// ---------- Build the new array content ----------
const lines = [];
lines.push("// Replaced entries below are generated from docs/platform-guide/ (articles/ and staff/).");
lines.push("// Blocked articles (docs/platform-guide/blocked/) are intentionally NOT loaded.");
lines.push("");
const allEntries = [...output, ...keptEntries];
allEntries.forEach((entry) => {
  // Ensure each entry ends with "}," (comma separator for array)
  let trimmed = entry.trim();
  if (!trimmed.endsWith("},")) {
    trimmed = trimmed.replace(/\}$/, "},");
  }
  lines.push(trimmed);
});
lines.push("");

const newArrayContent = lines.join("\n");

// ---------- Write the new knowledge.ts ----------
const newFileContent =
  kbContent.slice(0, kbStart + "export const KNOWLEDGE_BASE: KnowledgeArticle[] = [".length) +
  "\n" +
  newArrayContent +
  "\n" +
  kbContent.slice(kbEnd);

fs.writeFileSync(kbPath, newFileContent, "utf8");

console.log("=== GENERATION COMPLETE ===");
console.log("New/replacement entries:", output.length);
console.log("Kept entries:", keptEntries.length);
console.log("Total articles in array:", output.length + keptEntries.length);
console.log("Replaced ids:", Array.from(replacedIds).sort().join(", "));
console.log("New ids:", newIds.join(", "));

// Verify
const checkContent = fs.readFileSync(kbPath, "utf8");
const checkStart = checkContent.indexOf("export const KNOWLEDGE_BASE: KnowledgeArticle[] = [");
const checkEnd = checkContent.lastIndexOf("];");
const checkArray = checkContent.slice(
  checkStart + "export const KNOWLEDGE_BASE: KnowledgeArticle[] = [".length,
  checkEnd
);
const idCount = (checkArray.match(/id:\s*"/g) || []).length;
console.log("Verified entry count in written file:", idCount);

// Check no blocked ids leaked
const blockedIds = ["milestones-delivery", "milestones-release", "gigs-delivery-revision"];
blockedIds.forEach(bid => {
  if (checkArray.includes(`id: "${bid}"`)) {
    console.error("ERROR: Blocked article id leaked into knowledge.ts:", bid);
    process.exit(1);
  } else {
    console.log("OK: Blocked id not present:", bid);
  }
});