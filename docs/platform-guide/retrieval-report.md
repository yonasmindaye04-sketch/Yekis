# YekisBot retrieval report — how the assistant loads, ranks and answers from articles

**Source inspected:** `apps/backend/src/modules/ai/` (knowledge.ts, retrieval.ts, intent.ts, answer.ts, prompts.ts, grounding.ts, service.ts). No code was changed.

## 1. Where articles live

YekisBot does not crawl the web or the docs folder. It answers from two corpora:

- **Checked-in corpus** — `KNOWLEDGE_BASE`, a static array in `apps/backend/src/modules/ai/knowledge.ts`. Each article has a stable `id`, `title`, `tags`, optional `keywords` (synonyms and Amharic/Oromo/Tigrinya terms, never quoted to the model), optional `questions` (reviewed phrasings the article answers), and `body` (the quotable policy). Articles are added or edited here, one per entry, with stable ids that are never reused.
- **Database-backed documents** — `knowledgeDocument` rows managed in the AI Support Center (staff uploads), with `sourceType` other than `"kb"`, a `category`, `status` (`INDEXED`/`PROCESSING`), and `archivedAt`. These are lexical-only until an explicit indexing run embeds them.

To load new articles you either add an entry to `KNOWLEDGE_BASE` in `knowledge.ts` (requires a deploy) or upload a document through the AI Support Center. `docs/platform-guide/` articles are the human-readable knowledge pack; they are loaded into `knowledge.ts` by the checked-in generator `generate-kb.js` (repository root), which rewrites the `KNOWLEDGE_BASE` array from `docs/platform-guide/articles/` (member) and `docs/platform-guide/staff/` (staff). Articles under `docs/platform-guide/blocked/` are **never** loaded. Regenerate with `node generate-kb.js` from the repository root after editing an article; the generator is idempotent and must be run against a clean `knowledge.ts` (`git checkout HEAD -- apps/backend/src/modules/ai/knowledge.ts` first).

## 2. How many articles are retrieved

The default lexical search asks for `limit = 4` candidates (`searchKnowledge(query, limit = 4)`). The prompt-side cap is `MAX_ASSISTANT_ARTICLES = 3`: `assistantRetrievalLimit()` takes the configured `retrievalTopK` and returns `Math.min(configured, 3)`, falling back to 3 when unset. So **at most three policy articles are passed into a model prompt**.

For chat threads the retrieval query is the subject, custom prompt and the last four message bodies joined together; for a free-form question it is the question itself.

## 3. How articles are matched

Retrieval is deterministic keyword scoring (`searchKnowledge` in knowledge.ts), with optional pgvector hybrid/vector modes that degrade to lexical when embeddings are not configured or the data policy blocks query embedding.

Lexical scoring per article:
- Token match in **title**: +4
- Token match in **tags**: +3
- Token match in **keywords**: +3
- Token occurrence in **body**: +1 each, capped at 3
- Near-complete match to a reviewed **question**: +18
- Reviewed question token coverage >= 0.6: +12
- **Intent boost**: the article that best answers the detected situation gets +10 (first) or +5 (second). An explicit action request ("release my money") promotes the `limits` article by +30. A broad "how does Yekis work" question promotes `how-yekis-works` by +30.
- **Diversification**: two articles sharing >= 60% of tags are penalized so one topic does not crowd out the rest.

Matching is word-boundary based (no substring traps like "sent" matching "consent"), supports Latin and Ethiopic script (Amharic/Tigrinya), strips the Ethiopic genitive prefix "የ", removes stopwords, and treats a longer field word that starts with the token as a match ("withdraw" finds "withdrawal").

A relevance floor applies: raw lexical score >= 3 (`MIN_RELEVANCE_SCORE`), or normalized score >= 0.25 (`MIN_RELEVANCE_NORMALIZED`). Below that, no article is returned.

## 4. How the confidence label is set

In `answer.ts` (`buildGroundedAnswer`), confidence is set on the single best hit:

- No relevant hit: **LOW** — "I do not have a Yekis policy article that covers that yet."
- Top normalized relevance >= `HIGH_CONFIDENCE_NORMALIZED` (0.6): **HIGH**
- Otherwise: **MEDIUM**

Normalized relevance turns a raw lexical score `s > 1` into `s / (s + 10)`. So a barely-passing raw score of 3 normalizes to ~0.23 → MEDIUM; a strong match (raw ~15+) reaches 0.6 → HIGH. The grounding layer (`grounding.ts`) then checks that every number in the answer appears in the retrieved articles or the question, and discards any answer that claims the assistant performed a privileged action (moving money, approving, verifying, etc.), replacing it with the grounded fallback.

## 5. How the platform-guide articles are loaded

The articles in `docs/platform-guide/` are plain-language Markdown. They are loaded into YekisBot by `generate-kb.js` (repository root), which parses each article's front matter (id, title, audience, questions) and body, strips the Markdown, and emits a `KnowledgeArticle` entry in `KNOWLEDGE_BASE` (`knowledge.ts`).

Rules the generator enforces:

- **One article per topic.** Where a guide article replaces an existing `knowledge.ts` entry, it is emitted under the **existing id** so citations and the intent layer (`intent.ts` maps intents to article ids) keep working; the existing tags and keywords (including the Amharic/Oromo/Tigrinya terms) are preserved. The id mapping lives in `idMapping` in the generator. New topics keep their own article id.
- **Blocked articles are never loaded.** `docs/platform-guide/blocked/` (the milestone delivery/release and gig revision articles, whose auto-release timing is disputed — see `open-questions.md`) is not read by the generator, and the generator fails if one of their ids leaks into the output.
- **Staff audience.** Staff articles are emitted with `audience: "staff"`; member articles with `audience: "member"`. `retrieval.ts` filters staff articles out of any result served to a member (`searchKnowledgeForAssistant(..., audience)`), and `service.ts` passes `context.isStaff ? "staff" : "member"` — so staff-only content is enforced server-side, never by the model.
- **Keywords.** Replaced entries keep their reviewed keywords; new entries derive keywords from the body (words longer than three characters) plus the hyphen components of the article id, so queries like "wallet-topup" match. A small `keywordBoosts` table adds reviewed phrasings for specific golden-set queries, and `retainedKeywordPatches` tops up a few pre-existing entries whose search index went stale when the corpus grew.
- **Markdown is stripped.** The emitted `body` is plain text: no headings, bold markers or links, because the body is quoted verbatim into the model prompt and shown to members in chat.

The golden set (`apps/backend/src/modules/ai/evals/golden.ts`) is the acceptance gate: every retrieval case must find its expected article ids in the top 4, and the corpus-level `recall@4` must stay at or above 0.9 (measured 1.0, MRR 0.81, over 116 cases, 2026-12-25). The retrieval seam is stable: swapping the keyword scorer for pgvector later does not change the prompt, validator, or confidence logic.
