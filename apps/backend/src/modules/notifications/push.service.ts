// === WEB PUSH DELIVERY ===
import webpush, { type PushSubscription as WebPushSubscription } from "web-push";
import { env } from "../../config/env.js";
import { logger } from "../../lib/logger.js";
import { prisma } from "../../lib/prisma.js";

export interface PushPayload {
  title: string;
  body: string;
  url?: string;
  tag?: string;
  icon?: string;
  badge?: string;
  data?: Record<string, unknown>;
  /** `high` wakes the device for a direct message; normal is a digest/update. */
  urgency?: "very-low" | "low" | "normal" | "high";
}

export interface PushDeliveryResult {
  configured: boolean;
  sent: number;
  failed: number;
  removed: number;
}

const configured = Boolean(
  env.VAPID_PUBLIC_KEY && env.VAPID_PRIVATE_KEY,
);

if (configured) {
  webpush.setVapidDetails(
    env.VAPID_SUBJECT,
    env.VAPID_PUBLIC_KEY!,
    env.VAPID_PRIVATE_KEY!,
  );
}

export function isPushConfigured(): boolean {
  return configured;
}

export function getVapidPublicKey(): string | null {
  return configured ? env.VAPID_PUBLIC_KEY! : null;
}

/** Maps a notification type to the screen a click should open. */
const TARGET_VIEW: Record<string, string> = {
  "new-message": "chat",
  // A targeted staff message is a standalone inbox notice, so there is no
  // conversation or record to focus. Open the member overview where the
  // notification itself is visible.
  "admin-message": "overview",
  "proposal-received": "proposals",
  "proposal-accepted": "proposals",
  "proposal-rejected": "proposals",
  "contract-executed": "contracts",
  "milestone-submitted": "contracts",
  "auto-release-warning": "contracts",
  "escrow-funded": "wallet",
  "escrow-released": "wallet",
  "topup-approved": "wallet",
  "topup-rejected": "wallet",
  "topup-failed": "wallet",
  "topup-success": "wallet",
  "payout-completed": "wallet",
  "payout-failed": "wallet",
  "dispute-raised": "cases",
  "dispute-resolved": "cases",
  "dispute-mutual-withdrawal-proposed": "cases",
  "dispute-mutual-withdrawal-confirmed": "cases",
  "gig-order-funded": "gig-orders",
  "gig-delivery-submitted": "gig-orders",
  "gig-revision-requested": "gig-orders",
  "gig-order-completed": "gig-orders",
  "gig-approved": "my-gigs",
  "gig-rejected": "my-gigs",
  "kyc-periodic-review-due": "verification",
  "job-posted": "jobs",
  "job-alert": "jobs",
};

/**
 * The metadata key that carries the record id for each view. These are the keys
 * the producing services actually put on `notificationQueue.add(...)`.
 */
const TARGET_QUERY: Record<string, string> = {
  chat: "conversationId",
  proposals: "proposalId",
  contracts: "contractId",
  cases: "disputeId",
  "gig-orders": "gigOrderId",
  "my-gigs": "gigId",
  jobs: "jobId",
  // A receipt mail has to open the exact wallet movement it describes, not the
  // top-up page: the workspace reads `?walletMovementId=<the id the wallet
  // lists>` off the hash route and opens that movement's receipt. When a
  // producer names no movement the query is dropped and the wallet simply opens.
  wallet: "walletMovementId",
};

/**
 * Workspace views that are hashed routes of their own rather than a single
 * segment under `/app/`. A notification for a gig order opens the order
 * receipt (`#/app/gigs/orders?orderId=...`); pointing it at `#/gigs` would
 * only open the marketplace, where the order cannot be seen at all.
 *
 * `param` renames the metadata key on the way out when the client route reads
 * a different name than the producer writes: the frontend orders view reads
 * `orderId` (see `currentHashParam("orderId")` in workspaceRoutes.ts).
 */
const TARGET_PATH: Record<string, { path: string; param?: string }> = {
  "gig-orders": { path: "app/gigs/orders", param: "orderId" },
};

function frontendOrigin(): string {
  return env.FRONTEND_URL.replace(/\/+$/, "");
}

