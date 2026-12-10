import { describe, it, expect, beforeEach, afterAll } from "vitest";
import request from "supertest";
import type { Express } from "express";
import { prisma } from "../src/lib/prisma.js";
import { hashPassword } from "../src/lib/password.js";
import { buildApp } from "../src/app.js";
import {
  registerUser,
  loginUser,
  createAuthTokens,
  setInitialPassword,
  changePassword,
  PasswordAlreadySetError,
  InvalidCredentialsError,
} from "../src/modules/auth/auth.service.js";
import {
  registerTelegramUser,
  unlinkTelegramFromUser,
  TelegramAccountConflictError,
  type TgUser,
} from "../src/modules/auth/telegram.service.js";
import {
  loginWithOAuthProfile,
  linkGoogleToUser,
  OAuthVerificationError,
  type OAuthProfile,
} from "../src/modules/auth/oauth.service.js";
import {
  startAccountEmailAddressChange,
  confirmAccountEmailAddressChange,
  isReservedEmailAddress,
  EmailAddressInUseError,
  EmailAddressUnusableError,
} from "../src/modules/auth/email-verification.service.js";

/**
 * Login and sign-up hardening.
 *
 * Each test names the attack or dead-end it closes. They are written against
 * the services and the real HTTP app (real Postgres), because the defects they
 * guard were all invisible to a type check:
 *
 *   - login latency revealed whether an address was registered;
 *   - two concurrent first sign-ins turned one of them into a 500;
 *   - a provider-asserted but unverified address was trusted as a merge key;
 *   - a Telegram-only account could never acquire a password, so it could never
 *     pass a step-up gate or unlink its only credential;
 *   - a federated account could never replace its internal placeholder address,
 *     so password reset, email verification and Google linking were all
 *     permanently unreachable;
 *   - a double-submitted Telegram registration answered with a raw 500.
 */

const SUFFIX = `${Date.now()}`;
const EMAILS = {
  timing: `hard.timing.${SUFFIX}@example.com`,
  race: `hard.race.${SUFFIX}@example.com`,
  unverified: `hard.unverified.${SUFFIX}@example.com`,
  newAddress: `hard.newaddress.${SUFFIX}@example.com`,
  taken: `hard.taken.${SUFFIX}@example.com`,
  stale: `hard.stale.${SUFFIX}@example.com`,
  policy: `hard.policy.${SUFFIX}@example.com`,
};
const TG = {
  initialPassword: BigInt(`81${SUFFIX.slice(-7)}`),
  address: BigInt(`82${SUFFIX.slice(-7)}`),
  unlink: BigInt(`83${SUFFIX.slice(-7)}`),
  twice: BigInt(`84${SUFFIX.slice(-7)}`),
  reserved: BigInt(`85${SUFFIX.slice(-7)}`),
  staleSession: BigInt(`86${SUFFIX.slice(-7)}`),
};

function tg(id: bigint, first = "Hardening"): TgUser {
  return { id, firstName: first, lastName: "Test" };
}

async function cleanup() {
  const users = await prisma.user.findMany({
    where: {
      OR: [
        { email: { in: Object.values(EMAILS) } },
        { telegramUserId: { in: Object.values(TG) } },
        { email: { startsWith: "telegram-released+" } },
      ],
    },
    select: { id: true },
  });
  const ids = users.map((u) => u.id);
  if (!ids.length) return;
  await prisma.$transaction([
    prisma.passwordResetToken.deleteMany({ where: { userId: { in: ids } } }),
    prisma.emailVerificationCode.deleteMany({ where: { userId: { in: ids } } }),
    prisma.consentRecord.deleteMany({ where: { userId: { in: ids } } }),
    prisma.kycRecord.deleteMany({ where: { userId: { in: ids } } }),
    prisma.wallet.deleteMany({ where: { userId: { in: ids } } }),
    prisma.auditLog.deleteMany({ where: { userId: { in: ids } } }),
    prisma.notification.deleteMany({ where: { userId: { in: ids } } }),
    prisma.user.deleteMany({ where: { id: { in: ids } } }),
  ]);
}

