// === IMPORTS ===
import { createRemoteJWKSet, jwtVerify } from "jose";
import { env } from "../../config/env.js";
import { prisma } from "../../lib/prisma.js";
import type { User } from "@prisma/client";
import { recordAuditEvent } from "../../lib/audit.js";
import { logger } from "../../lib/logger.js";
import { hashPassword, verifyPassword } from "../../lib/password";
import { randomBytes } from "node:crypto";
import {
  AccountLinkRequiredError,
  accountLinkRequiredMessage,
  isPasswordOwnedAccount,
  isUniqueConstraintViolation,
  withPlaceholderPhone,
} from "./identity.js";
import { normalizeEmail } from "./email-verification.service.js";

/**
 * OAuth social sign-in: Google, Apple, Facebook.
 *
 * SECURITY CONTRACT (why the old bare-email "Google login" was deleted):
 * every provider credential is cryptographically verified against the
 * provider's own keys or server APIs BEFORE any user lookup/provisioning.
 *   - Google: RS256 id_token vs Google JWKS (issuer accounts.google.com,
 *             audience GOOGLE_CLIENT_ID)
 *   - Apple:  RS256 identity_token vs Apple JWKS (issuer appleid.apple.com,
 *             audience APPLE_CLIENT_ID)
 *   - Facebook: access token verified via Graph debug_token with
 *             APP_ID|APP_SECRET, then /me for profile fields.
 *
 * Each provider is individually env-gated; unconfigured providers throw
 * OAuthNotConfiguredError - never a fallback to unverified login.
 */

// === INTERFACES & TYPES ===
export interface OAuthProfile {
  provider: "GOOGLE" | "APPLE" | "FACEBOOK";
  providerId: string;
  email: string;
  /**
   * Whether the PROVIDER proved that the member controls `email`.
   *
   * The address is only a merge signal when both sides proved it: the Yekis
   * account (`emailVerified`) and the provider. A provider that hands back an
   * address it has not verified is asserting a label, and using that label to
   * find an account would be the account-takeover primitive the no-auto-merge
   * rule exists to prevent.
   *
   * Google and Apple state it explicitly in the signed token. Facebook's Graph
   * API returns the confirmed primary address and exposes no separate claim, so
   * Facebook sets this only because the address cannot appear there unconfirmed.
   */
  emailVerified: boolean;
  name?: string;
  avatarUrl?: string;
}

export class OAuthNotConfiguredError extends Error {}
export class OAuthVerificationError extends Error {}

/**
 * The provider credential is already bound to a different account, or the
 * account cannot give it up without losing its last way in.
 */
export class OAuthLinkConflictError extends Error {}

/**
 * The provider's address is not the address of the account being linked.
 */
export class OAuthEmailMismatchError extends Error {}

// ---- Google ----

const googleJwks = env.GOOGLE_CLIENT_ID
  ? createRemoteJWKSet(new URL("https://www.googleapis.com/oauth2/v3/certs"))
  : null;

export async function verifyGoogleIdToken(
  idToken: string,
): Promise<OAuthProfile> {
  if (!googleJwks || !env.GOOGLE_CLIENT_ID) {
    throw new OAuthNotConfiguredError(
      "Google sign-in is not configured on this server.",
    );
  }

  let payload: Record<string, unknown>;
  try {
    const result = await jwtVerify(idToken, googleJwks, {
      issuer: ["https://accounts.google.com", "accounts.google.com"],
      audience: env.GOOGLE_CLIENT_ID,
    });
    payload = result.payload as Record<string, unknown>;
  } catch (err) {
    logger.warn({ err }, "Google id_token verification failed");
    throw new OAuthVerificationError(
      "Google credential could not be verified.",
    );
  }

  const email =
    typeof payload.email === "string" ? payload.email.toLowerCase() : "";
  // Refuse unverified mailboxes: a self-asserted email could hijack an
  // existing password account otherwise.
  if (!email || payload.email_verified !== true) {
    throw new OAuthVerificationError("Google account email is not verified.");
  }

  return {
    provider: "GOOGLE",
    providerId: String(payload.sub ?? ""),
    email,
    emailVerified: true,
    name: typeof payload.name === "string" ? payload.name : undefined,
    avatarUrl:
      typeof payload.picture === "string" ? payload.picture : undefined,
  };
}

// ---- Apple ----

const appleJwks = env.APPLE_CLIENT_ID
  ? createRemoteJWKSet(new URL("https://appleid.apple.com/auth/keys"))
  : null;

