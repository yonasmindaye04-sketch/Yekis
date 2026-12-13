import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import integrationConfig from "../vitest.config.js";

const testsDirectory = fileURLToPath(new URL(".", import.meta.url));

function testFiles(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const absolute = path.join(directory, entry.name);
    if (entry.isDirectory()) return testFiles(absolute);
    return /\.test\.tsx?$/.test(entry.name) ? [absolute] : [];
  });
}

describe("real-Postgres integration discovery", () => {
  it("leaves unit suites to vitest.unit.config.ts", () => {
    expect(integrationConfig.test?.exclude).toEqual(
      expect.arrayContaining(["**/*.unit.test.ts", "**/*.unit.test.tsx"]),
    );
  });

  it("contains no Prisma module mocks", () => {
    const offenders = testFiles(testsDirectory)
      .filter((file) => !/\.unit\.test\.tsx?$/.test(file))
      .filter((file) =>
        /vi\.mock\(\s*["'][^"']*src\/lib\/prisma(?:\.js)?["']/.test(
          readFileSync(file, "utf8"),
        ),
      )
      .map((file) => path.relative(testsDirectory, file));

    expect(offenders).toEqual([]);
  });
});
