import { Bot, session, webhookCallback } from "grammy";
import { conversations } from "@grammyjs/conversations";
import { env } from "../../config/env.js";
import { logger } from "../../lib/logger.js";
import {
  createRedisSessionStorage,
  createInitialSessionData,
} from "./utils/sessionStorage.js";
import { sequentialize } from "@grammyjs/runner";
import { dedupeMiddleware } from "./middleware/dedupe.middleware.js";
import { authMiddleware } from "./middleware/auth.middleware.js";
import { requireChatSession } from "./middleware/sessionGuard.middleware.js";
import { rateLimitMiddleware } from "./middleware/rateLimit.middleware.js";
import { sceneTimeoutMiddleware } from "./middleware/sceneTimeout.middleware.js";
import { loggingMiddleware, safeCommandName, hashUserId } from "./middleware/logging.middleware.js";
import { i18nMiddleware } from "./middleware/i18n.middleware.js";
import { errorBoundaryMiddleware } from "./middleware/errorBoundary.middleware.js";
import { BotContext } from "./types.js";
import { registerCommands } from "./handlers/commands.js";
import { registerCallbacks } from "./handlers/callbacks.js";
import { registerScenes } from "./scenes/index.js";
import {
  buildPublicWebAppUrl,
  isPublicFrontendUrl,
} from "./utils/deepLink.js";

let botInstance: Bot<BotContext> | null = null;
let lastStartOutcome: BotStartOutcome | null = null;

/**
 * Per-call budget for ordinary Bot API methods.
 *
 * WHY THIS EXISTS: Node's fetch has no default timeout, so when api.telegram.org
 * is unreachable in a way that blackholes the connection (a firewall DROP, a
 * dead DNS route — no RST, just silence) the request promise NEVER settles.
 * `startBot()` awaits `getMe()` before starting polling, so a single blackholed
 * request meant polling never began and the bot silently answered nothing — no
 * error, no log line, no `/command` ever reaching a handler. Every call is now
 * bounded so that failure mode becomes a fast, loud, typed error instead.
 */
const API_CALL_TIMEOUT_MS = env.TELEGRAM_API_TIMEOUT_MS ?? 10_000;

/**
 * Long polling intentionally holds a getUpdates request open for ~30s, so it
 * needs a budget comfortably above that. Applying the short control timeout to
 * it would abort every poll cycle and starve the bot.
 */
const LONG_POLLING_METHODS = new Set(["getUpdates"]);
const POLL_CALL_TIMEOUT_MS = API_CALL_TIMEOUT_MS + 35_000;

/**
 * Rejects with a TelegramApiTimeoutError if `promise` has not settled in time.
 * Used for call sites outside the grammY transformer (health checks, probes).
 */
export async function withApiTimeout<T>(
  label: string,
  promise: Promise<T>,
  timeoutMs: number = API_CALL_TIMEOUT_MS,
): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_, reject) => {
        timer = setTimeout(
          () =>
            reject(
              new TelegramApiTimeoutError(
                `${label} did not respond within ${timeoutMs}ms`,
              ),
            ),
          timeoutMs,
        );
        // Don't hold the event loop open just for this timer.
        timer.unref?.();
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export class TelegramApiTimeoutError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "TelegramApiTimeoutError";
  }
}

/**
 * Applies the timeout to every Bot API call grammY makes.
 */
