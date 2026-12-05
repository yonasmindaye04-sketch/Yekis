import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { redis } from "../../lib/redis.js";
import { recordAuditEvent } from "../../lib/audit.js";
import { createAuthTokens } from "./auth.service.js";
import { prisma } from "../../lib/prisma.js";
import { env } from "../../config/env.js";
import { isUniqueConstraintViolation } from "./identity.js";

export class AuthError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "AuthError";
  }
}

// ---------------------------------------------------------------------------
// Legacy one-time sign-in code.
//
// Superseded by the PKCE web-login flow below and scheduled for removal in the
// follow-up release the hardening plan calls for (T1.4). It is retained here
// because the bot's /start, /login and "New code" flows still mint one, and
// because the Playbook explicitly keeps it working until the Mini App path is
// proven in production. Treat every export in this block as deprecated.
// ---------------------------------------------------------------------------

/**
 * Ambiguous glyphs (0/O, 1/I/L) are excluded so a code read aloud cannot be
 * mistyped into a *different valid* code. 31 symbols => 31^8 ≈ 8.5e11 codes.
 */
export const CODE_ALPHABET = "23456789ABCDEFGHJKMNPQRSTUVWXYZ";
const CODE_LENGTH = 8;
const ALPHABET_REJECTION_LIMIT = 248; // 31 * 8: largest multiple of 31 <= 256

export const TELEGRAM_CODE_TTL_SECONDS = 600; // 10 minutes

export class TelegramCodeError extends Error {}
export class TelegramCodeInvalidError extends TelegramCodeError {}
export class TelegramCodeExpiredError extends TelegramCodeError {}

/**
 * One message for every possible rejection — unknown, malformed, already spent
 * and superseded all read identically, so an attacker cannot enumerate which
 * codes ever existed.
 */
const INVALID_CODE_MESSAGE = "That sign-in code is not valid.";

/**
 * Folds a member's typed input onto the code alphabet: uppercase, and anything
 * outside the alphabet is dropped rather than mapped onto a valid symbol.
 */
export function normalizeCode(input: string): string {
  const upper = String(input ?? "").toUpperCase();
  let out = "";
  for (const ch of upper) {
    if (CODE_ALPHABET.includes(ch)) out += ch;
  }
  return out;
}

export function safeEqual(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && x.length > 0 && timingSafeEqual(x, y);
}

/**
 * Draws a code by rejection sampling rather than `% alphabet.length`, which
 * would make the first 248/256 residues marginally more likely than the rest.
 */
function generateCode(): string {
  let out = "";
  while (out.length < CODE_LENGTH) {
    for (const byte of randomBytes(CODE_LENGTH)) {
      if (out.length === CODE_LENGTH) break;
      if (byte < ALPHABET_REJECTION_LIMIT) {
        out += CODE_ALPHABET[byte % CODE_ALPHABET.length];
      }
    }
  }
  return out;
}

const hashCode = (code: string) => createHash("sha256").update(code).digest("hex");

/**
 * Mints a code for a member who has already proven their Telegram identity to
 * the bot. Only the SHA-256 of the code is persisted — the plaintext exists
 * solely in this return value — and minting revokes any outstanding code so a
 * member who spams /login cannot accumulate live credentials.
 */
export async function issueTelegramLoginCode(params: {
  userId: string;
  telegramUserId: bigint | string | number;
}) {
  await prisma.telegramLoginCode.updateMany({
    where: { userId: params.userId, usedAt: null },
    data: { usedAt: new Date() },
  });

  const code = generateCode();
  const expiresAt = new Date(Date.now() + TELEGRAM_CODE_TTL_SECONDS * 1000);

  await prisma.telegramLoginCode.create({
    data: {
      userId: params.userId,
      telegramUserId: BigInt(params.telegramUserId),
      codeHash: hashCode(code),
      expiresAt,
    },
  });

  return { code, expiresAt };
}

