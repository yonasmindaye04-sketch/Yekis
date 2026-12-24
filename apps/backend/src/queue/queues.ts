// === IMPORTS ===
import { Queue } from "bullmq";
import { redis } from "../lib/redis.js";

// One queue per background job family, per your roadmap:
// - autoRelease: releases escrow if the client takes no action within the window
// - kycRefresh: periodic re-verification for Tier 2/3 users
// - notifications: SMS/Telegram push for critical events
// - reviewReveal: reveals blind reviews after 14 days
// - featuredRefresh: refreshes the featured carousel periodically
// - paymentReconcile: polls provider status APIs for webhook-missed payments

export const autoReleaseQueue = new Queue("auto-release", {
  connection: redis,
});
export const kycRefreshQueue = new Queue("kyc-refresh", { connection: redis });
export const notificationQueue = new Queue("notifications", {
  connection: redis,
});
export const reviewRevealQueue = new Queue("review-reveal", {
  connection: redis,
});
export const featuredRefreshQueue = new Queue("featured-refresh", {
  connection: redis,
});
export const paymentReconcileQueue = new Queue("payment-reconcile", {
  connection: redis,
});
// Master Design §11.4: automated AML scan every 15 minutes
export const tmsScanQueue = new Queue("tms-scan", { connection: redis });
// Gig order auto-release (see docs/GIG_MODEL_PLAN.md) — mirrors auto-release
// for milestone contracts but keyed on gigOrderId instead of milestoneId.
export const gigAutoReleaseQueue = new Queue("gig-auto-release", {
  connection: redis,
});
// Audit-log retention purge: deletes audit rows past their retention stamp.
// The DELETE itself runs through a SECURITY DEFINER database function, because
// the application role deliberately has no DELETE privilege on "AuditLog".
export const auditPurgeQueue = new Queue("audit-purge", { connection: redis });
// Unread-digest push reminders: a periodic scan of notifications that were
// already pushed once and are still unread. Kept off the notification queue
// so a reminder can never create another Notification row.
export const pushRemindersQueue = new Queue("push-reminders", {
  connection: redis,
});
// Chat email reminders: the ONE email chat sends. A periodic scan finds the
// conversations a member left unanswered past
// CHAT_EMAIL_REMINDER_AFTER_MINUTES and sends a single batched nudge. Kept off
// the notification queue on purpose — chat no longer emails per message, and a
// reminder must never look like a new message.
export const chatReminderQueue = new Queue("chat-reminders", {
  connection: redis,
});
// Publish pipeline: one job per published listing (a gig that passed staff
// moderation, or a job brief), fanned out to the marketplace channels. Its own
// queue for the same reason as broadcasts — a channel post is a rate-limited
// fan-out and must not sit in front of a verification code.
export const publishingQueue = new Queue("publishing", { connection: redis });
// Admin Telegram broadcasts. Deliberately a separate queue from notifications:
// a broadcast is a long, rate-limited fan-out that must not sit in front of a
// payment receipt or a verification code.
export const telegramBroadcastQueue = new Queue("telegram-broadcasts", {
  connection: redis,
});
// Engagement lifecycle scan (Phase A). Recomputes the derived stage and message
// budget for every real member, one row per (user, role). Kept off every other
// queue because it is a full-table walk, not a per-event task.
export const lifecycleQueue = new Queue("lifecycle", { connection: redis });
// Retention sweep for the append-only engagement event log. Separate from the
// audit purge on purpose: this table is analytics, not AML evidence, and its
// retention period is measured in months rather than years.
export const engagementRetentionQueue = new Queue("engagement-retention", {
  connection: redis,
});
// Proof-stat snapshots (Phase C). One dated, aggregate-only row per
// publishable statistic, computed from the double-entry ledger. Its own queue
// because it is a full ledger read, not a per-event task.
export const proofStatsQueue = new Queue("proof-stats", { connection: redis });
// AI invocation telemetry retention (PR-2). Its rows may contain question and
// answer excerpts, so they are deleted after AI_TELEMETRY_RETENTION_DAYS.
export const aiTelemetryRetentionQueue = new Queue("ai-telemetry-retention", {
  connection: redis,
});
