// === IMPORTS ===
import { createHash } from "node:crypto";

/**
 * Deterministic chunking for the retrieval index.
 *
 * The corpus is prose with Markdown-ish headings. The rules are intentionally
 * simple, because an index that is hard to reason about is an index nobody can
 * debug: split on blank lines (paragraphs), keep paragraphs together when they
 * fit, split an oversized paragraph on sentences, then hard-split anything still
 * over the limit. Each chunk carries the article title so a chunk retrieved out
 * of context still says what it is about.
 */

export interface DocumentChunk {
  index: number;
  content: string;
  tokenCount: number;
  contentHash: string;
}

export interface ChunkOptions {
  maxTokens?: number;
  overlapTokens?: number;
}

export const DEFAULT_MAX_TOKENS = 512;
export const DEFAULT_OVERLAP_TOKENS = 64;

/**
 * Rough token estimate. Exact tokenisation differs per provider and per
 * language, and the number is only used to size chunks, so `chars / 4` is good
 * enough — but Ethiopic script tokenises worse than Latin, so the divisor is
 * 3.5 rather than 4. It never feeds a bill or a limit check.
 */
export function estimateTokens(text: string): number {
  const compact = text.trim();
  if (compact.length === 0) return 0;
  const ethiopic = (compact.match(/[\u1200-\u137f]/g) ?? []).length;
  const weight = ethiopic > 0 ? 3 : 4;
  return Math.max(1, Math.ceil(compact.length / weight));
}

export function sha256(text: string): string {
  return createHash("sha256").update(text, "utf8").digest("hex");
}

function splitSentences(paragraph: string): string[] {
  return paragraph
    .split(/(?<=[.!?])\s+(?=[A-Z\u1200-\u137f])/u)
    .map((part) => part.trim())
    .filter(Boolean);
}

function hardSplit(text: string, maxChars: number): string[] {
  const pieces: string[] = [];
  for (let start = 0; start < text.length; start += maxChars) {
    pieces.push(text.slice(start, start + maxChars));
  }
  return pieces;
}

/** Split prose into units that each fit inside `maxTokens`. */
function toUnits(text: string, maxTokens: number): string[] {
  const maxChars = Math.max(200, maxTokens * 4);
  const units: string[] = [];

  for (const paragraph of text.split(/\n{2,}/)) {
    const trimmed = paragraph.trim();
    if (!trimmed) continue;

    if (estimateTokens(trimmed) <= maxTokens) {
      units.push(trimmed);
      continue;
    }

    for (const sentence of splitSentences(trimmed)) {
      if (estimateTokens(sentence) <= maxTokens) {
        units.push(sentence);
      } else {
        units.push(...hardSplit(sentence, maxChars));
      }
    }
  }

  return units;
}

/**
 * Chunk one document. The title is prefixed to every chunk, so the embedding
 * sees the topic even when the chunk itself only says "it is released after
 * seven days".
 */
export function chunkDocument(
  params: { title: string; body: string } & ChunkOptions,
): DocumentChunk[] {
  const maxTokens = params.maxTokens ?? DEFAULT_MAX_TOKENS;
  const overlapTokens = Math.min(
    params.overlapTokens ?? DEFAULT_OVERLAP_TOKENS,
    Math.floor(maxTokens / 2),
  );
  const units = toUnits(params.body, maxTokens);

  const chunks: DocumentChunk[] = [];
  let current: string[] = [];
  let currentTokens = 0;

  const flush = () => {
    if (current.length === 0) return;
    const body = current.join("\n\n").trim();
    if (!body) return;
    const content = `${params.title}\n\n${body}`;
    chunks.push({
      index: chunks.length,
      content,
      tokenCount: estimateTokens(content),
      contentHash: sha256(content),
    });

    // Carry the tail of this chunk into the next one so a fact split across a
    // boundary is still retrievable. Units, not characters: overlap never cuts
    // a sentence in half.
    const overlap: string[] = [];
    let overlapCount = 0;
    for (let i = current.length - 1; i >= 0; i -= 1) {
      const unit = current[i];
      if (unit === undefined) break;
      const tokens = estimateTokens(unit);
      if (overlapCount + tokens > overlapTokens) break;
      overlap.unshift(unit);
      overlapCount += tokens;
    }
    current = overlap;
    currentTokens = overlapCount;
  };

  for (const unit of units) {
    const tokens = estimateTokens(unit);
    if (currentTokens + tokens > maxTokens && current.length > 0) {
      flush();
    }
    current.push(unit);
    currentTokens += tokens;
  }
  flush();

  return chunks;
}