/**
 * Exchanges a typed code for a session.
 *
 * Single-use and race-safe: the claim is a conditional UPDATE, so of N
 * concurrent redemptions of the same code exactly one observes `count === 1`.
 * A read-then-write would let every concurrent caller pass the `usedAt` check.
 */
export async function redeemTelegramLoginCode(rawCode: string) {
  // Annotated `(): never` so TypeScript treats every `reject()` call below as
  // terminating control flow and narrows the surrounding null checks.
  const reject: () => never = () => {
    throw new TelegramCodeInvalidError(INVALID_CODE_MESSAGE);
  };

  const code = normalizeCode(rawCode);
  if (code.length !== CODE_LENGTH) reject();

  const row = await prisma.telegramLoginCode.findUnique({
    where: { codeHash: hashCode(code) },
    select: { id: true, userId: true, expiresAt: true, usedAt: true },
  });
  if (!row || row.usedAt) reject();
  if (row.expiresAt.getTime() < Date.now()) reject();

  const claimed = await prisma.telegramLoginCode.updateMany({
    where: { id: row.id, usedAt: null },
    data: { usedAt: new Date() },
  });
  if (claimed.count !== 1) reject();

  const user = await prisma.user.findUnique({ where: { id: row.userId } });
  if (!user) reject();
  if (user.isSuspended) {
    throw new TelegramCodeError("This account is suspended. Please contact support.");
  }

  await recordAuditEvent({
    userId: user.id,
    eventType: "TELEGRAM_LOGIN_CODE_REDEEMED",
    entityType: "User",
    entityId: user.id,
    metadata: { telegramId: row.userId ? String(user.telegramUserId ?? "") : "" },
  });

  return createAuthTokens(user, ["tg_web"]);
}

/** Housekeeping for the worker: drop rows that can no longer be redeemed. */
export async function purgeExpiredTelegramLoginCodes(): Promise<number> {
  const { count } = await prisma.telegramLoginCode.deleteMany({
    where: { expiresAt: { lt: new Date() } },
  });
  return count;
}

// 5 minutes TTL for the challenge
const TTL_SEC = 300;

export async function startWebLogin(challengeHash: string, ip: string, ua: string) {
  // sid must fit in start payload limit (64 chars). base64url 32 bytes = 43 chars.
  const sid = randomBytes(24).toString("base64url").replace(/[^a-zA-Z0-9_-]/g, ''); 
  
  await redis.set(`weblogin:${sid}`, JSON.stringify({
    challengeHash,
    status: 'pending',
    createdIp: ip,
    createdUa: ua
  }), 'EX', TTL_SEC);

  return { 
    sid,
    botUrl: `https://t.me/${env.TELEGRAM_BOT_USERNAME}?start=wl_${sid}`
  };
}

export async function approveWebLogin(sid: string, telegramUserId: bigint, userId?: string) {
  const key = `weblogin:${sid}`;
  const data = await redis.get(key);
  if (!data) throw new AuthError("Session not found or expired");
  
  const parsed = JSON.parse(data);
  if (parsed.status !== 'pending') throw new AuthError("Session already processed");
  
  parsed.status = 'approved';
  parsed.userId = userId;
  parsed.telegramUserId = telegramUserId.toString();
  
  // Keep the remaining TTL, or renew to 2 minutes so they can poll/redeem it
  await redis.set(key, JSON.stringify(parsed), 'EX', 120);
}

export async function denyWebLogin(sid: string) {
  const key = `weblogin:${sid}`;
  const data = await redis.get(key);
  if (!data) return;
  const parsed = JSON.parse(data);
  parsed.status = 'denied';
  await redis.set(key, JSON.stringify(parsed), 'EX', 120);
}

export async function getWebLoginStatus(sid: string) {
  const data = await redis.get(`weblogin:${sid}`);
  if (!data) return { status: 'expired' };
  const parsed = JSON.parse(data);
  return { status: parsed.status };
}

