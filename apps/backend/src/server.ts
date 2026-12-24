// === IMPORTS ===
// MUST be the first import: patches Express 4 so rejected promises from
// async route handlers forward to the central error handler instead of
// becoming unhandled rejections (which crash Node >= 15).
import "express-async-errors";
import { env, tlsVerificationBypassed } from "./config/env.js";

// Telebirr's developer portal uses a self-signed/untrusted certificate.
// We must bypass Node's strict TLS validation there, otherwise fetch() calls
// to their API will fail with UNABLE_TO_VERIFY_LEAF_SIGNATURE.
//
// The bypass is deliberately narrow: NODE_TLS_REJECT_UNAUTHORIZED is a
// process-wide switch, so it is only enabled for a development build or for a
// deployment explicitly pointed at the Telebirr sandbox. See
// `tlsVerificationBypassed()` for why "not production" is not the right
// test — a staging box used to run with every outbound certificate check
// disabled.
if (tlsVerificationBypassed(env)) {
  process.env.NODE_TLS_REJECT_UNAUTHORIZED = "0";
}

import { buildApp } from "./app.js";
import { logger } from "./lib/logger.js";
import { prisma } from "./lib/prisma.js";
import { initWebSocketServer } from "./lib/socket.js";
import { ensureObjectStoreReady } from "./lib/objectStore.js";
import { bootstrapAdminFromEnv } from "./bootstrap/admin.js";
import { ensureContractsForAcceptedProposals } from "./modules/contracts/contracts.service.js";
import { purgeDemoDataFromEnv } from "./bootstrap/demoCleanup.js";
import { startBotDetailed, stopBot } from "./modules/bot/bot.service.js";
// Importing the worker file starts it listening on the queue as a side effect.
// In production, run workers as a separate process/container from the API
// server so a traffic spike on one doesn't starve the other.
import "./queue/autoRelease.worker.js";
import "./queue/kycRefresh.worker.js";
import "./queue/notification.worker.js";
import "./queue/withholdingRemittance.worker.js";
import "./queue/paymentReconcile.worker.js";
import "./queue/reviewReveal.worker.js";
import "./queue/featuredRefresh.worker.js";
import "./queue/tmsScan.worker.js";
import "./queue/gigAutoRelease.worker.js";
import "./queue/auditPurge.worker.js";
import "./queue/broadcast.worker.js";
import "./queue/publishing.worker.js";
import "./queue/pushReminders.worker.js";
import "./queue/chatReminder.worker.js";
import "./queue/lifecycle.worker.js";
import "./queue/engagementRetention.worker.js";
import "./queue/proofStats.worker.js";
import "./queue/aiTelemetryRetention.worker.js";
import { scheduleRecurringJobs } from "./queue/kycRefresh.worker.js";
import { scheduleWithholdingRemittanceJob } from "./queue/withholdingRemittance.worker.js";
import { schedulePaymentReconcileJob } from "./queue/paymentReconcile.worker.js";
import { scheduleReviewRevealJob } from "./queue/reviewReveal.worker.js";
import { scheduleFeaturedRefreshJob } from "./queue/featuredRefresh.worker.js";
import { scheduleTmsScanJob } from "./queue/tmsScan.worker.js";
import { scheduleAuditPurgeJob } from "./queue/auditPurge.worker.js";
import { schedulePushRemindersJob } from "./queue/pushReminders.worker.js";
import { scheduleChatReminderJob } from "./queue/chatReminder.worker.js";
import { getSmsConfig } from "./modules/notifications/sms.client.js";
import { scheduleLifecycleJob } from "./queue/lifecycle.worker.js";
import { scheduleEngagementRetentionJob } from "./queue/engagementRetention.worker.js";
import { scheduleProofStatsJob } from "./queue/proofStats.worker.js";
import { scheduleAiTelemetryRetentionJob } from "./queue/aiTelemetryRetention.worker.js";
import { logRetrievalPreflight } from "./modules/ai/retrieval.js";

