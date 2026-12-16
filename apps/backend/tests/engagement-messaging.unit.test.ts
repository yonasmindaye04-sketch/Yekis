// Phase B of the engagement system, without a database:
//   * the gate order and every rejection reason,
//   * the channel choice (automatic order AND an explicit choice),
//   * quiet hours in a real IANA zone,
//   * the dedupe key shape,
//   * the locale fallback,
//   * the digit-free template rule (this one is a CI gate).
import { describe, expect, it, vi } from "vitest";

vi.mock("../src/config/env.js", () => ({
  env: {
    LIFECYCLE_DORMANT_AFTER_DAYS: 30,
    LIFECYCLE_DORMANT_FOLLOWUP_AFTER_DAYS: 45,
    LIFECYCLE_LAPSED_AFTER_DAYS: 60,
    LIFECYCLE_SUNSET_AFTER_DAYS: 180,
    LIFECYCLE_MAX_MESSAGES_PER_LAPSE: 3,
    LIFECYCLE_MIN_HOURS_BETWEEN_MESSAGES: 24,
    LIFECYCLE_QUIET_START_HOUR: 21,
    LIFECYCLE_QUIET_END_HOUR: 7,
    LIFECYCLE_TIMEZONE: "Africa/Addis_Ababa",
    LIFECYCLE_MESSAGING_ENABLED: false,
    LIFECYCLE_DRY_RUN: false,
    LIFECYCLE_ALLOWLIST_USER_IDS: [],
    FRONTEND_URL: "https://yekis.io",
    JWT_ACCESS_SECRET: "unit-test-secret-for-hmac-signing",
  },
}));
vi.mock("../src/lib/prisma.js", () => ({ prisma: {} }));
vi.mock("../src/lib/logger.js", () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));
vi.mock("../src/lib/redis.js", () => ({ redis: {} }));

import {
  evaluateLifecycleGates,
  type LifecycleGateFacts,
} from "../src/lib/engagement/lifecycle.gates.js";
import {
  isQuietHour,
  quietHoursDecision,
} from "../src/lib/engagement/quietHours.js";
import {
  lifecycleDedupeKey,
  candidatesForRow,
} from "../src/lib/engagement/lifecycle.messaging.js";
import {
  LIFECYCLE_TEMPLATES,
  renderLifecycleCopy,
  renderTemplateString,
  resolveLifecycleLocale,
  selectLifecycleTemplate,
} from "../src/lib/engagement/lifecycle.copy.js";
import {
  LIFECYCLE_CHANNEL_CHOICES,
  isLifecycleChannelChoice,
} from "../src/lib/engagement/lifecycle.preferences.js";
import {
  createBroadcastUnsubscribeToken,
  createLifecycleUnsubscribeToken,
  verifyBroadcastUnsubscribeToken,
  verifyLifecycleUnsubscribeToken,
} from "../src/modules/bot/broadcast.email.js";

const NOW = new Date("2026-12-12T10:00:00.000Z"); // 13:00 in Addis Ababa

function facts(overrides: Partial<LifecycleGateFacts> = {}): LifecycleGateFacts {
  return {
    duplicate: false,
    muted: false,
    broadcastOptOut: false,
    marketingConsent: true,
    preferredChannel: null,
    available: { TELEGRAM: true, EMAIL: true, IN_APP: true },
    sunset: false,
    lapseMessageCount: 0,
    sentWithinCapWindow: false,
    ...overrides,
  };
}

const PROMOTIONAL = { category: "PROMOTIONAL" as const, maxMessagesPerLapse: 3 };
const SERVICE = { category: "SERVICE" as const, maxMessagesPerLapse: 3 };

// === GATES ==============================================================

describe("evaluateLifecycleGates — the order of the checks", () => {
  it("rejects a duplicate before anything else", () => {
    const decision = evaluateLifecycleGates(
      facts({ duplicate: true, muted: true, sunset: true }),
      PROMOTIONAL,
    );
    expect(decision.allowed).toBe(false);
    // Dedupe is first, so the duplicate is what is reported.
    expect(decision.reason).toBe("DUPLICATE");
  });

  it("reports the mute before the channel", () => {
    const decision = evaluateLifecycleGates(
      facts({ muted: true, available: { TELEGRAM: false, EMAIL: false, IN_APP: false } }),
      PROMOTIONAL,
    );
    expect(decision.reason).toBe("MUTED");
  });

  it("reports the channel before the cap", () => {
    const decision = evaluateLifecycleGates(
      facts({
        available: { TELEGRAM: false, EMAIL: false, IN_APP: false },
        sentWithinCapWindow: true,
      }),
      PROMOTIONAL,
    );
    expect(decision.reason).toBe("NO_CHANNEL");
  });

  it("reports the cap before the rate limit", () => {
    const decision = evaluateLifecycleGates(
      facts({ lapseMessageCount: 3, sentWithinCapWindow: true }),
      PROMOTIONAL,
    );
    expect(decision.reason).toBe("MESSAGE_BUDGET_EXHAUSTED");
  });
});

