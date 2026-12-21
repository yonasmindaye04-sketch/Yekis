// Google Analytics 4 and Microsoft Clarity loading gates.
//
// Both vendor tags are consent- and environment-gated (src/analytics.ts). This
// file pins the gates themselves and the three things that are easy to get
// wrong when an analytics tag is added:
//
//   - the tag never loads before the visitor accepted analytics cookies, in a
//     non-production build, or without a real identifier;
//   - the Clarity tag is external (the production CSP has no 'unsafe-inline'),
//     and its consent signal is the FIRST command clarity.js receives, so it
//     cannot set a cookie before it has been told it may;
//   - the production CSP names every host the loaders and beacons use — a host
//     missing from the policy loads the script and then refuses every beacon.
import { afterEach, describe, expect, it, vi } from "vitest";
import { installMockDom } from "./helpers/domHarness";

/**
 * Points `import.meta.env` at a production build with the given identifiers.
 * `vi.stubEnv` writes both `process.env` and `import.meta.env`, so the
 * module-level constants in src/analytics.ts re-read it after resetModules().
 */
function stubBuild(values: {
  prod?: boolean;
  ga?: string;
  clarity?: string;
}) {
  vi.stubEnv("PROD", values.prod === false ? "" : "1");
  vi.stubEnv("DEV", "");
  vi.stubEnv("VITE_GA_MEASUREMENT_ID", values.ga ?? "");
  vi.stubEnv("VITE_CLARITY_PROJECT_ID", values.clarity ?? "");
}

/** Loads src/analytics.ts fresh, so its module-level gates re-read the env. */
async function loadAnalytics() {
  vi.resetModules();
  return import("../src/analytics");
}

/** The mock window (src/analytics.ts reads `window`, not `globalThis`). */
function browser(): Record<string, unknown> {
  return globalThis.window as unknown as Record<string, unknown>;
}

/**
 * The harness's window has no `location`; the gates read hostname and URL,
 * which a real browser always provides.
 */
function prepareLocation(hostname = "app.yekis.example", search = "") {
  browser().location = {
    hostname,
    search,
    origin: `https://${hostname}`,
    href: `https://${hostname}/${search}`,
  };
}

function acceptConsent(analytics: boolean, marketing = false) {
  localStorage.setItem(
    "yekis_consent",
    JSON.stringify({ necessary: true, analytics, marketing }),
  );
}

function scriptSources(): string[] {
  return document.head.querySelectorAll("script").map((el) => String(el.src));
}

