// === IMPORTS ===
// Side-effect import: makes BigInt survive JSON.stringify, so a Prisma row
// holding `telegramUserId` cannot turn into a 500 (or a silently dropped
// response) the moment a handler returns it. Defined once in lib/json.ts.
import "./lib/json.js";
// Side-effect import: Express 4 does not catch rejected promises from async
// route handlers, so a thrown domain error left the request hanging instead of
// reaching the route-level error handler. express-async-errors forwards those
// rejections to next(err) so each router's error middleware (e.g. ai-support's
// VALIDATION_ERROR / NOT_FOUND / FORBIDDEN mapping) applies correctly.
import "express-async-errors";
import express from "express";
import cors from "cors";
import helmet from "helmet";
import rateLimit from "express-rate-limit";
import pinoHttp from "pino-http";
import compression from "compression";
import { logger } from "./lib/logger.js";
import { authRouter } from "./modules/auth/auth.routes.js";
import { kycRouter } from "./modules/kyc/kyc.routes.js";
import { jobsRouter } from "./modules/jobs/jobs.routes.js";
import { contractsRouter } from "./modules/contracts/contracts.routes.js";
import { escrowRouter } from "./modules/escrow/escrow.routes.js";
import { webhooksRouter } from "./modules/escrow/webhooks.routes.js";
import { disputesRouter } from "./modules/disputes/dispute.routes.js";
import { notificationsRouter } from "./modules/notifications/notification.routes.js";
import { tmsRouter } from "./modules/tms/tms.routes.js";
import { topupsRouter } from "./modules/topups/topup.routes.js";
import { chatRouter } from "./modules/chat/chat.routes.js";
import { aiRouter } from "./modules/ai/ai.routes.js";
import { aiSupportRouter } from "./modules/ai-support/ai-support.routes.js";
import { agentRouter } from "./modules/agent/agent.routes.js";
import { profileRouter } from "./modules/profiles/profile.routes.js";
import { profileStudioRouter } from "./modules/profiles/studio.routes.js";
import { skillsRouter } from "./modules/skills/skills.routes.js";
import { reviewRouter } from "./modules/reviews/review.routes.js";
import { featuredRouter } from "./modules/featured/featured.routes.js";
import { portfolioRouter } from "./modules/portfolio/portfolio.routes.js";
import { gigsRouter } from "./modules/gigs/gig.routes.js";
import { staffProfileRouter } from "./modules/profiles/staff-profile.routes.js";
import { financeRouter } from "./modules/finance/finance.routes.js";
import { adminRouter } from "./modules/admin/admin.routes.js";
import { remindersRouter } from "./modules/reminders/reminders.routes.js";
import { proofRouter } from "./modules/proof/proof.routes.js";
import botRouter from "./modules/bot/bot.routes.js";
import { broadcastRouter } from "./modules/bot/broadcast.routes.js";
import { emailRouter } from "./modules/email/email.routes.js";
import { mountStaticSite } from "./lib/staticSite.js";
import { env } from "./config/env.js";
import { readFileSync } from "node:fs";
import path from "node:path";

/**
 * Build identity for `/health`.
 *
 * A deployment runbook needs one thing the old health response could not give:
 * WHICH build is answering. "It is up" and "it is the build we shipped" are
 * different questions, and without the second a failed deploy looks like a
 * passing one until a user hits a removed route.
 *
 * `version` comes from the workspace manifest, `commit` from the image build
 * (`GIT_COMMIT_SHA`, set by CI/Docker). Nothing here is environment-specific
 * or secret.
 */
const BUILD_INFO = (() => {
  let version = "unknown";
  try {
    const manifest = JSON.parse(
      // CommonJS build: __dirname is `<app>/dist`, so the manifest is one
      // level up. Resolved at import time, never per request.
      readFileSync(path.resolve(__dirname, "../package.json"), "utf8"),
    ) as { version?: string };
    if (typeof manifest.version === "string") version = manifest.version;
  } catch {
    // A trimmed image without the manifest still has to answer /health.
  }
  const commit =
    process.env.GIT_COMMIT_SHA?.slice(0, 12) || process.env.BUILD_ID || null;
  return { version, commit, builtAt: process.env.BUILD_TIME ?? null };
})();