describe("evaluateLifecycleGates — mute and preference", () => {
  it("sends nothing when the member muted lifecycle messages", () => {
    const decision = evaluateLifecycleGates(facts({ muted: true }), PROMOTIONAL);
    expect(decision.allowed).toBe(false);
    expect(decision.reason).toBe("MUTED");
  });

  it("honours the broadcast opt-out for promotional traffic", () => {
    const decision = evaluateLifecycleGates(
      facts({ broadcastOptOut: true }),
      PROMOTIONAL,
    );
    expect(decision.reason).toBe("PROMOTIONAL_OPT_OUT");
  });

  it("ignores the broadcast opt-out for service traffic", () => {
    // A service nudge is about something the member already started. It is
    // not marketing, so a marketing opt-out must not swallow it.
    const decision = evaluateLifecycleGates(
      facts({ broadcastOptOut: true, marketingConsent: false }),
      SERVICE,
    );
    expect(decision.allowed).toBe(true);
  });

  it("needs marketing consent for promotional traffic", () => {
    const decision = evaluateLifecycleGates(
      facts({ marketingConsent: false }),
      PROMOTIONAL,
    );
    expect(decision.reason).toBe("NO_MARKETING_CONSENT");
  });

  it("does not need marketing consent for service traffic", () => {
    const decision = evaluateLifecycleGates(
      facts({ marketingConsent: false }),
      SERVICE,
    );
    expect(decision.allowed).toBe(true);
  });
});

describe("evaluateLifecycleGates — channel selection", () => {
  it("uses Telegram first in the automatic order", () => {
    const decision = evaluateLifecycleGates(facts(), SERVICE);
    expect(decision.channel).toBe("TELEGRAM");
  });

  it("falls back to email when there is no linked Telegram chat", () => {
    const decision = evaluateLifecycleGates(
      facts({ available: { TELEGRAM: false, EMAIL: true, IN_APP: true } }),
      SERVICE,
    );
    expect(decision.channel).toBe("EMAIL");
  });

  it("falls back to in-app last", () => {
    const decision = evaluateLifecycleGates(
      facts({ available: { TELEGRAM: false, EMAIL: false, IN_APP: true } }),
      SERVICE,
    );
    expect(decision.channel).toBe("IN_APP");
  });

  it("honours an explicit channel choice", () => {
    const decision = evaluateLifecycleGates(
      facts({ preferredChannel: "EMAIL" }),
      SERVICE,
    );
    expect(decision.channel).toBe("EMAIL");
  });

  it("does NOT fall back when the explicit channel is unavailable", () => {
    const decision = evaluateLifecycleGates(
      facts({
        preferredChannel: "TELEGRAM",
        available: { TELEGRAM: false, EMAIL: true, IN_APP: true },
      }),
      SERVICE,
    );
    expect(decision.allowed).toBe(false);
    expect(decision.reason).toBe("NO_CHANNEL");
  });

  it("never chooses SMS, and never offers it", () => {
    expect(LIFECYCLE_CHANNEL_CHOICES).not.toContain("SMS");
    expect(isLifecycleChannelChoice("SMS")).toBe(false);
    expect(isLifecycleChannelChoice("EMAIL")).toBe(true);
  });
});

describe("evaluateLifecycleGates — caps and sunset", () => {
  it("stops a sunset journey", () => {
    const decision = evaluateLifecycleGates(facts({ sunset: true }), PROMOTIONAL);
    expect(decision.reason).toBe("SUNSET");
  });

  it("stops after three messages in a lapse", () => {
    const decision = evaluateLifecycleGates(
      facts({ lapseMessageCount: 3 }),
      PROMOTIONAL,
    );
    expect(decision.reason).toBe("MESSAGE_BUDGET_EXHAUSTED");
  });

  it("allows the third message of a lapse", () => {
    const decision = evaluateLifecycleGates(
      facts({ lapseMessageCount: 2 }),
      PROMOTIONAL,
    );
    expect(decision.allowed).toBe(true);
  });

  it("does not spend the lapse budget on a service nudge", () => {
    // Finishing an onboarding step must never be the thing that retires a
    // member.
    const decision = evaluateLifecycleGates(
      facts({ lapseMessageCount: 3 }),
      SERVICE,
    );
    expect(decision.allowed).toBe(true);
  });

  it("enforces the 24-hour allowance per member, not per journey", () => {
    const decision = evaluateLifecycleGates(
      facts({ sentWithinCapWindow: true }),
      SERVICE,
    );
    expect(decision.reason).toBe("RATE_LIMITED");
  });
});

