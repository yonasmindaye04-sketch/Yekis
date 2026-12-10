import path from "node:path";
import { defineConfig } from "vitest/config";

/**
 * Frontend test suite.
 *
 * These are the same component/unit suites the backend's `vitest.unit.config.ts`
 * runs as `../frontend/tests/**`, so the settings that make them pass there are
 * repeated here: `environment: "node"` with the shared `tests/helpers/domHarness.ts`
 * (the suites build a minimal DOM through it and drive real React roots), the
 * `@` alias onto `src`, and the same 20 s ceiling for suites that wait on
 * React's scheduler.
 *
 * `pnpm --filter frontend test` runs this config alone; the backend unit run
 * still includes the same files, so neither path can silently skip them.
 */
export default defineConfig({
  root: __dirname,
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "src"),
    },
  },
  test: {
    globals: true,
    environment: "node",
    pool: "forks",
    maxForks: 2,
    minForks: 1,
    testTimeout: 20000,
    include: ["tests/**/*.test.ts", "tests/**/*.test.tsx"],
  },
});
