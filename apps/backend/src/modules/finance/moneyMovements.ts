// === IMPORTS ===
import { prisma } from "../../lib/prisma.js";

/** The ledger reference types this module resolves movements for. */
type LedgerReferenceType =
  | "WALLET_TOPUP"
  | "ESCROW_FUND"
  | "MILESTONE_RELEASE"
  | "WITHDRAWAL_PAYOUT"
  | "DISPUTE_REFUND";

/**
 * One money movement, as both the receipt email and the wallet's receipt
 * endpoint need it.
 *
 * WHY A RESOLVER AND NOT A JOIN
 * The money events on the notification queue name their record in a different
 * metadata key each (`topUpId`, `milestoneId`, `payoutId`), and the member who
 * receives the notification is not always the member who paid — `escrow-funded`
 * goes to the freelancer while the client's own charge arrives as
 * `payment-debited`. A single resolver keyed on the subject therefore returns
 * every stamp a notification could be about, and each caller picks the ones its
 * addressee may see.
 */

export interface MoneyStamp {
  /** The record the movement is about, for the client to deep-link to. */
  subject: "Milestone" | "WalletTopUp" | "PayoutTransaction";
  subjectId: string;
  /** Ledger reference of the movement — the tail of the receipt number. */
  reference: string;
  /**
   * The id the wallet lists this movement under (`ledger-<entryId>` when a
   * journal posted, `topup-<id>` / `payout-<id>` otherwise). This is what the
   * receipt email links to, so the link opens the row the receipt describes.
   */
  walletMovementId?: string;
  amountMinor: number;
  feeMinor?: number;
  netMinor?: number;
  currency?: string;
  rail?: string | null;
  providerReference?: string | null;
  statusLabel: string;
  recordedAt: Date;
  contractId?: string | null;
  contractTitle?: string | null;
  milestoneTitle?: string | null;
  counterpartyName?: string | null;
  counterpartyRole?: "CLIENT" | "FREELANCER";
  /** A top-up whose uploaded payment evidence the owner may reopen. */
  receiptTopUpId?: string;
}

/**
 * Escrow funding posts its journal under `escrow-fund-<milestoneId>`, keyed
 * so a milestone can be funded exactly once. A gig order reuses that key with
 * a `-gig-` segment; both are milestones in the ledger's eyes.
 */
async function readEscrowFunding(reference: string) {
  return prisma.ledgerJournal.findUnique({
    where: { idempotencyKey: reference },
    include: { entries: true },
  });
}

/**
 * The escrowed thing behind a ledger `milestoneId`, whichever kind it is.
 *
 * Gig orders are not milestones in their own table; they post to the ledger
 * under the same reference space (`escrow-fund-gig-<orderId>`,
 * `escrow-release-gig-<orderId>`), so anything that resolves a money movement
 * has to look in both places or gig money would be invisible.
 */
type EscrowedSubject = {
  id: string;
  title: string | null;
  amountMinor: number;
  escrowState: string;
  updatedAt: Date;
  releasedAt: Date | null;
  contractId: string | null;
  contractTitle: string | null;
  clientId: string;
  freelancerId: string;
  client: NamedUser | null;
  freelancer: NamedUser | null;
  /** Ledger key segment: `""` for a contract milestone, `"gig-"` for a gig order. */
  keyPrefix: "" | "gig-";
};

type NamedUser = {
  id: string;
  displayName: string | null;
  firstName: string | null;
  email: string;
};

const USER_NAME_FIELDS = {
  id: true,
  displayName: true,
  firstName: true,
  email: true,
} as const;

async function readMilestoneOrGigOrder(
  id: string,
): Promise<EscrowedSubject | null> {
  const milestone = await prisma.milestone.findUnique({
    where: { id },
    include: {
      contract: {
        select: {
          id: true,
          clientId: true,
          freelancerId: true,
          job: { select: { title: true } },
          client: { select: USER_NAME_FIELDS },
          freelancer: { select: USER_NAME_FIELDS },
        },
      },
    },
  });
  if (milestone) {
    return {
      id: milestone.id,
      title: milestone.title,
      amountMinor: milestone.amountMinor,
      escrowState: milestone.escrowState,
      // A milestone row carries no `updatedAt`; its creation time is the only
      // timestamp that always exists, and the journal's `postedAt` normally
      // replaces it (`??` below).
      updatedAt: milestone.createdAt,
      releasedAt: milestone.releasedAt,
      contractId: milestone.contract.id,
      contractTitle: milestone.contract.job?.title ?? null,
      clientId: milestone.contract.clientId,
      freelancerId: milestone.contract.freelancerId,
      client: milestone.contract.client,
      freelancer: milestone.contract.freelancer,
      keyPrefix: "",
    };
  }

  const order = await prisma.gigOrder.findUnique({
    where: { id },
    include: {
      package: { select: { priceMinor: true } },
      gig: {
        select: {
          title: true,
          freelancerId: true,
          freelancer: { select: USER_NAME_FIELDS },
        },
      },
      client: { select: USER_NAME_FIELDS },
    },
  });
  if (!order) return null;
  return {
    id: order.id,
    title: order.gig.title,
    amountMinor: order.package.priceMinor,
    escrowState: order.escrowState,
    updatedAt: order.updatedAt,
    releasedAt: order.releasedAt,
    // A gig order has no contract, and the amount the client was actually
    // charged (total charge, fees included) is stored on the order itself.
    contractId: null,
    contractTitle: null,
    clientId: order.clientId,
    freelancerId: order.gig.freelancerId,
    client: order.client,
    freelancer: order.gig.freelancer,
    keyPrefix: "gig-",
  };
}