function applyApiTimeout(bot: Bot<BotContext>) {
  bot.api.config.use(async (prev, method, payload, signal) => {
    const budget = LONG_POLLING_METHODS.has(method)
      ? POLL_CALL_TIMEOUT_MS
      : API_CALL_TIMEOUT_MS;

    const controller = new AbortController();
    // grammY's typings still reference the `abort-controller` package's
    // AbortSignal and `reason` postdates the lib.dom available here, so this one
    // boundary is bridged structurally rather than nominally.
    const callerSignal = signal as unknown as {
      aborted?: boolean;
      reason?: unknown;
      addEventListener?: (t: "abort", fn: () => void, o?: { once?: boolean }) => void;
      removeEventListener?: (t: "abort", fn: () => void) => void;
    } | null;

    const onCallerAbort = () => controller.abort(callerSignal?.reason);
    if (callerSignal) {
      if (callerSignal.aborted) controller.abort(callerSignal.reason);
      else
        callerSignal.addEventListener?.("abort", onCallerAbort, {
          once: true,
        });
    }

    const timer = setTimeout(
      () =>
        controller.abort(
          new TelegramApiTimeoutError(
            `Telegram API ${method} did not respond within ${budget}ms`,
          ),
        ),
      budget,
    );
    timer.unref?.();

    try {
      return await prev(
        method,
        payload,
        controller.signal as unknown as NonNullable<
          Parameters<typeof prev>[2]
        >,
      );
    } finally {
      clearTimeout(timer);
      callerSignal?.removeEventListener?.("abort", onCallerAbort);
    }
  });
}

/**
 * Telegram's answer when a message's formatting cannot be parsed.
 *
 * Legacy Markdown treats `_` as an italic delimiter, so a reply that is a raw
 * translation key ("help_commands") is rejected with "can't find end of the
 * entity". The same class of error covers an unbalanced `*` or a stray `[`.
 */
const MARKDOWN_PARSE_ERROR =
  /can't parse entities|can't find end of the entity|unsupported start tag|unclosed/i;

/** The shape of a Bot API answer inside the transformer chain. */
type BotApiResponse =
  | { ok: true; result?: unknown }
  | { ok: false; error_code?: number; description?: string };

/**
 * Whether a rejected answer is a FORMATTING rejection of a message that was
 * sent with `parse_mode`.
 *
 * Only then may the same text be sent again — as plain text. Any other
 * failure (a blocked bot, a deleted chat, a rate limit) must keep failing.
 */
export function isFormattingRejection(
  response: unknown,
  payload: unknown,
): response is { ok: false; error_code: number; description: string } {
  const body = response as BotApiResponse | undefined;
  if (!body || body.ok !== false) return false;
  if (body.error_code !== 400) return false;
  if (!MARKDOWN_PARSE_ERROR.test(String(body.description ?? ""))) return false;
  const parseMode = (payload as { parse_mode?: unknown } | undefined)?.parse_mode;
  return typeof parseMode === "string" && parseMode.length > 0;
}

/** The same payload without its formatting instruction. */
function withoutParseMode(payload: unknown): Record<string, unknown> {
  const { parse_mode: _dropped, ...rest } = (payload ?? {}) as Record<
    string,
    unknown
  >;
  return rest;
}

/**
 * Retries a message Telegram refused to format, without `parse_mode`.
 *
 * A member must never be left without an answer because of a formatting
 * mistake in our own template. Telegram answers 400 "can't parse entities"
 * and the text itself is perfectly readable — it is only the markup that is
 * wrong. So the same text is sent again as plain text.
 *
 * This lives at the API layer, not at the call sites, because the reply
 * helpers are spread over the command handlers, the callback handlers, the
 * scenes and the notification sender, and every one of them would otherwise
 * need the same fallback.
 *
 * WHY A TRANSFORMER, AND WHY IT SEES THE RAW ANSWER
 *
 * grammY builds a FRESH API object for every update (`Bot.handleUpdate`)
 * and copies the registered transformers into it — so a transformer is the
 * only hook that survives per update; wrapping `bot.api` itself would not.
 *
 * A transformer is also the only place that can see the failure. grammY
 * converts an `ok: false` answer into a thrown error AFTER the transformer
 * chain has returned, so the chain sees the answer, not the exception.
 */
export function markdownFallbackTransformer(
  prev: (
    method: string,
    payload: unknown,
    signal?: AbortSignal,
  ) => Promise<unknown>,
  method: string,
  payload: unknown,
  signal?: AbortSignal,
): Promise<unknown> {
  return (async () => {
    const response = await prev(method, payload, signal);
    if (!isFormattingRejection(response, payload)) return response;

    logger.warn(
      {
        method,
        parseMode: (payload as { parse_mode?: string } | undefined)?.parse_mode,
        error: (response as { description?: string }).description,
      },
      "Telegram rejected the message formatting — resending without parse_mode",
    );

    return await prev(method, withoutParseMode(payload), signal);
  })();
}

