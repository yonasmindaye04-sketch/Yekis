// === IMPORTS ===
import dotenv from "dotenv";
import path from "node:path";
import { z } from "zod";

// Load .env from apps/backend/.env, repo root, and current working directory.
// (Derived from process.cwd() rather than import.meta.url — the project builds
// as CommonJS under NodeNext, where import.meta is not permitted.)
const envPaths = [
  path.resolve(process.cwd(), ".env"), // run from apps/backend
  path.resolve(process.cwd(), "apps/backend/.env"), // run from repo root
  path.resolve(process.cwd(), "../../.env"), // monorepo parent fallback
];

for (const envPath of envPaths) {
  dotenv.config({ path: envPath, override: false });
}

// Fail fast on startup if required config is missing — better than a
// confusing runtime error three requests into production.
/**
 * Service Agreement Clause 2.2(b): the Freelancer is paid automatically when
 * seven (7) calendar days elapse from submission without the Client raising
 * a Dispute. Exported so the value can be asserted in tests instead of being
 * duplicated as a literal.
 */
export const AUTO_RELEASE_WINDOW_DAYS_DEFAULT = 7;

/**
 * Treat a blank value as unset.
 *
 * `.env.example` lists every optional key with an empty right-hand side so an
 * operator can see the whole surface. Without this wrapper a copied `.env`
 * coerces `""` to `0` and trips `.positive()`, or fails a URL check, on a key
 * that was deliberately left alone — a boot failure caused only by the
 * documentation of the setting.
 */
const blankToUndefined = <T extends z.ZodTypeAny>(schema: T) =>
  z.preprocess(
    (value) =>
      typeof value === "string" && value.trim() === "" ? undefined : value,
    schema,
  );