function displayName(user: {
  displayName: string | null;
  firstName: string | null;
  email: string;
} | null | undefined): string | null {
  if (!user) return null;
  return user.displayName || user.firstName || user.email;
}

/**
 * Every movement the notification or the receipt request names.
 *
 * `walletMovementId` is the id the wallet lists (a `ledger-<entryId>` for a
 * journal, `topup-<id>` / `payout-<id>` for an unjournaled row). The dedupe
 * below ensures a request that names a milestone and a request that names its
 * journal return the same stamp.
 */
export async function resolveMoneyStamps(params: {
  type?: string;
  metadata?: Record<string, unknown> | null;
  subject?: { kind: MoneyStamp["subject"]; id: string };
}): Promise<MoneyStamp[]> {
  const meta = params.metadata ?? {};
  const readString = (key: string) =>
    typeof meta[key] === "string" ? (meta[key] as string) : undefined;

  const stamps: MoneyStamp[] = [];
  const seen = new Set<string>();

  const pushIfNew = (key: string, stamp: MoneyStamp) => {
    if (seen.has(key)) return;
    seen.add(key);
    stamps.push(stamp);
  };

  const topUpId = readString("topUpId");
  const payoutId = readString("payoutId");
  const milestoneId = readString("milestoneId");
  const explicitType = params.type ?? "";

  // --- A wallet top-up ---
  if (topUpId) {
    const topUp = await prisma.walletTopUp.findUnique({ where: { id: topUpId } });
    if (topUp) {
      pushIfNew(`topup-${topUp.id}`, {
        subject: "WalletTopUp",
        subjectId: topUp.id,
        reference: topUp.id,
        // The wallet's own id for this movement. `getUserTransactionMovements`
        // lists a journaled top-up as `ledger-<entryId>` and an unjournaled one
        // as `topup-<id>`. A linked receipt that guessed wrong would open the
        // wallet with no row expanded, so the ledger id is used when the
        // journal exists.
        walletMovementId: await walletMovementIdFor("WALLET_TOPUP", topUp.id, `topup-${topUp.id}`),
        amountMinor: topUp.amountMinor,
        netMinor: topUp.amountMinor,
        currency: "ETB",
        rail: topUp.provider,
        providerReference: topUp.referenceNumber ?? topUp.providerTransactionId ?? null,
        statusLabel: topUp.status.replace(/_/g, " "),
        recordedAt: topUp.reviewedAt ?? topUp.createdAt,
        receiptTopUpId: topUp.receiptImagePath ? topUp.id : undefined,
      });
    }
  }

  // --- A payout ---
  if (payoutId) {
    const payout = await prisma.payoutTransaction.findUnique({ where: { id: payoutId } });
    if (payout) {
      pushIfNew(`payout-${payout.id}`, {
        subject: "PayoutTransaction",
        subjectId: payout.id,
        reference: payout.id,
        walletMovementId: await walletMovementIdFor(
          "WITHDRAWAL_PAYOUT",
          payout.id,
          `payout-${payout.id}`,
        ),
        amountMinor: payout.amountMinor,
        feeMinor: payout.feeMinor,
        netMinor: payout.netAmountMinor,
        currency: "ETB",
        rail: payout.provider,
        providerReference: payout.providerPayoutId ?? null,
        statusLabel: payout.status.replace(/_/g, " "),
        recordedAt: payout.settledAt ?? payout.createdAt,
      });
    }
  }

  // --- Milestone or gig-order escrow: funding, release and refund ---
  if (milestoneId) {
    const subject = await readMilestoneOrGigOrder(milestoneId);
    if (subject) {
      const key = subject.keyPrefix;
      const fundJournal = await readEscrowFunding(`escrow-fund-${key}${subject.id}`);
      const releaseJournal = await readEscrowFunding(`escrow-release-${key}${subject.id}`);
      // A dispute refund posts under its own key (`dispute-refund-<id>`, or
      // `dispute-refund-gig-<orderId>` for a gig order); when it exists, the
      // client's money came back instead of staying in escrow.
      const refundJournal = await readEscrowFunding(`dispute-refund-${subject.id}`);

      // What the client was actually charged: the ESCROW_FUND journal debits
      // gross + client-side fee, and the difference is the fee.
      const clientChargeMinor = fundJournal
        ? fundJournal.entries.reduce((sum, e) => sum + e.debitMinor, 0)
        : subject.amountMinor;
      // What the freelancer was actually credited, net of fees and withholding.
      const freelancerNetMinor = releaseJournal
        ? releaseJournal.entries.reduce((sum, e) => sum + e.creditMinor, 0)
        : subject.amountMinor;
      const refundedMinor = refundJournal
        ? refundJournal.entries.reduce((sum, e) => sum + e.creditMinor, 0)
        : 0;

      const isRelease =
        explicitType === "escrow-released" ||
        explicitType === "dispute-resolved" ||
        subject.escrowState === "RELEASED" ||
        subject.escrowState === "REFUNDED" ||
        subject.escrowState === "PARTIAL_REFUND";

      const clientStamp: MoneyStamp = {
        subject: "Milestone",
        subjectId: subject.id,
        // A refund is its own movement, with its own number, because the money
        // came back rather than staying with the platform.
        reference:
          refundedMinor > 0
            ? `dispute-refund-${subject.id}`
            : `escrow-fund-${key}${subject.id}`,
        walletMovementId: await walletMovementIdFor(
          refundedMinor > 0 ? "DISPUTE_REFUND" : "ESCROW_FUND",
          subject.id,
          refundedMinor > 0
            ? `ledger-refund-${subject.id}`
            : `ledger-fund-${subject.id}`,
        ),
        amountMinor: refundedMinor > 0 ? refundedMinor : subject.amountMinor,
        feeMinor: refundedMinor > 0 ? 0 : Math.max(0, clientChargeMinor - subject.amountMinor),
        netMinor: refundedMinor > 0 ? refundedMinor : clientChargeMinor,
        currency: "ETB",
        statusLabel: subject.escrowState.replace(/_/g, " "),
        recordedAt:
          refundJournal?.postedAt ?? fundJournal?.postedAt ?? subject.updatedAt,
        contractId: subject.contractId,
        contractTitle: subject.contractTitle,
        milestoneTitle: subject.title,
        counterpartyName: displayName(subject.freelancer),
        counterpartyRole: "FREELANCER",
      };

      const freelancerStamp: MoneyStamp = {
        subject: "Milestone",
        subjectId: subject.id,
        reference: `escrow-release-${key}${subject.id}`,
        walletMovementId: await walletMovementIdFor(
          "MILESTONE_RELEASE",
          subject.id,
          `ledger-release-${subject.id}`,
        ),
        // The freelancer's receipt shows the gross escrowed amount with the
        // fees itemised, rather than a net figure with no explanation.
        amountMinor: subject.amountMinor,
        feeMinor: Math.max(0, subject.amountMinor - freelancerNetMinor),
        netMinor: freelancerNetMinor,
        currency: "ETB",
        statusLabel: subject.escrowState.replace(/_/g, " "),
        recordedAt: releaseJournal?.postedAt ?? subject.releasedAt ?? subject.updatedAt,
        contractId: subject.contractId,
        contractTitle: subject.contractTitle,
        milestoneTitle: subject.title,
        counterpartyName: displayName(subject.client),
        counterpartyRole: "CLIENT",
      };

      if (isRelease) {
        if (explicitType === "escrow-released") {
          // Addressed to the freelancer whose wallet was credited.
          pushIfNew(`release-${subject.id}`, freelancerStamp);
        } else {
          // A dispute motion may touch both sides of one milestone.
          pushIfNew(`release-${subject.id}`, freelancerStamp);
          pushIfNew(`fund-${subject.id}`, clientStamp);
        }
      } else {
        // Funded: the client paid, the freelancer can start. `escrow-funded`
        // is addressed to the freelancer, `payment-debited` to the client, and
        // the email resolver keeps both — each addressee only sees their own.
        pushIfNew(`fund-${subject.id}`, clientStamp);
        pushIfNew(`release-view-${subject.id}`, freelancerStamp);
      }
    }
  }

  return stamps;
}

