// === IMPORTS ===
import { logger } from "../../lib/logger.js";
import { getBot } from "../bot/bot.service.js";
import { prisma } from "../../lib/prisma.js";
import { InlineKeyboard } from "grammy";

/**
 * Uses the Grammy bot instance to push notifications directly to users
 * on Telegram. The user must have a linked telegramChatId in the DB.
 */

// === MAIN FUNCTIONS ===

/**
 * Sends a 6-digit verification code to a user via the Telegram bot.
 *
 * Used as a fallback delivery channel when SMS is not configured. The
 * recipient is identified by their Telegram chat ID, which the bot has
 * access to after any prior interaction. The bot must already be
 * running (TELEGRAM_BOT_TOKEN set) for this to succeed.
 *
 * The message text is intentionally plain — no emoji, no formatting — to
 * comply with the zero-emoji rule and to keep the code readable on every
 * Telegram client.
 */
export async function sendVerificationCodeViaTelegram(
  telegramChatId: string,
  code: string,
): Promise<{ sent: boolean }> {
  const bot = getBot();
  if (!bot) {
    logger.warn(
      { telegramChatId },
      "Telegram bot is not initialized. Cannot deliver verification code via Telegram.",
    );
    return { sent: false };
  }

  try {
    await bot.api.sendMessage(
      telegramChatId,
      `Your Yekis verification code is ${code}. It expires in 10 minutes. Never share it.`,
    );
    logger.info({ telegramChatId }, "Verification code delivered via Telegram bot");
    return { sent: true };
  } catch (error) {
    logger.error(
      { error, telegramChatId },
      "Failed to deliver verification code via Telegram bot",
    );
    return { sent: false };
  }
}

/**
 * Sends a message to a member's linked Telegram chat, with an optional
 * inline keyboard.
 *
 * The lifecycle sender needs a keyboard (a "stop these messages" button) and
 * the transactional path does not, so both go through here rather than each
 * opening its own bot handle.
 */
export async function sendTelegramMessage(params: {
  userId: string;
  text: string;
  replyMarkup?: InlineKeyboard;
}): Promise<{ sent: boolean; messageId?: string; reason?: string }> {
  const bot = getBot();
  if (!bot) {
    logger.warn(
      { userId: params.userId },
      "Telegram bot is not initialized. Skipping Telegram message.",
    );
    return { sent: false, reason: "bot_not_initialized" };
  }

  try {
    const user = await prisma.user.findUnique({
      where: { id: params.userId },
      select: { telegramChatId: true },
    });

    if (!user?.telegramChatId) {
      return { sent: false, reason: "no_telegram_chat" };
    }

    const sent = await bot.api.sendMessage(
      user.telegramChatId,
      params.text,
      params.replyMarkup ? { reply_markup: params.replyMarkup } : undefined,
    );

    return { sent: true, messageId: String(sent.message_id) };
  } catch (error) {
    logger.error(
      { error, userId: params.userId },
      "Failed to send a Telegram message",
    );
    return { sent: false, reason: "telegram_error" };
  }
}

export async function sendTelegramPush(params: {
  userId: string;
  message: string;
}): Promise<{ sent: boolean }> {
  const bot = getBot();
  if (!bot) {
    logger.warn("Telegram bot is not initialized. Skipping Telegram push.");
    return { sent: false };
  }

  try {
    const user = await prisma.user.findUnique({
      where: { id: params.userId },
      select: { telegramChatId: true },
    });

    if (!user?.telegramChatId) {
      logger.info(
        { userId: params.userId },
        "User has no Telegram chat ID linked. Skipping push.",
      );
      return { sent: false };
    }

    await bot.api.sendMessage(user.telegramChatId, params.message);
    return { sent: true };
  } catch (error) {
    logger.error(
      { error, userId: params.userId },
      "Failed to send Telegram push notification",
    );
    return { sent: false };
  }
}