export async function verifyAppleIdToken(
  idToken: string,
): Promise<OAuthProfile> {
  if (!appleJwks || !env.APPLE_CLIENT_ID) {
    throw new OAuthNotConfiguredError(
      "Apple sign-in is not configured on this server.",
    );
  }

  let payload: Record<string, unknown>;
  try {
    const result = await jwtVerify(idToken, appleJwks, {
      issuer: "https://appleid.apple.com",
      audience: env.APPLE_CLIENT_ID,
    });
    payload = result.payload as Record<string, unknown>;
  } catch (err) {
    logger.warn({ err }, "Apple identity_token verification failed");
    throw new OAuthVerificationError("Apple credential could not be verified.");
  }

  const email =
    typeof payload.email === "string" ? payload.email.toLowerCase() : "";
  // Apple sends `email_verified` as the STRING "true"/"false" (some clients
  // emit a boolean). It was ignored entirely, so a token asserting an
  // unverified mailbox was accepted and the account it provisioned was stamped
  // `emailVerified: true`. That turns an unproven address into a merge signal:
  // a federated account that happens to use the same address could be claimed.
  const emailVerified =
    payload.email_verified === true || payload.email_verified === "true";
  if (!email || !emailVerified) {
    throw new OAuthVerificationError(
      "Apple account email is not verified.",
    );
  }

  // Apple hides the real name behind a private relay email; use the email
  // local part as display name unless the client forwarded the name.
  return {
    provider: "APPLE",
    providerId: String(payload.sub ?? ""),
    email,
    emailVerified: true,
    name: email.split("@")[0]?.replace(/[._]/g, " "),
  };
}

// ---- Facebook ----

export async function verifyFacebookAccessToken(
  accessToken: string,
): Promise<OAuthProfile> {
  if (!(env.FACEBOOK_APP_ID && env.FACEBOOK_APP_SECRET)) {
    throw new OAuthNotConfiguredError(
      "Facebook sign-in is not configured on this server.",
    );
  }

  const appToken = `${env.FACEBOOK_APP_ID}|${env.FACEBOOK_APP_SECRET}`;

  // 1. Verify the token is issued BY our app and is still valid.
  const debugRes = await fetch(
    `https://graph.facebook.com/debug_token?input_token=${encodeURIComponent(accessToken)}&access_token=${encodeURIComponent(appToken)}`,
  );
  if (!debugRes.ok) {
    throw new OAuthVerificationError("Facebook token check failed.");
  }
  const debug = (await debugRes.json()) as {
    data?: { is_valid?: boolean; app_id?: string; user_id?: string };
  };

  if (
    !debug.data?.is_valid ||
    debug.data.app_id !== env.FACEBOOK_APP_ID ||
    !debug.data.user_id
  ) {
    throw new OAuthVerificationError(
      "Facebook credential is invalid or was issued by another app.",
    );
  }

  // 2. Fetch profile fields with the verified token (app-scoped id matches).
  const meRes = await fetch(
    `https://graph.facebook.com/me?fields=id,name,email,picture.type(large)&access_token=${encodeURIComponent(accessToken)}`,
  );
  if (!meRes.ok) {
    throw new OAuthVerificationError("Could not read Facebook profile.");
  }
  const me = (await meRes.json()) as {
    id?: string;
    name?: string;
    email?: string;
    picture?: { data?: { url?: string } };
  };

  const email = typeof me.email === "string" ? me.email.toLowerCase() : "";
  if (!email) {
    throw new OAuthVerificationError(
      "Facebook account did not grant email permission - required to sign in.",
    );
  }

  return {
    provider: "FACEBOOK",
    providerId: String(me.id ?? debug.data.user_id),
    email,
    // Graph returns the account's confirmed primary address; there is no
    // per-token `email_verified` field to read. Facebook does not expose an
    // unconfirmed address here, so the assertion is as strong as the Graph
    // token that carried it.
    emailVerified: true,
    name: me.name,
    avatarUrl: me.picture?.data?.url,
  };
}

// ---- Shared find-or-provision + token issuance ----

/**
 * The Prisma filter that selects the account a provider id is bound to.
 *
 * `googleId`, `appleId` and `facebookId` are unique columns, so this resolves
 * to at most one row. The provider id is the CREDENTIAL itself — unlike the
 * email address, which is only a label the provider happens to assert about a
 * mailbox — so it is the one match that can be trusted to mean "the same
 * member".
 */
function providerIdWhere(profile: OAuthProfile): {
  googleId?: string;
  appleId?: string;
  facebookId?: string;
} {
  switch (profile.provider) {
    case "GOOGLE":
      return { googleId: profile.providerId };
    case "APPLE":
      return { appleId: profile.providerId };
    case "FACEBOOK":
      return { facebookId: profile.providerId };
  }
}

