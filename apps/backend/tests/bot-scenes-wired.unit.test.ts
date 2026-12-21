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

describe("no callback button is a no-op", () => {
  /**
   * Regression: a dozen handlers in handlers/callbacks.ts had a body of
   * nothing but `await ctx.answerCallbackQuery()`. Telegram acknowledges the
   * tap, so the button looks alive — it visibly depresses — and then nothing
   * happens: no error, no log, no message. `dispute:escalate` and
   * `dispute:arbitrate` were the costly ones, because a dispute sits in a
   * 7-day negotiation window and those two are how it moves on.
   *
   * Some empty acks ARE correct: a callback whose real work happens inside a
   * registered conversation still has to stop Telegram's spinner, and an ack
   * with visible feedback (`text:`) is not empty at all.
   */
  const ALLOWED_EMPTY_ACK = new Set([
    // Owned by a conversation scene, which consumes the update itself: the
    // ack only stops Telegram's spinner, and the scene sends the real reply.
    "^dispute:confirm:(yes|no)$",
    "^dispute:cat:(\\w+)$",
    "^withdraw:confirm:(yes|no)$",
    "^withdraw:dest:(\\w+)$",
    // `dispute:accept` only confirms a proposal the scene already agreed to;
    // the state change is the scene's, and it answers with visible text.
    "^dispute:accept:(\\w+)$",
    "^topup:upload$",
    "^propose:confirm:(yes|no)$",
    // A deliberate placeholder for buttons that exist only to be inert.
    "noop",
  ]);

  type Handler = { pattern: string; body: string[] };

  function handlers(): Handler[] {
    const source = sourceOf("handlers/callbacks.ts");
    const lines = source.split("\n");
    const out: Handler[] = [];
    // Each handler starts at `bot.callbackQuery(<pattern>, ...` and we take
    // the lines up to the closing `});` at the same nesting.
    for (let i = 0; i < lines.length; i += 1) {
      const m = /bot\.callbackQuery\(\s*(?:"([^"]+)"|\/(.+?)\/)/.exec(lines[i]!);
      if (!m) continue;
      const pattern = m[1] ?? m[2] ?? "";
      const body: string[] = [];
      // Depth is counted relative to the start of this handler, and parens
      // and braces are counted in ONE pool. An earlier version only closed on
      // a `});` line, which ended the body at the first nested helper call and
      // hid the real work below it — it happily passed handlers that had been
      // gutted. Track every bracket on every line instead.
      let depth = 0;
      for (let j = i; j < lines.length; j += 1) {
        const line = lines[j]!;
        // Ignore brackets inside strings (ctx.t("...") copy contains none of
        // these, and the file never nests quotes that matter here).
        const code = line.replace(/(["'`])(?:\\.|(?!\1).)*\1/g, "");
        for (const ch of code) {
          if (ch === "{" || ch === "(") depth += 1;
          else if (ch === "}" || ch === ")") depth -= 1;
        }
        body.push(line);
        if (j > i && depth === 0) {
          i = j;
          break;
        }
      }
      out.push({ pattern, body });
    }
    return out;
  }

  const statementLines = (body: string[]): string[] =>
    body
      .map((line) => line.trim())
      .filter((line) => line.length > 0)
      // Drop the wrapper and the closing line so only the body remains.
      .filter((line) => !line.startsWith("bot.callbackQuery("))
      .filter((line) => !/^\}\);?$/.test(line))
      .filter((line) => !line.startsWith("//"))
      .filter((line) => !/^(async\s*)?\(?\s*ctx\s*\)?\s*=>\s*\{?$/.test(line))
      .filter((line) => line !== "{" && line !== "}");

  it("finds the handlers (guard against a regex that silently matches nothing)", () => {
    const parsed = handlers();
    expect(parsed.length).toBeGreaterThan(30);
    expect(parsed.map((h) => h.pattern)).toContain("^dispute:escalate:(\\w+)$");
  });

  it("every handler does something beyond acknowledging the tap", () => {
    /**
     * A handler is dead when the only thing it does to the outside world is
     * stop the spinner. Reading local variables does not count: an earlier
     * version of this check looked for "an ack that is the whole body" and was
     * therefore satisfied by anything that also did
     * `const disputeId = ctx.match[1]` — it passed handlers whose service call
     * had been deleted. So ask what the body reaches for instead.
     */
    const OUTWARD_EFFECT = [
      // Leaves the chat / writes state.
      /\bstartScene\(/,
      /\beditMessageText\(/,
      /\breply\(/,
      /\bopenMiniAppRoute\(/,
      // Local helpers that do the real work and then ack.
      /\bshow\w+\(/,
      /\bformat\w+\(/,
      /\brender\w+\(/,
      // Access checks. `menu:staff` refuses a non-staff caller itself and
      // otherwise defers to handlers/staff.ts, so the guard is the work here.
      /ctx\.session\.role\s*!==/,
      /\brequire\w+\(/,
      // `answerStageTransition` is deliberately NOT listed: it is a wrapper
      // that catches the service's refusals, so on its own it proves nothing.
      // An earlier version listed it, and the wrapper line alone was enough to
      // satisfy this check even with the service call inside it deleted.
      // Match the transitions themselves instead.
      /\bescalateTo\w+\(/,
      /\b(withdrawFromWallet|submitTopUp|submitProposal|raiseDispute)\w*\(/,
      /\bprisma\./,
      /\bescalate(To\w+)?\(/,
      /\bsubmit\w*\(/,
      /\brequest\w*\(/,
      /\bupsert\w*\(/,
      /\bupdate\w*\(/,
      /\bdelete\w*\(/,
      /\bset\w*\(/,
    ];

    const dead = handlers()
      .filter((h) => !ALLOWED_EMPTY_ACK.has(h.pattern))
      .filter((h) => {
        const body = statementLines(h.body);
        if (body.length === 0) return true;
        return !OUTWARD_EFFECT.some((re) => body.some((line) => re.test(line)));
      })
      .map((h) => h.pattern);

    expect(dead, `callbacks that only acknowledge the tap: ${JSON.stringify(dead)}`).toEqual([]);
  });

  it("keeps the allow-list honest", () => {
    // Every exemption must still point at a real handler, so a renamed or
    // deleted callback cannot leave a stale name silently exempting nothing.
    const patterns = new Set(handlers().map((h) => h.pattern));
    const stale = [...ALLOWED_EMPTY_ACK].filter((p) => !patterns.has(p));
    expect(stale, `allow-list entries with no handler: ${JSON.stringify(stale)}`).toEqual([]);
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