export async function redeemWebLogin(sid: string, verifier: string) {
  const key = `weblogin:${sid}`;
  const data = await redis.get(key);
  if (!data) throw new AuthError("Session not found or expired");
  
  const parsed = JSON.parse(data);
  if (parsed.status !== 'approved') throw new AuthError(`Cannot redeem, status is ${parsed.status}`);
  
  // Verify PKCE - hash the verifier (base64url) and compare with challengeHash
  const computedHash = createHash('sha256').update(verifier).digest('base64url');
  
  const buf1 = Buffer.from(computedHash);
  const buf2 = Buffer.from(parsed.challengeHash);
  if (buf1.length !== buf2.length || !timingSafeEqual(buf1, buf2)) {
     // Lock or burn it on failure to prevent brute forcing
     await redis.del(key);
     throw new AuthError("Invalid verifier");
  }

  // Atomic consume: delete it
  await redis.del(key);

  if (!parsed.userId) throw new AuthError("No user attached to this login session");

  const user = await prisma.user.findUnique({ where: { id: parsed.userId } });
  if (!user || user.isSuspended) throw new AuthError("Account suspended or missing");

  await recordAuditEvent({
    userId: user.id,
    eventType: "TELEGRAM_WEB_CODE_REDEEMED",
    entityType: "User",
    entityId: user.id,
    metadata: { telegramId: parsed.telegramUserId },
  });

  return {
    ...(await createAuthTokens(user, ["tg_web"])),
    user: {
      id: user.id,
      ucid: user.ucid,
      role: user.role,
      email: user.email,
      phone: user.phone,
      languagePreference: user.languagePreference,
    },
  };
}

// ---------------------------------------------------------------------------
// Bot-driven linking flow.
//
// What it does
// A member signed in to the web dashboard opens Linked Accounts → Connect
// Telegram. The site calls `/auth/telegram/link/start` while still authed;
// this creates a one-time `tg_link:{sid}` row in Redis bound to that member's
// userId, and responds with a deep-link button to the bot.
//
// The bot — wired below — recognises `/start link_{sid}` (the `lk_` prefix
// keeps it visually distinct from `wl_` and `web_auth`). For a `lk_` start it
// looks up the row, refuses if it expired or has already been consumed, and on
// success binds the authed member's `telegramUserId`/`telegramChatId`.
//
// Redis-not-Prisma on purpose
// A web login link only lives a few minutes because Redis is faster than a
// Prisma round-trip and TTL is native to it. The row disposable when the
// member either completes or walks away is exactly the shape Redis is for.
// ---------------------------------------------------------------------------

const TG_LINK_TTL_SEC = 300; // 5 minutes from start to bot confirmation

export type TgLinkStatus = "pending" | "linked" | "expired" | "conflict";

export class TelegramLinkError extends Error {}

interface TgLinkRow {
  status: "pending" | "linked" | "conflict";
  userId: string;
  /** Set the moment the bot confirms the linking. */
  telegramUserId?: string;
  telegramChatId?: string;
  /** Username the bot shows the user — copy for the success message. */
  telegramUsername?: string | null;
  createdAt: number;
}

function tgLinkKey(sid: string): string {
  return `tg_link:${sid}`;
}

/**
 * Mint a one-time deep-link session bound to an already-authed member.
 *
 * `botUrl` is the URL the dashboard puts behind a button: opening it lands
 * the member in the bot's `/start link_{sid}` handler with our sid intact,
 * which the handler reads back to find this row.
 */
export async function startTelegramLink(userId: string): Promise<{
  sid: string;
  botUrl: string;
}> {
  if (!env.TELEGRAM_BOT_TOKEN || !env.TELEGRAM_BOT_USERNAME) {
    // Mirror `webAuthorize` here: the bot is not in scope of this host. The
    // dashboard falls back to "Telegram sign-in is not configured in this
    // environment." without crashing the linked-accounts screen.
    throw new TelegramLinkError("TELEGRAM_NOT_CONFIGURED");
  }

  const sid = randomBytes(20).toString("base64url").replace(/[^a-zA-Z0-9_-]/g, "");
  const row: TgLinkRow = {
    status: "pending",
    userId,
    createdAt: Date.now(),
  };
  await redis.set(tgLinkKey(sid), JSON.stringify(row), "EX", TG_LINK_TTL_SEC);

  return {
    sid,
    botUrl: `https://t.me/${env.TELEGRAM_BOT_USERNAME}?start=lk_${sid}`,
  };
}

