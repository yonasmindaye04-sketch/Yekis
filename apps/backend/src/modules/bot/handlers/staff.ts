import { Bot, CallbackQueryContext, InlineKeyboard } from "grammy";
import { BotContext } from "../types.js";
import { prisma } from "../../../lib/prisma.js";
import { env } from "../../../config/env.js";
import { hasPermission } from "../../admin/permissions.js";

// Ensures we do not rely on cached sessions for staff privileges (C4)
async function verifyStaffAccess(ctx: BotContext): Promise<boolean> {
  if (!ctx.session.userId) {
    await ctx.reply("Unauthorized.");
    return false;
  }
  const user = await prisma.user.findUnique({
    where: { id: ctx.session.userId },
    select: { role: true, staffRole: true }
  });
  // Staff authority lives in `staffRole`, NOT in `role` — there is no STAFF
  // value in the UserRole enum, so comparing `role` to "STAFF" was both a type
  // error and a logic hole: it could never be true, meaning the guard below it
  // was unreachable. Every staff action re-reads the row so a demotion takes
  // effect on the very next command rather than when the session expires.
  if (!user?.staffRole) {
    await ctx.reply("Unauthorized.");
    return false;
  }
  return true;
}

/**
 * A link to the console's Telegram Bot page, where broadcasts are actually
 * composed. Empty when STAFF_CONSOLE_URL is unset — the message above still
 * explains where to go, and inventing a host is worse than no button.
 */
function broadcastConsoleKeyboard(): InlineKeyboard {
  const kb = new InlineKeyboard();
  const webConsoleUrl = (env.STAFF_CONSOLE_URL ?? "").replace(/\/+$/, "");
  if (webConsoleUrl) kb.url("Open Broadcasts", webConsoleUrl);
  return kb;
}

/**
 * Resolve a member by UCID, Telegram id, or account id, for staff support.
 *
 * Returns only what a support agent needs to open the right ticket: who the
 * account is and which roles it holds. Deliberately no password, no KYC
 * document and no wallet balance — those belong to the console, which gates
 * every read behind a permission and now writes an audit row.
 */
async function lookupMember(term: string) {
  const trimmed = term.trim();
  if (!trimmed) return null;

  const telegramId = /^\d+$/.test(trimmed) ? BigInt(trimmed) : null;

  return prisma.user.findFirst({
    where: {
      OR: [
        { ucid: { equals: trimmed, mode: "insensitive" } },
        ...(telegramId !== null ? [{ telegramUserId: telegramId }] : []),
        { id: trimmed },
      ],
    },
    select: {
      id: true,
      ucid: true,
      displayName: true,
      role: true,
      staffRole: true,
      isSuspended: true,
      createdAt: true,
      telegramChatId: true,
      kyc: { select: { tier: true, status: true } },
    },
  });
}

export function registerStaffHandlers(bot: Bot<BotContext>) {
  // The lookup prompt has no scene and no command; it answers the next plain
  // text message. Registered before the command handlers so an armed lookup
  // consumes the message, and it returns false for anything else.
  bot.on("message:text", async (ctx, next) => {
    if (await handleStaffLookupText(ctx)) return;
    await next();
  });

  bot.callbackQuery("menu:staff", async (ctx) => {
    if (!(await verifyStaffAccess(ctx))) return;
    await showStaffDashboard(ctx);
    await ctx.answerCallbackQuery();
  });

  bot.command("staff", async (ctx) => {
    if (!(await verifyStaffAccess(ctx))) return;
    await showStaffDashboard(ctx);
  });

  bot.callbackQuery("staff:user_lookup", async (ctx) => {
    if (!(await verifyStaffAccess(ctx))) return;
    // This used to call startScene(ctx, "staff_user_lookup"), a scene that was
    // never registered, so the button printed a prompt and then discarded the
    // reply. The lookup is a single message, so it is handled as one below.
    ctx.session.awaitingStaffLookup = true;
    await ctx.editMessageText(
      "Enter a UCID, Telegram ID or account ID to look up.",
    );
    await ctx.answerCallbackQuery();
  });

  bot.callbackQuery("staff:broadcast", async (ctx) => {
    if (!(await verifyStaffAccess(ctx))) return;
    // The console page is gated by bot.manage; a support or finance staff
    // member must not be handed a link that only leads to a permission error.
    const actor = ctx.session.userId
      ? await prisma.user.findUnique({
          where: { id: ctx.session.userId },
          select: { staffRole: true },
        })
      : null;
    if (!actor?.staffRole || !hasPermission(actor.staffRole, "bot.manage")) {
      await ctx.answerCallbackQuery();
      await ctx.reply("Only an administrator can compose broadcasts.");
      return;
    }
    // This used to start a "staff_broadcast" scene that was never registered.
    // The button therefore did nothing at all: startScene() looked up a scene
    // that did not exist. Broadcasts are composed in the console instead, where
    // the audience count, the preview, the test send and the delivery log live.
    await ctx.editMessageText(
      "Broadcasts are composed in the staff console, where you can preview the message, " +
        "send yourself a test and choose the audience.\n\n" +
        "Open <b>Telegram Bot → Broadcasts</b> in the console.",
      {
        parse_mode: "HTML",
        reply_markup: broadcastConsoleKeyboard(),
      },
    );
    await ctx.answerCallbackQuery();
  });
}