export function pushUrlFor(
  type: string,
  metadata?: Record<string, unknown> | null,
): string {
  const view = TARGET_VIEW[type] ?? "overview";
  const param = TARGET_QUERY[view];
  const route = TARGET_PATH[view];
  const value =
    param && metadata && typeof metadata[param] === "string"
      ? (metadata[param] as string)
      : null;
  const query = value
    ? `?${new URLSearchParams({ [route?.param ?? param!]: value }).toString()}`
    : "";
  return `${frontendOrigin()}/#/${route?.path ?? view}${query}`;
}

const TITLES: Record<string, string> = {
  "new-message": "New message on Yekis",
  "admin-message": "Message from Yekis",
  "job-posted": "New job on Yekis",
  "job-alert": "A job matches your skills",
  "job-updated": "A brief you bid on was updated",
  "proposal-received": "New proposal received",
  "proposal-accepted": "Your proposal was accepted",
  "proposal-rejected": "Proposal update",
  "escrow-funded": "Escrow funded",
  "escrow-released": "Payment released",
  "dispute-raised": "Dispute opened",
  "dispute-resolved": "Dispute resolved",
  "kyc-periodic-review-due": "Verification review due",
};

function titleFor(type: string): string {
  return TITLES[type] ?? "Yekis update";
}

function categoryFor(type: string): string {
  if (type === "new-message" || type === "admin-message") return "messages";
  if (type.startsWith("job-")) return "jobs";
  if (type.startsWith("proposal-")) return "proposals";
  if (type.startsWith("dispute-")) return "disputes";
  if (
    type.startsWith("escrow-") ||
    type.startsWith("topup-") ||
    type.startsWith("payout-") ||
    type === "contract-executed"
  ) {
    return "payments";
  }
  if (type.startsWith("kyc-") || type.includes("security")) return "security";
  return "other";
}

/**
 * Notification preference gate for push.
 *
 * The settings JSON is written by several generations of the platform and
 * may be absent, so every branch defaults to allowed. Only an explicit
 * `push: false` / `push.enabled: false` or a disabled category suppresses
 * delivery — a typo in one key must not silently turn alerts off.
 */
export function pushAllowed(
  settings: unknown,
  type: string,
): boolean {
  if (!settings || typeof settings !== "object") return true;
  const s = settings as Record<string, unknown>;
  if (s.push === false) return false;
  if (s.push && typeof s.push === "object") {
    const p = s.push as Record<string, unknown>;
    if (p.enabled === false) return false;
  }
  const categories =
    s.pushCategories && typeof s.pushCategories === "object"
      ? (s.pushCategories as Record<string, unknown>)
      : s.categories && typeof s.categories === "object"
        ? (s.categories as Record<string, unknown>)
        : null;
  if (categories && categories[categoryFor(type)] === false) return false;
  return true;
}

/**
 * Stores or refreshes one browser endpoint. `endpoint` is unique because a
 * browser re-subscribing after a permission reset must update the existing
 * row rather than leave a dead second copy behind.
 */
export async function saveSubscription(params: {
  userId: string;
  endpoint: string;
  p256dh: string;
  auth: string;
  userAgent?: string | null;
}) {
  return prisma.pushSubscription.upsert({
    where: { endpoint: params.endpoint },
    create: {
      userId: params.userId,
      endpoint: params.endpoint,
      p256dh: params.p256dh,
      auth: params.auth,
      userAgent: params.userAgent ?? null,
    },
    update: {
      userId: params.userId,
      p256dh: params.p256dh,
      auth: params.auth,
      userAgent: params.userAgent ?? undefined,
      failureCount: 0,
    },
  });
}

export async function removeSubscription(
  userId: string,
  endpoint: string,
): Promise<number> {
  const result = await prisma.pushSubscription.deleteMany({
    where: { userId, endpoint },
  });
  return result.count;
}

export async function countSubscriptions(userId: string): Promise<number> {
  return prisma.pushSubscription.count({ where: { userId } });
}

/**
 * Send one payload to every browser the account has registered.
 *
 * Delivery failure never throws into the notification worker: a stale
 * endpoint is normal (the browser was uninstalled), and failing the whole
 * queue job because one device is gone would also drop the in-app bell.
 */
