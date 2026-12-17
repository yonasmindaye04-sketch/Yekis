// === IMPORTS ===
import { createHash } from "node:crypto";
import { Router, type Request, type Response } from "express";
import { z } from "zod";
import { clientIp, rateLimit } from "../../lib/rateLimit.js";
import { prisma } from "../../lib/prisma.js";
import { logger } from "../../lib/logger.js";
import { recordAuditEvent } from "../../lib/audit.js";
import {
  verifyBroadcastUnsubscribeToken,
  verifyLifecycleUnsubscribeToken,
} from "../bot/broadcast.email.js";
import { muteLifecycleMessages } from "../../lib/engagement/lifecycle.preferences.js";

// === ROUTER ===
export const emailRouter = Router();

/**
 * The rate-limit bucket for a public unsubscribe call: the token's hash AND
 * the client address. Keying on the address alone would let one person behind
 * a shared NAT spend everyone else's allowance, and keying on the token alone
 * would let one attacker rotate addresses against a single link. The raw
 * token never appears in the key.
 */
export function unsubscribeRateLimitKey(token: unknown, ip: string): string {
  const hash = createHash("sha256")
    .update(String(token ?? ""))
    .digest("hex")
    .slice(0, 32);
  return `${ip}:${hash}`;
}

const unsubscribeLimiter = rateLimit({
  scope: "email-unsubscribe",
  windowSec: 60,
  limit: 20,
  deriveKey: (req) =>
    // RFC 8058 one-click POSTs carry the token in the query string; JSON
    // unsubscribe calls carry it in the body. Both must share the same
    // token+IP bucket or the header would bypass the public limiter.
    unsubscribeRateLimitKey(
      req.body?.token ?? req.query.token,
      clientIp(req),
    ),
});

const unsubscribeSchema = z.object({
  token: z.string().trim().min(10).max(300),
  /**
   * Which decision the member is making.
   *
   * "broadcast" (the default) stops product announcements and sets
   * `emailBroadcastOptOutAt`. "lifecycle" pauses the behavioural reminders
   * and sets the lifecycle mute. The two are separate decisions with
   * separate tokens, so neither link can be used to make the other one.
   */
  scope: z.enum(["broadcast", "lifecycle"]).optional().default("broadcast"),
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
    // Two clients, one decision: the unsubscribe page posts JSON { token,
    // scope }, while an RFC 8058 one-click mail client POSTs a form body of
    // `List-Unsubscribe=One-Click` with the token and scope in the query.
    const parsed = unsubscribeSchema.safeParse({
      token: req.body?.token ?? req.query.token,
      scope: req.body?.scope ?? req.query.scope,
    });
    if (!parsed.success) {
      return res.status(400).json({ error: "INVALID_TOKEN" });
    }

    const scope = parsed.data.scope;
    const source = req.body?.token
      ? "email_unsubscribe_link"
      : "list_unsubscribe_one_click";

    const userId =
      scope === "lifecycle"
        ? verifyLifecycleUnsubscribeToken(parsed.data.token)
        : verifyBroadcastUnsubscribeToken(parsed.data.token);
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
          metadata: { source },
        });
      } catch (error) {
        // The opt-out is the user's instruction; a failed audit write must not
        // turn a successful unsubscribe into an error they can retry forever.
        logger.error({ err: error, userId }, "Could not audit a lifecycle unsubscribe");
      }
      return res.json({ unsubscribed: true, scope: "lifecycle" });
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
          metadata: { source },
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