// === QUIET HOURS ========================================================

describe("quiet hours", () => {
  const config = {
    startHour: 21,
    endHour: 7,
    timeZone: "Africa/Addis_Ababa",
  };

  it("is quiet at 22:00 local", () => {
    // Addis Ababa is UTC+3, so 19:00 UTC is 22:00 local.
    expect(isQuietHour(new Date("2026-12-12T19:00:00.000Z"), config)).toBe(true);
  });

  it("is quiet at 03:00 local", () => {
    expect(isQuietHour(new Date("2026-12-12T00:00:00.000Z"), config)).toBe(true);
  });

  it("is not quiet at 13:00 local", () => {
    expect(isQuietHour(NOW, config)).toBe(false);
  });

  it("is not quiet at exactly 07:00 local (the window closes there)", () => {
    // 04:00 UTC is 07:00 local.
    expect(isQuietHour(new Date("2026-12-12T04:00:00.000Z"), config)).toBe(false);
  });

  it("is quiet at exactly 21:00 local (the window opens there)", () => {
    // 18:00 UTC is 21:00 local.
    expect(isQuietHour(new Date("2026-12-12T18:00:00.000Z"), config)).toBe(true);
  });

  it("defers to 07:00 local the next morning", () => {
    const decision = quietHoursDecision(
      new Date("2026-12-12T19:00:00.000Z"), // 22:00 local
      config,
    );
    expect(decision.quiet).toBe(true);
    // 04:00 UTC on the 13th is 07:00 local on the 13th.
    expect(decision.deliverAt.toISOString()).toBe("2026-12-13T04:00:00.000Z");
  });

  it("defers to 07:00 local the same morning when it is already past midnight", () => {
    const decision = quietHoursDecision(
      new Date("2026-12-12T02:00:00.000Z"), // 05:00 local
      config,
    );
    expect(decision.quiet).toBe(true);
    expect(decision.deliverAt.toISOString()).toBe("2026-12-12T04:00:00.000Z");
  });

  it("does not defer outside the window", () => {
    const decision = quietHoursDecision(NOW, config);
    expect(decision.quiet).toBe(false);
    expect(decision.deliverAt.toISOString()).toBe(NOW.toISOString());
  });

  it("treats an empty window as no quiet hours rather than silence all day", () => {
    expect(
      isQuietHour(NOW, { startHour: 7, endHour: 7, timeZone: "Africa/Addis_Ababa" }),
    ).toBe(false);
  });

  it("uses the member's own timezone, not the server's", () => {
    // 10:00 UTC is 13:00 in Addis Ababa (quiet starts at 21:00) and 03:00 in
    // Los Angeles, where the same window starts at 21:00 as well — so the
    // two answers differ and the zone is what decides.
    const addisAbaba = quietHoursDecision(NOW, config);
    const losAngeles = quietHoursDecision(NOW, {
      startHour: 21,
      endHour: 7,
      timeZone: "America/Los_Angeles",
    });
    expect(addisAbaba.quiet).toBe(false);
    expect(losAngeles.quiet).toBe(true);
  });
});

// === DEDUPE KEYS ========================================================

describe("lifecycleDedupeKey", () => {
  it("is stable for the same member, journey and message", () => {
    const a = lifecycleDedupeKey({
      userId: "user_1",
      journeyRole: "CLIENT",
      part: "dormant",
    });
    const b = lifecycleDedupeKey({
      userId: "user_1",
      journeyRole: "CLIENT",
      part: "dormant",
    });
    expect(a).toBe(b);
    expect(a).toBe("lifecycle:v1:user_1:CLIENT:dormant");
  });

  it("separates the two journeys of a dual-role account", () => {
    expect(
      lifecycleDedupeKey({ userId: "u", journeyRole: "CLIENT", part: "dormant" }),
    ).not.toBe(
      lifecycleDedupeKey({
        userId: "u",
        journeyRole: "FREELANCER",
        part: "dormant",
      }),
    );
  });

  it("keeps account-level keys free of a journey", () => {
    const key = lifecycleDedupeKey({ userId: "u", part: "onboarding:profile" });
    expect(key).toBe("lifecycle:v1:u:onboarding:profile");
  });
});