function applyMarkdownFallback(bot: Bot<BotContext>) {
  // grammY types the method name as its own `Methods<RawApi>` union; the
  // transformer only ever forwards it, so the wider signature is safe.
  bot.api.config.use(
    markdownFallbackTransformer as unknown as Parameters<
      typeof bot.api.config.use
    >[0],
  );
}

export function createBot(): Bot<BotContext> {
  if (!env.TELEGRAM_BOT_TOKEN) {
    throw new Error("TELEGRAM_BOT_TOKEN is not configured");
  }

  const bot = new Bot<BotContext>(env.TELEGRAM_BOT_TOKEN);
  applyApiTimeout(bot);
  applyMarkdownFallback(bot);

  // The error boundary is the OUTERMOST middleware: grammY runs middleware in
  // registration order, so this one wraps every plugin, every middleware and
  // every handler below it.
  //
  // It has to be first because `bot.catch` does NOT cover the webhook path:
  // the webhook adapter calls `bot.handleUpdate()` directly, and an error
  // there escapes the adapter entirely and turns the delivery into an HTTP
  // 500 — which Telegram retries indefinitely while the member receives
  // nothing. See the middleware's own comment for the full story.
  bot.use(errorBoundaryMiddleware());

  // Session storage (Redis with versioning)
  const sessionStorage = createRedisSessionStorage();
  bot.use(
    session({
      initial: () => createInitialSessionData(),
      storage: sessionStorage,
    }),
  );

  // Must come immediately after the session plugin and before ANY middleware
  // that reads ctx.session: an update with no chat has no session key, and
  // touching ctx.session throws, which would abort the entire chain.
  bot.use(requireChatSession());

  // Conversations plugin for scenes
  bot.use(conversations());

  // I18n middleware
  bot.use(i18nMiddleware());

  // Logging middleware (first to capture everything)
  bot.use(loggingMiddleware);

  // Rate limiting
  bot.use(rateLimitMiddleware);

  // Scene timeout enforcement
  bot.use(sceneTimeoutMiddleware);

  // Auth middleware (attaches user, role, KYC to session)
  bot.use(authMiddleware);

  // Error handler — log with full context so we know exactly what threw
  bot.catch(async (err) => {
    const ctx = err.ctx;
    const update = ctx?.update;
    const errorObj = err.error;
    const errorName = errorObj instanceof Error ? errorObj.name : typeof errorObj;
    const errorMessage = errorObj instanceof Error ? errorObj.message : String(errorObj);

    logger.error(
      {
        errorName,
        errorMessage,
        updateId: update?.update_id,
        updateType: update ? Object.keys(update).find((k) => k !== "update_id") : undefined,
        // Only a slash-command name is recorded, never the message body: free
        // text carries one-time codes, the PKCE sid and pasted documents.
        command: safeCommandName(update?.message?.text),
        // Hashed so a log line cannot be used to enumerate members.
        telegramUserHash: hashUserId(ctx?.session?.telegramUserId ?? ctx?.from?.id),
        userId: ctx?.session?.userId,
        stack: errorObj instanceof Error ? errorObj.stack : undefined,
      },
      `Bot error in update ${update?.update_id}: [${errorName}] ${errorMessage}`,
    );

    // Reply with the localised generic message. ctx.t() returns an empty string
    // when i18n is not yet resolved, so fall back explicitly.
    try {
      const msg =
        (typeof ctx?.t === "function" ? ctx.t("errors_generic") : "") ||
        "Something went wrong. Please try again.";
      await ctx?.reply(msg);
    } catch (replyErr) {
      logger.warn(
        { replyErr: replyErr instanceof Error ? replyErr.message : String(replyErr) },
        "Failed to send error reply to user",
      );
    }
  });

  // Register handlers
  registerCommands(bot);
  registerCallbacks(bot);
  registerScenes(bot);

  botInstance = bot;
  return bot;
}

export function getBot(): Bot<BotContext> | null {
  return botInstance;
}

