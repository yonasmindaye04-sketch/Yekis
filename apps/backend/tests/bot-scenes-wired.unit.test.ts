import { describe, expect, it } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

/**
 * Every scene a callback starts must be a registered scene.
 *
 * Regression: `contract:deliver` and `milestone:deliver` called
 * `startScene(ctx, "deliver", …)` and `staff:user_lookup` called
 * `startScene(ctx, "staff_user_lookup")`. Neither name was ever passed to
 * `createConversation`, so the button acknowledged the tap and then did
 * nothing at all — no error, no log, no message. TypeScript could not see it
 * because a scene name is just a string.
 */

const botDir = join(process.cwd(), "src/modules/bot");

function sourceOf(file: string): string {
  return readFileSync(join(botDir, file), "utf8");
}

function registeredSceneNames(): string[] {
  const barrel = sourceOf("scenes/index.ts");
  const names: string[] = [];
  for (const match of barrel.matchAll(/createConversation\(\s*\w+\s*,\s*"([^"]+)"\s*\)/g)) {
    names.push(match[1]!);
  }
  return names;
}

function startedSceneNames(): { scene: string; file: string }[] {
  const out: { scene: string; file: string }[] = [];
  for (const file of readdirSync(join(botDir, "handlers"))) {
    if (!file.endsWith(".ts")) continue;
    const source = sourceOf(`handlers/${file}`)
      // Strip line comments so prose about a past bug is not read as a call.
      .split("\n")
      .map((line) => {
        const idx = line.indexOf("//");
        return idx === -1 ? line : line.slice(0, idx);
      })
      .join("\n");
    for (const match of source.matchAll(/startScene\(\s*ctx\s*,\s*"([^"]+)"/g)) {
      out.push({ scene: match[1]!, file });
    }
  }
  return out;
}

describe("Telegram scenes are wired end to end", () => {
  it("registers exactly one conversation per scene name", () => {
    const names = registeredSceneNames();
    expect(names.length).toBeGreaterThan(0);
    expect(new Set(names).size).toBe(names.length);
  });

  it("starts only scenes that are registered", () => {
    const registered = new Set(registeredSceneNames());
    const started = startedSceneNames();

    const missing = started.filter((s) => !registered.has(s.scene));
    expect(missing, `unregistered scenes started: ${JSON.stringify(missing)}`).toEqual([]);
  });

  it("has no scene launched by a callback that nothing handles", () => {
    // A scene name appearing in a callback but never registered is the exact
    // shape of the bug; the reverse (registered but never started) is usually
    // reachable from a command, so it is not asserted here.
    expect(registeredSceneNames()).toContain("kyc_upload");
    expect(registeredSceneNames()).not.toContain("deliver");
    expect(registeredSceneNames()).not.toContain("staff_user_lookup");
  });
});

describe("bot locale files stay in exact parity", () => {
  const locales = ["en", "am", "om", "ti"] as const;

  function keysOf(locale: string): string[] {
    const parsed = JSON.parse(
      readFileSync(join(botDir, "locales", `${locale}.json`), "utf8"),
    ) as Record<string, unknown>;
    return Object.keys(parsed).sort();
  }

  it("every locale defines the same keys", () => {
    const base = keysOf("en");
    for (const locale of locales.slice(1)) {
      expect(keysOf(locale), `${locale} drifted from en`).toEqual(base);
    }
  });

  it("the delivery deep-link copy exists in all four locales", () => {
    for (const locale of locales) {
      expect(keysOf(locale)).toContain("miniapp_contract_deliver");
      expect(keysOf(locale)).toContain("miniapp_milestone_deliver");
    }
  });
});