/**
 * Mints the session for a member who signed in with a provider credential.
 *
 * `oauth` is deliberately NOT a strong factor: a federated provider session
 * says nothing about who is sitting at the browser right now, so it can never
 * authorise a withdrawal or an account change on its own.
 */
async function issueOAuthSession(
  user: {
    id: string;
    role: string;
    ucid: string | null;
    staffRole?: string | null;
    sessionVersion?: number;
  },
  profile: OAuthProfile,
) {
  const { createAuthTokens } = await import("./auth.service.js");
  const result = await createAuthTokens(user, ["oauth"]);

  await recordAuditEvent({
    userId: user.id,
    eventType: `USER_LOGGED_IN_OAUTH_${profile.provider}`,
    entityType: "User",
    entityId: user.id,
  });

  return result;
}

/**
 * Provisions the row for a first-ever social sign-in.
 *
 * The provider id is written in the SAME insert as the email. Leaving it out
 * and binding it in a follow-up write (the old behaviour) created a window in
 * which the credential existed on no row, so a concurrent first login could not
 * find it and went on to race the email unique constraint.
 */
async function provisionOAuthAccount(
  profile: OAuthProfile,
  requestedRole: "CLIENT" | "FREELANCER" | undefined,
  providerField: string,
) {
  // Sentinel password hash (same pattern as Telegram signup): OAuth accounts
  // have no platform password until the member sets one.
  const sentinelHash = await hashPassword(randomBytes(32).toString("hex"));

  const names = (profile.name ?? "").trim().split(" ");
  const firstName = names[0] || "Member";
  const lastName = names.slice(1).join(" ") || "";

  const userRole = requestedRole === "FREELANCER" ? "FREELANCER" : "CLIENT";

  return withPlaceholderPhone((phone) =>
    prisma.$transaction(async (tx) => {
      return tx.user.create({
        data: {
          email: profile.email,
          // Only ever true when the PROVIDER proved the address. Stamping an
          // unverified address as verified would make it a merge target.
          emailVerified: profile.emailVerified,
          emailVerifiedAt: profile.emailVerified ? new Date() : null,
          // Phone is collected later in onboarding; the reserved
          // +251 0xxxxxxxx placeholder satisfies the unique constraint
          // without fabricating an operator-allocated number.
          phone,
          passwordHash: sentinelHash,
          // Stays NULL: marks the account as federated-owned so a later
          // social sign-in on the same address may merge into it.
          firstName,
          lastName,
          displayName: profile.name ?? firstName,
          avatarUrl: profile.avatarUrl,
          role: userRole,
          languagePreference: "en",
          [providerField]: profile.providerId,
          // F-02: a Google/Apple/Facebook account is not a verified account.
          // Creating this VERIFIED with no document defeated every
          // requireKycVerified gate for the social sign-up path.
          kyc: { create: { tier: "TIER_1", status: "PENDING" } },
          wallet: { create: { balanceMinor: 0 } },
          consents: {
            create: [
              { purpose: "kyc_data_processing", granted: true },
              {
                purpose: `${profile.provider.toLowerCase()}_account_linking`,
                granted: true,
              },
              { purpose: "marketing_communications", granted: false },
              { purpose: "analytics", granted: false },
            ],
          },
        },
      });
    }),
  );
}

/**
 * Binds a provider identity to an account found by ADDRESS, after applying the
 * no-auto-merge rule.
 *
 * Both sides must have proved the mailbox: the Yekis account
 * (`user.emailVerified`) and the provider (`profile.emailVerified`). Otherwise
 * a pre-registered password account — or an unverified provider assertion —
 * would be an account-takeover primitive.
 */