/**
 * Verifies the bot token with the Bot API, retrying transient failures.
 *
 * Connectivity to api.telegram.org is unreliable on typical dev/corporate
 * networks (intermittent connect timeouts, not refusals). Treating the FIRST
 * timeout as fatal left the bot permanently dead with no way to recover short
 * of a restart, and no error the user could act on beyond "it doesn't work".
 */
async function verifyBotIdentity(
  bot: Bot<BotContext>,
  attempts = 3,
): Promise<{ ok: true; username: string } | { ok: false; timedOut: boolean; message: string }> {
  let lastTimedOut = false;
  let lastMessage = "unknown error";

  for (let attempt = 1; attempt <= attempts; attempt++) {
    try {
      const me = await bot.api.getMe();
      return { ok: true, username: me.username };
    } catch (err: any) {
      const message = err?.message || String(err);
      lastMessage = message;
      lastTimedOut =
        err instanceof TelegramApiTimeoutError ||
        err?.name === "TelegramApiTimeoutError" ||
        err?.name === "AbortError" ||
        err?.name === "TimeoutError" ||
        /timeout/i.test(message);

      // A rejected token will never become valid; do not retry that.
      if (classifyBotApiError(err).status === "invalid_token") {
        return { ok: false, timedOut: false, message };
      }

      if (attempt < attempts) {
        const backoff = 1000 * 2 ** (attempt - 1);
        logger.warn(
          { attempt, attempts, backoffMs: backoff, error: message },
          "Telegram Bot API unreachable — retrying",
        );
        await new Promise((resolve) => setTimeout(resolve, backoff));
      }
    }
  }

  return { ok: false, timedOut: lastTimedOut, message: lastMessage };
}

/**
 * Why a bot start attempt ended the way it did.
 *
 * `unreachable` is the only outcome worth retrying: an invalid token never
 * becomes valid, and a missing token is a configuration decision. The
 * distinction matters because api.telegram.org is an external dependency on a
 * link that is not always reliable.
 */
export type BotStartOutcome =
  | { ok: true; username: string }
  | {
      ok: false;
      reason: "not-configured" | "invalid-token" | "unreachable" | "failed";
      message: string;
    };

export type BotDiagnosticStatus =
  | "not_configured"
  | "invalid_token"
  | "unreachable"
  | "degraded"
  | "ok";

export interface BotDiagnostics {
  status: BotDiagnosticStatus;
  bot: {
    id: number;
    username: string;
    firstName: string;
    isBot: true;
    canJoinGroups: boolean;
    canReadAllGroupMessages: boolean;
    supportsInlineQueries: boolean;
  } | null;
  transport: "webhook" | "polling" | null;
  webhook: {
    url: string | null;
    pendingUpdateCount: number;
    lastErrorDate?: number;
    lastErrorMessage?: string;
  } | null;
  error?: string;
  hint?: string;
  timestamp: string;
}

export function classifyBotApiError(error: unknown): {
  status: "invalid_token" | "unreachable";
  message: string;
} {
  const err = error as { message?: string; error_code?: number; status?: number } | undefined;
  const message = err?.message || String(error);
  if (
    err?.error_code === 401 ||
    err?.status === 401 ||
    /Unauthorized|401|invalid token/i.test(message)
  ) {
    return { status: "invalid_token", message };
  }
  return { status: "unreachable", message };
}