/**
 * The id under which the wallet lists a movement, so a receipt email can open
 * that exact row.
 *
 * `getUserTransactionMovements` builds these ids itself and they are not all
 * derived from the record: a journaled movement is `ledger-<entryId>`, where
 * the entry id exists only once the posting has happened. Sending the member
 * to the wallet with a rule-of-thumb id is worse than sending them to the
 * wallet, so the journal is looked up for real and the caller's `fallback` is
 * used only when there is no posting yet (a pending top-up, a failed payout).
 */
async function walletMovementIdFor(
  referenceType: LedgerReferenceType,
  referenceId: string,
  fallback: string,
): Promise<string> {
  const journal = await prisma.ledgerJournal.findFirst({
    where: { referenceType, referenceId },
    select: { entries: { select: { id: true, debitMinor: true }, take: 5 } },
  });
  // The wallet debits on an outgoing movement and credits on an incoming one,
  // so either side of the entry is a candidate; the contract's own party-scoped
  // check happens when the member opens the receipt.
  const entry = journal?.entries.find((e) => e.debitMinor > 0) ?? journal?.entries[0];
  return entry ? `ledger-${entry.id}` : fallback;
}

/**
 * The stamps one member may see for a request: the ones where their own wallet
 * is the account that moved.
 *
 * Ownership is checked on the row, not inferred from party membership: a
 * client and a freelancer are both "parties" to the same funded milestone, but
 * only the client's wallet was debited for the escrow lock and only the
 * freelancer's was credited for the release. Anyone else asking for that id
 * gets nothing, so a receipt endpoint cannot be used to read a counterparty's
 * amounts.
 */