// T2-K: PEP stub safety guard — structurally impossible to run production with the mock.
// A silent mock PEP check in production is a real AML/CTF regulatory violation, not
// just a missing feature. This must throw before the HTTP server starts.
if (env.NODE_ENV === "production" && env.PEP_PROVIDER === "mock") {
  // eslint-disable-next-line no-console
  console.error(
    "FATAL: PEP_PROVIDER is set to 'mock' in production. " +
      "This means all PEP/sanctions checks pass silently. " +
      "Set PEP_PROVIDER=real and wire up a real watchlist provider before deploying. " +
      "See COMPLIANCE_BLOCKERS.md §PEP Screening.",
  );
  process.exit(1);
}

// FAYDA outage-simulation guard. This flag forces every Tier 1 verification
// into manual review, so leaving it on in production silently converts the
// entire customer base into pending KYC cases and stops the platform from
// onboarding anyone. Structurally impossible to run production this way, the
// same reasoning as the PEP guard above.
if (env.NODE_ENV === "production" && env.FAYDA_SIMULATE_UNAVAILABLE) {
  // eslint-disable-next-line no-console
  console.error(
    "FATAL: FAYDA_SIMULATE_UNAVAILABLE is set in production. " +
      "Every Tier 1 KYC submission would be forced into manual review and no user " +
      "could ever be auto-verified. Unset it.",
  );
  process.exit(1);
}

const app = buildApp();
logRetrievalPreflight();

// NOTE ON THE BIND ADDRESS
// ------------------------
// No host is passed to `listen()`, so Node binds the unspecified address:
// `::` where IPv6 is available, `0.0.0.0` otherwise. Both accept connections
// on every interface, which is what a container platform's health check
// needs — a process bound to `localhost` is invisible both to the check and
// to every visitor, and that is the single most common reason a build
// succeeds and an app never comes up.
//
// It is left unbound on purpose. Passing "0.0.0.0" explicitly would narrow
// it to IPv4 only, and `http://localhost:4000` resolves to `::1` first on
// several systems, so a local `fetch` would start failing with ECONNREFUSED.
const server = app.listen(env.PORT, async () => {
  logger.info(`API listening on port ${env.PORT} (${env.NODE_ENV})`);
  // Which SMS transport phone verification will use, or that there is none.
  // A deployment with no transport is not "broken" -- dev and test hosts rely
  // on the disclosed dev code -- but it must be visible here rather than
  // discovered by a member who never receives a code.
  {
    const sms = getSmsConfig();
    logger.info(
      sms.provider
        ? `SMS transport for phone verification: ${sms.label}`
        : "No SMS transport is configured - phone verification will report the channel as unavailable.",
    );
  }

  // Initialize Real-Time WebSocket Server
  try {
    initWebSocketServer(server);
  } catch (error) {
    logger.error({ error }, "Failed to mount WebSocket server");
  }

  // Verify Database Connection at startup
  prisma
    .$connect()
    .then(() => {
      logger.info("Database connected to PostgreSQL");
    })
    .catch((err) => {
      logger.error(
        { err },
        "PostgreSQL is unreachable at localhost:5433. Make sure Docker is running ('docker compose up -d').",
      );
    });

  // Ensure MinIO / S3 object store bucket is initialized
  ensureObjectStoreReady().catch((err) =>
    logger.error({ err }, "Failed to initialize object store bucket"),
  );

  // Service agreements for proposals that were accepted before the creation
  // path was made resilient (apps/backend/src/modules/contracts/contracts.service.ts).
  //
  // Those acceptances are invisible: the Contracts page lists Contract rows,
  // and there is none. This sweep runs in the one process that holds a DB
  // connection and is inert when nothing is missing, so a stranded acceptance
  // is repaired by deploying rather than by waiting for someone to notice.
  ensureContractsForAcceptedProposals({ limit: 50 })
    .then(({ created, failed }) => {
      if (created > 0 || failed > 0) {
        logger.info(
          { created, failed },
          "Reconciled accepted proposals with their Service Agreements at startup",
        );
      }
    })
    .catch((err) =>
      logger.error({ err }, "Startup contract reconciliation failed"),
    );

  // Demo / test data purge (apps/backend/src/bootstrap/demoCleanup.ts).
  //
  // The managed database on AletCloud is not reachable from an operator's
  // machine, so this one-off cleanup runs here, in the one process that holds
  // a connection. It is inert unless DEMO_CLEANUP is "dry-run" or "confirm",
  // and it refuses to delete any row shared with an account that is not a
  // target. Awaited so the plan is resolved before the rest of start-up.
  await purgeDemoDataFromEnv().catch((err) => {
    logger.error({ err }, "Demo cleanup failed; the run stopped and can be repeated");
  });

  // Staff provisioning (apps/backend/src/bootstrap/admin.ts).
  //
  // A host whose database has no administrator is a platform nobody can
  // operate, and the managed database on AletCloud is not reachable from
  // outside the app's own network — so this runs here, in the one process
  // that does hold a connection. It is inert unless the operator set
  // ADMIN_BOOTSTRAP_EMAIL and ADMIN_BOOTSTRAP_PASSWORD, it never touches an
  // existing account, and it never logs the password.
  bootstrapAdminFromEnv().catch((err) => {
    logger.error({ err }, "Admin bootstrap failed; no administrator was created");
  });

  // Start Telegram bot.
  //
  // Deliberately NOT awaited: the Bot API is an external dependency, and an
  // unreachable api.telegram.org must never delay or wedge the HTTP server.
  // startBot() fails fast on its own (see TELEGRAM_API_TIMEOUT_MS) and logs a
  // precise reason, so fire-and-forget is safe here.
  startBotDetailed()
    .then((outcome) => {
      if (outcome.ok) {
        logger.info("Telegram bot started");
        return;
      }
      if (outcome.reason === "unreachable") scheduleBotStartRetry();
    })
    .catch((error) => {
      logger.error({ error }, "Failed to start Telegram bot");
    });
});

