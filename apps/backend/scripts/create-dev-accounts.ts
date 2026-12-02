/**
 * Create or repair the four local role accounts used to click through Yekis as
 * each kind of member:
 *
 *   freelancer@yekis.et   FREELANCER
 *   client@yekis.et       CLIENT
 *   admin@yekis.et        CLIENT + staffRole ADMIN (full staff console)
 *   both@yekis.et         BOTH
 *
 *   pnpm --filter backend dev:accounts
 *
 * Idempotent: every run resets the password of exactly these four rows to
 * `SEED_DEMO_PASSWORD`, re-verifies their KYC/wallet scaffolding, and bumps
 * `sessionVersion` so tokens minted with the previous password stop working.
 * Nothing else in the database is read or written, and existing wallets are
 * left untouched (a balance written outside the ledger would break
 * `ledger:check`).
 *
 * The password follows the same rules as `prisma/seed.ts`: required, 12+
 * characters, never printed, refused when NODE_ENV=production or staging.
 */
import "dotenv/config";
import { PrismaClient } from "@prisma/client";
import { hashPassword } from "../src/lib/password.js";
import { assertLocalDatabaseTarget } from "./_dbGuard.js";

const prisma = new PrismaClient();

type Role = "CLIENT" | "FREELANCER" | "BOTH";

interface DevAccount {
  email: string;
  phone: string;
  role: Role;
  staffRole?: "ADMIN";
  firstName: string;
  lastName: string;
  dateOfBirth: string;
  bio?: string;
}

// Phones are the numbers the earlier demo data already assigned to these
// addresses, so a create and an update converge on the same row shape.
const ACCOUNTS: readonly DevAccount[] = [
  {
    email: "freelancer@yekis.et",
    phone: "+251910011823",
    role: "FREELANCER",
    firstName: "Dawit",
    lastName: "Tesfaye",
    dateOfBirth: "1994-06-15",
    bio: "Full-stack developer building web apps for Ethiopian businesses.",
  },
  {
    email: "client@yekis.et",
    phone: "+251910011822",
    role: "CLIENT",
    firstName: "Hanna",
    lastName: "Bekele",
    dateOfBirth: "1990-02-20",
  },
  {
    email: "admin@yekis.et",
    phone: "+251910011818",
    role: "CLIENT",
    staffRole: "ADMIN",
    firstName: "Admin",
    lastName: "Yekis",
    dateOfBirth: "1990-01-01",
  },
  {
    email: "both@yekis.et",
    phone: "+251910011899",
    role: "BOTH",
    firstName: "Both",
    lastName: "Roles",
    dateOfBirth: "1992-09-09",
    bio: "Works both sides of the marketplace: hires freelancers and sells services.",
  },
];

function resolvePassword(): string {
  const value = process.env.SEED_DEMO_PASSWORD?.trim();
  if (!value || value.length < 12) {
    throw new Error(
      "SEED_DEMO_PASSWORD is required (12+ characters) to provision the local role accounts. " +
        "Set it in apps/backend/.env or the process environment.",
    );
  }
  return value;
}

async function main(): Promise<void> {
  assertLocalDatabaseTarget({
    forbidProduction: true,
    forbidStaging: true,
    scriptName: "dev:accounts",
  });

  const passwordHash = await hashPassword(resolvePassword());
  const now = new Date();

  for (const account of ACCOUNTS) {
    // The `update` branch is the point of the script: a row left behind by an
    // earlier seed or a forgotten password must be repaired, not skipped.
    await prisma.user.upsert({
      where: { email: account.email },
      update: {
        role: account.role,
        staffRole: account.staffRole ?? null,
        passwordHash,
        passwordSetAt: now,
        emailVerified: true,
        emailVerifiedAt: now,
        isSuspended: false,
        isGuestContact: false,
        cachedKycTier: "TIER_1",
        cachedKycStatus: "VERIFIED",
        sessionVersion: { increment: 1 },
        kyc: {
          upsert: {
            create: { tier: "TIER_1", status: "VERIFIED" },
            update: { tier: "TIER_1", status: "VERIFIED" },
          },
        },
        wallet: { upsert: { create: { balanceMinor: 0 }, update: {} } },
      },
      create: {
        email: account.email,
        phone: account.phone,
        role: account.role,
        staffRole: account.staffRole ?? null,
        passwordHash,
        passwordSetAt: now,
        emailVerified: true,
        emailVerifiedAt: now,
        firstName: account.firstName,
        lastName: account.lastName,
        dateOfBirth: new Date(account.dateOfBirth),
        bio: account.bio ?? null,
        isAvailableForWork: true,
        cachedKycTier: "TIER_1",
        cachedKycStatus: "VERIFIED",
        kyc: { create: { tier: "TIER_1", status: "VERIFIED" } },
        wallet: { create: { balanceMinor: 0 } },
      },
    });
  }

  console.log("✅ Local role accounts ready (password: the SEED_DEMO_PASSWORD value, never printed):");
  for (const account of ACCOUNTS) {
    const staff = account.staffRole ? ` + staff ${account.staffRole}` : "";
    console.log(`   ${account.email.padEnd(22)} ${account.role}${staff}`);
  }
}

main()
  .catch((error) => {
    console.error("❌ dev:accounts failed:", error instanceof Error ? error.message : error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