export async function resolveMoneyStampsForUser(params: {
  userId: string;
  walletMovementId?: string;
}): Promise<MoneyStamp[]> {
  const requested = params.walletMovementId?.trim();
  if (!requested) return [];

  // `ledger-<entryId>` — the wallet's id for a journal posting.
  if (requested.startsWith("ledger-")) {
    const entryId = requested.slice("ledger-".length);
    const entry = await prisma.ledgerEntry.findUnique({
      where: { id: entryId },
      include: { journal: true, account: { select: { code: true } } },
    });
    if (!entry) return [];
    // The general-ledger entry that touched THIS member's wallet account.
    if (entry.account.code !== getUserAccountCode(params.userId)) return [];

    const journal = entry.journal;
    const metadata: Record<string, unknown> =
      journal.referenceType === "WITHDRAWAL_PAYOUT"
        ? { payoutId: journal.referenceId }
        : journal.referenceType === "WALLET_TOPUP"
          ? { topUpId: journal.referenceId }
          : journal.referenceType === "ESCROW_FUND" ||
              journal.referenceType === "MILESTONE_RELEASE" ||
              journal.referenceType === "DISPUTE_REFUND"
            ? { milestoneId: journal.referenceId }
            : {};
    const type =
      journal.referenceType === "WALLET_TOPUP"
        ? "topup-approved"
        : journal.referenceType === "ESCROW_FUND"
          ? "escrow-funded"
          : journal.referenceType === "MILESTONE_RELEASE"
            ? "escrow-released"
            : journal.referenceType === "DISPUTE_REFUND"
              ? "dispute-resolved"
              : "";

    // The stamp whose ledger reference is the journal this entry belongs to.
    // A funded milestone and a released one both resolve to the same row, so
    // picking by reference rather than by "the first stamp" keeps the receipt
    // describing the movement the member actually clicked.
    const stamps = await resolveMoneyStamps({ type, metadata });
    const own = stamps.filter((s) => s.reference === journal.idempotencyKey);
    const resolved = own.length > 0 ? own : stamps.slice(0, 1);
    // The id the wallet lists: this very ledger entry.
    return resolved.map((s) => ({ ...s, walletMovementId: requested }));
  }

  // `topup-<id>` — an unjournaled top-up (pending, rejected, awaiting review).
  if (requested.startsWith("topup-")) {
    const id = requested.slice("topup-".length);
    const topUp = await prisma.walletTopUp.findUnique({ where: { id } });
    if (!topUp || topUp.userId !== params.userId) return [];
    return resolveMoneyStamps({ type: "topup", metadata: { topUpId: id } });
  }

  // `payout-<id>` — an unjournaled payout (pending, processing, failed).
  if (requested.startsWith("payout-")) {
    const id = requested.slice("payout-".length);
    const payout = await prisma.payoutTransaction.findUnique({ where: { id } });
    if (!payout || payout.userId !== params.userId) return [];
    return resolveMoneyStamps({ type: "payout", metadata: { payoutId: id } });
  }

  return [];
}

/** Mirrors `ledger.service.getUserAccountCode` without importing the ledger. */
function getUserAccountCode(userId: string): string {
  return `2100-USER-${userId}`;
}