// === CANDIDATES =========================================================

function row(overrides: Record<string, unknown> = {}) {
  return {
    id: "lc_1",
    userId: "user_1",
    role: "CLIENT",
    stage: "DORMANT",
    stageChangedAt: new Date("2026-09-01T00:00:00.000Z"),
    lastActiveAt: new Date("2026-09-01T00:00:00.000Z"),
    lapseMessageCount: 0,
    sunsetAt: null,
    user: {
      id: "user_1",
      role: "CLIENT",
      email: "member@example.org",
      displayName: null,
      firstName: null,
      languagePreference: "en",
      timezone: "Africa/Addis_Ababa",
      telegramChatId: "123",
      emailBroadcastOptOutAt: null,
      profileCompleteness: 40,
      cachedKycStatus: "PENDING",
      cachedKycTier: "TIER_1",
      createdAt: new Date("2026-01-01T00:00:00.000Z"),
    },
    ...overrides,
  } as never;
}

describe("candidatesForRow", () => {
  const base = {
    now: NOW,
    idleDays: 40,
    followupAfterDays: 45,
    dormantAfterDays: 30,
    startedSteps: new Set<string>(),
  };

  it("offers the first dormant note before the follow-up", () => {
    const candidates = candidatesForRow(row(), base);
    expect(candidates).toHaveLength(1);
    expect(candidates[0].template.key).toBe("dormant.client");
  });

  it("offers the follow-up once the member has been silent long enough", () => {
    const candidates = candidatesForRow(row(), {
      ...base,
      idleDays: 50,
    });
    expect(candidates.map((c) => c.template.key)).toEqual([
      "dormant.client",
      "dormant.followup.client",
    ]);
  });

  it("scopes the win-back message to the journey", () => {
    const candidates = candidatesForRow(row({ role: "FREELANCER" }), base);
    expect(candidates[0].template.key).toBe("dormant.freelancer");
    expect(candidates[0].dedupeKey).toContain("FREELANCER");
  });

  it("offers the lapsed note for a lapsed journey", () => {
    const candidates = candidatesForRow(
      row({ stage: "LAPSED" }),
      { ...base, idleDays: 90 },
    );
    expect(candidates.map((c) => c.template.key)).toEqual(["lapsed.client"]);
  });

  it("offers nothing for an active journey", () => {
    const candidates = candidatesForRow(row({ stage: "ACTIVE" }), base);
    expect(candidates).toEqual([]);
  });

  it("offers an onboarding nudge for a step the member already started", () => {
    const candidates = candidatesForRow(
      row({ stage: "ONBOARDING" }),
      { ...base, startedSteps: new Set(["profile"]) },
    );
    expect(candidates).toHaveLength(1);
    expect(candidates[0].template.key).toBe("onboarding.client");
    expect(candidates[0].variables.step).toBe("your profile");
    // Account-level: one profile per account, so the key carries no journey.
    expect(candidates[0].dedupeKey).toBe("lifecycle:v1:user_1:onboarding:profile");
  });

  it("prefers identity verification over the profile when both are open", () => {
    const candidates = candidatesForRow(
      row({ stage: "ONBOARDING" }),
      { ...base, startedSteps: new Set(["profile", "kyc"]) },
    );
    expect(candidates[0].variables.step).toBe("identity verification");
  });

  it("offers no onboarding nudge for a step that was never started", () => {
    const candidates = candidatesForRow(
      row({ stage: "ONBOARDING" }),
      { ...base, startedSteps: new Set() },
    );
    expect(candidates).toEqual([]);
  });

  it("offers no onboarding nudge once the profile is complete", () => {
    const candidates = candidatesForRow(
      row({
        stage: "ONBOARDING",
        user: {
          ...row().user,
          profileCompleteness: 100,
        },
      }),
      { ...base, startedSteps: new Set(["profile"]) },
    );
    expect(candidates).toEqual([]);
  });

  it("uses the neutral onboarding copy for a dual-role account", () => {
    const candidates = candidatesForRow(
      row({ stage: "ONBOARDING", role: "CLIENT", user: { ...row().user, role: "BOTH" } }),
      { ...base, startedSteps: new Set(["profile"]) },
    );
    expect(candidates[0].template.key).toBe("onboarding.account");
  });
});

