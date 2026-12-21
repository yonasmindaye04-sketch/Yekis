// Consent-aware product analytics for the Yekis platform (marketing site,
// browser workspace, and Telegram Mini App shell): Google Analytics 4 and
// Microsoft Clarity.
//
// Loading rules (all must hold before gtag.js or clarity.js is injected):
//   1. Production build only (import.meta.env.PROD) — never loads from `vite dev`.
//      Local `vite preview` is also skipped unless the GA debug flag is set.
//   2. At least one identifier is configured through the environment — never
//      hardcoded, so dev/staging/prod can point at different properties:
//        VITE_GA_MEASUREMENT_ID  — GA4 measurement ID, "G-…"
//        VITE_CLARITY_PROJECT_ID — Clarity project ID, ten lowercase letters
//   3. The user has accepted analytics cookies in the consent banner
//      (localStorage "yekis_consent", see CookieBanner.tsx).
//
// The two tools are independent: each loads only when its own identifier is
// set. Clarity is loaded the same way gtag.js is — as an external script from
// the vendor's own origin — rather than by pasting its inline tag into
// index.html, because the production Content-Security-Policy forbids inline
// script (see vite.config.ts PRODUCTION_CSP).
//
// DebugView: open a production build with `?ga_debug=1` in the URL (or run
// `localStorage.setItem("yekis_ga_debug", "1")` and reload). GA events then
// send with debug_mode=true and surface in GA4 Admin → DebugView without
// polluting standard reports.
//
// PRIVACY: never put PII (emails, names, phone numbers, account identifiers)
// or user-specific amounts into event parameters. In dev builds a console
// warning is emitted if a parameter value looks like an email or phone number.
// Clarity masks input fields in every mode; the Clarity project itself should
// also stay on the strict masking mode (see apps/frontend/README.md).

const GA_MEASUREMENT_ID = (
  (import.meta.env.VITE_GA_MEASUREMENT_ID as string | undefined) ?? ""
).trim();

const CLARITY_PROJECT_ID = (
  (import.meta.env.VITE_CLARITY_PROJECT_ID as string | undefined) ?? ""
).trim();

type GtagFn = (...args: unknown[]) => void;
declare global {
  interface Window {
    dataLayer?: unknown[];
    gtag?: GtagFn;
    clarity?: ((command: string, ...args: unknown[]) => void) & {
      q?: unknown[][];
    };
  }
}

type EventParams = Record<string, string | number | boolean>;
/** "both" is the dual-role account (UserRole.BOTH), selectable at signup. */
export type UserType = "client" | "freelancer" | "both";
export type AuthFlow = "login" | "register" | "forgot-password" | "reset-password";

/**
 * True when a real GA4 measurement ID is configured via the environment.
 *
 * `G-XXXXXXXXXX` is the placeholder the GA console prints; it is rejected like
 * an empty value so a copied template never loads gtag.js against a dead ID.
 */
export function isAnalyticsConfigured(): boolean {
  return (
    /^G-[A-Z0-9]{4,}$/.test(GA_MEASUREMENT_ID) &&
    GA_MEASUREMENT_ID !== "G-XXXXXXXXXX"
  );
}

/**
 * True when a real Clarity project ID is configured via the environment.
 *
 * Clarity project IDs are ten lowercase letters (shown in Settings → Setup →
 * Install manually); anything else is a placeholder and never loads the tag.
 */
export function isClarityConfigured(): boolean {
  return /^[a-z]{10}$/.test(CLARITY_PROJECT_ID);
}

/** True when the user has previously accepted analytics cookies. */
export function hasAnalyticsConsent(): boolean {
  if (typeof window === "undefined") return false;
  try {
    const raw = window.localStorage.getItem("yekis_consent");
    if (!raw) return false;
    return JSON.parse(raw)?.analytics === true;
  } catch {
    return false;
  }
}

/**
 * True when the user has previously accepted marketing cookies.
 *
 * Only Clarity consumes this: its `ad_Storage` consent covers the Microsoft
 * Advertising id it shares a project with. GA4 keeps `ad_storage` denied
 * regardless, because no Google Ads product is configured for this site.
 */
export function hasMarketingConsent(): boolean {
  if (typeof window === "undefined") return false;
  try {
    const raw = window.localStorage.getItem("yekis_consent");
    if (!raw) return false;
    return JSON.parse(raw)?.marketing === true;
  } catch {
    return false;
  }
}

/** GA debug flag (`?ga_debug=1` or localStorage "yekis_ga_debug" = "1"). */
function isDebugSession(): boolean {
  if (typeof window === "undefined") return false;
  try {
    if (new URLSearchParams(window.location.search).get("ga_debug") === "1") {
      return true;
    }
    return window.localStorage.getItem("yekis_ga_debug") === "1";
  } catch {
    return false;
  }
}

