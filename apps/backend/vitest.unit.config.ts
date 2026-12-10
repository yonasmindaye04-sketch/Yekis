import { availableParallelism } from "node:os";
import path from "node:path";
import { defineConfig } from "vitest/config";

export default defineConfig({
  root: __dirname,
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "../frontend/src"),
    },
  },
  test: {
    globals: true,
    environment: "node",
    // Matches vitest.config.ts. The pool is "forks" there for a documented
    // reason (a native fault in a worker thread takes the whole run down), and
    // the two configs are run back to back in CI, so they should not differ in
    // concurrency either — these files share one process-wide module graph per
    // fork, and file order stops mattering when fewer of them run at once.
    pool: "forks",
    maxForks: Math.max(2, Math.min(2, Number(availableParallelism?.() ?? 2) - 1)),
    minForks: 1,
    // Component suites that wait on React's scheduler finish in well under a
    // second alone and can miss the 5 s default while three other files build
    // the frontend bundle. The timeout is a ceiling, not a budget: no assertion
    // here depends on a shorter one.
    testTimeout: 20000,
    include: [
      "tests/**/*.unit.test.ts",
      "../frontend/tests/**/*.test.ts",
      "../frontend/tests/**/*.test.tsx",
    ],
  },
});