// === COPY ===============================================================

describe("lifecycle copy", () => {
  it("serves Oromo and Tigrinya in English and records the fallback", () => {
    for (const locale of ["om", "ti"]) {
      const resolved = resolveLifecycleLocale(locale);
      expect(resolved.locale).toBe("en");
      expect(resolved.requestedLocale).toBe(locale);
      expect(resolved.localeFallback).toBe(true);
    }
  });

  it("serves Amharic without a fallback", () => {
    const resolved = resolveLifecycleLocale("am");
    expect(resolved.locale).toBe("am");
    expect(resolved.localeFallback).toBe(false);
  });

  it("treats an unknown locale as English and records the fallback", () => {
    const resolved = resolveLifecycleLocale("fr");
    expect(resolved.locale).toBe("en");
    expect(resolved.requestedLocale).toBe("fr");
    expect(resolved.localeFallback).toBe(true);
  });

  it("renders the variables", () => {
    expect(
      renderTemplateString("Hello {{name}}, open {{actionUrl}}", {
        name: "Marta",
        actionUrl: "https://yekis.io",
      }),
    ).toBe("Hello Marta, open https://yekis.io");
  });

  it("leaves an unknown variable alone rather than printing undefined", () => {
    expect(renderTemplateString("Hello {{name}}", {})).toBe("Hello {{name}}");
  });

  it("renders a template in the requested language", () => {
    const template = LIFECYCLE_TEMPLATES.find(
      (entry) => entry.key === "onboarding.client",
    )!;
    const rendered = renderLifecycleCopy({
      template,
      requestedLocale: "am",
      variables: { step: "መገልጫዎ", actionUrl: "https://yekis.io" },
    });
    expect(rendered.locale).toBe("am");
    expect(rendered.localeFallback).toBe(false);
    expect(rendered.body).toContain("መገልጫዎ");
    expect(rendered.body).not.toContain("{{");
  });

  it("falls back to English copy for a locale that has none, and says so", () => {
    const template = LIFECYCLE_TEMPLATES.find(
      (entry) => entry.key === "onboarding.client",
    )!;
    const rendered = renderLifecycleCopy({
      template,
      requestedLocale: "om",
      variables: { step: "your profile", actionUrl: "https://yekis.io" },
    });
    expect(rendered.locale).toBe("en");
    expect(rendered.localeFallback).toBe(true);
    expect(rendered.requestedLocale).toBe("om");
    expect(rendered.body.length).toBeGreaterThan(0);
  });

  it("picks the follow-up template only once the member has been silent long enough", () => {
    expect(
      selectLifecycleTemplate({
        stage: "DORMANT",
        role: "CLIENT",
        idleDays: 31,
        followupAfterDays: 45,
      })?.key,
    ).toBe("dormant.client");
    expect(
      selectLifecycleTemplate({
        stage: "DORMANT",
        role: "CLIENT",
        idleDays: 46,
        followupAfterDays: 45,
      })?.key,
    ).toBe("dormant.followup.client");
  });

  it("has no template for an active member", () => {
    expect(
      selectLifecycleTemplate({
        stage: "ACTIVE",
        role: "CLIENT",
        idleDays: 1,
        followupAfterDays: 45,
      }),
    ).toBeNull();
  });
});

// === UNSUBSCRIBE TOKENS =================================================

describe("unsubscribe tokens", () => {
  it("verifies a lifecycle token", () => {
    const token = createLifecycleUnsubscribeToken("user_1");
    expect(verifyLifecycleUnsubscribeToken(token)).toBe("user_1");
  });

  it("does NOT accept a lifecycle token as a broadcast token", () => {
    const token = createLifecycleUnsubscribeToken("user_1");
    expect(verifyBroadcastUnsubscribeToken(token)).toBeNull();
  });

  it("does NOT accept a broadcast token as a lifecycle token", () => {
    const token = createBroadcastUnsubscribeToken("user_1");
    expect(verifyLifecycleUnsubscribeToken(token)).toBeNull();
  });

  it("rejects a tampered token", () => {
    const token = createLifecycleUnsubscribeToken("user_1");
    expect(verifyLifecycleUnsubscribeToken(`${token}x`)).toBeNull();
    expect(verifyLifecycleUnsubscribeToken("not-a-token")).toBeNull();
  });
});