export async function probeBotDiagnostics(): Promise<BotDiagnostics> {
  const timestamp = new Date().toISOString();
  const bot = getBot();

  if (!bot) {
    if (!env.TELEGRAM_BOT_TOKEN) {
      return {
        status: "not_configured",
        bot: null,
        transport: null,
        webhook: null,
        hint: "TELEGRAM_BOT_TOKEN is not configured.",
        timestamp,
      };
    }

    if (lastStartOutcome && !lastStartOutcome.ok) {
      if (lastStartOutcome.reason === "invalid-token") {
        return {
          status: "invalid_token",
          bot: null,
          transport: null,
          webhook: null,
          error: lastStartOutcome.message,
          hint: "Telegram rejected TELEGRAM_BOT_TOKEN (401 Unauthorized). Verify the token in .env.",
          timestamp,
        };
      }
      if (lastStartOutcome.reason === "unreachable") {
        return {
          status: "unreachable",
          bot: null,
          transport: null,
          webhook: null,
          error: lastStartOutcome.message,
          hint:
            "The Bot API did not respond. Outbound access to api.telegram.org is unavailable. " +
            "Other platform features are unaffected.",
          timestamp,
        };
      }
    }

    return {
      status: "degraded",
      bot: null,
      transport: null,
      webhook: null,
      hint: "TELEGRAM_BOT_TOKEN is set, but the bot is stopped or has not initialized.",
      timestamp,
    };
  }

  try {
    const [me, webhookInfo] = await Promise.all([
      withApiTimeout("getMe", bot.api.getMe()),
      withApiTimeout("getWebhookInfo", bot.api.getWebhookInfo()),
    ]);
    const delivering = webhookInfo.url ? !webhookInfo.last_error_message : true;

    return {
      status: delivering ? "ok" : "degraded",
      bot: {
        id: me.id,
        username: me.username,
        firstName: me.first_name,
        isBot: true,
        canJoinGroups: me.can_join_groups,
        canReadAllGroupMessages: me.can_read_all_group_messages,
        supportsInlineQueries: me.supports_inline_queries,
      },
      transport: webhookInfo.url ? "webhook" : "polling",
      webhook: {
        url: webhookInfo.url || null,
        pendingUpdateCount: webhookInfo.pending_update_count,
        lastErrorDate: webhookInfo.last_error_date,
        lastErrorMessage: webhookInfo.last_error_message,
      },
      ...(delivering
        ? {}
        : {
            hint: `Webhook delivery degraded: ${webhookInfo.last_error_message}`,
          }),
      timestamp,
    };
  } catch (error) {
    const classified = classifyBotApiError(error);
    return {
      status: classified.status,
      bot: null,
      transport: null,
      webhook: null,
      error: classified.message,
      hint:
        classified.status === "invalid_token"
          ? "Telegram rejected TELEGRAM_BOT_TOKEN (401 Unauthorized). Check TELEGRAM_BOT_TOKEN configuration."
          : "The Bot API did not respond. The bot cannot receive updates until outbound access to api.telegram.org works. Other platform features are unaffected.",
      timestamp,
    };
  }
}

/**
 * Whether a URL still answers.
 *
 * Used to decide if the Mini App URL Telegram has stored is still live. A
 * quick tunnel from a previous run is dead the moment that run stops, but a
 * tunnel that is still up (another dev session, or this one) is not — and the
 * difference is invisible from the bot's side without asking.
 */
async function isUrlReachable(url: string): Promise<boolean> {
  try {
    const res = await fetch(url, {
      method: "HEAD",
      redirect: "follow",
      signal: AbortSignal.timeout(8000),
    });
    return res.ok;
  } catch {
    return false;
  }
}

