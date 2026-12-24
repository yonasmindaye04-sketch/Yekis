import { z } from "zod";
import { searchKnowledgeForAssistant } from "../../ai/retrieval.js";
import { defineTool } from "../define.js";
import { evidenceDraftSchema } from "../schemas.js";

/**
 * Search the reviewed public policy corpus. The corpus has no member data, so
 * this tool is safe for every signed-in actor (staff include).
 */
export const knowledgeSearchTool = defineTool({
  name: "knowledge.search",
  displayName: "Search knowledge",
  category: "Retrieval",
  description:
    "Search the reviewed public Yekis policy and FAQ articles. Returns citation ids and short excerpts.",
  scope: "kb:read",
  readOnly: true,
  inputSchema: z
    .object({
      query: z.string().trim().min(2).max(300),
      limit: z.number().int().min(1).max(10).optional(),
    })
    .strict(),
  outputSchema: z.object({
    query: z.string(),
    mode: z.enum(["lexical", "hybrid", "vector"]),
    hits: z.array(
      z.object({
        id: z.string(),
        title: z.string(),
        excerpt: z.string(),
      }),
    ),
    evidence: z.array(evidenceDraftSchema),
  }),
  async execute(input) {
    const outcome = await searchKnowledgeForAssistant(
      input.query,
      input.limit ?? 4,
    );
    const hits = outcome.hits.map((hit) => ({
      id: hit.article.id,
      title: hit.article.title,
      excerpt: hit.article.body.slice(0, 500),
    }));
    return {
      query: input.query,
      mode: outcome.used,
      hits,
      evidence: hits.map((hit) => ({
        type: "policy" as const,
        key: `policy:${hit.id}`,
        title: hit.title,
        facts: { articleId: hit.id, title: hit.title },
        articleId: hit.id,
      })),
    };
  },
});
