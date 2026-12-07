#!/usr/bin/env tsx
/**
 * Build (or refresh) the assistant's retrieval index.
 *
 *   pnpm --filter backend ai:index                # embed what changed
 *   pnpm --filter backend ai:index -- --dry-run   # plan only, no DB, no key
 *   pnpm --filter backend ai:index -- --force     # re-embed everything
 *   pnpm --filter backend ai:index -- --source kb # limit by sourceType
 *
 * Needs an embedding provider (AI_EMBEDDING_PROVIDER/AI_EMBEDDING_MODEL plus
 * AI_API_KEY or NVIDIA_API_KEY) and a Postgres with the pgvector extension.
 * The extension is provisioned here, not by a migration — see the indexer
 * module header and docs/AI_RETRIEVAL_PLAN.md.
 *
 * The index is derived data: deleting it and re-running this is always safe.
 */
import "dotenv/config";
import { indexKnowledgeBase } from "../src/modules/ai/indexer.js";
import {
  EMBEDDING_DIMENSIONS,
  resolveEmbeddingConfig,
} from "../src/modules/ai/embeddings.js";

interface Args {
  dryRun: boolean;
  force: boolean;
  sources: string[] | null;
}

function parseArgs(argv: string[]): Args {
  const args: Args = { dryRun: false, force: false, sources: null };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === "--dry-run") args.dryRun = true;
    else if (arg === "--force") args.force = true;
    else if (arg === "--source") {
      const value = argv[index + 1];
      if (!value) throw new Error("--source needs a value (for example: kb)");
      args.sources = [...(args.sources ?? []), value];
      index += 1;
    } else if (arg === "--help" || arg === "-h") {
      console.log(
        "Usage: ai:index [--dry-run] [--force] [--source <sourceType>]",
      );
      process.exit(0);
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }
  return args;
}

async function main(): Promise<number> {
  let args: Args;
  try {
    args = parseArgs(process.argv.slice(2));
  } catch (err) {
    console.error(err instanceof Error ? err.message : String(err));
    return 1;
  }

  if (!args.dryRun) {
    const config = resolveEmbeddingConfig();
    if (!config) {
      console.error(
        "Embeddings are not configured. Set AI_EMBEDDING_PROVIDER (gemini|openai|nvidia), AI_EMBEDDING_MODEL and AI_API_KEY (or NVIDIA_API_KEY).",
      );
      return 2;
    }
    if (config.dimensions !== EMBEDDING_DIMENSIONS) {
      console.error(
        `AI_EMBEDDING_DIM is ${config.dimensions} but the table is halfvec(${EMBEDDING_DIMENSIONS}). Changing the width needs its own table and index, not an env change.`,
      );
      return 2;
    }
    console.log(
      `Embedding with ${config.provider} model ${config.model} (${config.dimensions} dims, batch ${config.batchSize}).`,
    );
  }

  await indexKnowledgeBase({
    dryRun: args.dryRun,
    force: args.force,
    sources: args.sources,
    log: (line) => console.log(line),
  });
  return 0;
}

main()
  .then((code) => {
    process.exitCode = code;
  })
  .catch((err: unknown) => {
    console.error(
      `Indexing failed: ${err instanceof Error ? err.message : String(err)}`,
    );
    process.exitCode = 1;
  })
  .finally(async () => {
    // Prisma keeps sockets open; a CLI must not hang after finishing.
    const { prisma } = await import("../src/lib/prisma.js");
    await prisma.$disconnect();
  });
