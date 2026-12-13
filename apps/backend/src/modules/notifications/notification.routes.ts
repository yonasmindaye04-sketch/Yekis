// === IMPORTS ===
import { Router } from "express";
import { z } from "zod";
import { requireAuth, type AuthedRequest } from "../../middleware/auth.js";
import { logger } from "../../lib/logger.js";
import {
  countSubscriptions,
  getVapidPublicKey,
  isPushConfigured,
  removeSubscription,
  saveSubscription,
  sendTestPush,
} from "./push.service.js";
import {
  listNotifications,
  markAsRead,
  markAllAsRead,
  NotificationNotFoundError,
  NotNotificationOwnerError,
} from "./notification.service.js";
import {
  getLifecyclePreference,
  isLifecycleChannelChoice,
  updateLifecyclePreference,
} from "../../lib/engagement/lifecycle.preferences.js";

export const notificationsRouter = Router();


// === WEB PUSH SUBSCRIPTIONS ===
//
// The browser owns the endpoint and key material; the server only stores what
// it needs to encrypt a payload. `endpoint` is a URL and `keys` are opaque
// base64url strings, so validation checks shape and length rather than trying
// to parse them.
const PushSubscriptionSchema = z.object({
  endpoint: z
    .string()
    .max(1024)
    .url()
    .refine((value) => value.startsWith("https://"), {
      message: "Push endpoints must be HTTPS",
    }),
  keys: z.object({
    p256dh: z.string().min(1).max(255),
    auth: z.string().min(1).max(255),
  }),
});

notificationsRouter.get("/push/config", requireAuth, async (req: AuthedRequest, res) => {
  const enabled = isPushConfigured();
  const deviceCount = enabled ? await countSubscriptions(req.user!.id) : 0;
  return res.json({
    enabled,
    publicKey: getVapidPublicKey(),
    deviceCount,
  });
});

notificationsRouter.post(
  "/push/subscribe",
  requireAuth,
  async (req: AuthedRequest, res) => {
    if (!isPushConfigured()) {
      return res.status(503).json({ error: "PUSH_NOT_CONFIGURED" });
    }
    const parsed = PushSubscriptionSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        error: "VALIDATION_ERROR",
        details: parsed.error.flatten(),
      });
    }
    const saved = await saveSubscription({
      userId: req.user!.id,
      endpoint: parsed.data.endpoint,
      p256dh: parsed.data.keys.p256dh,
      auth: parsed.data.keys.auth,
      userAgent: req.get("user-agent")?.slice(0, 300) ?? null,
    });
    const deviceCount = await countSubscriptions(req.user!.id);
    return res.status(201).json({ subscribed: true, id: saved.id, deviceCount });
  },
);

notificationsRouter.delete(
  "/push/subscribe",
  requireAuth,
  async (req: AuthedRequest, res) => {
    const endpoint =
      typeof req.body?.endpoint === "string" ? req.body.endpoint : "";
    if (!endpoint) {
      return res.status(400).json({ error: "VALIDATION_ERROR" });
    }
    const removed = await removeSubscription(req.user!.id, endpoint);
    return res.json({
      subscribed: false,
      removed: removed > 0,
      deviceCount: await countSubscriptions(req.user!.id),
    });
  },
);

notificationsRouter.post(
  "/push/test",
  requireAuth,
  async (req: AuthedRequest, res) => {
    if (!isPushConfigured()) {
      return res.status(503).json({ error: "PUSH_NOT_CONFIGURED" });
    }
    const result = await sendTestPush(req.user!.id);
    if (result.sent === 0) {
      return res.status(409).json({ error: "NO_ACTIVE_SUBSCRIPTION" });
    }
    return res.json({ sent: result.sent, failed: result.failed });
  },
);
notificationsRouter.get("/", requireAuth, async (req: AuthedRequest, res) => {
  const unreadOnly = req.query.unreadOnly === "true";
  const notifications = await listNotifications(req.user!.id, { unreadOnly });
  return res.json(notifications);
});

notificationsRouter.post(
  "/:notificationId/read",
  requireAuth,
  async (req: AuthedRequest, res) => {
    try {
      const result = await markAsRead(
        req.user!.id,
        req.params.notificationId as string,
      );
      return res.json(result);
    } catch (err) {
      if (err instanceof NotificationNotFoundError)
        return res.status(404).json({ error: "NOT_FOUND" });
      if (err instanceof NotNotificationOwnerError)
        return res.status(403).json({ error: "FORBIDDEN" });
      logger.error({ err }, "Failed to mark notification as read");
      return res.status(500).json({ error: "INTERNAL_ERROR" });
    }
  },
);

notificationsRouter.post(
  "/read-all",
  requireAuth,
  async (req: AuthedRequest, res) => {
    const result = await markAllAsRead(req.user!.id);
    return res.json({ updatedCount: result.count });
  },
);

// === LIFECYCLE PREFERENCES ===============================================
//
// The member's own choices about the behavioural reminders.
//
// This is the AUTHENTICATED way to change them. The email unsubscribe link
// and the Telegram button write the same two fields, so there is one mute
// and one channel no matter where the member changed them.
//
// SMS is not offered: the channel list below is the whole list, and a
// request for anything else is rejected rather than silently coerced.
// ==========================================================================

const LifecyclePreferenceSchema = z
  .object({
    /** true = paused, false = resumed. */
    muted: z.boolean().optional(),
    /** null restores the platform default channel order. */
    channel: z
      .enum(["TELEGRAM", "EMAIL", "IN_APP"])
      .nullable()
      .optional(),
  })
  .refine(
    (value) => value.muted !== undefined || value.channel !== undefined,
    { message: "Nothing to update" },
  );

notificationsRouter.get(
  "/lifecycle-preferences",
  requireAuth,
  async (req: AuthedRequest, res) => {
    const preference = await getLifecyclePreference(req.user!.id);
    return res.json({
      muted: preference.muted,
      channel: preference.channel,
      updatedAt: preference.updatedAt,
    });
  },
);

notificationsRouter.patch(
  "/lifecycle-preferences",
  requireAuth,
  async (req: AuthedRequest, res) => {
    const parsed = LifecyclePreferenceSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      return res.status(400).json({
        error: "VALIDATION_ERROR",
        details: parsed.error.flatten(),
      });
    }

    if (
      parsed.data.channel !== undefined &&
      parsed.data.channel !== null &&
      !isLifecycleChannelChoice(parsed.data.channel)
    ) {
      return res.status(400).json({ error: "UNSUPPORTED_CHANNEL" });
    }

    const preference = await updateLifecyclePreference(req.user!.id, {
      ...(parsed.data.muted !== undefined ? { muted: parsed.data.muted } : {}),
      ...(parsed.data.channel !== undefined ? { channel: parsed.data.channel } : {}),
    });

    return res.json({
      muted: preference.muted,
      channel: preference.channel,
      updatedAt: preference.updatedAt,
    });
  },
);