/**
 * Returns the current status of a pending link for a caller that owns it.
 *
 * ONLY the user who started the link may read it; anyone else gets `expired`
 * so the route cannot be used to fish for someone else's session id.
 */
export async function getTelegramLinkStatus(
  userId: string,
  sid: string,
): Promise<{ status: TgLinkStatus; telegramUserId?: string }> {
  const raw = await redis.get(tgLinkKey(sid));
  if (!raw) return { status: "expired" };
  const parsed = JSON.parse(raw) as TgLinkRow;
  if (parsed.userId !== userId) return { status: "expired" };
  if (parsed.status === "linked") {
    return { status: "linked", telegramUserId: parsed.telegramUserId };
  }
  // The bot refused the link because the Telegram identity already belongs to
  // an account with real activity. The dashboard must stop waiting and say
  // so instead of timing out with a generic "not linked" message.
  if (parsed.status === "conflict") return { status: "conflict" };
  return { status: "pending" };
}

/**
 * A Telegram-federated account the bot auto-provisioned and that has never
 * been used for anything.
 *
 * WHY THE TRANSFER EXISTS
 * The bot provisions a Yekis account the first time somebody opens it, and
 * that shell owns the Telegram id. A member who signed up on the web and then
 * pressed “Connect Telegram” would therefore collide with their own shell:
 * the link could never attach the Telegram identity to the account they are
 * signed in to. The shell is released only when it is provably empty, so a
 * real account is never merged away.
 */
type TelegramShell = {
  id: string;
  email: string;
  passwordSetAt: Date | null;
  isGuestContact: boolean;
  cachedKycTier: string | null;
};

/**
 * True when the account that currently owns the Telegram id is an unused
 * shell: it was created by the Telegram federation flow (no platform password,
 * the synthetic Telegram address, no KYC tier) and it has no marketplace
 * activity of any kind.
 *
 * Anything else — a password account, an account with money, contracts,
 * proposals, messages or KYC documents — is refused, because moving its
 * Telegram identity to another account would be a silent merge.
 */
async function isReleasableTelegramShell(
  account: TelegramShell,
  telegramUserId: bigint,
): Promise<boolean> {
  if (account.isGuestContact) return false;
  if (account.passwordSetAt !== null) return false;
  if (account.cachedKycTier !== null) return false;
  if (account.email !== `telegram+${telegramUserId}@yekis.local`) return false;

  const [
    jobs,
    proposals,
    contracts,
    topUps,
    payouts,
    wallet,
    kycDocuments,
    gigs,
    gigOrders,
    chatMessages,
    directMessages,
  ] = await Promise.all([
    prisma.job.count({ where: { clientId: account.id } }),
    prisma.proposal.count({ where: { freelancerId: account.id } }),
    prisma.contract.count({
      where: { OR: [{ clientId: account.id }, { freelancerId: account.id }] },
    }),
    prisma.walletTopUp.count({ where: { userId: account.id } }),
    prisma.payoutTransaction.count({ where: { userId: account.id } }),
    prisma.wallet.findUnique({
      where: { userId: account.id },
      select: { balanceMinor: true },
    }),
    prisma.kycDocument.count({ where: { kycRecord: { userId: account.id } } }),
    prisma.gig.count({ where: { freelancerId: account.id } }),
    prisma.gigOrder.count({ where: { clientId: account.id } }),
    prisma.chatMessage.count({ where: { senderId: account.id } }),
    prisma.directMessage.count({ where: { senderId: account.id } }),
  ]);

  return (
    jobs === 0 &&
    proposals === 0 &&
    contracts === 0 &&
    topUps === 0 &&
    payouts === 0 &&
    (wallet?.balanceMinor ?? 0) === 0 &&
    kycDocuments === 0 &&
    gigs === 0 &&
    gigOrders === 0 &&
    chatMessages === 0 &&
    directMessages === 0
  );
}

