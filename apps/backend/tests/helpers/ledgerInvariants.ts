/**
 * Cached-balance invariants shared by the tests that move money.
 *
 * The ledger keeps two caches that must always be derivable from posted
 * entries:
 *
 *  1. `LedgerAccount.balanceMinor` — written only by `postJournalEntry()`,
 *     which posts the journal and its entries in the same transaction.
 *  2. `Wallet.balanceMinor` — the member-visible balance, written by the money
 *     services; each write must be paired with a journal into that member's
 *     `2100-USER-<id>` account.
 *
 * A cache is safe only if it can be re-derived. These helpers recompute the
 * authoritative figure from `LedgerEntry` rows and report every account or
 * wallet where the cache disagrees, which is what a changed balance with no
 * entry looks like.
 */
import { prisma } from "../../src/lib/prisma.js";
import { getUserAccountCode } from "../../src/modules/finance/ledger.service.js";

export interface AccountDrift {
  code: string;
  type: string;
  cachedBalanceMinor: number;
  computedBalanceMinor: number;
}

export interface WalletDrift {
  userId: string;
  walletBalanceMinor: number;
  ledgerBalanceMinor: number;
}

/**
 * Accounts whose cached balance no longer equals the sum of their entries.
 * Pass `codes` to scope the check to the accounts a test touched.
 */
export async function findAccountDrift(codes?: string[]): Promise<AccountDrift[]> {
  const rows = await prisma.$queryRaw<AccountDrift[]>`
    SELECT
      t.code,
      t.type,
      t."cachedBalanceMinor",
      t."computedBalanceMinor"
    FROM (
      SELECT
        a.code,
        a.type::text AS type,
        a."balanceMinor" AS "cachedBalanceMinor",
        CASE
          WHEN a.type IN ('ASSET', 'EXPENSE')
            THEN COALESCE(SUM(e."debitMinor" - e."creditMinor"), 0)::int
          ELSE COALESCE(SUM(e."creditMinor" - e."debitMinor"), 0)::int
        END AS "computedBalanceMinor"
      FROM "LedgerAccount" a
      LEFT JOIN "LedgerEntry" e ON e."accountId" = a.id
      GROUP BY a.id, a.code, a.type, a."balanceMinor"
    ) t
    WHERE t."cachedBalanceMinor" <> t."computedBalanceMinor"
    ORDER BY t.code ASC
  `;
  if (!codes) return rows;
  const wanted = new Set(codes);
  return rows.filter((r) => wanted.has(r.code));
}

/**
 * Wallets whose cached balance no longer equals the balance of their
 * `2100-USER-<id>` ledger account. A credit to the wallet without a journal
 * shows up here as `ledgerBalanceMinor` lagging behind.
 */
export async function findWalletDrift(userIds?: string[]): Promise<WalletDrift[]> {
  const wallets = await prisma.wallet.findMany({
    where: userIds ? { userId: { in: userIds } } : {},
    select: {
      userId: true,
      balanceMinor: true,
      user: { select: { email: true } },
    },
  });
  if (wallets.length === 0) return [];

  const codes = wallets.map((w) => getUserAccountCode(w.userId));
  const accounts = await prisma.ledgerAccount.findMany({
    where: { code: { in: codes } },
    select: { code: true, type: true, entries: { select: { debitMinor: true, creditMinor: true } } },
  });
  const computed = new Map<string, number>();
  for (const account of accounts) {
    const net = account.entries.reduce((sum, e) => {
      const delta =
        account.type === "ASSET" || account.type === "EXPENSE"
          ? e.debitMinor - e.creditMinor
          : e.creditMinor - e.debitMinor;
      return sum + delta;
    }, 0);
    computed.set(account.code, net);
  }

  return wallets
    .map((w) => ({
      userId: w.userId,
      walletBalanceMinor: w.balanceMinor,
      ledgerBalanceMinor: computed.get(getUserAccountCode(w.userId)) ?? 0,
    }))
    .filter((row) => row.walletBalanceMinor !== row.ledgerBalanceMinor);
}

/**
 * Restores the cached balance of the given accounts to the sum of their
 * entries.
 *
 * Test fixtures deliberately delete journals (they own the rows and must not
 * leave data behind in a shared database). Deleting an entry without touching
 * its account's cache would leave the exact drift this module detects — and
 * would make the next invariant assertion fail for a reason that has nothing
 * to do with product code.
 */
export async function recomputeCachedBalances(codes: string[]): Promise<void> {
  if (codes.length === 0) return;
  await prisma.$executeRaw`
    UPDATE "LedgerAccount" a
    SET "balanceMinor" = COALESCE((
      SELECT CASE
        WHEN a.type IN ('ASSET', 'EXPENSE')
          THEN SUM(e."debitMinor" - e."creditMinor")
        ELSE SUM(e."creditMinor" - e."debitMinor")
      END
      FROM "LedgerEntry" e
      WHERE e."accountId" = a.id
    ), 0)
    WHERE a.code = ANY(${codes})
  `;
}