function isLocalHostname(): boolean {
  if (typeof window === "undefined") return false;
  return ["localhost", "127.0.0.1", "[::1]"].includes(window.location.hostname);
}

/** Dev-only guardrail: warn when a param value smells like PII. */
function warnOnPossiblePii(eventName: string, params?: EventParams): void {
  if (!import.meta.env.DEV || !params) return;
  for (const [key, value] of Object.entries(params)) {
    const v = String(value);
    if (/@/.test(v) || /\+?\d[\d\s-]{7,}/.test(v)) {
      console.warn(
        `[analytics] Possible PII in event "${eventName}" param "${key}" — remove it.`,
      );
    }
  }
}

/** Injects an external vendor script once; `fetchpriority` keeps it off the critical path. */
function loadVendorScript(url: string): void {
  if (document.querySelector(`script[src="${url}"]`)) return;
  const script = document.createElement("script");
  script.async = true;
  // Analytics is never needed for the first paint or first input; keep it from
  // competing with the app bundle and the fonts (Modern Web Guidance:
  // deprioritise non-essential scripts).
  script.setAttribute("fetchpriority", "low");
  script.src = url;
  document.head.appendChild(script);
}

function initGtag(): void {
  // Load gtag.js dynamically.
  loadVendorScript(
    `https://www.googletagmanager.com/gtag/js?id=${GA_MEASUREMENT_ID}`,
  );

  // Initialize gtag — MUST be assigned to window: GA's script replaces the
  // dataLayer push target, and trackEvent() relies on window.gtag existing.
  window.dataLayer = window.dataLayer || [];
  const gtag: GtagFn = (...args: unknown[]) => {
    window.dataLayer!.push(args);
  };
  window.gtag = gtag;
  gtag("js", new Date());
  gtag("config", GA_MEASUREMENT_ID, {
    send_page_view: false, // SPA — page views are sent explicitly on view changes
    // SameSite=Lax, not GA's default "SameSite=None;Secure".
    //
    // GA4 defaults its _ga cookies to SameSite=None, which sends them on
    // every cross-site request — a cookie scoped wider than the site needs,
    // and a finding an OWASP ZAP scan flags on every page load. The
    // measurement here is first-party only (no cross-site tagging), so Lax
    // keeps the same first-party behaviour with a far smaller blast radius.
    cookie_flags: "SameSite=Lax",
    ...(debugMode ? { debug_mode: true } : {}),
  });
}

/** Access consent per project settings (Settings → Setup → Cookies). */
export type ClarityConsent = { analytics: boolean; ads: boolean };

/**
 * Tells Clarity whether it may set its own cookies (ConsentV2 API).
 *
 * This banner's "marketing" choice is the ad-storage consent; "analytics" is
 * the analytics-storage consent. Clarity drops existing `_clck`/`_clsk` and
 * restarts cookieless when analytics storage is denied. ConsentV2 defaults to
 * denied for both until this call arrives.
 */
export function setClarityConsent(consent: ClarityConsent): void {
  if (typeof window === "undefined" || typeof window.clarity !== "function") {
    return;
  }
  window.clarity("consentv2", {
    ad_Storage: consent.ads ? "granted" : "denied",
    analytics_Storage: consent.analytics ? "granted" : "denied",
  });
}

/** Clarity's stub, as its own inline tag defines it: queue until clarity.js replays `q`. */
function createClarityStub(): NonNullable<Window["clarity"]> {
  const queue: unknown[][] = [];
  const stub = (...args: unknown[]) => {
    queue.push(args);
  };
  return Object.assign(stub, { q: queue }) as unknown as NonNullable<
    Window["clarity"]
  >;
}

function initClarity(consent: ClarityConsent): void {
  // Clarity's own tag is an inline snippet. The production CSP forbids inline
  // script, so the snippet's stub is installed here instead: every command is
  // pushed onto `clarity.q`, which clarity.js replays on load — which is what
  // lets the consent call below be the FIRST command Clarity ever sees, before
  // it has had a chance to set a cookie.
  if (!window.clarity) {
    window.clarity = createClarityStub();
    loadVendorScript(`https://www.clarity.ms/tag/${CLARITY_PROJECT_ID}`);
  }

  setClarityConsent(consent);
}

let initialized = false;
let debugMode = false;
let gtagActive = false;
let clarityActive = false;

