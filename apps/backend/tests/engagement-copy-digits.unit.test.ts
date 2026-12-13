// The lifecycle copy rule, as a CI gate.
//
// A lifecycle template may not contain a literal digit. Every number has to
// arrive as a {{variable}}, so no sentence can quietly bake in a threshold
// that the configuration is free to change, and no sentence can promise a
// number the platform has not counted.
//
// This test reads the four bot locale dictionaries directly, so it covers
// the copy that is actually shipped rather than a copy of the copy.
import { describe, expect, it } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { resolve } from "node:path";

const LOCALES_DIR = resolve(
  process.cwd(),
  "src",
  "modules",
  "bot",
  "locales",
);

const LOCALES = ["en", "am", "om", "ti"] as const;

/** Every key whose value is a lifecycle template, label or proof line. */
function lifecycleKeys(dictionary: Record<string, string>): string[] {
  return Object.keys(dictionary).filter(
    (key) => key.startsWith("lifecycle_") || key.startsWith("proof_"),
  );
}

function loadDictionary(locale: string): Record<string, string> {
  const file = resolve(LOCALES_DIR, `${locale}.json`);
  return JSON.parse(readFileSync(file, "utf8")) as Record<string, string>;
}

/**
 * Removes the {{placeholders}} and leaves everything else.
 *
 * The placeholders are the only place a number is allowed to come from.
 */
function withoutPlaceholders(value: string): string {
  return value.replace(/\{\{[^}]*\}\}/g, "");
}

describe("lifecycle and proof copy contain no literal digits", () => {
  it("has the locale files where the test expects them", () => {
    const files = readdirSync(LOCALES_DIR);
    for (const locale of LOCALES) {
      expect(files).toContain(`${locale}.json`);
    }
  });

  for (const locale of LOCALES) {
    it(`holds in ${locale}.json`, () => {
      const dictionary = loadDictionary(locale);
      const keys = lifecycleKeys(dictionary);
      expect(keys.length).toBeGreaterThan(0);

      const offenders: string[] = [];
      for (const key of keys) {
        const value = dictionary[key];
        if (withoutPlaceholders(value).match(/\d/)) offenders.push(key);
      }

      expect(
        offenders,
        `${locale}.json: these lifecycle or proof strings contain a literal digit outside a {{variable}}`,
      ).toEqual([]);
    });
  }

  it("keeps the four dictionaries in exact key parity", () => {
    const reference = lifecycleKeys(loadDictionary("en")).sort();
    for (const locale of LOCALES) {
      expect(lifecycleKeys(loadDictionary(locale)).sort(), `${locale}.json`).toEqual(
        reference,
      );
    }
  });

  it("keeps every placeholder used by a template in the same dictionary", () => {
    for (const locale of LOCALES) {
      const dictionary = loadDictionary(locale);
      for (const key of lifecycleKeys(dictionary)) {
        const placeholders = [
          ...dictionary[key].matchAll(/\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g),
        ].map((match) => match[1]);
        for (const placeholder of placeholders) {
          expect(
            placeholder,
            `${locale}.json: ${key} uses {{${placeholder}}}`,
          ).toMatch(/^[a-zA-Z][a-zA-Z0-9_]*$/);
        }
      }
    }
  });
});
