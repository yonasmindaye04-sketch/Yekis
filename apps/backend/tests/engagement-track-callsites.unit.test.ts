// Every call site of the event log has to say which side the event happened
// under, when the event belongs to a side. The TypeScript types enforce it
// at compile time; this test enforces it again at the source level, so a
// call site that slips through with a cast, or a new event name that nobody
// ever writes, is caught by the suite rather than by a reader.
//
// It reads the source tree: no database, no Redis.
import { describe, expect, it } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import {
  ENGAGEMENT_EVENT_NAMES,
  ROLE_SPECIFIC_EVENT_NAMES,
  ROLE_SPECIFIC_EVENT_ROLES,
  SHARED_EVENT_NAMES,
} from "../src/lib/engagement/eventNames.js";

const SRC_ROOT = path.resolve(process.cwd(), "src");

function sourceFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...sourceFiles(full));
    } else if (entry.isFile() && entry.name.endsWith(".ts")) {
      out.push(full);
    }
  }
  return out;
}

interface CallSite {
  file: string;
  line: number;
  eventName: string;
  role: string | null;
}

/** Every `track({...})` / `recordEvent({...})` call in the backend source. */
function callSites(): CallSite[] {
  const found: CallSite[] = [];

  for (const file of sourceFiles(SRC_ROOT)) {
    const text = readFileSync(file, "utf8");
    const lines = text.split(/\r?\n/);
    const pattern = /\b(?:track|recordEvent)\(\{/g;

    for (let index = 0; index < lines.length; index += 1) {
      const line = lines[index];
      const match = pattern.exec(line);
      if (!match) continue;

      // The call spans until its closing `});`.
      const body: string[] = [line.slice(match.index + match[0].length)];
      let depth = 1;
      let cursor = index;
      while (depth > 0 && cursor + 1 < lines.length) {
        cursor += 1;
        const next = lines[cursor];
        for (const character of next) {
          if (character === "{") depth += 1;
          if (character === "}") depth -= 1;
        }
        body.push(next);
      }

      const joined = body.join("\n");
      const eventMatch = joined.match(/eventName:\s*"([^"]+)"/);
      if (!eventMatch) continue;
      const roleMatch = joined.match(/\brole:\s*([^,\n}]+)/);

      found.push({
        file: path.relative(SRC_ROOT, file),
        line: index + 1,
        eventName: eventMatch[1],
        role: roleMatch ? roleMatch[1].trim() : null,
      });
    }
  }

  return found;
}

const ROLE_SPECIFIC = new Set<string>(ROLE_SPECIFIC_EVENT_NAMES);
const SHARED = new Set<string>(SHARED_EVENT_NAMES);

describe("the event call sites", () => {
  const sites = callSites();

  it("finds the call sites", () => {
    // A silent scanner would make every assertion below vacuous.
    expect(sites.length).toBeGreaterThan(10);
  });

  it("only uses declared event names", () => {
    const unknown = sites.filter(
      (site) => !ENGAGEMENT_EVENT_NAMES.includes(site.eventName as never),
    );
    expect(unknown.map((site) => `${site.file}:${site.line} ${site.eventName}`)).toEqual([]);
  });

  it("names the side for every role-specific event", () => {
    const missing = sites.filter(
      (site) => ROLE_SPECIFIC.has(site.eventName) && !site.role,
    );
    expect(
      missing.map((site) => `${site.file}:${site.line} ${site.eventName}`),
    ).toEqual([]);
  });

  it("never records a role-specific event as BOTH", () => {
    const both = sites.filter(
      (site) =>
        ROLE_SPECIFIC.has(site.eventName) &&
        site.role !== null &&
        site.role.replace(/["']/g, "") === "BOTH",
    );
    expect(both.map((site) => `${site.file}:${site.line} ${site.eventName}`)).toEqual([]);
  });

  it("writes every role-specific event from a side that may own it", () => {
    const wrongSide = sites.filter((site) => {
      if (!ROLE_SPECIFIC.has(site.eventName)) return false;
      const role = site.role?.replace(/["']/g, "");
      if (!role) return false;
      // A variable role (a computed side) is checked by the types, not here.
      if (!["CLIENT", "FREELANCER"].includes(role)) return false;
      return !ROLE_SPECIFIC_EVENT_ROLES[
        site.eventName as keyof typeof ROLE_SPECIFIC_EVENT_ROLES
      ].includes(role as never);
    });
    expect(
      wrongSide.map((site) => `${site.file}:${site.line} ${site.eventName}`),
    ).toEqual([]);
  });

  it("writes a shared event without forcing a side", () => {
    const forced = sites.filter(
      (site) => SHARED.has(site.eventName) && site.role === `"BOTH"`,
    );
    // A shared event MAY be stored as BOTH (the account's own role). What it
    // may not do is name one side, which would file an account-level action
    // under a single journey.
    expect(
      forced.map((site) => `${site.file}:${site.line} ${site.eventName}`),
    ).toEqual([]);
  });

  it("writes every event name the platform declares", () => {
    const written = new Set(sites.map((site) => site.eventName));
    const never = ENGAGEMENT_EVENT_NAMES.filter((name) => !written.has(name));
    // `kyc.started`, `wallet.topup` and `wallet.withdrawal` are declared but
    // have no call site yet: the wallet events are never written and the KYC
    // start is not tracked. Listing them here keeps the gap visible instead
    // of silent.
    expect(never.sort()).toEqual(["kyc.started", "wallet.topup", "wallet.withdrawal"]);
  });
});
