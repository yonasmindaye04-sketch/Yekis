/**
 * Pure helpers for the admin-managed knowledge scope settings.
 *
 * The AI Support Center exposes collection scope, collection weights and
 * staleness rules. Retrieval uses the same rules here so a change in the
 * console has an observable effect on the next assistant request. Built-in
 * policy articles have no collection; these helpers apply to uploaded/curated
 * KnowledgeDocument collections only, while archived article ids are handled
 * for every corpus.
 */

export interface KnowledgeScopeSettings {
  scopeRules?: {
    restrictToBusinessCollections?: boolean;
    excludeStaleCollections?: boolean;
    requireTwoSourceConfirmation?: boolean;
  };
  collectionScopes?: Record<string, boolean>;
  collectionWeights?: Record<string, number>;
}

export const COLLECTION_STALE_DAYS = 180;

export const DEFAULT_RETRIEVAL_SCOPE_RULES = {
  restrictToBusinessCollections: true,
  excludeStaleCollections: true,
} as const;

export interface UploadedCollectionDocument {
  articleId: string;
  category: string | null;
  updatedAt: Date;
}

export function collectionNameOf(category: string | null | undefined): string {
  return category?.trim() || "Uncategorised";
}

/**
 * Resolve every collection to in/out of retrieval scope using the same rule
 * as the Knowledge screen:
 *   - a collection is stale when its newest document is older than 180 days;
 *   - stale collections are out of scope by default;
 *   - an explicit collectionScopes override wins;
 *   - when restrictToBusinessCollections is false, non-stale collections are
 *     in scope by default.
 */
export function resolveCollectionScopes(
  documents: UploadedCollectionDocument[],
  settings: KnowledgeScopeSettings,
  now = new Date(),
): Map<string, boolean> {
  const latestByCollection = new Map<string, Date>();
  for (const document of documents) {
    const collection = collectionNameOf(document.category);
    const previous = latestByCollection.get(collection);
    if (!previous || document.updatedAt > previous) {
      latestByCollection.set(collection, document.updatedAt);
    }
  }
  const scopeRules = settings.scopeRules ?? DEFAULT_RETRIEVAL_SCOPE_RULES;
  const overrides = settings.collectionScopes ?? {};
  const resolved = new Map<string, boolean>();
  for (const [collection, latest] of latestByCollection) {
    const stale = (now.getTime() - latest.getTime()) / 86_400_000 > COLLECTION_STALE_DAYS;
    const defaultInScope =
      scopeRules.restrictToBusinessCollections === false
        ? true
        : !(scopeRules.excludeStaleCollections !== false && stale);
    resolved.set(collection, overrides[collection] ?? defaultInScope);
  }
  return resolved;
}

/** Collection weights are multipliers; ignore invalid/non-positive values. */
export function collectionWeight(
  settings: KnowledgeScopeSettings,
  category: string | null | undefined,
): number {
  const raw = settings.collectionWeights?.[collectionNameOf(category)];
  if (typeof raw !== "number" || !Number.isFinite(raw) || raw <= 0) return 1;
  // Keep the weight bounded so one collection cannot dominate every answer.
  return Math.max(0.25, Math.min(4, raw));
}

export function applyCollectionWeight(score: number, weight: number): number {
  return Math.min(1, Math.max(0, score * weight));
}
