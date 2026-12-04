// === IMPORTS ===
import { Router, type Request, type Response } from "express";
import { z } from "zod";
import { rateLimit } from "../../lib/rateLimit.js";
import { prisma } from "../../lib/prisma.js";
import { logger } from "../../lib/logger.js";
import { recordAuditEvent } from "../../lib/audit.js";
import { verifyBroadcastUnsubscribeToken } from "../bot/broadcast.email.js";

// === ROUTER ===
export const emailRouter = Router();

const unsubscribeLimiter = rateLimit({
  scope: "email-unsubscribe",
  windowSec: 60,
  limit: 20,
});

const unsubscribeSchema = z.object({
  token: z.string().trim().min(10).max(300),
});

/**
 * One-click opt-out from broadcast email.
 *
 * The token is signed with the deployment secret, so this route is public by
 * design: the recipient is reading their inbox, not signed in. It can only set
 * `emailBroadcastOptOutAt`; it can never read or change anything else. Keeping
 * the write explicit and idempotent means a mail scanner following the link
 * twice does no harm.
 */
emailRouter.post(
  "/unsubscribe",
  unsubscribeLimiter,
  async (req: Request, res: Response) => {
    const parsed = unsubscribeSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: "INVALID_TOKEN" });
    }

    const userId = verifyBroadcastUnsubscribeToken(parsed.data.token);
    if (!userId) {
      return res.status(400).json({ error: "INVALID_TOKEN" });
    }

    const user = await prisma.user.findUnique({
      where: { id: userId },
      select: { id: true, emailBroadcastOptOutAt: true },
    });
    if (!user) {
      return res.status(404).json({ error: "NOT_FOUND" });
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

    return res.json({ unsubscribed: true });
  },
);