async function showStaffDashboard(ctx: CallbackQueryContext<BotContext> | BotContext) {
  const [kycCount, topupCount, disputeCount, tmsCount] = await Promise.all([
    prisma.kycRecord.count({ where: { status: "UNDER_REVIEW" } }),
    prisma.walletTopUp.count({ where: { status: "PENDING" } }),
    prisma.dispute.count({
      where: {
        stage: {
          in: ["STAGE_1_NEGOTIATION", "STAGE_2_EVIDENCE", "STAGE_3_MEDIATION"],
        },
      },
    }),
    prisma.transactionFlag.count({ where: { status: "PENDING_REVIEW" } }),
  ]);

  // C4: the console link is built from STAFF_CONSOLE_URL, which config/env.ts
  // REQUIRES in production. There is deliberately no fallback domain: the old
  // `https://staff.yekis.local` was a hardcoded string, so a deployment with no
  // console configured sent every staff member to a host nobody controls —
  // either dead, or, if that name were ever registered, somebody else's.
  //
  // The buttons below are links only. No KYC image, document or user detail is
  // rendered here, and no approve/reject action is taken from Telegram.
  const webConsoleUrl = (env.STAFF_CONSOLE_URL ?? "").replace(/\/+$/, "");

  const kb = new InlineKeyboard();
  const panels: [string, string][] = [
    [`KYC (${kycCount})`, "/kyc"],
    [`TopUps (${topupCount})`, "/topups"],
    [`Disputes (${disputeCount})`, "/disputes"],
    [`TMS (${tmsCount})`, "/tms"],
  ];

  if (webConsoleUrl) {
    // Two per row, matching the previous layout.
    for (let i = 0; i < panels.length; i += 2) {
      const row = panels.slice(i, i + 2);
      if (row.length === 1) {
        kb.url(row[0]![0], `${webConsoleUrl}${row[0]![1]}`);
      } else {
        kb.url(row[0]![0], `${webConsoleUrl}${row[0]![1]}`).url(
          row[1]![0],
          `${webConsoleUrl}${row[1]![1]}`,
        );
      }
    }
  }
  kb.text("Broadcast", "staff:broadcast")
    .text("User Lookup", "staff:user_lookup");

  const message =
    `<b>Staff Ops Console</b>\n\n` +
    `<i>For security, all sensitive reviews and financial approvals ` +
    `must be performed in the Web Console with MFA enabled.</i>\n\n` +
    `<b>KYC Queue:</b> ${kycCount}\n` +
    `<b>TopUp Queue:</b> ${topupCount}\n` +
    `<b>Disputes:</b> ${disputeCount}\n` +
    `<b>TMS Flags:</b> ${tmsCount}` +
    (webConsoleUrl
      ? ""
      : `\n\n<i>STAFF_CONSOLE_URL is not configured, so console links are ` +
        `omitted. Set it and restart.</i>`);

  if (ctx.callbackQuery) {
    await ctx.editMessageText(message, { reply_markup: kb, parse_mode: "HTML" });
  } else {
    await ctx.reply(message, { reply_markup: kb, parse_mode: "HTML" });
  }
}

/**
 * The reply to "Enter a UCID, Telegram ID or account ID to look up."
 *
 * Registered as a bot-level text handler that no-ops unless the staff button
 * armed it, so ordinary conversation is untouched. Authority is re-read from
 * the database on every message, never taken from the session.
 */
export async function handleStaffLookupText(ctx: BotContext): Promise<boolean> {
  if (!ctx.session.awaitingStaffLookup) return false;

  const text = ctx.message?.text?.trim();
  if (!text || text.startsWith("/")) {
    // A command cancels the lookup rather than being swallowed as a search
    // term.
    ctx.session.awaitingStaffLookup = false;
    return false;
  }

  ctx.session.awaitingStaffLookup = false;
  if (!(await verifyStaffAccess(ctx))) return true;

  const member = await lookupMember(text);
  if (!member) {
    await ctx.reply(
      `No account matches "${text.slice(0, 60)}". Check the UCID, the Telegram ` +
        `ID, or the account ID and try again.`,
    );
    return true;
  }

  const lines = [
    `<b>Account</b>`,
    `UCID: <code>${member.ucid}</code>`,
    `Name: ${member.displayName ?? "—"}`,
    `Role: ${member.role}${member.staffRole ? ` (staff: ${member.staffRole})` : ""}`,
    `KYC: ${member.kyc ? `${member.kyc.tier} / ${member.kyc.status}` : "no record"}`,
    `Suspended: ${member.isSuspended ? "yes" : "no"}`,
    `Telegram linked: ${member.telegramChatId ? "yes" : "no"}`,
    `Joined: ${member.createdAt.toISOString().slice(0, 10)}`,
  ];

  const webConsoleUrl = (env.STAFF_CONSOLE_URL ?? "").replace(/\/+$/, "");
  const kb = new InlineKeyboard();
  if (webConsoleUrl) {
    // The one place the ticket itself is read is the Support Desk, which gates
    // it on a permission and now audits the read.
    kb.url("Open Support Desk", `${webConsoleUrl}/support`);
  }

  await ctx.reply(lines.join("\n"), {
    parse_mode: "HTML",
    ...(webConsoleUrl ? { reply_markup: kb } : {}),
  });
  return true;
}