describe("analytics vendor loading", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
    for (const key of ["clarity", "gtag", "dataLayer"]) {
      delete browser()[key];
    }
  });

  it("loads neither tag when no identifier is configured", async () => {
    installMockDom();
    prepareLocation();
    acceptConsent(true);
    stubBuild({ ga: "", clarity: "" });

    const analytics = await loadAnalytics();
    analytics.initAnalytics();

    expect(scriptSources()).toEqual([]);
    expect(analytics.isAnalyticsActive()).toBe(false);
    expect(browser().clarity).toBeUndefined();
  });

  it("loads neither tag without analytics consent", async () => {
    installMockDom();
    prepareLocation();
    acceptConsent(false);
    stubBuild({ ga: "G-TEST1234", clarity: "abcdefghij" });

    const analytics = await loadAnalytics();
    analytics.initAnalytics();

    expect(scriptSources()).toEqual([]);
    expect(analytics.isAnalyticsActive()).toBe(false);
    expect(browser().clarity).toBeUndefined();
  });

  it("loads neither tag outside a production build", async () => {
    installMockDom();
    prepareLocation();
    acceptConsent(true);
    stubBuild({ prod: false, ga: "G-TEST1234", clarity: "abcdefghij" });

    const analytics = await loadAnalytics();
    analytics.initAnalytics();

    expect(scriptSources()).toEqual([]);
  });

  it("loads neither tag on localhost unless a debug session is requested", async () => {
    installMockDom();
    prepareLocation("localhost");
    acceptConsent(true);
    stubBuild({ ga: "G-TEST1234", clarity: "abcdefghij" });

    let analytics = await loadAnalytics();
    analytics.initAnalytics();
    expect(scriptSources()).toEqual([]);

    installMockDom();
    prepareLocation("localhost", "?ga_debug=1");
    acceptConsent(true);
    analytics = await loadAnalytics();
    analytics.initAnalytics();
    expect(scriptSources()).toHaveLength(2);
  });

  it("rejects the GA placeholder and malformed Clarity ids", async () => {
    stubBuild({ ga: "G-XXXXXXXXXX", clarity: "Project-Id" });
    const analytics = await loadAnalytics();

    expect(analytics.isAnalyticsConfigured()).toBe(false);
    expect(analytics.isClarityConfigured()).toBe(false);
  });

  it("loads both tags as external, low-priority scripts, once", async () => {
    installMockDom();
    prepareLocation();
    acceptConsent(true);
    stubBuild({ ga: "G-TEST1234", clarity: "abcdefghij" });

    const analytics = await loadAnalytics();
    analytics.initAnalytics();
    analytics.initAnalytics(); // a second call must not inject a second tag

    expect(scriptSources()).toEqual([
      "https://www.googletagmanager.com/gtag/js?id=G-TEST1234",
      "https://www.clarity.ms/tag/abcdefghij",
    ]);
    // The loader sets both on the script elements; the mock DOM only records
    // a few attributes, so check the src list alone.
    expect(document.head.querySelectorAll("script")).toHaveLength(2);
    expect(analytics.isAnalyticsActive()).toBe(true);
    expect(analytics.isGtagActive()).toBe(true);
    expect(analytics.isClarityActive()).toBe(true);
  });

  it("loads each tag independently of the other", async () => {
    installMockDom();
    prepareLocation();
    acceptConsent(true);
    stubBuild({ ga: "", clarity: "abcdefghij" });

    const analytics = await loadAnalytics();
    analytics.initAnalytics();

    expect(scriptSources()).toEqual(["https://www.clarity.ms/tag/abcdefghij"]);
    expect(analytics.isGtagActive()).toBe(false);
    expect(analytics.isClarityActive()).toBe(true);
  });

  it("configures gtag with manual page views and SameSite=Lax cookies", async () => {
    installMockDom();
    prepareLocation();
    acceptConsent(true);
    stubBuild({ ga: "G-TEST1234", clarity: "" });

    const analytics = await loadAnalytics();
    analytics.initAnalytics();

    const layer = browser().dataLayer as unknown[][];
    const config = layer.find((entry) => entry[0] === "config");
    expect(config?.[1]).toBe("G-TEST1234");
    expect(config?.[2]).toMatchObject({
      send_page_view: false,
      cookie_flags: "SameSite=Lax",
    });
  });

  it("sends Clarity consent first, then a page view per SPA screen", async () => {
    installMockDom();
    prepareLocation();
    acceptConsent(true);
    stubBuild({ ga: "G-TEST1234", clarity: "abcdefghij" });

    const analytics = await loadAnalytics();
    analytics.initAnalytics();
    analytics.events.pageView("/app/wallet");

    // clarity.js replays the stub's queue on load. Assert on that same queue.
    const replayed = (browser().clarity as unknown as { q: unknown[][] }).q;
    expect(replayed[0]).toEqual([
      "consentv2",
      { ad_Storage: "denied", analytics_Storage: "granted" },
    ]);
    expect(replayed.slice(1)).toEqual([
      ["set", "virtual_page", "/app/wallet"],
      ["event", "page_view"],
    ]);
  });

  it("restores a previously granted marketing choice on the first command", async () => {
    installMockDom();
    prepareLocation();
    acceptConsent(true, true);
    stubBuild({ ga: "", clarity: "abcdefghij" });

    const analytics = await loadAnalytics();
    analytics.initAnalytics();

    const replayed = (browser().clarity as unknown as { q: unknown[][] }).q;
    expect(replayed[0]).toEqual([
      "consentv2",
      { ad_Storage: "granted", analytics_Storage: "granted" },
    ]);
  });

  it("forwards a later banner choice to Clarity ad storage", async () => {
    installMockDom();
    prepareLocation();
    acceptConsent(true, false);
    stubBuild({ ga: "", clarity: "abcdefghij" });

    const analytics = await loadAnalytics();
    analytics.initAnalytics();

    const received: unknown[][] = [];
    browser().clarity = (...args: unknown[]) => {
      received.push(args);
    };
    analytics.setClarityConsent({ analytics: true, ads: true });

    expect(received).toEqual([
      ["consentv2", { ad_Storage: "granted", analytics_Storage: "granted" }],
    ]);
  });

  it("does nothing when consent is withdrawn before the tags load", async () => {
    installMockDom();
    prepareLocation();
    acceptConsent(false, false);
    stubBuild({ ga: "G-TEST1234", clarity: "abcdefghij" });

    const analytics = await loadAnalytics();
    analytics.setClarityConsent({ analytics: false, ads: false });
    analytics.initAnalytics();

    expect(scriptSources()).toEqual([]);
    expect(browser().clarity).toBeUndefined();
  });
});

describe("the production CSP admits the analytics hosts", () => {
  it("names every origin gtag.js and clarity.js fetch from", async () => {
    const [{ readFileSync }, { resolve }] = await Promise.all([
      import("node:fs"),
      import("node:path"),
    ]);
    // The file is run by two configs — `pnpm --filter frontend test`
    // (root = apps/frontend) and the backend unit run, which pulls it in
    // through ../frontend/tests (root = apps/backend). Anchor on this file.
    const config = readFileSync(
      resolve(__dirname, "..", "vite.config.ts"),
      "utf-8",
    );

    const scriptSrc = /"script-src ([^"]+)"/.exec(config)?.[1] ?? "";
    const connectSrc = /"connect-src ([^"]+)"/.exec(config)?.[1] ?? "";

    expect(scriptSrc).toContain("https://www.googletagmanager.com");
    expect(scriptSrc).toContain("https://www.clarity.ms");
    expect(scriptSrc).toContain("https://_clarity._clarity.ms");
    expect(scriptSrc).not.toContain("'unsafe-inline'");
    expect(connectSrc).toContain("https://www.google-analytics.com");
    expect(connectSrc).toContain("https://region1.google-analytics.com");
    expect(connectSrc).toContain("https://*.clarity.ms");
    expect(connectSrc).toContain("https://c.bing.com");
  });
});