function registration(email: string) {
  const adult = new Date();
  adult.setFullYear(adult.getFullYear() - 30);
  return {
    email,
    password: "Sup3rSecret!pass",
    role: "CLIENT" as const,
    languagePreference: "en" as const,
    dateOfBirth: adult.toISOString().slice(0, 10),
    consents: {
      kycDataProcessing: true,
      financialDataProcessing: true,
      platformNotifications: true,
      marketingCommunications: false,
      analytics: false,
    },
  };
}

function bearer(user: { id: string; role: string; ucid: string | null }) {
  return createAuthTokens(
    { id: user.id, role: user.role, ucid: user.ucid, staffRole: null },
    ["tg_miniapp"],
  );
}

const app: Express = buildApp();

/**
 * Times the SERVICE path, not the route.
 *
 * The route's IP limiter (10 failed attempts / 15 min) would answer 429 part
 * way through the sample and mask the thing being measured — the limiter is
 * not a timing defence, it is a separate control. The oracle lives in
 * `loginUser`, so that is what is timed; the route does nothing but call it.
 */
async function loginLatency(email: string): Promise<number> {
  const start = process.hrtime.bigint();
  await expect(
    loginUser({ email, password: "definitely-wrong-password" }),
  ).rejects.toBeInstanceOf(InvalidCredentialsError);
  return Number(process.hrtime.bigint() - start) / 1e6;
}

beforeEach(async () => {
  await cleanup();
});

afterAll(async () => {
  await cleanup();
});

describe("login does not reveal whether an account exists", () => {
  it("spends the same password-hashing work on a missing account", async () => {
    await registerUser(registration(EMAILS.timing));

    // Warm both paths so the first-request compile/connection cost does not
    // dominate the sample.
    await loginLatency(EMAILS.timing);
    await loginLatency("hard.missing.timing@example.com");

    const existing: number[] = [];
    const missing: number[] = [];
    for (let i = 0; i < 6; i++) {
      existing.push(await loginLatency(EMAILS.timing));
      missing.push(await loginLatency(`hard.absent.${i}.${SUFFIX}@example.com`));
    }

    const median = (xs: number[]) =>
      [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)];
    const existingMedian = median(existing);
    const missingMedian = median(missing);

    // Before the fix the missing path skipped Argon2 entirely and answered in
    // ~1-3 ms against ~30-60 ms. The ratio is the signal an attacker reads.
    expect(
      missingMedian,
      `missing=${missingMedian.toFixed(1)}ms existing=${existingMedian.toFixed(1)}ms`,
    ).toBeGreaterThan(existingMedian * 0.5);
    // A generous absolute floor: real Argon2id (64 MiB, 3 passes) never runs
    // in single-digit milliseconds.
    expect(missingMedian).toBeGreaterThan(5);
  });
});

describe("concurrent first social sign-in", () => {
  it("both requests succeed and only one account is created", async () => {
    const profile: OAuthProfile = {
      provider: "GOOGLE",
      providerId: `hard-race-${SUFFIX}`,
      email: EMAILS.race,
      emailVerified: true,
      name: "Race Member",
    };

    const results = await Promise.allSettled([
      loginWithOAuthProfile(profile),
      loginWithOAuthProfile(profile),
    ]);

    // The regression: the loser surfaced a raw P2002 as a 500.
    for (const result of results) {
      expect(result.status, String((result as PromiseRejectedResult).reason)).toBe(
        "fulfilled",
      );
    }

    const users = await prisma.user.findMany({
      where: { email: EMAILS.race },
      select: { id: true, googleId: true },
    });
    expect(users).toHaveLength(1);
    expect(users[0].googleId).toBe(profile.providerId);
  });
});