/**
 * Retry the bot start in the background until Telegram answers.
 *
 * api.telegram.org is reachable only over links that are not always reliable
 * — a flaky ISP route, a mobile hotspot or a captive network is enough. The
 * platform itself keeps serving, but the bot stayed down until the process
 * was restarted by hand, which reads as "the bot is broken" rather than "the
 * network was down for a minute".
 *
 * Only an UNREACHABLE api is retried: an invalid token never becomes valid,
 * and retrying it would just spam the log.
 */
const BOT_START_RETRY_DELAYS_MS = [15_000, 30_000, 60_000, 120_000, 300_000];

function scheduleBotStartRetry(): void {
  let attempt = 0;

  const tick = async () => {
    attempt += 1;
    const delay = BOT_START_RETRY_DELAYS_MS[attempt - 1];
    if (delay === undefined) return;

    await new Promise((resolve) => setTimeout(resolve, delay));

    try {
      const outcome = await startBotDetailed();
      if (outcome.ok) {
        logger.info("Telegram bot started (background retry)");
        return;
      }
      if (outcome.reason !== "unreachable") {
        logger.warn(
          { reason: outcome.reason, error: outcome.message },
          "Telegram bot retry gave up — this will not fix itself by waiting",
        );
        return;
      }
      logger.warn(
        { attempt },
        "Telegram Bot API still unreachable — will retry again in the background",
      );
    } catch (error) {
      logger.error({ error }, "Telegram bot retry failed");
    }

    void tick();
  };

  logger.info(
    "Telegram Bot API is unreachable — the bot will retry in the background",
  );
  void tick();
}