export function buildApp() {
  const app = express();
  app.disable("x-powered-by");

  // Behind a reverse proxy (cloudflared in dev, nginx/ALB in prod) Express must be
  // told how many hops to trust, otherwise req.ip is the proxy's IP — which
  // breaks rate limiting (all users share one bucket) and audit attribution.
  //
  // TRUST_PROXY_HOPS is a COUNT. Express then walks X-Forwarded-For
  // right-to-left that many times and ignores anything further left. Set it
  // too high and a client can prepend forged addresses to choose its own rate
  // limit bucket; too low and every client collapses onto the proxy address.
  // Unset means "no proxy in front", which is correct for bare localhost.
  if (env.TRUST_PROXY_HOPS !== undefined) {
    app.set("trust proxy", env.TRUST_PROXY_HOPS);
  }

  // Compress every response that is worth compressing.
  //
  // This process serves the built SPA as well as the JSON API, and the SPA is
  // one 2.8 MB JavaScript file plus a 810 KB stylesheet. Without this
  // middleware both went over the wire verbatim: a Lighthouse mobile run of
  // the deployed site measured "Enable text compression — potential savings of
  // 2,667 KiB", which is most of what a slow phone spends its time waiting
  // for. Compression is negotiated per request (Brotli first, gzip as the
  // fallback), so a client that does not advertise an encoding still gets the
  // plain bytes it asked for.
  //
  // The threshold keeps tiny JSON payloads — a health probe, a boolean flag —
  // out of the compressor, where the framing overhead would make them bigger
  // rather than smaller.
  //
  // Mounted before the routers and before the static site: anything registered
  // earlier would answer without ever reaching this layer.
  app.use(compression({ threshold: 1024 }));

  // Security headers.
  //
  // helmet's DEFAULT content-security-policy is written for a page that loads
  // stylesheets and scripts, but this service only ever returns JSON — the
  // only HTML it produces goes out by email. The default also shipped
  // `style-src 'self' https: 'unsafe-inline'` (a wildcard scheme source plus
  // unsafe-inline) and `upgrade-insecure-requests`, which in a browser
  // rewrites plain-http API calls to https and breaks local development.
  //
  // The policy below is explicit instead: no wildcards, no unsafe-inline, no
  // unsafe-eval, and `default-src 'none'` gives every other directive a
  // fallback, so no directive is left open by omission.
  //
  // IT IS SCOPED TO THE API ROUTES, and that scoping is load-bearing.
  //
  // The same process can serve the built frontend (see lib/staticSite.ts),
  // and this policy would be catastrophic for an HTML document:
  // `default-src 'none'` blocks the page's own script and style tags, and
  // `X-Frame-Options: DENY` stops the Telegram Mini App webview from
  // framing the app at all. The SPA gets its own headers there instead.
  const apiSecurityHeaders = helmet({
    contentSecurityPolicy: {
      useDefaults: false,
      directives: {
        "default-src": ["'none'"],
        "base-uri": ["'none'"],
        "form-action": ["'none'"],
        "frame-ancestors": ["'none'"],
        "object-src": ["'none'"],
        "script-src": ["'none'"],
        "style-src": ["'none'"],
        "img-src": ["'none'"],
        "font-src": ["'none'"],
        "connect-src": ["'none'"],
        "manifest-src": ["'none'"],
        "media-src": ["'none'"],
        "worker-src": ["'none'"],
        "frame-src": ["'none'"],
      },
    },
    // Nothing frames the API, so deny it outright rather than allowing
    // same-origin framing.
    frameguard: { action: "deny" },
    strictTransportSecurity: {
      maxAge: 31536000,
      includeSubDomains: env.HSTS_INCLUDE_SUBDOMAINS,
    },
  });
  app.use("/api", apiSecurityHeaders);
  app.use("/health", apiSecurityHeaders);

  // Keep browser access explicit so future cookie-based flows cannot silently
  // become cross-origin readable.
  app.use("/api", cors({ origin: env.FRONTEND_URL, credentials: false }));

  // API responses are user-specific or machine-specific and must never be
  // written to a shared cache. Mounted before /api/v1/webhooks and
  // /api/v1/telegram so every /api route (including /telegram/info and
  // /telegram/health) receives Cache-Control: no-store without touching body.
  app.use("/api", (_req, res, next) => {
    res.setHeader("Cache-Control", "no-store");
    next();
  });
  app.use("/health", (_req, res, next) => {
    res.setHeader("Cache-Control", "no-store");
    next();
  });

  app.use(pinoHttp({ logger })); // doesn't touch the body, safe to run before the raw-body webhook routes

  // Payment webhooks MUST be mounted before express.json() â€” their routes
  // parse the raw body themselves (via express.raw()) so the signature can
  // be verified against the exact bytes the provider sent. Mounting them
  // after express.json() would mean verifying a signature against
  // re-serialized JSON, which can differ byte-for-byte from the original
  // and silently break verification.
  app.use("/api/v1/webhooks", webhooksRouter);

  // The Telegram router is mounted here too, but Telegram authenticates its
  // deliveries with a secret-token HEADER rather than a signature over the
  // body. Its webhook route therefore parses JSON locally before handing the
  // update to grammY; the route-local parser is required because the global
  // express.json() middleware has not run yet.
  app.use("/api/v1/telegram", botRouter);

  app.use(express.json({ limit: "1mb" }));

  // Generic API rate limit â€” payment webhook routes get their own, stricter
  // limit defined alongside the webhook handlers themselves.
  app.use(
    "/api",
    rateLimit({
      windowMs: 15 * 60 * 1000,
      max: env.NODE_ENV === "production" ? 2000 : 10000,
      standardHeaders: true,
      legacyHeaders: false,
      // RATE_LIMIT_DISABLED, not NODE_ENV. A bare NODE_ENV check would let any
      // environment that happened to set NODE_ENV=test switch the abuse control
      // off; the flag is explicit, defaults to false, and assertProductionSafety
      // refuses it in production. tests/setup-env.ts is the only thing that sets
      // it, because every suite builds its own app inside one process and the
      // shared counter otherwise starves whichever suite runs last.
      skip: () => env.RATE_LIMIT_DISABLED,
      // Lets a suite that exercises the limiter isolate its counters.
      keyGenerator: (req) =>
        `${env.RATE_LIMIT_KEY_PREFIX}${req.ip ?? "unknown"}`,
      message: {
        error: "TOO_MANY_REQUESTS",
        message: "Too many requests, please try again in a moment.",
      },
    }),
  );

  app.get("/health", (_req, res) =>
    res.json({
      status: "ok",
      version: BUILD_INFO.version,
      commit: BUILD_INFO.commit,
      builtAt: BUILD_INFO.builtAt,
      // Seconds since the process started: enough to tell a fresh deploy from
      // a long-lived one without exposing the host clock.
      uptimeSec: Math.round(process.uptime()),
    }),
  );

  app.use("/api/v1/auth", authRouter);
  app.use("/api/v1/kyc", kycRouter);
  app.use("/api/v1/jobs", jobsRouter);
  app.use("/api/v1/contracts", contractsRouter);
  app.use("/api/v1/escrow", escrowRouter);
  app.use("/api/v1/disputes", disputesRouter);
  app.use("/api/v1/notifications", notificationsRouter);
  app.use("/api/v1/tms", tmsRouter);
  app.use("/api/v1/wallet/topups", topupsRouter);
  app.use("/api/v1/chat", chatRouter);
  app.use("/api/v1/ai", aiRouter);
  app.use("/api/v1/ai-support", aiSupportRouter);
  app.use("/api/v1/agent", agentRouter);
  app.use("/api/v1/users", profileRouter);
  app.use("/api/v1/users", profileStudioRouter);
  app.use("/api/v1/skills", skillsRouter);
  app.use("/api/v1/reviews", reviewRouter);
  app.use("/api/v1/featured", featuredRouter);
  app.use("/api/v1/portfolio", portfolioRouter);
  app.use("/api/v1/gigs", gigsRouter);
  app.use("/api/v1/staff", staffProfileRouter);
  app.use("/api/v1/finance", financeRouter);
  app.use("/api/v1/admin", adminRouter);
  // Mounted after express.json() on purpose: unlike the bot router, every route
  // here takes a JSON body and none of them needs the raw bytes.
  app.use("/api/v1/broadcasts", broadcastRouter);
  app.use("/api/v1/email", emailRouter);
  app.use("/api/v1/reminders", remindersRouter);
  // The proof statistics are for signed-in members only: the figures describe
  // how the platform behaves for the people inside it, and an anonymous
  // visitor has no business reading them.
  app.use("/api/v1/proof", proofRouter);

  // The built frontend, when this deployment serves it. Mounted after the
  // API routes so an unknown API path still falls through to the JSON 404
  // below, and before it so a client-side route such as /workspace/jobs
  // reaches the SPA rather than a JSON error.
  mountStaticSite(app);

  // 404
  app.use((req, res) => {
    res.status(404).json({ error: "NOT_FOUND", path: req.path });
  });

  // Central error handler — catches anything that slips past route-level
  // try/catch. Client responses never contain the stack, internal paths, or
  // dependency versions; those are logged server-side only.
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  app.use(
    (
      err: Error,
      req: express.Request,
      res: express.Response,
      _next: express.NextFunction,
    ) => {
      // body-parser reports malformed JSON as a SyntaxError with a 400 status
      // and `type: "entity.parse.failed"`. Without this branch it reached the
      // generic handler and became an avoidable 500.
      const parseError = err as Error & { type?: string; status?: number };
      if (parseError.type === "entity.parse.failed") {
        logger.warn({ err, path: req.path }, "Invalid JSON request body");
        return res.status(400).json({
          error: "INVALID_JSON",
          message: "Request body is not valid JSON.",
        });
      }

      logger.error({ err, path: req.path }, "Unhandled error");
      res.status(500).json({
        error: "INTERNAL_ERROR",
        message: "An unexpected error occurred.",
      });
    },
  );

  return app;
}