async function mergeIntoExistingAccount(
  user: User | null,
  profile: OAuthProfile,
  providerField: string,
) {
  if (!user) throw new OAuthVerificationError("Account not found.");

  if (
    isPasswordOwnedAccount(user) &&
    !(user.emailVerified && profile.emailVerified)
  ) {
    logger.warn(
      {
        userId: user.id,
        provider: profile.provider,
        emailVerified: user.emailVerified,
        providerVerifiedEmail: profile.emailVerified,
      },
      "Refusing OAuth merge into an unverified password-owned account",
    );
    throw new AccountLinkRequiredError(accountLinkRequiredMessage(profile.email));
  }

  if (!profile.emailVerified) {
    // The provider has not proved the address, so matching it must not grant a
    // session on this account. Creating a NEW account without marking it
    // verified is still allowed (handled by the caller); reaching an existing
    // one is not.
    throw new OAuthVerificationError(
      "The provider did not verify this email address.",
    );
  }

  if (!user.emailVerified) {
    user = await prisma.user.update({
      where: { id: user.id },
      data: { emailVerified: true, emailVerifiedAt: new Date() },
    });
  }

  const boundProviderId = (user as Record<string, unknown>)[providerField];

  /**
   * The account is already bound to a DIFFERENT credential from this same
   * provider. Overwriting it would hand the account to whoever holds that
   * other credential — and the address is exactly what makes that possible:
   * a provider account can change its address, and the old address can then
   * be registered by somebody else. The account belongs to the credential it
   * was linked to, not to whoever shows up with the same address later.
   */
  if (boundProviderId && boundProviderId !== profile.providerId) {
    logger.warn(
      { userId: user.id, provider: profile.provider },
      "Refusing to overwrite an existing provider binding",
    );
    throw new OAuthVerificationError(
      "This Yekis account is already linked to a different account at this provider. Sign in with the one you linked.",
    );
  }

  if (boundProviderId !== profile.providerId) {
    try {
      user = await prisma.user.update({
        where: { id: user.id },
        data: { [providerField]: profile.providerId },
      });
    } catch (err) {
      // Provider id already bound to a DIFFERENT account - refuse rather
      // than silently merging identities.
      if (isUniqueConstraintViolation(err)) {
        logger.warn({ err, provider: profile.provider }, "OAuth link conflict");
        throw new OAuthVerificationError(
          "This social account is already linked to a different Yekis account.",
        );
      }
      throw err;
    }
  }

  return user;
}

export async function loginWithOAuthProfile(
  profile: OAuthProfile,
  requestedRole?: "CLIENT" | "FREELANCER",
) {
  const providerField = `${profile.provider.toLowerCase()}Id`;

  /**
   * 1. Existing link?
   *
   * The provider id IS the credential, so it is the one match that means "the
   * same member". It is looked up FIRST.
   *
   * The lookup used to be by email alone, which meant the link this service
   * writes — and that `POST /auth/oauth/google/link` writes — was never read
   * back: a member who linked Google from Settings was still refused with
   * ACCOUNT_LINK_REQUIRED, because their account owns a password and the
   * password check ran before anything looked at the provider id. The email
   * match below is a MERGE candidate; this one is not.
   */
  const linked = await prisma.user.findFirst({
    where: providerIdWhere(profile),
  });

  if (linked) {
    // The link was made deliberately — by the member, from a signed-in
    // session — so this is a sign-in, not a merge. The provider's address is
    // NOT copied onto the account: the Yekis email is the login identifier
    // and the destination of every transactional mail, and it only changes
    // when the member changes it themselves.
    if (normalizeEmail(linked.email) !== profile.email) {
      logger.warn(
        { userId: linked.id, provider: profile.provider },
        "OAuth provider address no longer matches the account address",
      );
    }
    return await issueOAuthSession(linked, profile);
  }

  // 2. No provider link. The address the provider proved is all that is left,
  //    and this is the path where a merge could happen.
  const byEmail = await prisma.user.findFirst({
    where: { email: { equals: profile.email, mode: "insensitive" } },
  });
  if (byEmail) {
    const merged = await mergeIntoExistingAccount(
      byEmail,
      profile,
      providerField,
    );
    return await issueOAuthSession(merged, profile);
  }

  /**
   * 3. First sign-in: provision.
   *
   * Two concurrent first logins with the same credential used to both observe
   * "no account" and both insert. One won the unique index and the other
   * surfaced the raw P2002 as a 500. The loser now re-reads the winner's row
   * and treats the request as a normal sign-in. The retry is bounded; a
   * persistent collision is a verification failure, not an availability one.
   */
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const created = await provisionOAuthAccount(
        profile,
        requestedRole,
        providerField,
      );

      await recordAuditEvent({
        userId: created.id,
        eventType: `USER_REGISTERED_OAUTH_${profile.provider}`,
        entityType: "User",
        entityId: created.id,
        metadata: { email: profile.email, providerId: profile.providerId },
      });

      return await issueOAuthSession(created, profile);
    } catch (err) {
      if (!isUniqueConstraintViolation(err)) throw err;

      const raced =
        (await prisma.user.findFirst({ where: providerIdWhere(profile) })) ??
        (await prisma.user.findFirst({
          where: { email: { equals: profile.email, mode: "insensitive" } },
        }));

      if (!raced) {
        if (attempt < 2) continue;
        break;
      }

      // The winner may already hold this credential (the other request) — a
      // plain sign-in — or may be an account that appeared on the address and
      // still has to pass the no-auto-merge rule.
      if ((raced as Record<string, unknown>)[providerField] === profile.providerId) {
        return await issueOAuthSession(raced, profile);
      }
      const merged = await mergeIntoExistingAccount(
        raced,
        profile,
        providerField,
      );
      return await issueOAuthSession(merged, profile);
    }
  }

  throw new OAuthVerificationError(
    "Could not complete social sign-in. Please try again.",
  );
}