scheduleRecurringJobs().catch((err) =>
  logger.error({ err }, "Failed to schedule KYC refresh jobs"),
);
scheduleWithholdingRemittanceJob().catch((err) =>
  logger.error({ err }, "Failed to schedule withholding remittance job"),
);
schedulePaymentReconcileJob().catch((err) =>
  logger.error({ err }, "Failed to schedule payment reconciliation job"),
);
scheduleReviewRevealJob().catch((err) =>
  logger.error({ err }, "Failed to schedule review reveal job"),
);
scheduleFeaturedRefreshJob().catch((err) =>
  logger.error({ err }, "Failed to schedule featured refresh job"),
);
scheduleTmsScanJob().catch((err) =>
  logger.error({ err }, "Failed to schedule TMS scan job"),
);
scheduleAuditPurgeJob().catch((err) =>
  logger.error({ err }, "Failed to schedule audit retention purge job"),
);
schedulePushRemindersJob().catch((err) =>
  logger.error({ err }, "Failed to schedule push reminder job"),
);
scheduleChatReminderJob().catch((err) =>
  logger.error({ err }, "Failed to schedule chat reminder job"),
);
scheduleLifecycleJob().catch((err) =>
  logger.error({ err }, "Failed to schedule lifecycle scan job"),
);
scheduleEngagementRetentionJob().catch((err) =>
  logger.error({ err }, "Failed to schedule engagement retention job"),
);
scheduleProofStatsJob().catch((err) =>
  logger.error({ err }, "Failed to schedule proof stat snapshot job"),
);
scheduleAiTelemetryRetentionJob().catch((err) =>
  logger.error({ err }, "Failed to schedule AI telemetry retention job"),
);

// === MAIN FUNCTIONS ===

/**
 * Turns a listen failure into an actionable message.
 *
 * Without this, a port clash surfaced as a raw Node "Unhandled 'error' event"
 * dump with a 20-line stack trace and no indication of WHICH process was
 * holding the port — the single most confusing failure in local development.
 * It is also the nastiest one to escape, because `tsx watch` keeps running
 * after its child dies: the watcher holds no port, so it looks harmless, yet it
 * respawns a server on the next file save and re-creates the clash.
 */
server.on("error", (err: NodeJS.ErrnoException) => {
  if (err.code === "EADDRINUSE") {
    const { execSync } = require("node:child_process") as typeof import("node:child_process");
    let holder = "";
    try {
      const out = execSync(
        `netstat -ano | findstr :${env.PORT} | findstr LISTENING`,
        { encoding: "utf8", shell: "cmd.exe" },
      ).trim();
      const pid = out.split(/\s+/).pop();
      if (pid) {
        let name = "unknown";
        try {
          name =
            execSync(`tasklist /FI "PID eq ${pid}" /NH`, {
              encoding: "utf8",
              shell: "cmd.exe",
            })
              .split(/\s+/)[1] ?? "unknown";
        } catch {
          /* tasklist unavailable */
        }
        holder = `\n  Held by PID ${pid} (${name}).`;
      }
    } catch {
      /* best effort only */
    }

    console.error(
      `\n=========================================================\n` +
        `  Port ${env.PORT} is already in use.${holder}\n\n` +
        `  Another copy of this server is still running. Common cause:\n` +
        `  "tsx watch" keeps watching after its process crashes, so a\n` +
        `  previous failed start is still alive and will grab the port\n` +
        `  again on the next file save.\n\n` +
        `  Free the port, then start again:\n` +
        `    npx kill-port ${env.PORT}\n` +
        `  ...or on Windows PowerShell:\n` +
        `    Get-NetTCPConnection -LocalPort ${env.PORT} -State Listen |\n` +
        `      ForEach-Object { Stop-Process -Id $_.OwningProcess -Force }\n` +
        `=========================================================\n`,
    );
    process.exit(1);
  }

  logger.error({ err }, "HTTP server error");
  process.exit(1);
});

function shutdown(signal: string) {
  logger.info(`${signal} received, shutting down gracefully`);
  stopBot().catch((err) => logger.error({ err }, "Error stopping bot"));
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(1), 10_000).unref();
}

process.on("SIGTERM", () => shutdown("SIGTERM"));
process.on("SIGINT", () => shutdown("SIGINT"));

// Last-resort safety net: log rather than crash. express-async-errors
// handles the route-level cases; this catches anything outside a request
// lifecycle (e.g. a worker's error event).
process.on("unhandledRejection", (reason) => {
  logger.error({ err: reason }, "Unhandled promise rejection");
});