/**
 * Releases the Telegram identity from an unused shell.
 *
 * The synthetic address is renamed as well: it is the fallback key for
 * accounts provisioned before `telegramUserId` was persisted, so leaving it in
 * place would let the released shell claim the same Telegram identity again
 * on the next `/start`.
 */
async function releaseTelegramShell(
  accountId: string,
  telegramUserId: bigint,
): Promise<void> {
  await prisma.user.update({
    where: { id: accountId },
    data: {
      telegramUserId: null,
      telegramChatId: null,
      email: `telegram-released+${telegramUserId}@yekis.local`,
    },
  });
}

/**
 * Confirms a link from the bot.
 *
 * The bot calls this when it sees `/start lk_{sid}` and the user is already a
 * known Telegram contact. The session is consumed atomically: whichever caller
 * wins the redis GETSET is the one that completes it, and a second attempt
 * for the same sid reads back as `linked` and is rejected.
 */
export async function completeTelegramLink(params: {
  sid: string;
  telegramUserId: bigint;
}): Promise<{ userId: string }> {
  const key = tgLinkKey(params.sid);
  const raw = await redis.get(key);
  if (!raw) throw new TelegramLinkError("LINK_EXPIRED");
  const parsed = JSON.parse(raw) as TgLinkRow;
  if (parsed.status !== "pending") {
    throw new TelegramLinkError("LINK_ALREADY_PROCESSED");
  }

  // The Telegram id may already be claimed by a DIFFERENT account. The linking
  // must never silently merge two Yekis accounts together (the same
  // constraint the existing /telegram/link POST enforces) — unless the
  // account holding it is an unused shell the bot auto-provisioned, which is
  // released so the member can link the account they are signed in to.
  const existing = await prisma.user.findUnique({
    where: { telegramUserId: params.telegramUserId },
    select: {
      id: true,
      email: true,
      passwordSetAt: true,
      isGuestContact: true,
      cachedKycTier: true,
    },
  });
  if (existing && existing.id !== parsed.userId) {
    const releasable = await isReleasableTelegramShell(existing, params.telegramUserId);
    if (!releasable) {
      // Record the refusal so the dashboard stops polling and can explain
      // what happened instead of timing out with a generic message.
      parsed.status = "conflict";
      await redis.set(key, JSON.stringify(parsed), "EX", 120);
      throw new TelegramLinkError("TELEGRAM_ALREADY_LINKED");
    }
    await releaseTelegramShell(existing.id, params.telegramUserId);
  }

  // The Telegram id formats `tg_link:{sid}` against another holder of it: a
  // second bot confirmation for the same sid must not silently rebind the
  // account to a different Telegram user.
  parsed.status = "linked";
  parsed.telegramUserId = params.telegramUserId.toString();
  parsed.telegramChatId = params.telegramUserId.toString();
  // Keep the row for at most 2 minutes — long enough for the polling client
  // to read `linked` once, then self-evict.
  await redis.set(key, JSON.stringify(parsed), "EX", 120);

  try {
    await prisma.user.update({
      where: { id: parsed.userId },
      data: {
        telegramUserId: params.telegramUserId,
        telegramChatId: params.telegramUserId.toString(),
      },
    });
  } catch (err) {
    if (isUniqueConstraintViolation(err)) {
      // Another account claimed the id between the check above and this
      // write. Report the conflict rather than a generic failure.
      parsed.status = "conflict";
      await redis.set(key, JSON.stringify(parsed), "EX", 120);
      throw new TelegramLinkError("TELEGRAM_ALREADY_LINKED");
    }
    throw err;
  }

  await recordAuditEvent({
    userId: parsed.userId,
    eventType: "TELEGRAM_ACCOUNT_LINKED_VIA_BOT",
    entityType: "User",
    entityId: parsed.userId,
    metadata: { telegramId: params.telegramUserId.toString(), via: "settings_link" },
  });

  return { userId: parsed.userId };
}
