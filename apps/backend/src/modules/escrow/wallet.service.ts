import { prisma } from "../../lib/prisma.js";

/**
 * Canonical wallet read used by the browser/Mini App wallet route and the
 * read-only agent tool. Keeping the query here means both surfaces compute
 * the same available balance and neither can drift from the other.
 */

export class WalletNotFoundError extends Error {
  constructor() {
    super("Wallet not found");
    this.name = "WalletNotFoundError";
  }
}

export interface WalletSummary {
  balanceMinor: number;
  pendingMinor: number;
  availableMinor: number;
}

export async function getWalletSummary(userId: string): Promise<WalletSummary> {
  const wallet = await prisma.wallet.findUnique({
    where: { userId },
    select: { balanceMinor: true },
  });
  if (!wallet) throw new WalletNotFoundError();

  const [pendingTopUps, pendingPayouts] = await Promise.all([
    prisma.walletTopUp.aggregate({
      where: {
        userId,
        status: { in: ["PENDING", "CHECKOUT_PENDING"] },
      },
      _sum: { amountMinor: true },
    }),
    prisma.payoutTransaction.aggregate({
      where: {
        userId,
        status: { in: ["PENDING", "PROCESSING"] },
      },
      _sum: { amountMinor: true },
    }),
  ]);

  const pendingMinor =
    (pendingTopUps._sum.amountMinor ?? 0) +
    (pendingPayouts._sum.amountMinor ?? 0);
  return {
    balanceMinor: wallet.balanceMinor,
    pendingMinor,
    availableMinor: Math.max(
      0,
      wallet.balanceMinor - (pendingPayouts._sum.amountMinor ?? 0),
    ),
  };
}