describe("only a provider-verified address may be used as a merge key", () => {
  it("refuses an unverified provider address for an existing federated account", async () => {
    const created = await registerTelegramUser(tg(TG.unlink), "CLIENT");
    const federated = await prisma.user.update({
      where: { id: created.user.id },
      data: { email: EMAILS.unverified, emailVerified: false },
    });

    await expect(
      loginWithOAuthProfile({
        provider: "APPLE",
        providerId: `hard-apple-${SUFFIX}`,
        email: federated.email,
        emailVerified: false,
      }),
    ).rejects.toBeInstanceOf(OAuthVerificationError);

    const after = await prisma.user.findUnique({
      where: { id: federated.id },
      select: { appleId: true, emailVerified: true },
    });
    expect(after?.appleId).toBeNull();
    expect(after?.emailVerified).toBe(false);
  });

  it("never stamps a new federated account verified from an unverified claim", async () => {
    const session = await loginWithOAuthProfile({
      provider: "APPLE",
      providerId: `hard-apple-new-${SUFFIX}`,
      email: EMAILS.stale,
      emailVerified: false,
    });
    const created = await prisma.user.findUnique({
      where: { id: session.user.id },
      select: { emailVerified: true, emailVerifiedAt: true },
    });
    expect(created?.emailVerified).toBe(false);
    expect(created?.emailVerifiedAt).toBeNull();
  });
});

describe("a passwordless account can acquire a strong factor", () => {
  it("sets a first password and returns a step-up-capable session", async () => {
    const created = await registerTelegramUser(tg(TG.initialPassword), "CLIENT");
    const userId = created.user.id;
    const before = await prisma.user.findUnique({
      where: { id: userId },
      select: { passwordSetAt: true, sessionVersion: true },
    });
    expect(before?.passwordSetAt).toBeNull();

    const tokens = await setInitialPassword(userId, "BrandNewPass!234");
    expect(tokens.accessToken).toBeTruthy();

    const after = await prisma.user.findUnique({
      where: { id: userId },
      select: { passwordSetAt: true, sessionVersion: true },
    });
    expect(after?.passwordSetAt).not.toBeNull();
    expect(after!.sessionVersion).toBe((before?.sessionVersion ?? 0) + 1);

    // The new password works through the ordinary login path.
    const login = await loginUser({
      email: `telegram+${TG.initialPassword}@yekis.local`,
      password: "BrandNewPass!234",
    });
    expect(login.accessToken).toBeTruthy();
  });

  it("refuses to set a second password without the current one", async () => {
    await registerUser(registration(EMAILS.stale));
    const user = await prisma.user.findUnique({
      where: { email: EMAILS.stale },
      select: { id: true },
    });

    await expect(
      setInitialPassword(user!.id, "AnotherPass!234"),
    ).rejects.toBeInstanceOf(PasswordAlreadySetError);
  });

  it("uses the same 10-character minimum as registration", async () => {
    await registerUser(registration(EMAILS.policy));
    const user = await prisma.user.findUnique({
      where: { email: EMAILS.policy },
      select: { id: true },
    });

    // change-password used to accept 8, so an account could be downgraded
    // below the policy its own registration enforced.
    await expect(
      changePassword(user!.id, "Sup3rSecret!pass", "Abcdefgh1"),
    ).rejects.toThrow(/10 characters/);

    const changed = await changePassword(
      user!.id,
      "Sup3rSecret!pass",
      "Abcdefghij1",
    );
    expect(changed.accessToken).toBeTruthy();
  });

  it("requires a recent session at the HTTP boundary", async () => {
    const created = await registerTelegramUser(tg(TG.staleSession), "CLIENT");

    // Fresh session: allowed.
    const fresh = await bearer(created.user);
    const ok = await request(app)
      .post("/api/v1/auth/password/set")
      .set("Authorization", `Bearer ${fresh.accessToken}`)
      .send({ newPassword: "BrandNewPass!234" });
    expect(ok.status).toBe(200);
    expect(ok.body.accessToken).toBeTruthy();

    // An old session must not be able to add a credential.
    const second = await registerTelegramUser(tg(TG.reserved), "CLIENT");
    const stale = await createAuthTokens(
      {
        id: second.user.id,
        role: second.user.role,
        ucid: second.user.ucid,
        staffRole: null,
      },
      ["tg_miniapp"],
      { authTime: Math.floor(Date.now() / 1000) - 3600 },
    );
    const refused = await request(app)
      .post("/api/v1/auth/password/set")
      .set("Authorization", `Bearer ${stale.accessToken}`)
      .send({ newPassword: "BrandNewPass!234" });
    expect(refused.status).toBe(401);
    expect(refused.body.error).toBe("REAUTH_REQUIRED");
  });
});