const EnvSchema = z.object({
  NODE_ENV: z
    // "staging" was missing, and that gap was load-bearing. The safety checks
    // key off NODE_ENV, so a staging deployment configured with
    // NODE_ENV=staging failed validation outright — and a staging box left on
    // "development" tripped none of them at all, including the ones that refuse
    // to boot with a mock KYC provider or a disabled rate limiter. The second
    // case is the dangerous one: a production hostname running development
    // semantics is exactly the misconfiguration this enum could not express.
    .enum(["development", "test", "staging", "production"])
    .default("development"),
  PORT: z.coerce.number().default(4000),

  DATABASE_URL: z.string().min(1, "DATABASE_URL is required"),
  REDIS_URL: z.string().min(1, "REDIS_URL is required"),

  JWT_ACCESS_SECRET: z
    .string()
    .min(32, "JWT_ACCESS_SECRET must be at least 32 chars"),
  JWT_REFRESH_SECRET: z
    .string()
    .min(32, "JWT_REFRESH_SECRET must be at least 32 chars"),
  JWT_ACCESS_TTL: z.string().default("1h"),
  JWT_REFRESH_TTL: z.string().default("30d"),
  // F-01: guest-support tokens are signed with a SEPARATE key so they cannot
  // ever verify as an access token. Sharing JWT_ACCESS_SECRET is what turned
  // a support ticket into an account takeover.
  GUEST_SUPPORT_JWT_SECRET: z
    .string()
    .min(32, "GUEST_SUPPORT_JWT_SECRET must be at least 32 chars")
    .optional(),

  OBJECT_STORE_ENDPOINT: z.string().min(1),
  OBJECT_STORE_BUCKET: z.string().min(1),
  OBJECT_STORE_ACCESS_KEY: z.string().min(1),
  OBJECT_STORE_SECRET_KEY: z.string().min(1),
  /**
   * The region the object store is addressed as.
   *
   * S3-compatible stores mostly ignore it, but not all of them do, and a
   * mismatch is a confusing 400 rather than an obvious failure. MinIO and
   * the local development setup answer to anything, so the default keeps
   * the previous behaviour ("us-east-1"). A hosted store in another region
   * — AletCloud's is `et-addis-1` — sets this to its own region.
   */
  OBJECT_STORE_REGION: z.string().default("us-east-1"),
  /**
   * Whether to address the object store path-style
   * (`https://endpoint/bucket/key`) rather than virtual-host-style
   * (`https://bucket.endpoint/key`).
   *
   * MinIO requires path-style, so the default keeps it. A hosted
   * S3-compatible endpoint may only offer virtual-host style, in which case
   * this is set to false.
   */
  OBJECT_STORE_FORCE_PATH_STYLE: z
    .enum(["true", "false"])
    .default("true")
    .transform((v) => v === "true"),

  /**
   * Serves the built frontend from the API process.
   *
   * Off by default: in development the SPA is served by Vite, and the API is
   * a JSON service. It is turned on in a container deployment, where the
   * two have to share an origin for the Telegram Mini App to load at all
   * (see `lib/staticSite.ts`).
   */
  SERVE_FRONTEND: z
    .enum(["true", "false"])
    .default("false")
    .transform((v) => v === "true"),
  /**
   * Where the built frontend lives. Unset, it is looked up next to the
   * compiled backend (see `resolveFrontendDistDir()`).
   */
  FRONTEND_DIST_DIR: z.string().optional(),

  /**
   * Whether the HSTS header carries `includeSubDomains`.
   *
   * On a dedicated hostname this is right. On a shared platform hostname —
   * an app served from `<name>.app.aletcloud.com` — it is not: the browser
   * would then require HTTPS for every sibling subdomain of
   * `app.aletcloud.com`, which belong to other tenants. Set it to false
   * there.
   */
  HSTS_INCLUDE_SUBDOMAINS: z
    .enum(["true", "false"])
    .default("true")
    .transform((v) => v === "true"),

  // ── Telebirr C2B Web Checkout credentials ──
  // Which Telebirr environment these credentials belong to. Required whenever
  // ANY Telebirr credential is set, so a deployment can never be ambiguous
  // about whether it is pointed at the test or the live gateway.
  TELEBIRR_ENV: z.enum(["sandbox", "production"]).optional(),
  // Gateway base URL. No schema default: the value is derived from
  // TELEBIRR_ENV after parsing (see resolveTelebirrUrls). In production it
  // must be supplied explicitly and must not be the developer-portal host —
  // assertProductionSafety refuses to boot otherwise.
  TELEBIRR_BASE_URL: z.string().optional(),
  // Web checkout base URL. Same rules as TELEBIRR_BASE_URL.
  TELEBIRR_WEB_BASE_URL: z.string().optional(),
  // Fabric App Key — sent as X-APP-Key header
  TELEBIRR_FABRIC_APP_ID: z.string().optional(),
  // Secret for obtaining the fabric token
  TELEBIRR_APP_SECRET: z.string().optional(),
  // Merchant App ID — used as appid in order payloads
  TELEBIRR_MERCHANT_APP_ID: z.string().optional(),
  // 6-digit merchant shortcode / till number
  TELEBIRR_MERCHANT_CODE: z.string().optional(),
  // RSA PKCS#8 PEM private key for signing requests
  TELEBIRR_PRIVATE_KEY: z.string().optional(),
  // Telebirr's RSA public key for verifying webhook signatures
  TELEBIRR_PUBLIC_KEY: z.string().optional(),
  // Server-to-server webhook callback URL
  TELEBIRR_NOTIFY_URL: z.string().optional(),
  // Browser redirect URL after payment completion
  TELEBIRR_REDIRECT_URL: z.string().optional(),
  // Payment link expiry (Telebirr format, e.g. "120m")
  TELEBIRR_TIMEOUT_EXPRESS: z.string().default("120m"),

  // Per-rail switches for automated checkout. Telebirr is the only connected
  // rail, so it needs no flag. CBE Birr and M-Pesa have no approved merchant
  // API; their clients always throw. These stay false so the route answers
  // 400 PROVIDER_NOT_AVAILABLE rather than pretending a rail is temporarily
  // down. Flip one only when the integration is genuinely live.
  CBE_BIRR_CHECKOUT_ENABLED: z
    .enum(["true", "false"])
    .default("false")
    .transform((v) => v === "true"),
  MPESA_CHECKOUT_ENABLED: z
    .enum(["true", "false"])
    .default("false")
    .transform((v) => v === "true"),

  // Disables the API rate limiter. See assertProductionSafety: refused in
  // production. Set to true only by apps/backend/tests/setup-env.ts.
  RATE_LIMIT_DISABLED: z
    .enum(["true", "false"])
    .default("false")
    .transform((v) => v === "true"),
  // Prefix for limiter keys. A suite that exercises the limiter sets its own so
  // its counters cannot collide with another suite's in the same process.
  RATE_LIMIT_KEY_PREFIX: z.string().default(""),

  SMS_ETHIOPIA_API_KEY: z.string().optional(),

  // ── SMS gateways ─────────────────────────────────────────────────────
  // SMS_ETHIOPIA_API_KEY is a paid national aggregator and the deployment has
  // no key, which left phone verification with the Telegram bot as its only
  // channel. Any of the gateways below sends through an ordinary Android
  // phone's SIM at no per-message cost, so a member without a linked chat can
  // still prove a number. The first configured provider wins unless
  // SMS_PROVIDER names one. See modules/notifications/sms.client.ts.
  SMS_PROVIDER: z.enum(["smsethiopia", "textbee", "smsgate", "httpsms"]).optional(),
  // textbee (https://textbee.dev) -- api key, and the device's gateway id.
  TEXTBEE_API_KEY: z.string().optional(),
  TEXTBEE_GATEWAY_ID: z.string().optional(),
  TEXTBEE_BASE_URL: z.string().url().optional(),
  // SMSGate (https://sms-gate.app) -- Basic auth user/password of an API token.
  SMSGATE_USERNAME: z.string().optional(),
  SMSGATE_PASSWORD: z.string().optional(),
  SMSGATE_BASE_URL: z.string().url().optional(),
  // httpSMS (https://httpsms.com) -- api key and the sending phone's number.
  HTTPSMS_API_KEY: z.string().optional(),
  HTTPSMS_FROM: z.string().optional(),

  // ── Staff provisioning ────────────────────────────────────────────────
  // See apps/backend/src/bootstrap/admin.ts and docs/ADMIN_ACCESS.md.
  //
  // Both must be set for anything to happen; the bootstrap refuses to touch
  // an existing account and refuses to mint a second full-access
  // administrator while one exists. The password lives only in the host's
  // environment — it is never written to a file, a log line or the
  // repository. Unset both once the account exists.
  ADMIN_BOOTSTRAP_EMAIL: z.string().optional(),
  ADMIN_BOOTSTRAP_PASSWORD: z.string().optional(),
  ADMIN_BOOTSTRAP_ALLOW_ADDITIONAL: z.enum(["true", "false"]).optional(),
  ADMIN_BOOTSTRAP_RESET: z.enum(["true", "false"]).optional(),

  // ── Demo / test data cleanup ──────────────────────────────────────────
  // See apps/backend/src/bootstrap/demoCleanup.ts and docs/ADMIN_ACCESS.md.
  //
  // One-off, operator-driven removal of the seeded demo world and the
  // RFC 2606 `@example.com` verification accounts. "dry-run" reports the
  // plan and deletes nothing; "confirm" performs the delete. The engine
  // refuses any row shared with an account that is not a target, and never
  // touches admin@yekis.et. Unset the variable once the data is gone.
  DEMO_CLEANUP: z.enum(["dry-run", "confirm"]).optional(),

  TELEGRAM_BOT_TOKEN: z
    .string()
    .transform((val) =>
      val
        .trim()
        .replace(/^["']|["']$/g, "")
        .trim(),
    )
    .pipe(z.string().min(1))
    .optional()
    .or(z.literal("").transform(() => undefined)),
  TELEGRAM_WEBHOOK_URL: z.string().optional(),
  TELEGRAM_WEBHOOK_SECRET: z.string().optional(),
  /**
   * Which Telegram *environment* this process speaks to: dev, staging or prod.
   *
   * This is separate from NODE_ENV on purpose. The single most damaging
   * misconfiguration available in this system is running the production bot
   * token against a locally tweaked build — it makes the local code the
   * authority for real members' money and KYC decisions. Long polling is
   * therefore permitted ONLY when this is "dev" (see assertProductionSafety).
   */
  TELEGRAM_ENV: z.enum(["dev", "staging", "prod"]).optional(),
  /**
   * Explicit opt-in to long polling. Defaults to true only when
   * TELEGRAM_ENV=dev (see resolvePolling). In staging/prod it must stay false,
   * and assertProductionSafety refuses to boot if it is not.
   */
  TELEGRAM_POLLING_ENABLED: z
    .string()
    .optional()
    .transform((v) => v === "true"),
  // Per-call budget for Telegram Bot API requests. Node's fetch has no default
  // timeout, so an unreachable api.telegram.org (firewall DROP, dead route)
  // leaves the promise pending forever — which silently prevented the bot from
  // ever starting to poll. Long polling is allowed a longer budget
  // automatically. Default 10000ms.
  TELEGRAM_API_TIMEOUT_MS: z.coerce.number().int().positive().default(10_000),
  // Served to the client so the login widget and deep links always target the
  // deployed bot. Without it the frontend falls back to a hardcoded handle.
  TELEGRAM_BOT_USERNAME: z.string().optional(),
  /**
   * Channel delivery for the broadcast center. Disabled by default: the console
   * then shows no channel target and refuses a broadcast that selects one.
   */
  PUBLISHING_ENABLED: z
    .string()
    .optional()
    .transform((v) => v === "true"),
  /**
   * Comma-separated allow-list of channels the bot may post to, for example
   * `@yekis_channel` or a numeric `-100...` chat id. This is the only set of
   * targets the API accepts; the bot must be an administrator of each one.
   */
  PUBLISHING_ALLOWED_CHANNELS: z.string().optional(),
  /**
   * Kill switch for the publish pipeline (`modules/publishing/`): when a gig
   * passes staff moderation into ACTIVE, or a client posts a job brief, the bot
   * announces it in the channels above. Unset means OFF, so enabling channel
   * announcements is a deliberate act rather than a side effect of the bot
   * running. Flipping it on or off needs no code change.
   */
  PUBLISH_CHANNEL_ANNOUNCEMENTS: z
    .string()
    .optional()
    .transform((v) => v === "true"),
  /**
   * Optional discussion group that every new job brief is also posted to.
   * Same format as PUBLISHING_ALLOWED_CHANNELS (`@name` or `-100...`); the bot
   * must be an administrator there. Unset means "channels only".
   */
  PUBLISHING_JOB_CHAT_ID: z.string().optional(),
  // Social sign-in (oauth.service.ts). Each provider independently gated:
  // unset = button hidden client-side + endpoint returns 503.
  APPLE_CLIENT_ID: z.string().optional(),
  FACEBOOK_APP_ID: z.string().optional(),
  FACEBOOK_APP_SECRET: z.string().optional(),
  // The dev frontend runs on port 3000 (apps/frontend/vite.config.ts). The
  // old default of 5173 pointed at a port this project does not use, so the
  // API's CORS allowlist rejected the SPA's cross-origin calls in a setup
  // where VITE_API_BASE_URL points straight at the API.
  FRONTEND_URL: z.string().default("http://localhost:3000"),
  /**
   * Public https origin of THIS API, with no trailing path.
   *
   * Kept separate from FRONTEND_URL because they are different services and
   * conflating them is how machine-to-machine callbacks end up pointing at a
   * CDN or SPA host that cannot route them:
   *
   *   API_PUBLIC_URL   provider callbacks (Telebirr notify_url, CBE/MPESA
   *                    return URLs). Required in production. Never a
   *                    user-facing link.
   *   FRONTEND_URL     user-facing redirects (payment return, reset-password
   *                    email, bot "open the web app" buttons).
   *
   * Building a provider notify_url from FRONTEND_URL means money-confirming
   * webhooks arrive at whatever serves the marketing site — and if that host
   * ever changes, or a staging FRONTEND_URL is left in place, settlement breaks
   * silently rather than loudly.
   */
  API_PUBLIC_URL: z.string().optional(),

  /**
   * Kill switch for the CBE webhook route.
   *
   * Defaults to FALSE: an unauthenticated-by-design money endpoint should have
   * to be switched on deliberately. While off, the route answers 404 so it is
   * indistinguishable from a route that does not exist.
   */
  CBE_WEBHOOK_ENABLED: z
    .string()
    .optional()
    .transform((v) => v === "true"),

  /**
   * Public https origin of the staff console.
   *
   * Required in production. The bot's /staff command only ever shows queue
   * COUNTS and links here, where MFA is enforced — a hardcoded fallback domain
   * would send staff to a host nobody controls, which is either dead or, worse,
   * attacker-registered.
   */
  STAFF_CONSOLE_URL: z.string().optional(),
  // Replay window for a signed Telegram credential. A captured initData
  // string is a bearer credential, so this must stay short: 15 minutes.
  TELEGRAM_INIT_DATA_MAX_AGE_SECONDS: z.coerce.number().int().positive().default(900),

  // ── Hardening rollout flags (plan Section 6) ──
  // Legacy bot-issued one-time sign-in code. Defaults OFF: the PKCE web-login
  // flow is the replacement, and the code is a bearer credential.
  LEGACY_TG_CODE_ENABLED: z
    .string()
    .optional()
    .transform((v) => v === "true"),
  // Step-up enforcement on money movement. Starts false so the middleware can
  // run in log-only mode and report what it WOULD have blocked, then flips true.
  WITHDRAW_STEPUP_ENFORCED: z
    .string()
    .optional()
    .transform((v) => v === "true"),
  // Current consent versions. A user who consented to an older version is
  // re-prompted before sensitive actions.
  TERMS_VERSION: z.string().default("1.0"),
  PRIVACY_VERSION: z.string().default("1.0"),

  // Google OAuth & Social Auth
  GOOGLE_CLIENT_ID: z.string().optional(),
  GOOGLE_CLIENT_SECRET: z.string().optional(),

  // Transactional Email Service
  SMTP_HOST: z.string().optional(),
  SMTP_PORT: z.coerce.number().default(587),
  SMTP_USER: z.string().optional(),
  SMTP_PASS: z.string().optional(),
  SMTP_SECURE: z.coerce.boolean().default(false),

  // The Brevo (formerly Sendinblue) HTTPS API transport.
  //
  // WHY A SECOND TRANSPORT, AND WHY THE API RATHER THAN SMTP
  // The hosted app talks to the internet over HTTPS for everything else it
  // does (the Telegram webhook, the object store), but a raw SMTP connection
  // needs an outbound port (587 or 465) that a platform container may not
  // have open. Brevo's HTTPS API needs nothing but port 443, and its free
  // plan (300 messages a day, one verified sender, no domain, no card) is
  // enough for the whole platform today.
  //
  // The API key is the only credential. The sender address is configured
  // separately, in EMAIL_FROM, and must be a verified sender in the Brevo
  // account - Brevo rejects the send otherwise.
  BREVO_API_KEY: z.string().optional(),

  // Which transport carries the mail.
  //
  //   "smtp"  - the SMTP host above, and nothing else
  //   "brevo" - the Brevo HTTPS API, and nothing else
  //   "auto"  - SMTP when it is configured, otherwise the Brevo API
  //
  // "auto" is the default so that a host with both configured uses SMTP (the
  // transport most operators expect to see in the logs) and a host with only
  // one configured still works. An explicit value never silently falls back
  // to the other transport: if you say "brevo" and there is no key, the
  // platform reports that it cannot deliver, rather than quietly using SMTP.
  EMAIL_TRANSPORT: z.enum(["smtp", "brevo", "auto"]).default("auto"),

  EMAIL_FROM: z
    .string()
    .default("Yekis Notifications <notifications@yekis.com>"),

  SENTRY_DSN: z.string().optional(),

  // Web Push (VAPID). All three values are generated once per deployment with
  // `npx web-push generate-vapid-keys`; they are not secrets at rest in the
  // browser (the public key is served openly) but the private key is. A host
  // without them simply reports push as unavailable instead of failing boot.
  VAPID_PUBLIC_KEY: blankToUndefined(z.string().optional()),
  VAPID_PRIVATE_KEY: blankToUndefined(z.string().optional()),
  VAPID_SUBJECT: z.string().default("mailto:support@yekis.com"),
  // Unread digest reminders. A push is sent at most this many times per
  // notification row, and never more often than the cooldown below.
  PUSH_REMINDER_COOLDOWN_MINUTES: z.coerce.number().int().min(10).default(60),
  PUSH_REMINDER_MAX_COUNT: z.coerce.number().int().min(0).max(5).default(2),

  // Chat email reminders — how chat stops emailing once per message.
  //
  // A chat message never sends an email on its own. Instead one batched
  // "waiting for your reply" email covers the conversations a member has left
  // unanswered for CHAT_EMAIL_REMINDER_AFTER_MINUTES (default half an hour; 60
  // is the other useful setting), at most CHAT_EMAIL_REMINDER_MAX_COUNT times
  // per unanswered conversation and never more often than the cooldown between
  // attempts. MAX_COUNT=0 disables chat email entirely and leaves the in-app
  // bell and Web Push untouched.
  CHAT_EMAIL_REMINDER_AFTER_MINUTES: z.coerce.number().int().min(5).max(1440).default(30),
  CHAT_EMAIL_REMINDER_COOLDOWN_MINUTES: z.coerce.number().int().min(15).max(1440).default(180),
  CHAT_EMAIL_REMINDER_MAX_COUNT: z.coerce.number().int().min(0).max(5).default(1),

  // ── Engagement events & lifecycle (Phases A and B) ─────────────────────
  //
  // The engagement system has two halves and they are gated independently:
  //
  //   * TRACKING is always on. It only writes an append-only event log and a
  //     throttled lastActiveAt; it sends nothing.
  //   * LIFECYCLE MESSAGING is off unless LIFECYCLE_MESSAGING_ENABLED=true.
  //     Transactional mail (receipts, disputes, verification codes) is never
  //     gated by this flag: it goes through the notification pipeline and
  //     keeps its existing behaviour.
  //
  // See docs/SYSTEM_DESIGN.md §3.23 and docs/ENGAGEMENT_RETENTION.md.
  LIFECYCLE_MESSAGING_ENABLED: z
    .enum(["true", "false"])
    .default("false")
    .transform((v) => v === "true"),
  /** How often the lifecycle scan recomputes stages. */
  LIFECYCLE_SCAN_CRON: z.string().default("15 1 * * *"), // 01:15 daily
  /**
   * How often the lifecycle dispatch tick runs.
   *
   * The tick is the only thing that can send a lifecycle message, and it runs
   * often enough that a message deferred by quiet hours goes out shortly after
   * the quiet window closes.
   */
  LIFECYCLE_DISPATCH_CRON: z.string().default("*/15 * * * *"),
  /** Throttle for the lastActiveAt mirror. One write per user per window. */
  ENGAGEMENT_ACTIVITY_THROTTLE_MINUTES: z.coerce.number().int().min(1).default(15),
  /** Raw event retention. Older events are deleted; aggregates are not. */
  ENGAGEMENT_EVENT_RETENTION_MONTHS: z.coerce.number().int().min(1).default(13),
  /** Days without tracked activity before a stage becomes DORMANT. */
  LIFECYCLE_DORMANT_AFTER_DAYS: z.coerce.number().int().min(1).default(30),
  /** Days without tracked activity before a stage becomes LAPSED. */
  LIFECYCLE_LAPSED_AFTER_DAYS: z.coerce.number().int().min(1).default(60),
  /**
   * Days of silence before the SECOND dormant note.
   *
   * The win-back sequence is: the first dormant note, its follow-up, and the
   * lapsed note. Three messages, then the journey is sunset. The follow-up
   * has to land while the member is still dormant rather than after they have
   * already lapsed, or the sequence would collapse into two.
   */
  LIFECYCLE_DORMANT_FOLLOWUP_AFTER_DAYS: z.coerce.number().int().min(1).default(45),
  /** Days after which a silent account is sunset even if the budget remains. */
  LIFECYCLE_SUNSET_AFTER_DAYS: z.coerce.number().int().min(1).default(180),
  /** Lifecycle messages allowed per lapse before the account is sunset. */
  LIFECYCLE_MAX_MESSAGES_PER_LAPSE: z.coerce.number().int().min(0).max(10).default(3),
  /** Minimum hours between two lifecycle messages to the same (user, role). */
  LIFECYCLE_MIN_HOURS_BETWEEN_MESSAGES: z.coerce.number().int().min(1).default(24),
  /** Local quiet-hours window (inclusive start, exclusive end). */
  LIFECYCLE_QUIET_START_HOUR: z.coerce.number().int().min(0).max(23).default(21),
  LIFECYCLE_QUIET_END_HOUR: z.coerce.number().int().min(0).max(23).default(7),
  /** IANA zone used for quiet hours and "as of" stamps. */
  LIFECYCLE_TIMEZONE: z.string().default("Africa/Addis_Ababa"),

  // ── Proof statistics (Phase C) ─────────────────────────────────────────
  //
  // A proof statistic is a dated, aggregate-only fact about the platform,
  // computed from the double-entry ledger by ONE shared service. These are
  // the thresholds that decide whether a statistic may be published at all.
  //
  // They are deliberately high: a number drawn from a handful of test
  // transactions is not proof of anything. Below a threshold the web hides
  // the statistic entirely and a message falls back to describing the
  // mechanism, so nothing is ever shown as a rounded-down approximation of
  // nothing.
  //
  // The ETB amounts are whole birr here; the service works in minor units.
  /** Minimum escrow balance before "currently held in escrow" is published. */
  PROOF_STATS_ESCROW_HELD_MIN_ETB: z.coerce.number().int().min(0).default(100_000),
  /** Minimum refunded amount before the refund figure is published. */
  PROOF_STATS_REFUNDS_MIN_ETB: z.coerce.number().int().min(0).default(10_000),
  /** Minimum completed milestones before the completion count is published. */
  PROOF_STATS_COMPLETED_MIN: z.coerce.number().int().min(0).default(5),
  /**
   * The coarse bucket an ETB amount is rounded DOWN to before it is
   * published, so a single large payment cannot be reconstructed from the
   * published figure.
   */
  PROOF_STATS_ETB_BUCKET_ETB: z.coerce.number().int().min(1).default(50_000),
  /** When the daily proof-stat snapshot runs (UTC). */
  PROOF_STATS_SNAPSHOT_CRON: z.string().default("45 2 * * *"),

  // ── Staff funnel & retention metrics (Phase E) ─────────────────────────
  //
  // A STAFF-ONLY surface. These figures never reach the public site and never
  // reach a member: they exist so the operations desk can see whether the
  // marketplace is actually being used.
  //
  // The thresholds are the point. A funnel computed over a handful of accounts
  // is not a trend — it is a list of individuals with the names removed — so a
  // population below the minimum is withheld and the console explains why
  // instead of publishing the number.
  //
  // See docs/SYSTEM_DESIGN.md §3.23 and docs/ENGAGEMENT_RETENTION.md.
  /** Minimum eligible members in a journey before its funnel is published. */
  RETENTION_METRICS_MIN_BASE: z.coerce.number().int().min(1).default(20),
  /** Minimum members in a registration month before its cohort is published. */
  RETENTION_METRICS_MIN_COHORT: z.coerce.number().int().min(1).default(20),
  /** How many registration months the cohort table covers. */
  RETENTION_METRICS_COHORT_MONTHS: z.coerce.number().int().min(1).max(24).default(6),
  /** How many months after registration the cohort table reports. */
  RETENTION_METRICS_RETENTION_MONTHS: z.coerce.number().int().min(0).max(12).default(3),

  // Legal-capacity gate — set once counsel confirms minimum contracting age
  MINIMUM_CONTRACTING_AGE: z.coerce.number().default(18),

  // Feature flag: TIN (Tax Identification Number) collection & statutory withholding tax.
  // Held / deferred for MVP launch; re-evaluated at Phase 4 (Growth & Scale).
  // When false: Tier 1 verified users can withdraw, and withholding tax is held at 0%.
  TIN_FEATURE_ENABLED: z
    .enum(["true", "false"])
    .default("false")
    .transform((v) => v === "true"),

  // Containment feature flag for Partial Split dispute settlements (OPS-01).
  // Defaults OFF until explicitly enabled.
  PARTIAL_SPLIT_ENABLED: z
    .enum(["true", "false"])
    .default("false")
    .transform((v) => v === "true"),

  // Withholding tax thresholds/rates — confirm with accountant before changing
  WITHHOLDING_THRESHOLD_MINOR: z.coerce.number().default(1000000), // 10,000 ETB in cents
  WITHHOLDING_RATE_WITH_TIN: z.coerce.number().default(0.03),
  WITHHOLDING_RATE_WITHOUT_TIN: z.coerce.number().default(0.3),

  AUTO_RELEASE_WINDOW_DAYS: z.coerce.number().default(AUTO_RELEASE_WINDOW_DAYS_DEFAULT), // matches Service Agreement Clause 2.2(b): automatic release after SEVEN calendar days

  // Statutory cooling-off window — Electronic Transactions Proclamation
  // No. 1205/2020. Distinct from AUTO_RELEASE_WINDOW_DAYS even though both
  // default to 7: the first is a consumer right the client may exercise, the
  // second is a contractual fallback the platform applies. Coupling them
  // would mean a change to one silently moved the other.
  COOLING_OFF_DAYS: z.coerce.number().default(7),

  // Audit-log retention — 10 years. PDPP No. 1321/2024 / AML record-keeping
  // both require financial and identity evidence to be held for a decade.
  // Rows are marked with a retentionUntil stamp at write time and swept by
  // the audit-purge worker once the period expires.
  AUDIT_RETENTION_YEARS: z.coerce.number().default(10),

  // Payment reconciliation sweep (paymentReconcile.worker.ts) — the webhook
  // safety net. Polls Telebirr's queryOrder API for escrow transactions still
  // PENDING past STALE minutes; gives up (leaves PENDING for manual review)
  // after GIVE_UP_HOURS, matching the checkout expiry window plus slack.
  PAYMENT_RECONCILE_CRON: z.string().default("*/10 * * * *"), // every 10 min
  PAYMENT_RECONCILE_STALE_MINUTES: z.coerce.number().default(5),
  PAYMENT_RECONCILE_GIVE_UP_HOURS: z.coerce.number().default(3),
  PAYMENT_RECONCILE_BATCH_SIZE: z.coerce.number().default(50),
  // Hours after creation before a PENDING payment transaction is flagged as
  // PENDING_OVERDUE in admin reconciliation summaries and queues.
  PENDING_PAYMENT_STALE_HOURS: z.coerce.number().int().min(1).default(24),

  // SLA targets. Enforced server-side: the deadline is computed from the
  // item's creation time and the clock stops when the obligation is met, so
  // a breach is a queryable fact rather than a number drawn in the browser.
  //
  // Support: the Roadmap's helpdesk SLA is "general support within 24
  // hours" -- that is the FIRST RESPONSE clock. The resolution clock is a
  // separate target because the Roadmap states none.
  //
  // Disputes: "disputes within 3 business days" is the FIRST RESPONSE clock
  // (the mediator's recommendation). Counting it from the raise would be
  // breached by the 7-day Stage 1 negotiation window by construction.
  SUPPORT_FIRST_RESPONSE_SLA_HOURS: z.coerce.number().int().positive().default(24),
  SUPPORT_RESOLUTION_SLA_HOURS: z.coerce.number().int().positive().default(72),
  DISPUTE_FIRST_RESPONSE_SLA_BUSINESS_DAYS: z.coerce.number().int().positive().default(3),
  DISPUTE_RESOLUTION_SLA_BUSINESS_DAYS: z.coerce.number().int().positive().default(7),

  // Business days run Monday to Saturday; Sunday is the only excluded day.
  SLA_BUSINESS_DAY_EXCLUDED_WEEKDAY: z.coerce.number().int().min(0).max(6).default(0),

  // Take-rate — unified 7% general platform fee across the platform.
  // 0% client deposit surcharge; 7% deducted from milestone release.
  PLATFORM_FEE_RATE_CLIENT: z.coerce.number().default(0),
  PLATFORM_FEE_RATE_FREELANCER: z.coerce.number().default(0.07),

  // Payment / disbursement provider fee — the second component of the fee
  // engine, charged on the milestone gross alongside the platform fee.
  // 0.5% (the standard Telebirr cash-out rate), so the platform's overall
  // take on a transaction is 7.5%: 7% platform commission + 0.5% provider fee.
  //
  // The 7.5% is ALL-IN: it covers the platform commission AND every cost the
  // platform carries to move the money, including the cash-out charge the
  // platform absorbs at payout rather than passing on. That is why the payout
  // disburses the full wallet amount with no further deduction.
  //
  // This used to be a hardcoded `0.005` literal inside withdrawFromWallet,
  // applied to every provider at payout time, which meant it was neither
  // configurable nor routed by the fee engine (see docs/hardening/
  // AUDIT_FINANCE_WORKERS.md finding L-3). It is now computed once, on the
  // transaction, and routed to REVENUE-DISBURSEMENT-FEES at release.
  PAYMENT_PROVIDER_FEE_RATE: z.coerce.number().default(0.005),

  // TMS / AML rule thresholds — aligned with the Master Design document
  // (§11.4 Transaction monitoring red flags) as of the 2026-08-26 unification.
  // Structuring = multiple deposits totaling > 500k ETB within 7 days;
  // Velocity = volume >300% of the user's 90-day baseline; Round Amounts =
  // repeated exact round-figure payments. Geographic-risk screening is
  // deferred until any cross-border rail exists (domestic-only at launch).
  // Final AML-policy sign-off still belongs to the Compliance Officer.
  TMS_SCAN_CRON: z.string().default("*/15 * * * *"), // master design: scan every 15 minutes
  TMS_STRUCTURING_WINDOW_HOURS: z.coerce.number().default(168), // 7 days
  TMS_STRUCTURING_MIN_COUNT: z.coerce.number().default(2), // "multiple" deposits
  TMS_STRUCTURING_TOTAL_THRESHOLD_MINOR: z.coerce.number().default(50_000_000), // 500,000 ETB total within window
  TMS_VELOCITY_WINDOW_HOURS: z.coerce.number().default(48),
  TMS_VELOCITY_BASELINE_DAYS: z.coerce.number().default(90),
  TMS_VELOCITY_MULTIPLIER: z.coerce.number().default(3), // >300% of baseline average
  TMS_VELOCITY_FLOOR_RELEASES: z.coerce.number().default(6), // absolute floor so brand-new accounts can't evade review
  TMS_ROUND_AMOUNT_WINDOW_DAYS: z.coerce.number().default(7),
  TMS_ROUND_AMOUNT_MIN_COUNT: z.coerce.number().default(3),
  TMS_ROUND_AMOUNT_UNIT_MINOR: z.coerce.number().default(1_000_000), // exact multiples of 10,000 ETB count as "round"
  TMS_PASS_THROUGH_WINDOW_HOURS: z.coerce.number().default(24),
  TMS_STR_FILING_SLA_HOURS: z.coerce.number().default(24),

  CBE_WEBHOOK_SECRET: z.string().optional(),

  // SECURITY: mock/sandbox auto-settlement of wallet top-ups. Dev-only
  // convenience so local Telebirr checkout testing can settle mock top-ups
  // without a receipt. Default OFF, and topup.service additionally refuses
  // to honour it when NODE_ENV=production — unverified money must never be
  // minted in production. CBE Birr / M-Pesa top-ups are NEVER auto-approved,
  // regardless of this flag (no live verification path exists for them).
  ALLOW_MOCK_PAYMENT_AUTO_APPROVAL: z
    .string()
    .optional()
    .transform((v) => v === "true"),

  // eSignet / Fayda OIDC integration (Tier 1 KYC)
  ESIGNET_DISCOVERY_URL: z.string().optional(),
  ESIGNET_CLIENT_ID: z.string().optional(),
  ESIGNET_REDIRECT_URI: z.string().optional(),
  ESIGNET_PRIVATE_KEY_JWK_B64: z.string().optional(),
  ESIGNET_SCOPES: z.string().default("openid profile phone address"),

  // Dev-only: force every Fayda verification to fail with UNAVAILABLE so the
  // manual-review fallback queue can be exercised end-to-end without waiting
  // for a real outage. Tier 1 then routes to UNDER_REVIEW exactly as it would
  // if the Fayda API were genuinely down — never auto-verified.
  // Must stay OFF in production: there is no "real" client behind this flag yet.
  FAYDA_SIMULATE_UNAVAILABLE: z
    .string()
    .optional()
    .transform((v) => v === "true"),

  // T2-D: VAT threshold alert — alert logged + TransactionFlag created when
  // PlatformOperatingAccount.accumulatedFeeMinor exceeds this value.
  // Ethiopian VAT applies at 500,000 ETB annual turnover (50,000,000 minor units).
  VAT_THRESHOLD_MINOR: z.coerce.number().default(45_000_000), // 450,000 ETB
  VAT_RATE: z.coerce.number().default(0.15), // 15% VAT rate
  VAT_REGISTERED: z.coerce.boolean().default(false), // flip to true once Finance confirms VAT registration

  // T2-K: PEP provider selection. Set to "mock" in development, "real" in production.
  // The startup check in server.ts refuses to boot in NODE_ENV=production unless
  // this is NOT "mock". This prevents the mock watchlist from silently reaching
  // production — a real AML failure mode, not just a missing feature.
  // Blocked on: Compliance Officer selecting a real screening vendor (UN/OFAC/FIC).
  // See COMPLIANCE_BLOCKERS.md §PEP Screening for details.
  PEP_PROVIDER: z.enum(["mock", "real"]).default("mock"),

  // Number of trusted proxy hops in front of the API (cloudflared, nginx, ALB...).
  // Required for correct client IPs (rate limiting, audit logs) whenever the
  // API is not reached directly. Leave unset when running bare on localhost.
  //
  // This is a HOP COUNT, not a boolean and not a CIDR list. Express walks
  // X-Forwarded-For right-to-left for exactly this many hops; anything the
  // client appends to the left of that point is discarded. Setting it too high
  // lets a client forge its own IP and walk straight through every rate limit;
  // setting it too low collapses all clients onto the proxy's address.
  TRUST_PROXY_HOPS: z.coerce.number().int().min(0).optional(),

  // OpenSearch (optional) — full-text search backend. Unset = search falls
  // back to the existing Postgres queries; no dependency is required to boot.
OPENSEARCH_URL: z.string().url().optional(),

  // ── AI assistant (YekisBot) ────────────────────────────────────────────
  //
  // Optional by design. `none` (the default) keeps the deterministic assistant
  // that has always answered these endpoints. Setting a provider turns on the
  // grounded path in `modules/ai/`: retrieval over a checked-in knowledge base,
  // structured output, and a fallback to the deterministic answer on any
  // provider failure. See docs/AI_AGENTS_PLAN.md.
  //
  // The key is server-side only. It must never be exposed to the SPA: the old
  // dev-only Gemini branch in `vite.config.ts` read it in the frontend build
  // context, and was removed for exactly that reason.
  //
  // `nvidia` is NVIDIA's hosted NIM catalogue, which is OpenAI-compatible and
  // has a free tier. "Free" is a pricing statement, not a residency one: it is
  // still a third-party processor outside Ethiopia, so settle the PDPP question
  // before exposing real member conversations to it.
  AI_PROVIDER: blankToUndefined(
    z.enum(["none", "gemini", "openai", "nvidia"]).default("none"),
  ),
  // Default-deny content transfer. A provider key alone is not consent to send
  // member content to a third party. The surface decisions are described in
  // modules/ai/data-policy.ts. Set either to true only after the privacy
  // decision for that surface is recorded.
  AI_ALLOW_THREAD_CONTENT: z
    .enum(["true", "false"])
    .default("false")
    .transform((v) => v === "true"),
  AI_ALLOW_QUERY_EMBEDDINGS: z
    .enum(["true", "false"])
    .default("false")
    .transform((v) => v === "true"),
  AI_API_KEY: blankToUndefined(z.string().optional()),
  /** Model id. Defaults per provider when unset. */
  AI_MODEL: blankToUndefined(z.string().optional()),
  /** Override for an OpenAI-compatible gateway (self-hosted, regional proxy). */
  AI_BASE_URL: blankToUndefined(z.string().url().optional()),
  AI_TIMEOUT_MS: blankToUndefined(
    z.coerce.number().int().positive().default(20_000),
  ),
  AI_MAX_OUTPUT_TOKENS: blankToUndefined(
    z.coerce.number().int().positive().default(1_200),
  ),
  AI_TEMPERATURE: blankToUndefined(
    z.coerce.number().min(0).max(2).default(0.4),
  ),
  // Hosted-AI budgets (PR-2). Counted per authenticated user and per
  // conversation in Redis; RATE_LIMIT_DISABLED skips them in tests.
  AI_USER_REQUESTS_PER_MINUTE: blankToUndefined(
    z.coerce.number().int().min(1).max(120).default(12),
  ),
  AI_USER_REQUESTS_PER_DAY: blankToUndefined(
    z.coerce.number().int().min(1).max(100_000).default(200),
  ),
  AI_CONVERSATION_REQUESTS_PER_HOUR: blankToUndefined(
    z.coerce.number().int().min(1).max(10_000).default(60),
  ),
  // How long AIInvocation telemetry (which can include question/answer
  // excerpts) is kept before the daily retention worker deletes it.
  AI_TELEMETRY_RETENTION_DAYS: blankToUndefined(
    z.coerce.number().int().min(1).max(3650).default(30),
  ),
  // Circuit breaker for the generation provider: after this many consecutive
  // transient failures, open for the cooldown instead of paying every
  // request's timeout.
  AI_CIRCUIT_FAILURE_THRESHOLD: blankToUndefined(
    z.coerce.number().int().min(1).max(100).default(5),
  ),
  AI_CIRCUIT_COOLDOWN_MS: blankToUndefined(
    z.coerce.number().int().min(1_000).max(3_600_000).default(60_000),
  ),
  // Sliding expiry for the agent's short-lived multi-turn Redis session. The
  // session holds only recent text turns and a pending-clarification marker,
  // never tool facts or raw records.
  AGENT_SESSION_TTL_MINUTES: blankToUndefined(
    z.coerce.number().int().min(1).max(1440).default(30),
  ),
  // How long a support-ticket preview confirmation stays valid. Short on
  // purpose: the member must confirm the exact preview, not a stale draft.
  AGENT_TICKET_CONFIRMATION_TTL_MINUTES: blankToUndefined(
    z.coerce.number().int().min(1).max(120).default(10),
  ),
  /** Knowledge-base articles retrieved per request. */
  AI_RETRIEVAL_TOP_K: blankToUndefined(
    z.coerce.number().int().positive().max(10).default(4),
  ),

  // ── AI retrieval index (pgvector) ─────────────────────────────────────
  //
  // Embeddings are a batch/CLI path, not a request fallback: there is no
  // hidden default model because dimensions differ per provider and the
  // migration fixes the column at 2048. `AI_RETRIEVAL_MODE=lexical` (default)
  // means the index is built but not consulted; failure is never fatal.
  AI_EMBEDDING_PROVIDER: blankToUndefined(
    z.enum(["gemini", "openai", "nvidia"]).optional(),
  ),
  AI_EMBEDDING_MODEL: blankToUndefined(z.string().optional()),
  /** Must match the `halfvec(2048)` column the indexer provisions. */
  AI_EMBEDDING_DIM: blankToUndefined(
    z.coerce.number().int().positive().default(2048),
  ),
  AI_EMBEDDING_BATCH: blankToUndefined(
    z.coerce.number().int().positive().max(128).default(32),
  ),
  AI_RETRIEVAL_MODE: blankToUndefined(
    z.enum(["lexical", "hybrid", "vector"]).default("lexical"),
  ),

  // NVIDIA's own variable names, accepted as aliases when AI_PROVIDER=nvidia
  // so an existing NIM setup does not have to rename its credentials. The
  // AI_* names remain canonical and win when both are set.
  NVIDIA_API_KEY: blankToUndefined(z.string().optional()),
  NVIDIA_BASE_URL: blankToUndefined(z.string().url().optional()),
  NVIDIA_MODEL: blankToUndefined(z.string().optional()),
  NVIDIA_TIMEOUT_SECONDS: blankToUndefined(
    z.coerce.number().positive().optional(),
  ),
});

/**
 * S3-compatible hosts inject the object store under the standard AWS names.
 *
 * The platform's own names are `OBJECT_STORE_ENDPOINT`, `OBJECT_STORE_BUCKET`,
 * `OBJECT_STORE_ACCESS_KEY` and `OBJECT_STORE_SECRET_KEY`, because the
 * endpoint is not always AWS and the region is often not `us-east-1`. Plenty
 * of providers, however, inject `AWS_ENDPOINT_URL`, `AWS_REGION`,
 * `AWS_ACCESS_KEY_ID` and `AWS_SECRET_ACCESS_KEY` when a bucket is linked to
 * an app — AletCloud does exactly that — and an operator who pasted those in
 * and watched the API refuse to boot deserves a working deployment rather
 * than a lecture.
 *
 * The explicit names always win: this only fills in a name that was not set.
 */
export function applyObjectStoreAliases(
  source: NodeJS.ProcessEnv,
): NodeJS.ProcessEnv {
  const result: NodeJS.ProcessEnv = { ...source };

  const aliases: Array<[string, string[]]> = [
    ["OBJECT_STORE_ENDPOINT", ["AWS_ENDPOINT_URL", "AWS_ENDPOINT_URL_S3"]],
    ["OBJECT_STORE_REGION", ["AWS_REGION", "AWS_DEFAULT_REGION"]],
    ["OBJECT_STORE_ACCESS_KEY", ["AWS_ACCESS_KEY_ID"]],
    ["OBJECT_STORE_SECRET_KEY", ["AWS_SECRET_ACCESS_KEY"]],
    [
      "OBJECT_STORE_BUCKET",
      ["AWS_BUCKET", "AWS_BUCKET_NAME", "AWS_S3_BUCKET", "S3_BUCKET", "BUCKET_NAME"],
    ],
  ];

  for (const [canonical, alternatives] of aliases) {
    if (result[canonical]) continue;
    for (const alternative of alternatives) {
      const value = result[alternative];
      if (value) {
        result[canonical] = value;
        break;
      }
    }
  }

  return result;
}

const parsed = EnvSchema.safeParse(applyObjectStoreAliases(process.env));

if (!parsed.success) {
  // eslint-disable-next-line no-console
  console.error(
    "Invalid environment configuration:",
    parsed.error.flatten().fieldErrors,
  );
  process.exit(1);
}

export type TelegramEnv = "dev" | "staging" | "prod";

/** Telebirr gateway environments. */
export type TelebirrEnv = "sandbox" | "production";

/**
 * Telebirr's developer-portal host is their TEST environment. It must never
 * appear in a production configuration: payments created against it are not
 * real money movements.
 */
export const TELEBIRR_SANDBOX_HOST = "developerportal.ethiotelebirr.et";

/** Sandbox gateway base URL (machine-to-machine API). */
export const SANDBOX_TELEBIRR_BASE_URL =
  `https://${TELEBIRR_SANDBOX_HOST}:38443/apiaccess/payment/gateway`;

/** Sandbox web-checkout base URL (browser redirect). */
export const SANDBOX_TELEBIRR_WEB_BASE_URL =
  `https://${TELEBIRR_SANDBOX_HOST}:38443/payment/web/paygate?`;

/**
 * Any Telebirr credential being present means Telebirr is in use, which makes
 * TELEBIRR_ENV mandatory. Without this a deployment could be pointed at the
 * sandbox with no declaration, and nothing would object.
 */
export function telebirrIsConfigured(
  cfg: Partial<Record<string, unknown>>,
): boolean {
  return [
    "TELEBIRR_FABRIC_APP_ID",
    "TELEBIRR_APP_SECRET",
    "TELEBIRR_MERCHANT_APP_ID",
    "TELEBIRR_MERCHANT_CODE",
    "TELEBIRR_PRIVATE_KEY",
    "TELEBIRR_PUBLIC_KEY",
  ].some((key) => {
    const value = cfg[key];
    return typeof value === "string" && value.length > 0;
  });
}

/**
 * Fully resolved configuration.
 *
 * `TELEGRAM_ENV` falls back to NODE_ENV so an existing deployment is not broken
 * by the new variable: production implies "prod", everything else implies "dev".
 * `TELEGRAM_POLLING_ENABLED` defaults to true only for a dev Telegram
 * environment, and assertProductionSafety refuses to boot if a non-dev
 * environment has it turned on.
 */
export type Env = z.infer<typeof EnvSchema> & {
  TELEGRAM_ENV: TelegramEnv;
  TELEBIRR_ENV?: TelebirrEnv;
  // Resolved from TELEBIRR_ENV (or an explicit override). In production these
  // must have been supplied explicitly; assertProductionSafety enforces that
  // and the process will not boot on the sandbox default.
  TELEBIRR_BASE_URL: string;
  TELEBIRR_WEB_BASE_URL: string;
  TELEGRAM_POLLING_ENABLED: boolean;
};

/**
 * Fail-closed production checks (plan T0.2).
 *
 * Kept as a pure function that RETURNS violations rather than exiting, so it
 * can be unit tested without killing the test runner. `env.ts` calls it at
 * import time and exits; tests call it with fabricated configs.
 *
 * Every rule here exists because the failure it prevents is silent: a missing
 * webhook secret does not throw, it just makes the webhook endpoint
 * unauthenticated; a non-https FRONTEND_URL does not throw, it just ships user
 * credentials over cleartext to a Mini App that Telegram may still render.
 */
export function assertProductionSafety(
  cfg: Partial<Env> & {
    NODE_ENV?: string;
    TELEGRAM_ENV?: TelegramEnv;
    TELEBIRR_ENV?: TelebirrEnv;
  },
): string[] {
  const violations: string[] = [];
  const isProd = cfg.NODE_ENV === "production";
  const telegramEnv: TelegramEnv =
    cfg.TELEGRAM_ENV ?? (isProd ? "prod" : "dev");

  if (isProd) {
    if (!cfg.TELEGRAM_BOT_TOKEN) {
      violations.push(
        "TELEGRAM_BOT_TOKEN is required when NODE_ENV=production; the bot would otherwise start unauthorised.",
      );
    }
    // F-01: without a distinct key, a guest-support token verifies against
    // JWT_ACCESS_SECRET and becomes a full session. No silent fallback here.
    if (!cfg.GUEST_SUPPORT_JWT_SECRET) {
      violations.push(
        "GUEST_SUPPORT_JWT_SECRET is required when NODE_ENV=production. Guest-support tokens must be signed with a key distinct from JWT_ACCESS_SECRET, otherwise a signed-out visitor who names an existing email can obtain a full session as that user.",
      );
    } else if (cfg.JWT_ACCESS_SECRET === cfg.GUEST_SUPPORT_JWT_SECRET) {
      violations.push(
        "GUEST_SUPPORT_JWT_SECRET must differ from JWT_ACCESS_SECRET. Sharing the key lets a guest-support token pass requireAuth.",
      );
    }
    if (!cfg.TELEGRAM_WEBHOOK_SECRET) {
      violations.push(
        "TELEGRAM_WEBHOOK_SECRET is required when NODE_ENV=production. Without it POST /api/v1/telegram/webhook accepts updates from anyone who learns the URL, which is a full account-takeover primitive.",
      );
    }
    if (!cfg.TELEGRAM_WEBHOOK_URL) {
      violations.push(
        "TELEGRAM_WEBHOOK_URL is required when NODE_ENV=production. Production uses a webhook; without a URL the process would silently fall back to long polling.",
      );
    }
    if (cfg.TELEGRAM_WEBHOOK_URL) {
      try {
        const webhookUrl = new URL(cfg.TELEGRAM_WEBHOOK_URL);
        if (webhookUrl.protocol !== "https:" || /\s/.test(cfg.TELEGRAM_WEBHOOK_URL)) {
          throw new Error("not a clean https URL");
        }
      } catch {
        violations.push(
          `TELEGRAM_WEBHOOK_URL must be a clean https URL in production (got ${cfg.TELEGRAM_WEBHOOK_URL}).`,
        );
      }
    }
    if (cfg.FRONTEND_URL && !/^https:\/\//i.test(cfg.FRONTEND_URL)) {
      violations.push(
        `FRONTEND_URL must be a public https origin in production (got ${cfg.FRONTEND_URL}). The Mini App and its tokens are otherwise exposed in cleartext.`,
      );
    }

    // Provider callbacks must resolve to THIS service. A missing API_PUBLIC_URL
    // previously meant the Telebirr notify_url was assembled from FRONTEND_URL,
    // which points at the web app host — so settlement webhooks would be
    // delivered somewhere that cannot process them.
    if (!cfg.API_PUBLIC_URL) {
      violations.push(
        "API_PUBLIC_URL is required when NODE_ENV=production. Provider callbacks (Telebirr notify_url and any provider return URL) are built from it; deriving them from FRONTEND_URL delivers money-confirming webhooks to the web app host.",
      );
    } else if (!/^https:\/\//i.test(cfg.API_PUBLIC_URL)) {
      violations.push(
        `API_PUBLIC_URL must be an https origin in production (got ${cfg.API_PUBLIC_URL}).`,
      );
    }

    // A configured secret behind a disabled route is a silent money black hole:
    // the provider believes it has a live endpoint, retries, and every user
    // top-up stays pending forever. Make the contradiction explicit at boot.
    if (cfg.CBE_WEBHOOK_SECRET && cfg.CBE_WEBHOOK_ENABLED !== true) {
      violations.push(
        "CBE_WEBHOOK_SECRET is set but CBE_WEBHOOK_ENABLED is not true. The /api/v1/webhooks/cbe route answers 404 while the provider still believes it is live, so CBE top-ups would settle never. Set CBE_WEBHOOK_ENABLED=true, or remove the secret.",
      );
    }

    // The symmetric contradiction: route on, nothing to verify against. The
    // tempting "fix" in the field is to weaken verification, so refuse to boot
    // instead.
    if (cfg.CBE_WEBHOOK_ENABLED === true && !cfg.CBE_WEBHOOK_SECRET) {
      violations.push(
        "CBE_WEBHOOK_ENABLED is true but CBE_WEBHOOK_SECRET is not set. The route cannot verify any signature. Set the secret, or disable the route.",
      );
    }

    // No hardcoded fallback for the staff console: the bot must never send staff
    // to a domain this deployment does not control.

    // Disabling the abuse control in production removes the only thing between
    // the API and a request flood. The flag exists for the test suite, where
    // many apps share one process.
    if (cfg.RATE_LIMIT_DISABLED === true) {
      violations.push(
        "RATE_LIMIT_DISABLED is true but this is not a development/test environment. The API rate limiter is an abuse control and must stay enabled anywhere a real deployment could point. " +
          `NODE_ENV=${cfg.NODE_ENV}. Set NODE_ENV to development or test explicitly if that is genuinely what this is.`,
      );
    }

    // A provider selected with no key would silently answer from the
    // deterministic fallback while the operator believes the assistant is on.
    // Refuse the contradiction rather than run half-configured.
    if (
      cfg.AI_PROVIDER &&
      cfg.AI_PROVIDER !== "none" &&
      !cfg.AI_API_KEY &&
      !(cfg.AI_PROVIDER === "nvidia" && cfg.NVIDIA_API_KEY)
    ) {
      violations.push(
        `AI_PROVIDER is "${cfg.AI_PROVIDER}" but AI_API_KEY is not set. The assistant would silently fall back to the deterministic implementation. Set the key, or set AI_PROVIDER=none.`,
      );
    }

    // There is no production-safe default for a model: the provider can rename
    // or retire one without notice, and a wrong id fails every request at
    // runtime while the process looks healthy at boot.
    if (
      cfg.AI_PROVIDER &&
      cfg.AI_PROVIDER !== "none" &&
      !cfg.AI_MODEL &&
      !(cfg.AI_PROVIDER === "nvidia" && cfg.NVIDIA_MODEL)
    ) {
      violations.push(
        `AI_MODEL must be set explicitly when NODE_ENV=production and AI_PROVIDER="${cfg.AI_PROVIDER}". Provider model ids are not stable enough to default in production.`,
      );
    }

    // Retrieval mode is the only thing that makes the embedding provider
    // load-bearing. Require the full triple rather than booting a process that
    // would silently answer from lexical while claiming hybrid retrieval.
    if (cfg.AI_RETRIEVAL_MODE && cfg.AI_RETRIEVAL_MODE !== "lexical") {
      if (cfg.AI_ALLOW_QUERY_EMBEDDINGS !== true) {
        violations.push(
          `AI_RETRIEVAL_MODE="${cfg.AI_RETRIEVAL_MODE}" but AI_ALLOW_QUERY_EMBEDDINGS is not true. The server would fall back to lexical retrieval. Set the explicit privacy approval flag, or use AI_RETRIEVAL_MODE=lexical.`,
        );
      }
      const embeddingProvider =
        cfg.AI_EMBEDDING_PROVIDER ??
        (cfg.AI_PROVIDER && cfg.AI_PROVIDER !== "none"
          ? cfg.AI_PROVIDER
          : undefined);
      if (!embeddingProvider) {
        violations.push(
          `AI_RETRIEVAL_MODE="${cfg.AI_RETRIEVAL_MODE}" but neither AI_EMBEDDING_PROVIDER nor AI_PROVIDER selects a provider. Every request would fall back to lexical retrieval.`,
        );
      }
      if (!cfg.AI_EMBEDDING_MODEL) {
        violations.push(
          `AI_EMBEDDING_MODEL is required when NODE_ENV=production and AI_RETRIEVAL_MODE="${cfg.AI_RETRIEVAL_MODE}". Embedding widths differ per model, so there is no safe default.`,
        );
      }
      if (
        !cfg.AI_API_KEY &&
        !(embeddingProvider === "nvidia" && cfg.NVIDIA_API_KEY)
      ) {
        violations.push(
          `AI_RETRIEVAL_MODE="${cfg.AI_RETRIEVAL_MODE}" but no embedding API key is set (AI_API_KEY or NVIDIA_API_KEY for the nvidia provider). The indexer and query embedder would both fail.`,
        );
      }
      // Undefined means the schema default (2048) was applied upstream; only an
      // explicit different width is a contradiction.
      if (cfg.AI_EMBEDDING_DIM !== undefined && cfg.AI_EMBEDDING_DIM !== 2048) {
        violations.push(
          `AI_EMBEDDING_DIM must be 2048 while the pgvector column is halfvec(2048) (got ${cfg.AI_EMBEDDING_DIM}). A different width needs its own table and index, not an env change.`,
        );
      }
    }

    if (!cfg.STAFF_CONSOLE_URL) {
      violations.push(
        "STAFF_CONSOLE_URL is required when NODE_ENV=production. The bot's /staff command links to the console, where MFA is enforced; without it there is no safe link to emit.",
      );
    } else if (!/^https:\/\//i.test(cfg.STAFF_CONSOLE_URL)) {
      violations.push(
        `STAFF_CONSOLE_URL must be an https origin in production (got ${cfg.STAFF_CONSOLE_URL}).`,
      );
    }

    if (telegramEnv !== "prod") {
      violations.push(
        `TELEGRAM_ENV is "${telegramEnv}" but NODE_ENV=production. Refusing to run a non-production Telegram environment against production traffic.`,
      );
    }

    // Telebirr: only checked when Telebirr is actually in use. A deployment
    // that does not accept Telebirr payments is unaffected.
    if (telebirrIsConfigured(cfg as Record<string, unknown>)) {
      if (!cfg.TELEBIRR_ENV) {
        violations.push(
          "TELEBIRR_ENV is required when NODE_ENV=production because Telebirr credentials are set. Set it to production; sandbox is refused.",
        );
      } else if (cfg.TELEBIRR_ENV !== "production") {
        violations.push(
          `TELEBIRR_ENV is "${cfg.TELEBIRR_ENV}" but NODE_ENV=production. Refusing to run the Telebirr sandbox gateway against production traffic.`,
        );
      }

      // Both URLs must be stated explicitly, and neither may be the test host.
      // Previously both defaulted to developerportal.ethiotelebirr.et, so a
      // production boot with no Telebirr overrides silently ran against the
      // sandbox and every real top-up went nowhere.
      const telebirrUrls: Array<[string, string | undefined]> = [
        ["TELEBIRR_BASE_URL", cfg.TELEBIRR_BASE_URL],
        ["TELEBIRR_WEB_BASE_URL", cfg.TELEBIRR_WEB_BASE_URL],
      ];
      for (const [name, value] of telebirrUrls) {
        if (!value) {
          violations.push(
            `${name} must be set explicitly when NODE_ENV=production and Telebirr is configured. It has no default; there is no safe guess for a live Telebirr address.`,
          );
        } else if (value.includes(TELEBIRR_SANDBOX_HOST)) {
          violations.push(
            `${name} points at the Telebirr developer portal host "${TELEBIRR_SANDBOX_HOST}", which is the SANDBOX environment. In production that routes live traffic to the test gateway.`,
          );
        }
      }

      // Telebirr's RSA public key is what verifies the settlement webhook.
      // Without it a settlement cannot be attributed to a genuine provider.
      if (!cfg.TELEBIRR_PUBLIC_KEY) {
        violations.push(
          "TELEBIRR_PUBLIC_KEY is required when NODE_ENV=production and Telebirr is configured. Without Telebirr's public key the settlement webhook cannot be signature-verified.",
        );
      }
      if (!cfg.TELEBIRR_MERCHANT_APP_ID) {
        violations.push(
          "TELEBIRR_MERCHANT_APP_ID is required when NODE_ENV=production and Telebirr is configured.",
        );
      }
      if (!cfg.TELEBIRR_MERCHANT_CODE) {
        violations.push(
          "TELEBIRR_MERCHANT_CODE is required when NODE_ENV=production and Telebirr is configured.",
        );
      }
    }
  }

  // Long polling is a DEVELOPMENT convenience. In staging/prod it competes with
  // any webhook deployment for updates, and two consumers of the same
  // getUpdates stream silently halve throughput.
  if (cfg.TELEGRAM_POLLING_ENABLED === true && telegramEnv !== "dev") {
    violations.push(
      `TELEGRAM_POLLING_ENABLED is set but TELEGRAM_ENV="${telegramEnv}". Long polling is only permitted when TELEGRAM_ENV=dev.`,
    );
  }

  // Containment gate: PARTIAL_SPLIT_ENABLED must stay fail-closed (false) in
  // production until approved for rollout.
  if (isProd && cfg.PARTIAL_SPLIT_ENABLED === true) {
    violations.push(
      "PARTIAL_SPLIT_ENABLED is true while NODE_ENV=production. Partial split containment requires PARTIAL_SPLIT_ENABLED to remain false in production.",
    );
  }

  return violations;
}

/**
 * Whether the process may run with TLS certificate verification switched off.
 *
 * Node's `NODE_TLS_REJECT_UNAUTHORIZED=0` is a process-wide switch: it
 * disables certificate checking for EVERY outbound HTTPS call the process
 * makes — the object store, the Telegram API, a provider callback. Turning it
 * on for a whole deployment because ONE gateway presents a self-signed
 * certificate means an attacker who can intercept that one connection can
 * intercept all of them.
 *
 * It is therefore permitted in exactly two cases:
 *
 *   - a development build, where nothing is at stake, and
 *   - a deployment explicitly pointed at the Telebirr SANDBOX gateway, whose
 *     certificate really is self-signed. `TELEBIRR_ENV` is mandatory
 *     whenever any Telebirr credential is set (the check runs at load, below),
 *     so "sandbox" is an explicit statement of intent rather than a default.
 *
 * A staging deployment that talks to real endpoints therefore verifies
 * certificates. It did not before this function existed: the old check was
 * `NODE_ENV !== "production"`, which left every staging box running with
 * verification off, including the ones talking to the object store and to
 * Telegram.
 */
export function tlsVerificationBypassed(cfg: {
  NODE_ENV?: string;
  TELEBIRR_ENV?: TelebirrEnv;
}): boolean {
  if (cfg.NODE_ENV === "development") return true;
  return cfg.TELEBIRR_ENV === "sandbox";
}

// Telebirr is in use, so the deployment must declare which environment it is
// pointed at. This is checked at load rather than only in production: an
// undeclared sandbox pointer is ambiguous everywhere, not just at boot.
if (telebirrIsConfigured(parsed.data as Record<string, unknown>) && !parsed.data.TELEBIRR_ENV) {
  // eslint-disable-next-line no-console
  console.error(
    "Invalid environment configuration:\n" +
      "   TELEBIRR_ENV is required because Telebirr credentials are set. " +
      'Set TELEBIRR_ENV=sandbox or TELEBIRR_ENV=production. No credential value is shown.',
  );
  process.exit(1);
}

const resolvedTelegramEnv: TelegramEnv =
  parsed.data.TELEGRAM_ENV ??
  (parsed.data.NODE_ENV === "production" ? "prod" : "dev");

const resolved: Env = {
  ...(parsed.data as z.infer<typeof EnvSchema>),
  TELEGRAM_ENV: resolvedTelegramEnv,
  // Derived from TELEBIRR_ENV, never from NODE_ENV: a staging deployment can
  // legitimately be sandbox, and a production deployment must state both its
  // environment and its explicit URLs (enforced below).
  //
  // There is deliberately no default for the production case. If
  // TELEBIRR_ENV=production and no URL is supplied, the sandbox host is used
  // here and assertProductionSafety then refuses to boot — which is the
  // intended outcome, not a silent test-gateway fallback.
  TELEBIRR_BASE_URL:
    parsed.data.TELEBIRR_BASE_URL ?? SANDBOX_TELEBIRR_BASE_URL,
  TELEBIRR_WEB_BASE_URL:
    parsed.data.TELEBIRR_WEB_BASE_URL ?? SANDBOX_TELEBIRR_WEB_BASE_URL,
  // Default: polling on in dev, off everywhere else. An explicit
  // TELEGRAM_POLLING_ENABLED=true in a non-dev environment is caught above.
  TELEGRAM_POLLING_ENABLED:
    parsed.data.TELEGRAM_POLLING_ENABLED ?? resolvedTelegramEnv === "dev",
};

const violations = assertProductionSafety(resolved);
if (violations.length > 0) {
  // eslint-disable-next-line no-console
  console.error(
    "\nRefusing to start: unsafe production configuration.\n",
  );
  for (const v of violations) {
    // eslint-disable-next-line no-console
    console.error(`   - ${v}`);
  }
  // eslint-disable-next-line no-console
  console.error("");
  process.exit(1);
}

export const env: Env = resolved;

/**
 * Whether a one-time code (an email OTP, a phone OTP, a withdrawal approval
 * code) may be handed back to the caller in an API response, or printed to
 * the server log as a stand-in for a real delivery.
 *
 * WHY THIS IS AN ALLOWLIST AND NOT `!== "production"`
 *
 * The old rule was "anything that is not production". That reads as safe and
 * is not: `staging` is a real, publicly reachable host, and on 2026-11-19 the
 * live staging deployment answered `POST /api/v1/auth/email/code` with the
 * six-digit code in the response body. Anyone on the internet could ask for a
 * code for any address and read it out of the reply. The same rule also
 * covered the **withdrawal approval code**, which is the second factor in
 * front of a payout.
 *
 * So the disclosure affordances are now confined to the two environments that
 * are not reachable by the public:
 *
 *   - `development` - a laptop. The developer needs to read the code out of
 *     the response or the terminal to test the flow, and that code is theirs.
 *   - `test` - the automated suite. `tests/email-verification.test.ts`,
 *     `tests/phone-verification.test.ts` and `tests/withdrawal-2fa.test.ts`
 *     assert on the code itself; without it those suites could not test the
 *     flow at all.
 *
 * `staging` and `production` get nothing: a code that cannot be delivered is
 * not delivered. The row is deleted and the caller is told the message was
 * not sent, which is the truth. A host that has no mail or SMS provider is
 * not a host with a working verification channel, and the capability
 * endpoint now says so.
 */
export function isDevCodeDisclosureAllowed(): boolean {
  return env.NODE_ENV === "development" || env.NODE_ENV === "test";
}