export async function startBotDetailed(): Promise<BotStartOutcome> {
  if (!env.TELEGRAM_BOT_TOKEN) {
    logger.warn(
      "TELEGRAM_BOT_TOKEN is not configured. Skipping Telegram bot initialization.",
    );
    lastStartOutcome = {
      ok: false,
      reason: "not-configured",
      message: "TELEGRAM_BOT_TOKEN is not set",
    };
    return lastStartOutcome;
  }
  const bot = getBot() || createBot();

  // Every "open the web app" link the bot emits is built from FRONTEND_URL.
  // If it points somewhere a member's phone cannot reach, say so once, loudly,
  // at boot — previously the bot silently substituted a hardcoded domain and
  // members got "site can't be reached" with no clue why.
  if (!isPublicFrontendUrl()) {
    logger.warn(
      { frontendUrl: env.FRONTEND_URL },
      "FRONTEND_URL is not a public https origin. Bot web links will only work " +
        "for someone on the same machine/network. Set FRONTEND_URL to your " +
        "public origin (an https tunnel works for local testing) before " +
        "releasing the bot to members.",
    );
  }

  const identity = await verifyBotIdentity(bot);
  if (!identity.ok) {
    logger.error(
      { error: identity.message, timedOut: identity.timedOut },
      identity.timedOut
        ? "Telegram Bot API is UNREACHABLE after retries (no response). The bot " +
          "cannot receive updates and will not answer any command. Check outbound " +
          "access to api.telegram.org, any firewall/proxy, and DNS. The rest of " +
          "the platform is unaffected."
        : "Telegram bot token validation failed. Bot will not start. Verify " +
          "TELEGRAM_BOT_TOKEN in .env.",
    );
    lastStartOutcome = {
      ok: false,
      reason: identity.timedOut ? "unreachable" : "invalid-token",
      message: identity.message,
    };
    return lastStartOutcome;
  }

  try {
    // 1. Chat menu button.
    //
    // Telegram PERSISTS this server-side. If a previous session pointed it at a
    // tunnel that is now dead, the menu button keeps launching a Mini App that
    // cannot load — which looks exactly like "the Mini App is crashing". So we
    // always reconcile it: set it when the origin is publicly reachable, and
    // explicitly RESET it to the commands menu when it is not. Skipping the
    // call is not enough, because the stale value survives.
    const menuButtonUrl = buildPublicWebAppUrl("/");
    if (menuButtonUrl) {
      await bot.api.setChatMenuButton({
        menu_button: {
          type: "web_app",
          text: "Open Yekis Jobs",
          web_app: { url: menuButtonUrl },
        },
      });
      logger.info({ menuButtonUrl }, "Chat menu button -> Mini App");
    } else {
      // FRONTEND_URL is not a public https origin, so THIS backend was started
      // without a tunnel (a bare `pnpm dev:backend`). Telegram's menu button is
      // server-side state that outlives the process, and it may still point at
      // a LIVE tunnel from an earlier `pnpm dev:tunnel` run.
      //
      // Resetting it unconditionally destroyed a working Mini App: one local
      // boot turned Telegram's menu into a plain commands menu, and the Mini App
      // then looked broken until some later tunnel run happened to fix it —
      // with no indication of why the button had disappeared.
      //
      // So only reset when the URL Telegram actually has is dead. A live one is
      // left alone; the next `pnpm dev:tunnel` re-points it at the new tunnel
      // anyway.
      //
      // If the button cannot even be READ (a transient Bot API error), nothing
      // is changed: a failed read is not evidence that the button is stale,
      // and wiping a working Mini App over a hiccup is worse than leaving it.
      const current = await bot.api.getChatMenuButton().catch(() => null);
      if (current === null) {
        logger.warn(
          "Could not read the current chat menu button — leaving it untouched.",
        );
      } else {
        const currentUrl =
          current.type === "web_app" ? current.web_app.url : undefined;

        if (currentUrl && (await isUrlReachable(currentUrl))) {
          logger.info(
            { menuButtonUrl: currentUrl },
            "FRONTEND_URL is not a public https origin (no tunnel in this run), " +
              "but the Mini App menu button still points at a live URL — left as is.",
          );
        } else {
          await bot.api.setChatMenuButton({ menu_button: { type: "commands" } });
          logger.warn(
            { frontendUrl: env.FRONTEND_URL },
            "FRONTEND_URL is not a public https origin, so the Mini App menu button " +
              "was RESET to the commands menu. Telegram requires https for web_app " +
              "buttons, and any previously configured (possibly dead) tunnel URL " +
              "would otherwise keep launching a Mini App that cannot load. Set " +
              "FRONTEND_URL to your public origin to re-enable it.",
          );
        }
      }
    }

    // 2. Set Commands for Autocompletion
    await bot.api.setMyCommands([
      { command: "start", description: "Sign in and open the Mini App" },
      { command: "login", description: "Get a one-time code to sign in on the web" },
      { command: "account", description: "Show which Yekis account you are signed in as" },
      { command: "link", description: "Show the current Mini App link" },
      { command: "menu", description: "Show the main menu panel" },
      { command: "jobs", description: "Browse available jobs" },
      { command: "wallet", description: "View your balance & manage funds" },
      { command: "kyc", description: "Verify your identity" },
      { command: "contracts", description: "View active contracts" },
      { command: "disputes", description: "Manage your cases" },
      { command: "language", description: "Change language (EN/AM)" },
      { command: "help", description: "Show all commands and guides" },
    ]);

    // 3. Set Bot Description (Seen before pressing Start)
    await bot.api.setMyDescription(
      "Yekis Jobs — Ethiopia's escrow-protected freelance marketplace.\n\n" +
        "Press Start to sign in. This bot IS your account: you can browse jobs, " +
        "track contracts, check your wallet and complete KYC right here.\n\n" +
        "Need the web app? Tap \"Sign in on the web\" after /start and you'll be " +
        "signed in automatically — no password needed.",
    );

    // 4. Set Bot Short Description (Seen on profile)
    await bot.api.setMyShortDescription(
      "The trusted Ethiopian Freelance Marketplace.",
    );
  } catch (err) {
    logger.error({ err }, "Failed to configure bot API settings");
  }

  // A webhook is authoritative once it is registered. Polling is only used when
  // TELEGRAM_POLLING_ENABLED resolved to true (which config/env.ts restricts to
  // TELEGRAM_ENV=dev) and no webhook URL is configured.
  const configuredWebhookUrl = env.TELEGRAM_WEBHOOK_URL?.trim();
  let useWebhook = Boolean(configuredWebhookUrl) && !env.TELEGRAM_POLLING_ENABLED;

  // Cloudflare Tunnel (cloudflared) prints values such as
  // "https://xxx.trycloudflare.com -> http://localhost:5173" in its terminal
  // output. That entire string is not a URL, and Telegram rejects it. Never
  // send malformed configuration to the Bot API; local development can safely
  // fall back to polling.
  if (configuredWebhookUrl) {
    try {
      const parsedWebhookUrl = new URL(configuredWebhookUrl);
      if (parsedWebhookUrl.protocol !== "https:" || /\s/.test(configuredWebhookUrl)) {
        throw new Error("webhook URL contains whitespace or is not HTTPS");
      }
    } catch (err) {
      logger.error(
        { error: err instanceof Error ? err.message : String(err) },
        "Invalid TELEGRAM_WEBHOOK_URL; falling back to polling in development",
      );
      useWebhook = false;
    }
  }

  if (useWebhook && configuredWebhookUrl) {
    // Production: Webhook mode
    const secretToken = env.TELEGRAM_WEBHOOK_SECRET;
    await bot.api.setWebhook(configuredWebhookUrl, {
      secret_token: secretToken,
      allowed_updates: [
        "message",
        "edited_message",
        "callback_query",
        "inline_query",
        "chosen_inline_result",
        "my_chat_member",
        "chat_member",
      ],
      drop_pending_updates: true,
    });
    logger.info({ webhookUrl: configuredWebhookUrl }, "Bot webhook set");
  } else {
    try {
      // drop_pending_updates MUST stay false here. Any message a member sent
      // while the bot was restarting is queued by Telegram; discarding it makes
      // the bot look dead ("it doesn't answer any command") because their
      // /start simply vanished. Replaying them is the correct behaviour.
      await bot.api.deleteWebhook({ drop_pending_updates: false });
    } catch (e) {
      logger.warn({ err: e }, "Failed to delete webhook, polling might fail");
    }
    bot
      .start({
        onStart: (botInfo) => {
          logger.info(`Bot @${botInfo.username} started in polling mode`);
        },
      })
      .catch((err) => {
        logger.error({ err }, "Telegram bot polling stopped due to error");
      });
  }

  lastStartOutcome = { ok: true, username: identity.username };
  return lastStartOutcome;
}

/**
 * Start the bot. Kept as a boolean for the existing call sites; use
 * `startBotDetailed()` when the reason for a failure matters.
 */
export async function startBot(): Promise<boolean> {
  return (await startBotDetailed()).ok;
}

export async function stopBot(): Promise<void> {
  if (botInstance) {
    await botInstance.stop();
    botInstance = null;
    lastStartOutcome = null;
    logger.info("Bot stopped");
  }
}

// Export webhook callback for Express integration
export const webhookHandler = (bot: Bot<BotContext>) =>
  webhookCallback(bot, "express");
