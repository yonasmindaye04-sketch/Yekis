import { BotContext } from "../types.js";
import { prisma } from "../../../lib/prisma.js";
import { logger } from "../../../lib/logger.js";
import type { StaffRole } from "@prisma/client";
import { toTelegramBigInt } from "../../../lib/json.js";
import { getBotTranslation } from "./i18n.middleware.js";
import { resolveOrProvisionTelegramUser } from "../../auth/telegram.service.js";
import { AccountLinkRequiredError } from "../../auth/identity.js";
import { isTelegramLinkCommandText } from "../utils/commandPayload.js";

function normalizeSupportedLanguage(code?: string | null): "en" | "am" | "om" | "ti" {
  const normalized = (code ?? "").trim().toLowerCase();
  if (normalized.startsWith("am")) return "am";
  if (normalized.startsWith("om")) return "om";
  if (normalized.startsWith("ti")) return "ti";
  return "en";
}

const userSelect = {
  id: true,
  role: true,
  staffRole: true,
  languagePreference: true,
  telegramUserId: true,
  telegramChatId: true,
  kyc: { select: { tier: true, status: true } },
} as const;

type ResolvedUser = {
  id: string;
  role: string;
  staffRole: StaffRole | null;
  languagePreference: string;
  telegramUserId: bigint | null;
  telegramChatId: string | null;
  kyc: { tier: string | null; status: string | null } | null;
};

/**
 * Resolves (and on first contact, provisions) the Yekis account behind an
 * inbound Telegram update.
 *
 * Before this, a brand-new member pressing /start got a friendly welcome
 * message and then every gated command rejected them, because nothing here
 * ever CREATED an account — it only looked one up.
 *
 * Trust anchor: Telegram delivers this update to our webhook/polling
 * connection, so `from.id` is authenticated by Telegram itself. That is the
 * same assurance as a verified Login Widget payload and involves no
 * client-supplied data, so provisioning from it is safe. `telegramUserId` is
 * the authoritative, indexed join key; the synthetic email lookup is only a
 * bridge for accounts provisioned before that column was populated.
 *
 * A password-owned account holding the synthetic address is never adopted —
 * it has to be claimed from an authenticated session on the web.
 */
export async function authMiddleware(
  ctx: BotContext,
  next: () => Promise<void>,
) {
  const from = ctx.from;
  const chat = ctx.chat;

  if (!from || !chat) {
    return next();
  }

  // Widened once, here, at the boundary. `from.id` arrives as a JS number and
  // Prisma wants a BigInt; the session keeps the decimal string so that neither
  // floating-point precision nor JSON serialisation can lose it.
  const telegramId = String(from.id);
  const chatId = String(chat.id);

  const telegramBigId = toTelegramBigInt(telegramId);
  if (telegramBigId === null) {
    // grammY types `from.id` as a number, so this should be unreachable. If it
    // ever is not, stop: falling back to 0n would resolve to a real member's
    // row and hand them this session.
    logger.error({ updateId: ctx.update.update_id }, "Malformed Telegram user id");
    return next();
  }

  let user: ResolvedUser | null = await prisma.user.findUnique({
    where: { telegramUserId: telegramBigId },
    select: userSelect,
  });

  if (!user) {
    // Check legacy email
    user = await prisma.user.findUnique({
      where: { email: `telegram+${telegramId}@yekis.local` },
      select: userSelect,
    }) as unknown as ResolvedUser | null;
  }

  if (!user) {
    // A `/start lk_…` deep link names the account that is already signed in on
    // the web, and the link handler binds the Telegram identity to THAT
    // account. Provisioning a shell here would create a second account for the
    // same Telegram identity and collide with the unique index on
    // `User.telegramUserId` — the link would then fail with a constraint
    // violation instead of linking anything.
    if (isTelegramLinkCommandText(ctx.message?.text)) {
      ctx.session.language = normalizeSupportedLanguage(from.language_code);
      ctx.session.telegramUserId = telegramId;
      ctx.session.telegramChatId = chatId;
      return next();
    }

    try {
      const provisioned = await resolveOrProvisionTelegramUser(
        {
          id: telegramBigId,
          first_name: from.first_name,
          last_name: from.last_name,
          username: from.username,
          language_code: from.language_code,
        },
        { chatId },
      );
      user = {
        id: provisioned.id,
        role: provisioned.role,
        staffRole: provisioned.staffRole,
        languagePreference: provisioned.languagePreference,
        telegramUserId: provisioned.telegramUserId,
        telegramChatId: provisioned.telegramChatId,
        kyc: provisioned.kyc,
      };
    } catch (err) {
      ctx.session.userId = undefined;
      ctx.session.role = undefined;
      ctx.session.kycTier = undefined;
      ctx.session.kycStatus = undefined;
      ctx.session.staffRole = undefined;
      ctx.session.loginBlocked =
        err instanceof AccountLinkRequiredError
          ? err.message
          : getBotTranslation(
              normalizeSupportedLanguage(from.language_code),
              "auth_not_registered",
            );
      ctx.session.language = normalizeSupportedLanguage(from.language_code);
      ctx.session.telegramUserId = telegramId;
      ctx.session.telegramChatId = chatId;
      return next();
    }
  }

  ctx.session.loginBlocked = undefined;

  if (user) {
    ctx.session.userId = user.id;
    ctx.session.role = user.staffRole ? "STAFF" : (user.role as BotContext["session"]["role"]);
    ctx.session.kycTier = user.kyc?.tier as BotContext["session"]["kycTier"];
    ctx.session.kycStatus = user.kyc?.status as BotContext["session"]["kycStatus"];
    ctx.session.staffRole = user.staffRole ?? undefined;
    ctx.session.language = normalizeSupportedLanguage(user.languagePreference);

    // The bot clears telegramChatId when a member blocks it. Re-assert it on
    // any inbound message so push notifications resume for returning users.
    if (user.telegramChatId !== chatId) {
      await prisma.user.update({
        where: { id: user.id },
        data: { telegramChatId: chatId },
      });
    }
  } else {
    ctx.session.language = normalizeSupportedLanguage(from.language_code);
  }

  ctx.session.telegramUserId = telegramId;
  ctx.session.telegramChatId = chatId;

  await next();
}