export async function sendPushToUser(
  userId: string,
  payload: PushPayload,
  type = "update",
): Promise<PushDeliveryResult> {
  if (!configured) {
    return { configured: false, sent: 0, failed: 0, removed: 0 };
  }

  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { notificationSettings: true },
  });
  if (!pushAllowed(user?.notificationSettings, type)) {
    return { configured: true, sent: 0, failed: 0, removed: 0 };
  }

  const subscriptions = await prisma.pushSubscription.findMany({
    where: { userId },
    select: { id: true, endpoint: true, p256dh: true, auth: true },
  });
  if (subscriptions.length === 0) {
    return { configured: true, sent: 0, failed: 0, removed: 0 };
  }

  const origin = frontendOrigin();
  const body: PushPayload = {
    ...payload,
    icon: payload.icon ?? `${origin}/favicon/android-chrome-192x192.png`,
    badge: payload.badge ?? `${origin}/favicon/favicon-32x32.png`,
    url: payload.url ?? pushUrlFor(type),
    data: { ...payload.data, type },
  };
  const serialized = JSON.stringify(body);

  let sent = 0;
  let failed = 0;
  let removed = 0;
  const results = await Promise.allSettled(
    subscriptions.map(async (sub) => {
      const target: WebPushSubscription = {
        endpoint: sub.endpoint,
        keys: { p256dh: sub.p256dh, auth: sub.auth },
      };
      try {
        await webpush.sendNotification(target, serialized, {
          TTL: 60 * 60 * 24,
          urgency: payload.urgency ?? "normal",
          // A dead push endpoint must not hold the notification worker open
          // while the next member's message waits behind it.
          timeout: 8_000,
        });
        sent += 1;
        await prisma.pushSubscription.update({
          where: { id: sub.id },
          data: { failureCount: 0, lastSuccessAt: new Date() },
        }).catch(() => {});
      } catch (err) {
        const statusCode = (err as { statusCode?: number }).statusCode;
        if (statusCode === 404 || statusCode === 410) {
          removed += 1;
          await prisma.pushSubscription.delete({ where: { id: sub.id } }).catch(() => {});
          return;
        }
        failed += 1;
        await prisma.pushSubscription.update({
          where: { id: sub.id },
          data: { failureCount: { increment: 1 } },
        }).catch(() => {});
        logger.warn(
          { err, userId, statusCode },
          "Web push delivery failed for one subscription",
        );
      }
    }),
  );

  // A device that fails repeatedly (not a clean 404/410) is likely gone in a
  // way the push service did not describe. Keep the row for a while, then
  // retire it so we stop paying for a dead endpoint on every event.
  const dead = results.length - sent - removed;
  if (dead > 0) {
    await prisma.pushSubscription.deleteMany({
      where: { userId, failureCount: { gte: 8 } },
    }).catch(() => {});
  }

  return { configured: true, sent, failed, removed };
}

/** Sends the stored notification to every registered browser. */
export async function sendPushForNotification(
  userId: string,
  notification: {
    id: string;
    type: string;
    message: string;
    metadata?: unknown;
  },
): Promise<PushDeliveryResult> {
  const metadata =
    notification.metadata && typeof notification.metadata === "object"
      ? (notification.metadata as Record<string, unknown>)
      : null;
  const conversationId =
    metadata && typeof metadata.conversationId === "string"
      ? metadata.conversationId
      : undefined;
  const tag = conversationId
    ? `chat-${conversationId}`
    : `yk-${notification.id}`;

  return sendPushToUser(
    userId,
    {
      title: titleFor(notification.type),
      body:
        notification.message.length > 180
          ? `${notification.message.slice(0, 177)}...`
          : notification.message,
      url: pushUrlFor(notification.type, metadata),
      tag,
      urgency:
        notification.type === "new-message" || notification.type === "admin-message"
          ? "high"
          : "normal",
      data: {
        notificationId: notification.id,
        ...(conversationId ? { conversationId } : {}),
      },
    },
    notification.type,
  );
}

export async function sendTestPush(userId: string) {
  return sendPushToUser(
    userId,
    {
      title: "Yekis notifications are on",
      body: "You will get alerts here when something needs your attention.",
      tag: "yk-test",
      data: { test: true },
    },
    "test",
  );
}