// ---- Linking a provider to an account the member already owns ----

/**
 * Binds a Google credential to the account of a member who is ALREADY signed
 * in.
 *
 * This is the only way a provider credential reaches a password account, and
 * it is deliberately the slow way: the caller has proved a strong credential
 * (the route requires a fresh session), so the link is an act of the account
 * holder rather than a consequence of matching an address.
 *
 * Three things are refused:
 *   1. a Google address that is not the account's own address — linking adds a
 *      credential, it must never attach a second mailbox (and with it a second
 *      destination for transactional mail and a second KYC subject) to an
 *      account that already has one;
 *   2. a Google credential that already belongs to another account — that is
 *      the merge the whole no-auto-merge rule exists to prevent;
 *   3. nothing at all is written when the credential is already this
 *      account's, so the call is idempotent.
 */
export async function linkGoogleToUser(userId: string, profile: OAuthProfile) {
  if (profile.provider !== "GOOGLE") {
    throw new OAuthVerificationError(
      "Only Google can be linked through this endpoint.",
    );
  }

  if (!profile.emailVerified) {
    // The route verifies the token, and Google refuses an unverified address,
    // so this is defence in depth for any future caller.
    throw new OAuthVerificationError(
      "Google account email is not verified.",
    );
  }

  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { id: true, email: true, googleId: true },
  });
  if (!user) throw new OAuthLinkConflictError("Account not found.");

  if (normalizeEmail(profile.email) !== normalizeEmail(user.email)) {
    throw new OAuthEmailMismatchError(
      "This Google account's email does not match the email on this Yekis account. Add that email in Linked accounts first, or sign in to the Yekis account that already uses it.",
    );
  }

  const owner = await prisma.user.findFirst({
    where: { googleId: profile.providerId },
    select: { id: true },
  });
  if (owner && owner.id !== userId) {
    throw new OAuthLinkConflictError(
      "This Google account is already linked to a different Yekis account. Sign in to that account and link Telegram there instead.",
    );
  }

  if (user.googleId === profile.providerId) {
    return { linked: true, alreadyLinked: true };
  }

  await prisma.user.update({
    where: { id: userId },
    data: { googleId: profile.providerId },
  });

  await recordAuditEvent({
    userId,
    eventType: "USER_LINKED_GOOGLE",
    entityType: "User",
    entityId: userId,
    metadata: { provider: "GOOGLE", providerId: profile.providerId },
  });

  return { linked: true, alreadyLinked: false };
}

/**
 * Removes the Google credential from the signed-in member's account.
 *
 * The last-method guard (F-10 / S-12): an account must always keep one way
 * in. A platform password, or a verified address that can receive a
 * password-reset mail, is what remains once Google is removed — and a member
 * with neither is refused, because unlinking would be the last thing standing
 * between them and their own account.
 */
export async function unlinkGoogleFromUser(userId: string) {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: {
      id: true,
      passwordSetAt: true,
      emailVerified: true,
      googleId: true,
    },
  });
  if (!user) throw new OAuthLinkConflictError("Account not found.");
  if (!user.googleId) return { unlinked: false };

  const hasOtherCredential = !!user.passwordSetAt || !!user.emailVerified;
  if (!hasOtherCredential) {
    throw new OAuthLinkConflictError(
      "Set a password or verify your email before unlinking Google.",
    );
  }

  await prisma.user.update({
    where: { id: userId },
    data: { googleId: null },
  });

  await recordAuditEvent({
    userId,
    eventType: "USER_UNLINKED_GOOGLE",
    entityType: "User",
    entityId: userId,
  });

  return { unlinked: true };
}

// ---- Provider availability (drives frontend button rendering) ----

export function getOAuthProviderAvailability() {
  return {
    google: !!env.GOOGLE_CLIENT_ID,
    apple: !!env.APPLE_CLIENT_ID,
    facebook: !!(env.FACEBOOK_APP_ID && env.FACEBOOK_APP_SECRET),
    // Telegram needs a bot token to verify a credential at all. The username
    // is served from here so the client never has to hardcode a bot handle
    // that can drift from the deployed bot.
    telegram: !!env.TELEGRAM_BOT_TOKEN,
    telegramBotUsername: env.TELEGRAM_BOT_USERNAME ?? null,
  };
}
