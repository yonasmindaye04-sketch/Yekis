// === IMPORTS ===
import { Router, type Request, type Response } from "express";
import { z } from "zod";
import { rateLimit } from "../../lib/rateLimit.js";
import { prisma } from "../../lib/prisma.js";
import { logger } from "../../lib/logger.js";
import { recordAuditEvent } from "../../lib/audit.js";
import {
  verifyBroadcastUnsubscribeToken,
  verifyLifecycleUnsubscribeToken,
} from "../bot/broadcast.email.js";
import { verifyBroadcastSmsUnsubscribeToken } from "../bot/broadcast.sms.js";
import { muteLifecycleMessages } from "../../lib/engagement/lifecycle.preferences.js";

// === ROUTER ===
export const emailRouter = Router();

const unsubscribeLimiter = rateLimit({
  scope: "email-unsubscribe",
  windowSec: 60,
  limit: 20,
});

const unsubscribeSchema = z.object({
  token: z.string().trim().min(10).max(300),
  /**
   * Which decision the member is making.
   *
   * "broadcast" (the default) stops product announcements and sets
   * `emailBroadcastOptOutAt`. "lifecycle" pauses the behavioural reminders
   * and sets the lifecycle mute. "sms" stops broadcast SMS and sets
   * `smsBroadcastOptOutAt`. These are separate decisions with separate
   * tokens, so no link can be used to make another channel's choice.
   */
  scope: z.enum(["broadcast", "lifecycle", "sms"]).optional().default("broadcast"),
});

/**
 * One-click opt-out from email.
 *
 * The token is signed with the deployment secret, so this route is public by
 * design: the recipient is reading their inbox, not signed in. It can only
 * set one opt-out flag, and only the one its scope names; it can never read
 * or change anything else. Keeping the write explicit and idempotent means a
 * mail scanner following the link twice does no harm.
 */
emailRouter.post(
  "/unsubscribe",
  unsubscribeLimiter,
  async (req: Request, res: Response) => {
    const parsed = unsubscribeSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: "INVALID_TOKEN" });
    }

    const scope = parsed.data.scope;

    const userId =
      scope === "lifecycle"
        ? verifyLifecycleUnsubscribeToken(parsed.data.token)
        : scope === "sms"
          ? verifyBroadcastSmsUnsubscribeToken(parsed.data.token)
          : verifyBroadcastUnsubscribeToken(parsed.data.token);
    if (!userId) {
      return res.status(400).json({ error: "INVALID_TOKEN" });
    }

    const user = await prisma.user.findUnique({
      where: { id: userId },
      select: {
        id: true,
        emailBroadcastOptOutAt: true,
        smsBroadcastOptOutAt: true,
      },
    });
    if (!user) {
      return res.status(404).json({ error: "NOT_FOUND" });
    }

    if (scope === "lifecycle") {
      // The lifecycle mute is one flag honoured by every channel, so a
      // member who stops the reminders by email also stops them on Telegram
      // and in the app.
      await muteLifecycleMessages(userId);
      try {
        await recordAuditEvent({
          userId,
          eventType: "email.lifecycle_unsubscribed",
          entityType: "User",
          entityId: userId,
          metadata: { source: "email_unsubscribe_link" },
        });
      } catch (error) {
        // The opt-out is the user's instruction; a failed audit write must not
        // turn a successful unsubscribe into an error they can retry forever.
        logger.error({ err: error, userId }, "Could not audit a lifecycle unsubscribe");
      }
      return res.json({ unsubscribed: true, scope: "lifecycle" });
    }

    if (scope === "sms") {
      if (!user.smsBroadcastOptOutAt) {
        await prisma.user.update({
          where: { id: userId },
          data: { smsBroadcastOptOutAt: new Date() },
        });
        try {
          await recordAuditEvent({
            userId,
            eventType: "sms.broadcast_unsubscribed",
            entityType: "User",
            entityId: userId,
            metadata: { source: "sms_unsubscribe_link" },
          });
        } catch (error) {
          // The opt-out is the member's instruction; a failed audit write must
          // not turn a successful opt-out into an error they can retry forever.
          logger.error({ err: error, userId }, "Could not audit an SMS unsubscribe");
        }
      }
      return res.json({ unsubscribed: true, scope: "sms" });
    }

    if (!user.emailBroadcastOptOutAt) {
      await prisma.user.update({
        where: { id: userId },
        data: { emailBroadcastOptOutAt: new Date() },
      });
      try {
        await recordAuditEvent({
          userId,
          eventType: "email.broadcast_unsubscribed",
          entityType: "User",
          entityId: userId,
          metadata: { source: "email_unsubscribe_link" },
        });
      } catch (error) {
        // The opt-out is the user's instruction; a failed audit write must not
        // turn a successful unsubscribe into an error they can retry forever.
        logger.error({ err: error, userId }, "Could not audit an email unsubscribe");
      }
    }

    return res.json({ unsubscribed: true, scope: "broadcast" });
  },
);