describe("a federated account can attach a real address", () => {
  it("proves the new address, writes it, and then Google can be linked", async () => {
    const created = await registerTelegramUser(tg(TG.address), "CLIENT");
    const userId = created.user.id;

    const challenge = await startAccountEmailAddressChange({
      userId,
      email: EMAILS.newAddress,
    });
    expect(challenge.devCode).toMatch(/^\d{6}$/);

    const result = await confirmAccountEmailAddressChange({
      userId,
      email: EMAILS.newAddress,
      code: challenge.devCode!,
    });
    expect(result.email).toBe(EMAILS.newAddress);

    const stored = await prisma.user.findUnique({
      where: { id: userId },
      select: { email: true, emailVerified: true },
    });
    expect(stored?.email).toBe(EMAILS.newAddress);
    expect(stored?.emailVerified).toBe(true);

    // The journey the placeholder address made impossible: the account now
    // matches the Google address and can link it.
    const linked = await linkGoogleToUser(userId, {
      provider: "GOOGLE",
      providerId: `hard-google-${SUFFIX}`,
      email: EMAILS.newAddress,
      emailVerified: true,
    });
    expect(linked.linked).toBe(true);
  });

  it("refuses an address that already belongs to another account", async () => {
    await registerUser(registration(EMAILS.taken));
    const created = await registerTelegramUser(tg(TG.reserved), "CLIENT");

    const challenge = await startAccountEmailAddressChange({
      userId: created.user.id,
      email: EMAILS.taken,
    });

    await expect(
      confirmAccountEmailAddressChange({
        userId: created.user.id,
        email: EMAILS.taken,
        code: challenge.devCode!,
      }),
    ).rejects.toBeInstanceOf(EmailAddressInUseError);
  });

  it("treats the internal placeholder namespace as undeliverable", async () => {
    expect(isReservedEmailAddress(`telegram+1@yekis.local`)).toBe(true);
    expect(isReservedEmailAddress("member@example.com")).toBe(false);

    const created = await registerTelegramUser(tg(TG.reserved), "CLIENT");
    const tokens = await bearer(created.user);
    const res = await request(app)
      .post("/api/v1/auth/email/verification/start")
      .set("Authorization", `Bearer ${tokens.accessToken}`)
      .send({});
    expect(res.status).toBe(409);
    expect(res.body.error).toBe("EMAIL_NOT_USABLE");
  });

  it("rejects a reserved address for the account change itself", async () => {
    const created = await registerTelegramUser(tg(TG.reserved), "CLIENT");
    await expect(
      startAccountEmailAddressChange({
        userId: created.user.id,
        email: `telegram+${TG.reserved}@yekis.local`,
      }),
    ).rejects.toBeInstanceOf(EmailAddressUnusableError);
  });
});

describe("Telegram registration is idempotent", () => {
  it("returns the winning session instead of a 500 on a double submit", async () => {
    const first = await registerTelegramUser(tg(TG.twice), "CLIENT");
    const second = await registerTelegramUser(tg(TG.twice), "CLIENT");
    expect(second.user.id).toBe(first.user.id);

    const count = await prisma.user.count({
      where: { telegramUserId: TG.twice },
    });
    expect(count).toBe(1);
  });
});

describe("the last-credential guard is in the service, not only the route", () => {
  it("refuses to unlink Telegram when it is the only way in", async () => {
    const created = await registerTelegramUser(tg(TG.unlink), "CLIENT");
    await expect(
      unlinkTelegramFromUser(created.user.id),
    ).rejects.toBeInstanceOf(TelegramAccountConflictError);
  });

  it("allows unlinking once a password exists", async () => {
    const created = await registerTelegramUser(tg(TG.initialPassword), "CLIENT");
    await setInitialPassword(created.user.id, "BrandNewPass!234");
    await expect(
      unlinkTelegramFromUser(created.user.id),
    ).resolves.toEqual({ unlinked: true });
  });
});