export function initAnalytics(): void {
  if (initialized) return;
  if (typeof window === "undefined") return;

  // Gate 1: production builds only (vite dev serves import.meta.env.DEV). Local
  // preview (localhost) is skipped too, unless a debug session is requested so
  // DebugView verification stays possible from `vite preview`.
  debugMode = isDebugSession();
  if (!import.meta.env.PROD) return;
  if (isLocalHostname() && !debugMode) return;

  // Gate 2: at least one real identifier must be configured via env.
  const gaConfigured = isAnalyticsConfigured();
  const clarityConfigured = isClarityConfigured();
  if (!gaConfigured && !clarityConfigured) return;

  // Gate 3: analytics cookie consent.
  if (!hasAnalyticsConsent()) return;

  if (gaConfigured) {
    initGtag();
    gtagActive = true;
  }
  if (clarityConfigured) {
    // The banner's analytics flag is consent for measured product analytics;
    // its marketing flag maps to Clarity's ad storage. Both were read from the
    // same stored record that admitted this call, so a visitor who granted
    // marketing earlier is not silently downgraded to cookieless on reload.
    initClarity({ analytics: true, ads: hasMarketingConsent() });
    clarityActive = true;
  }

  initialized = true;
}

/** Whether any vendor script is live in this session (config + consent + prod gates passed). */
export function isAnalyticsActive(): boolean {
  return initialized;
}

/** Whether gtag.js is live in this session. */
export function isGtagActive(): boolean {
  return gtagActive;
}

/** Whether Microsoft Clarity is live in this session. */
export function isClarityActive(): boolean {
  return clarityActive;
}

// Track custom conversion/funnel events.
export function trackEvent(eventName: string, params?: EventParams): void {
  if (import.meta.env.DEV) {
    // Local visibility into what would be tracked without sending anything.
    console.debug(`[analytics] ${eventName}`, params ?? {});
    warnOnPossiblePii(eventName, params);
  }
  if (!initialized) return;
  if (typeof window === "undefined" || typeof window.gtag !== "function") return;
  window.gtag("event", eventName, params);
}

/**
 * Records the current SPA screen for Microsoft Clarity.
 *
 * Clarity is built for multi-page sites; this app keeps its route in React
 * state (and a virtual path), so Clarity would otherwise see one page for the
 * whole session. A virtual-navigation page_view tells it a screen changed, so
 * recordings and heatmaps split per screen. `page` must be a virtual path such
 * as "/faq" or "/app/wallet" — never query strings or ids.
 */
export function trackClarityPageView(page: string): void {
  if (!clarityActive) return;
  if (typeof window === "undefined" || typeof window.clarity !== "function") {
    return;
  }
  const path = page.startsWith("/") ? page : `/${page}`;
  window.clarity("set", "virtual_page", path);
  window.clarity("event", "page_view");
}

// Predefined funnel/engagement events. Keep every parameter PII-free.
export const events = {
  // --- Auth funnel ---
  signupStarted: (params?: { method?: "email" | "mobile" | "telegram"; user_type?: UserType }) =>
    trackEvent("signup_started", params),
  signupCompleted: (userType: UserType) =>
    trackEvent("signup_completed", { user_type: userType }),
  login: (method: "email" | "mobile" | "telegram" | "google" | "apple" | "facebook") =>
    trackEvent("login", { method }),
  authAbandoned: (flow: AuthFlow) =>
    trackEvent("auth_abandoned", { flow }),

  // --- Marketplace funnel ---
  jobPosted: () => trackEvent("job_posted"),
  proposalSubmitted: () => trackEvent("proposal_submitted"),
  contractSigned: (userType: UserType) =>
    trackEvent("contract_signed", { user_type: userType }),
  escrowFunded: (source: "contract_milestone" | "gig_order") =>
    trackEvent("escrow_funded", { source }),
  milestoneDelivered: () => trackEvent("milestone_delivered"),
  milestoneAccepted: () => trackEvent("milestone_accepted"),
  payoutRequested: () => trackEvent("payout_requested"),
  payoutCompleted: (provider: string) =>
    trackEvent("payout_completed", { provider }),

  // --- Marketing site engagement ---
  ctaClicked: (label: "hire" | "work") =>
    trackEvent("cta_clicked", { cta_label: label }),
  languageChanged: (lang: "en" | "am" | "om" | "ti") =>
    trackEvent("language_changed", { language: lang }),
  faqExpanded: (question: string) =>
    trackEvent("faq_expanded", { question }),

  // --- SPA page views (sent manually since send_page_view is off) ---
  // `page` is a virtual path ("/", "/faq", "/app/wallet", ...) because the app
  // keeps its own router state instead of changing the URL on navigation.
  pageView: (page: string, title?: string) => {
    trackEvent("page_view", {
      page_name: page,
      page_title: title || document.title,
      page_location:
        typeof window !== "undefined"
          ? window.location.origin + (page.startsWith("/") ? page : `/${page}`)
          : page,
    });
    trackClarityPageView(page);
  },
};
