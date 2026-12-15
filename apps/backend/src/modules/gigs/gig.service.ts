// === IMPORTS ===
import type {
  CreateGigInput,
  CreateGigOrderInput,
  CreateGigReviewInput,
  GigSearchQuery,
  UpdateGigInput,
} from "../../schemas";
import { prisma } from "../../lib/prisma.js";
import { recordAuditEvent } from "../../lib/audit.js";
import { calculateFees, type FeeBreakdown } from "../escrow/fees.js";
import {
  recordEscrowFundingLedger,
  recordMilestoneReleaseLedger,
  resolveClientFeeAtRelease,
} from "../finance/ledger.service.js";
import { env } from "../../config/env.js";
import { notificationQueue, gigAutoReleaseQueue } from "../../queue/queues.js";
import { createHash } from "node:crypto";
import { Prisma } from "@prisma/client";
import {
  isSearchConfigured,
  indexGig,
  searchText,
} from "../search/searchIndex.service.js";

// === ERRORS ===
export class GigForbiddenError extends Error {}
export class GigNotFoundError extends Error {}
export class GigPackageNotFoundError extends Error {}
export class GigOrderNotFoundError extends Error {}
export class GigInvalidStateError extends Error {}
export class GigNotPartyError extends Error {}
export class GigInsufficientBalanceError extends Error {}

// === HELPERS ===
/** The auto-release deadline: AUTO_RELEASE_WINDOW_DAYS calendar days from
 * `from` (Service Agreement Clause 2.2(b) - "seven calendar days"). Takes the
 * base instant as an argument so the delivery submission can be anchored to
 * ONE clock read - see submitGigDelivery. */
function autoReleaseDate(from: Date = new Date()): Date {
  const d = new Date(from);
  d.setDate(d.getDate() + env.AUTO_RELEASE_WINDOW_DAYS);
  return d;
}

/** Upsert platform revenue + create an append-only fee credit for a gig order
 * release inside the caller's transaction, so POA, PlatformFeeCredit, and the
 * GL release journal always commit or roll back atomically. */
export async function recordGigPlatformEarnings(
  tx: Prisma.TransactionClient,
  fees: FeeBreakdown,
  gigOrderId: string,
) {
  const totalFeeMinor =
    fees.platformFeeFromFreelancerMinor + fees.platformFeeFromClientMinor;
  await tx.platformOperatingAccount.upsert({
    where: { id: "singleton" },
    create: {
      id: "singleton",
      accumulatedFeeMinor: totalFeeMinor,
      accumulatedWithholdingMinor: fees.withholdingTaxMinor,
    },
    update: {
      accumulatedFeeMinor: { increment: totalFeeMinor },
      accumulatedWithholdingMinor: { increment: fees.withholdingTaxMinor },
    },
  });
  await tx.platformFeeCredit.create({
    data: {
      gigOrderId,
      feeFromFreelancerMinor: fees.platformFeeFromFreelancerMinor,
      feeFromClientMinor: fees.platformFeeFromClientMinor,
      withholdingMinor: fees.withholdingTaxMinor,
    },
  });
}

// === GIG CRUD ===
export async function createGig(params: {
  freelancerId: string;
  freelancerRole: string;
  input: CreateGigInput;
}) {
  if (params.freelancerRole !== "FREELANCER" && params.freelancerRole !== "BOTH") {
    throw new GigForbiddenError("Only freelancer accounts can publish gigs.");
  }

  const gig = await prisma.gig.create({
    data: {
      freelancerId: params.freelancerId,
      title: params.input.title,
      category: params.input.category,
      description: params.input.description,
      tags: params.input.tags,
      requirements: params.input.requirements,
      faqJson: params.input.faqJson ?? Prisma.JsonNull,
      thumbnailUrl: params.input.thumbnailUrl ?? null,
      mediaUrls: params.input.mediaUrls ?? [],
      autoAcceptOrders: params.input.autoAcceptOrders,
      maxRevisions: params.input.maxRevisions,
      packages: {
        create: params.input.packages.map((p) => ({
          tier: p.tier,
          title: p.title,
          description: p.description,
          deliveryDays: p.deliveryDays,
          revisionsIncluded: p.revisionsIncluded,
          priceMinor: p.priceMinor,
          addOns: p.addOns ?? Prisma.JsonNull,
        })),
      },
    },
    include: { packages: true },
  });

  await recordAuditEvent({
    userId: params.freelancerId,
    eventType: "GIG_CREATED",
    entityType: "Gig",
    entityId: gig.id,
    metadata: { category: gig.category, status: gig.status },
  });

  // Search index upsert â€” no-op unless OPENSEARCH_URL is configured.
  await indexGig(gig);

  return gig;
}

export async function searchGigs(query: GigSearchQuery) {
  // OpenSearch path: typo-tolerant scored search when configured & reachable.
  // Falls through to Postgres whenever OpenSearch is absent or errors, so
  // search never hard-fails.
  if (isSearchConfigured() && query.q) {
    const hits = await searchText("gigs", query.q, 100);
    if (hits) {
      const ids = hits.map((h) => h.id);
      const byId = new Map(hits.map((h) => [h.id, h.score]));
      const rows = await prisma.gig.findMany({
        where: {
          id: { in: ids },
          // Hard-coded, never caller-supplied: search is unauthenticated, so a
          // request-controlled status filter would expose unpublished gigs.
          status: "ACTIVE",
          ...(query.category ? { category: query.category } : {}),
        },
        include: {
          packages: { orderBy: { priceMinor: "asc" } },
          freelancer: {
            select: { id: true, displayName: true, avatarUrl: true },
          },
        },
      });
      // Preserve OpenSearch relevance order, then slice the page.
      const sorted = rows
        .sort((a, b) => (byId.get(b.id) ?? 0) - (byId.get(a.id) ?? 0))
        .slice((query.page - 1) * query.pageSize, query.page * query.pageSize);
      const total = rows.length;
      return { items: sorted, total, page: query.page, pageSize: query.pageSize };
    }
  }

  const where = {
    // Hard-coded, never caller-supplied â€” see the note in the OpenSearch branch
    // above. GigSearchQuery has no `status` field for the same reason.
    status: "ACTIVE" as const,
    ...(query.category ? { category: query.category } : {}),
    ...(query.q
      ? {
          OR: [
            { title: { contains: query.q, mode: "insensitive" as const } },
            { description: { contains: query.q, mode: "insensitive" as const } },
          ],
        }
      : {}),
  };

  const [items, total] = await prisma.$transaction([
    prisma.gig.findMany({
      where,
      orderBy: [{ ratingAverage: "desc" }, { createdAt: "desc" }],
      skip: (query.page - 1) * query.pageSize,
      take: query.pageSize,
      include: {
        packages: { orderBy: { priceMinor: "asc" } },
        freelancer: {
          select: { id: true, displayName: true, avatarUrl: true },
        },
      },
    }),
    prisma.gig.count({ where }),
  ]);

  return { items, total, page: query.page, pageSize: query.pageSize };
}

/**
 * Staff moderation decision on a gig listing â€” the only path to ACTIVE.
 *
 * Split from the owner-driven setGigStatus so the audit trail records who
 * published or rejected the gig. Deliberately available now, before the ops
 * console moderation page (plan Phase 3): owners cannot self-publish, so
 * without this endpoint every gig would sit in DRAFT forever.
 */
export async function moderateGigStatus(params: {
  staffUserId: string;
  gigId: string;
  status: "ACTIVE" | "REJECTED" | "PAUSED" | "ARCHIVED";
  reason?: string;
}) {
  const gig = await prisma.gig.findUnique({ where: { id: params.gigId } });
  if (!gig) throw new GigNotFoundError();

  const updated = await prisma.gig.update({
    where: { id: params.gigId },
    data: {
      status: params.status,
      // The seller sees the decision on their own gig card: the reason when
      // a gig was not approved, and the moment the decision was made.
      moderationNote:
        params.status === "REJECTED" ? (params.reason ?? null) : null,
      moderatedAt: new Date(),
    },
  });

  await recordAuditEvent({
    userId: params.staffUserId,
    eventType: "GIG_STATUS_CHANGED",
    entityType: "Gig",
    entityId: params.gigId,
    metadata: {
      status: params.status,
      previousStatus: gig.status,
      decidedByStaffId: params.staffUserId,
      reason: params.reason,
    },
  });

  // The seller was told, when they published, that they would be notified
  // once a decision was made. Without this notification the promise was
  // never kept: a gig could be approved days later and the seller had no
  // way of knowing why their listing had not appeared in the marketplace.
  if (params.status === "ACTIVE") {
    await notificationQueue.add("gig-approved", {
      userId: gig.freelancerId,
      type: "gig-approved",
      message: `Your gig "${gig.title}" is live in the marketplace.`,
      metadata: { gigId: gig.id },
    });
  } else if (params.status === "REJECTED") {
    await notificationQueue.add("gig-rejected", {
      userId: gig.freelancerId,
      type: "gig-rejected",
      message: `Your gig "${gig.title}" was not approved: ${params.reason ?? "please review the listing details."} You can edit it and publish it again.`,
      metadata: { gigId: gig.id, reason: params.reason ?? null },
    });
  }

  // Keep the search index aligned with the visibility state, so an approved gig
  // is discoverable immediately (indexGig is also called on create).
  await indexGig(updated);

  return updated;
}

/**
 * Owner-driven status changes.
 *
 * ACTIVE and REJECTED are deliberately NOT owner-settable: publication is a
 * staff moderation decision (GIG_MODEL_PLAN.md Â§8 decision 3), and letting a
 * seller self-approve or self-reject defeats it. `status` is narrowed by the
 * route's allow-list, and this guard re-checks so a future caller cannot widen
 * it by passing a cast value straight to the service.
 */
const OWNER_SETTABLE_STATUS = ["PAUSED", "ARCHIVED"] as const;

/**
 * A gig is public only once ACTIVE. DRAFT / REJECTED / ARCHIVED listings stay
 * visible to their owner (so they can edit or resubmit) and to staff, and are
 * reported as not-found to everyone else â€” 404 rather than 403, because
 * confirming that a draft id exists is itself a disclosure.
 */
export async function getGigById(gigId: string, viewer?: { userId?: string | null; staffRole?: string | null }) {
  const gig = await prisma.gig.findUnique({
    where: { id: gigId },
    include: {
      packages: { orderBy: { priceMinor: "asc" } },
      freelancer: {
        select: {
          id: true,
          displayName: true,
          avatarUrl: true,
          bio: true,
          profileCompleteness: true,
        },
      },
    },
  });
  if (!gig) throw new GigNotFoundError();

  if (gig.status !== "ACTIVE") {
    const isOwner = !!viewer?.userId && viewer.userId === gig.freelancerId;
    if (!isOwner && !viewer?.staffRole) throw new GigNotFoundError();
  }

  return gig;
}

export async function updateGig(params: {
  ownerId: string;
  gigId: string;
  input: UpdateGigInput;
}) {
  const gig = await prisma.gig.findUnique({ where: { id: params.gigId } });
  if (!gig) throw new GigNotFoundError();
  if (gig.freelancerId !== params.ownerId)
    throw new GigForbiddenError("Not your gig.");

  // A gig that was not approved goes back into the review queue when the
  // seller edits it. Without this the seller could fix the reason for the
  // rejection and still be unable to publish the listing again.
  const isResubmission = gig.status === "REJECTED";

  const updated = await prisma.gig.update({
    where: { id: params.gigId },
    data: {
      title: params.input.title,
      category: params.input.category,
      description: params.input.description,
      tags: params.input.tags,
      requirements: params.input.requirements,
      faqJson: params.input.faqJson,
      thumbnailUrl: params.input.thumbnailUrl,
      mediaUrls: params.input.mediaUrls,
      autoAcceptOrders: params.input.autoAcceptOrders,
      maxRevisions: params.input.maxRevisions,
      ...(isResubmission
        ? { status: "DRAFT" as const, moderationNote: null, moderatedAt: null }
        : {}),
    },
  });

  await recordAuditEvent({
    userId: params.ownerId,
    eventType: "GIG_UPDATED",
    entityType: "Gig",
    entityId: params.gigId,
    metadata: isResubmission ? { resubmitted: true } : undefined,
  });

  // Keep the search index aligned with the visibility state.
  await indexGig(updated);
  return updated;
}

export async function setGigStatus(params: {
  ownerId: string;
  gigId: string;
  status: "ACTIVE" | "PAUSED" | "ARCHIVED" | "REJECTED";
}) {
  const gig = await prisma.gig.findUnique({ where: { id: params.gigId } });
  if (!gig) throw new GigNotFoundError();
  if (gig.freelancerId !== params.ownerId)
    throw new GigForbiddenError("Not your gig.");

  if (!(OWNER_SETTABLE_STATUS as readonly string[]).includes(params.status)) {
    throw new GigForbiddenError(
      "Only PAUSED and ARCHIVED can be set by the gig owner. Publishing and rejection are staff decisions.",
    );
  }

  const updated = await prisma.gig.update({
    where: { id: params.gigId },
    data: { status: params.status },
  });

  await recordAuditEvent({
    userId: params.ownerId,
    eventType: "GIG_STATUS_CHANGED",
    entityType: "Gig",
    entityId: params.gigId,
    metadata: { status: params.status },
  });

  // Keep the search index current with the visibility state.
  await indexGig(updated);

  return updated;
}

export async function listMyGigs(ownerId: string) {
  return prisma.gig.findMany({
    where: { freelancerId: ownerId },
    include: {
      packages: true,
      _count: { select: { orders: true } },
    },
    orderBy: { createdAt: "desc" },
  });
}

// === GIG ORDERS ===
/**
 * The itemised total for one package, before anything is created.
 *
 * The confirmation dialog has to show what the member will actually be charged
 * before they agree to it, and the client fee is not a flat rate: it depends on
 * the platform rate and on whether the seller has a TIN. Computing it here
 * means the number in the dialog is the number `fundGigOrderFromWallet` will
 * charge, instead of a guess that the receipt later contradicts.
 */
export async function quoteGigPackage(
  packageId: string,
  /**
   * Who is asking. A quote for a gig that is no longer active is only shown to
   * its owner and staff, the same rule `getGigById` applies: the dialog must
   * not become a way to read the price of a paused or rejected listing.
   */
  viewer?: { userId: string | null; staffRole?: string | null },
) {
  const packageItem = await prisma.gigPackage.findUnique({
    where: { id: packageId },
    include: {
      gig: {
        select: {
          id: true,
          title: true,
          status: true,
          freelancerId: true,
          freelancer: { select: { id: true, displayName: true } },
        },
      },
    },
  });
  if (!packageItem) throw new GigPackageNotFoundError();

  const visible =
    packageItem.gig.status === "ACTIVE" ||
    viewer?.userId === packageItem.gig.freelancerId ||
    !!viewer?.staffRole;
  if (viewer && !visible) throw new GigNotFoundError("This gig is not available.");

  const freelancerKyc = await prisma.kycRecord.findUnique({
    where: { userId: packageItem.gig.freelancerId },
    select: { tin: true },
  });
  const fees = calculateFees({
    milestoneAmountMinor: packageItem.priceMinor,
    freelancerHasTin: !!freelancerKyc?.tin,
  });

  return {
    packageId: packageItem.id,
    gigId: packageItem.gigId,
    gigTitle: packageItem.gig.title,
    freelancer: packageItem.gig.freelancer,
    acceptingOrders: packageItem.gig.status === "ACTIVE",
    tier: packageItem.tier,
    title: packageItem.title,
    deliveryDays: packageItem.deliveryDays,
    revisionsIncluded: packageItem.revisionsIncluded,
    currency: "ETB" as const,
    grossMinor: fees.grossAmountMinor,
    clientFeeMinor: fees.platformFeeFromClientMinor,
    totalChargeMinor: fees.clientTotalChargeMinor,
    freelancerNetMinor: fees.freelancerNetMinor,
    withholdingTaxMinor: fees.withholdingTaxMinor,
  };
}

export async function createGigOrder(params: {
  clientId: string;
  input: CreateGigOrderInput;
}) {
  const packageItem = await prisma.gigPackage.findUnique({
    where: { id: params.input.packageId },
    include: { gig: true },
  });
  if (!packageItem) throw new GigPackageNotFoundError();
  if (packageItem.gig.status !== "ACTIVE")
    throw new GigInvalidStateError("This gig is not currently accepting orders.");
  if (packageItem.gig.freelancerId === params.clientId)
    throw new GigForbiddenError("You cannot order your own gig.");

  const order = await prisma.gigOrder.create({
    data: {
      gigId: packageItem.gigId,
      packageId: packageItem.id,
      clientId: params.clientId,
      requirementsAnswer: params.input.requirementsAnswer ?? Prisma.JsonNull,
      totalChargeMinor: packageItem.priceMinor, // gross; client fee added at funding
      status: "PENDING_PAYMENT",
    },
  });

  await recordAuditEvent({
    userId: params.clientId,
    eventType: "GIG_ORDER_CREATED",
    entityType: "GigOrder",
    entityId: order.id,
    metadata: { gigId: packageItem.gigId, packageId: packageItem.id },
  });

  return order;
}

export async function fundGigOrderFromWallet(params: {
  clientId: string;
  orderId: string;
}) {
  const order = await prisma.gigOrder.findUnique({
    where: { id: params.orderId },
    include: { package: true, gig: true },
  });
  if (!order) throw new GigOrderNotFoundError();
  if (order.clientId !== params.clientId) throw new GigNotPartyError();

  if (order.escrowState !== "PAYMENT_PENDING" || order.status !== "PENDING_PAYMENT") {
    throw new GigInvalidStateError(
      `Cannot fund an order in state ${order.status}/${order.escrowState}.`,
    );
  }

  const freelancerKyc = await prisma.kycRecord.findUnique({
    where: { userId: order.gig.freelancerId },
  });
  const fees = calculateFees({
    milestoneAmountMinor: order.package.priceMinor,
    freelancerHasTin: !!freelancerKyc?.tin,
  });

  const wallet = await prisma.wallet.findUnique({
    where: { userId: params.clientId },
  });
  if (!wallet || wallet.balanceMinor < fees.clientTotalChargeMinor) {
    throw new GigInsufficientBalanceError(
      `Insufficient wallet balance. Required: ${fees.clientTotalChargeMinor}, available: ${wallet?.balanceMinor ?? 0}.`,
    );
  }

  await prisma.$transaction(async (tx) => {
    /**
     * Same race as escrow funding, and the same fix: the balance read above is
     * outside the transaction, so it cannot decide anything. The debit carries
     * its own `gte` guard so the database is the arbiter and exactly one of two
     * concurrent fundings can win. The order is claimed in the same
     * transaction, so a loser cannot mark an already-funded order as held.
     */
    const debited = await tx.wallet.updateMany({
      where: {
        userId: params.clientId,
        balanceMinor: { gte: fees.clientTotalChargeMinor },
      },
      data: { balanceMinor: { decrement: fees.clientTotalChargeMinor } },
    });
    if (debited.count !== 1) {
      throw new GigInsufficientBalanceError(
        `Insufficient wallet balance. Required: ${fees.clientTotalChargeMinor}.`,
      );
    }

    // The order goes into escrow, it is not paid out. The freelancer is
    // credited by acceptGigOrder (client acceptance) or by the gig
    // auto-release worker, after the delivery has been submitted for review.
    // The wallet is only where the money came from.
    const held = await tx.gigOrder.updateMany({
      where: {
        id: order.id,
        escrowState: "PAYMENT_PENDING",
        status: "PENDING_PAYMENT",
      },
      data: {
        totalChargeMinor: fees.clientTotalChargeMinor,
        escrowState: "ESCROW_HELD",
        status: "ESCROW_HELD",
      },
    });
    if (held.count !== 1) {
      throw new GigInvalidStateError("This gig order is no longer awaiting payment.");
    }

    await recordEscrowFundingLedger(tx, {
      clientId: params.clientId,
      milestoneId: order.id,
      idempotencyKey: `escrow-fund-gig-${order.id}`,
      description: `Gig order escrow funding from wallet`,
      totalChargedMinor: fees.clientTotalChargeMinor,
      milestoneGrossMinor: order.package.priceMinor,
      platformFeeFromClientMinor: fees.platformFeeFromClientMinor,
    });
  });

  await recordAuditEvent({
    userId: params.clientId,
    eventType: "GIG_ORDER_FUNDED",
    entityType: "GigOrder",
    entityId: order.id,
    metadata: { chargedMinor: fees.clientTotalChargeMinor },
  });

  await notificationQueue.add("gig-order-funded", {
    userId: order.gig.freelancerId,
    gigOrderId: order.id,
    message: "A gig order has been funded â€” you can begin work.",
  });

  return prisma.gigOrder.findUniqueOrThrow({ where: { id: order.id } });
}

export async function submitGigDelivery(params: {
  freelancerId: string;
  orderId: string;
  deliverableUrl?: string;
}) {
  const order = await prisma.gigOrder.findUnique({
    where: { id: params.orderId },
    include: { gig: true },
  });
  if (!order) throw new GigOrderNotFoundError();
  if (order.gig.freelancerId !== params.freelancerId)
    throw new GigNotPartyError();

  if (order.escrowState !== "ESCROW_HELD" && order.escrowState !== "WORK_IN_PROGRESS") {
    throw new GigInvalidStateError(`Cannot deliver in state ${order.escrowState}.`);
  }

  // ONE clock read for the whole submission, so the recorded deadline and
  // the queued job are anchored to the same instant. The milestone path does
  // the same - see escrow.service.ts submitMilestone.
  const now = new Date();
  const releaseAt = autoReleaseDate(now);

  const updated = await prisma.gigOrder.update({
    where: { id: order.id },
    data: {
      escrowState: "SUBMITTED_FOR_REVIEW",
      status: "SUBMITTED_FOR_REVIEW",
      submittedAt: now,
      autoReleaseAt: releaseAt,
      deliverableUrl: params.deliverableUrl ?? order.deliverableUrl,
      revisionStatus: "SUBMITTED",
    },
  });

  await gigAutoReleaseQueue.add(
    "release",
    { gigOrderId: order.id },
    {
      jobId: `release-${order.id}`,
      delay: releaseAt.getTime() - now.getTime(),
    },
  );

  await recordAuditEvent({
    userId: params.freelancerId,
    eventType: "GIG_DELIVERY_SUBMITTED",
    entityType: "GigOrder",
    entityId: order.id,
    metadata: { autoReleaseAt: releaseAt },
  });

  await notificationQueue.add("gig-delivery-submitted", {
    userId: order.clientId,
    gigOrderId: order.id,
    message: "Your gig delivery is ready for review.",
  });

  return updated;
}

export async function requestGigRevision(params: {
  clientId: string;
  orderId: string;
  note: string;
}) {
  const order = await prisma.gigOrder.findUnique({
    where: { id: params.orderId },
    include: { gig: true },
  });
  if (!order) throw new GigOrderNotFoundError();
  if (order.clientId !== params.clientId) throw new GigNotPartyError();
  if (order.escrowState !== "SUBMITTED_FOR_REVIEW")
    throw new GigInvalidStateError(`Cannot request revision in state ${order.escrowState}.`);

  if (order.revisionsUsed >= order.gig.maxRevisions) {
    throw new GigInvalidStateError("Revision limit reached.");
  }

  // Return the order to in-progress so the freelancer can resubmit.
  //
  // Conditional on the order still being SUBMITTED_FOR_REVIEW. The previous
  // unconditional update could rewrite a just-RELEASED order back to
  // WORK_IN_PROGRESS and let it be accepted (and paid) a second time.
  const claim = await prisma.gigOrder.updateMany({
    where: {
      id: order.id,
      escrowState: "SUBMITTED_FOR_REVIEW",
      revisionsUsed: { lt: order.gig.maxRevisions },
    },
    data: {
      escrowState: "WORK_IN_PROGRESS",
      status: "WORK_IN_PROGRESS",
      revisionStatus: "REQUESTED",
      revisionRequestNote: params.note,
      revisionsUsed: { increment: 1 },
      autoReleaseAt: null,
    },
  });
  if (claim.count === 0) {
    throw new GigInvalidStateError(
      "The order can no longer be revised: it was accepted, released or refunded.",
    );
  }
  const updated = await prisma.gigOrder.findUniqueOrThrow({
    where: { id: order.id },
  });

  await gigAutoReleaseQueue.remove(`release-${order.id}`);

  await recordAuditEvent({
    userId: params.clientId,
    eventType: "GIG_REVISION_REQUESTED",
    entityType: "GigOrder",
    entityId: order.id,
  });

  await notificationQueue.add("gig-revision-requested", {
    userId: order.gig.freelancerId,
    gigOrderId: order.id,
    message: "The client requested a revision.",
  });

  return updated;
}

/** Explicit client acceptance â€” releases funds minus fees/withholding. */
export async function acceptGigOrder(params: {
  clientId: string;
  orderId: string;
}) {
  const order = await prisma.gigOrder.findUnique({
    where: { id: params.orderId },
    include: { gig: true, package: true },
  });
  if (!order) throw new GigOrderNotFoundError();
  if (order.clientId !== params.clientId) throw new GigNotPartyError();
  if (order.escrowState !== "SUBMITTED_FOR_REVIEW")
    throw new GigInvalidStateError(`Cannot accept an order in state ${order.escrowState}.`);

  const freelancerKyc = await prisma.kycRecord.findUnique({
    where: { userId: order.gig.freelancerId },
  });
  const fees = calculateFees({
    milestoneAmountMinor: order.package.priceMinor,
    freelancerHasTin: !!freelancerKyc?.tin,
  });

  const claimed = await prisma.$transaction(async (tx) => {
    const claim = await tx.gigOrder.updateMany({
      where: { id: order.id, escrowState: "SUBMITTED_FOR_REVIEW" },
      data: { escrowState: "RELEASED", status: "COMPLETED", releasedAt: new Date() },
    });
    if (claim.count !== 1) return false;

    await tx.wallet.update({
      where: { userId: order.gig.freelancerId },
      data: { balanceMinor: { increment: fees.freelancerNetMinor } },
    });
    await tx.user.update({
      where: { id: order.gig.freelancerId },
      data: { totalEarnedNetMinor: { increment: fees.freelancerNetMinor } },
    });

    const effectiveClientFeeMinor = await resolveClientFeeAtRelease(
      tx,
      order.id,
      fees.platformFeeFromClientMinor,
      "acceptGigOrder",
    );
    await recordGigPlatformEarnings(
      tx,
      { ...fees, platformFeeFromClientMinor: effectiveClientFeeMinor },
      order.id,
    );
    await recordMilestoneReleaseLedger(tx, {
      freelancerId: order.gig.freelancerId,
      milestoneId: order.id,
      idempotencyKey: `escrow-release-gig-${order.id}`,
      description: `Gig order release to freelancer wallet`,
      milestoneGrossMinor: order.package.priceMinor,
      freelancerNetMinor: fees.freelancerNetMinor,
      platformFeeFromFreelancerMinor: fees.platformFeeFromFreelancerMinor,
      paymentProviderFeeMinor: fees.paymentProviderFeeMinor,
      withholdingTaxMinor: fees.withholdingTaxMinor,
    });
    return true;
  });

  if (claimed) {
    await gigAutoReleaseQueue.remove(`release-${order.id}`);

    await recordAuditEvent({
      userId: params.clientId,
      eventType: "GIG_ORDER_ACCEPTED",
      entityType: "GigOrder",
      entityId: order.id,
    });

    await notificationQueue.add("gig-order-completed", {
      userId: order.gig.freelancerId,
      gigOrderId: order.id,
      message: "A gig order was accepted and funds were released.",
    });
  }

  return prisma.gigOrder.findUniqueOrThrow({ where: { id: order.id } });
}

// === GIG REVIEWS ===
export async function createGigReview(params: {
  authorId: string;
  orderId: string;
  input: CreateGigReviewInput;
}) {
  const order = await prisma.gigOrder.findUnique({
    where: { id: params.orderId },
    include: { gig: true },
  });
  if (!order) throw new GigOrderNotFoundError();
  if (order.clientId !== params.authorId) throw new GigNotPartyError();
  if (order.status !== "COMPLETED")
    throw new GigInvalidStateError("Only completed orders can be reviewed.");

  const existing = await prisma.gigReview.findUnique({
    where: { orderId: order.id },
  });
  if (existing) throw new GigInvalidStateError("This order was already reviewed.");

  const review = await prisma.gigReview.create({
    data: {
      orderId: order.id,
      authorId: params.authorId,
      targetUserId: order.gig.freelancerId,
      rating: params.input.rating,
      categoryRatings: params.input.categoryRatings,
      comment: params.input.comment ?? null,
      /**
       * Published immediately, unlike a contract review. A gig review has no
       * counterparty review to be blinded against -- the client is the only
       * author -- and nothing reveals gig reviews later, so `isBlind: true`
       * would have concealed it forever while the cached average counted it.
       */
      isBlind: false,
    },
  });

  await recordAuditEvent({
    userId: params.authorId,
    eventType: "GIG_REVIEWED",
    entityType: "GigOrder",
    entityId: order.id,
  });

  // The marketplace card reads the cached columns, so they have to move with
  // the review. Without this the gig shows the same score forever.
  await recalculateGigRating(order.gigId);

  return review;
}

/**
 * Recalculates the gig's cached rating from its reviews.
 *
 * `createGigReview` used to write the review and stop there, so `Gig.ratingAverage`
 * and `Gig.ratingCount` stayed 0 forever and every marketplace card fell back to
 * a fabricated score. The gig card is what a buyer uses to choose, so the number
 * on it has to come from the reviews that exist. Mean of the whole-rating column,
 * rounded to two decimals so the stored value is the value displayed.
 */
export async function recalculateGigRating(gigId: string): Promise<void> {
  const aggregate = await prisma.gigReview.aggregate({
    where: { order: { gigId } },
    _avg: { rating: true },
    _count: { _all: true },
  });
  const count = aggregate._count._all;
  const average = aggregate._avg.rating ?? 0;
  await prisma.gig.update({
    where: { id: gigId },
    data: {
      ratingAverage: count === 0 ? 0 : Math.round(average * 100) / 100,
      ratingCount: count,
    },
  });
}

// === ORDER RECORD, HISTORY AND LIFECYCLE ===

/**
 * A stable, human-readable reference for an order.
 *
 * Derived from the order's own id and creation date rather than stored in a
 * column: a reference that can be recomputed can never drift from the row it
 * names, and it needs no migration or back-fill. It is a label for humans on a
 * receipt, not a primary key - the id remains the identifier everywhere else.
 */
export function gigOrderReference(order: { id: string; createdAt: Date }): string {
  const stamp = order.createdAt.toISOString().slice(2, 10).replace(/-/g, "");
  return `YK-G-${stamp}-${order.id.slice(-6).toUpperCase()}`;
}

export interface GigOrderTrailEntry {
  at: string;
  eventType: string;
  label: string;
  amountMinor: number | null;
}

/**
 * Human labels for the audit events this module writes against an order.
 *
 * The trail is read from the audit log rather than from a new per-order table:
 * every transition already writes there, the rows are append-only and retained
 * for the statutory period, and reusing them means the receipt shows exactly
 * what the compliance record shows. An event with no label here is still
 * returned, under its raw event type, so a future transition cannot silently
 * vanish from the trail.
 */
const GIG_ORDER_EVENT_LABELS: Record<string, string> = {
  GIG_ORDER_CREATED: "Order placed",
  GIG_ORDER_FUNDED: "Payment held in escrow",
  GIG_ORDER_ACKNOWLEDGED: "Freelancer acknowledged the order",
  GIG_ORDER_CANCELLED: "Order cancelled before payment",
  GIG_DELIVERY_SUBMITTED: "Delivery submitted for review",
  GIG_REVISION_REQUESTED: "Revision requested",
  GIG_ORDER_ACCEPTED: "Delivery accepted and payment released",
  GIG_ORDER_AUTO_RELEASED: "Payment released automatically after the review window",
  GIG_REVIEWED: "Client reviewed the delivery",
};

export async function readGigOrderTrail(
  orderId: string,
): Promise<GigOrderTrailEntry[]> {
  const rows = await prisma.auditLog.findMany({
    where: { entityType: "GigOrder", entityId: orderId },
    orderBy: { createdAt: "asc" },
    select: {
      eventType: true,
      createdAt: true,
      amountMinor: true,
    },
  });
  return rows.map((row) => ({
    at: row.createdAt.toISOString(),
    eventType: row.eventType,
    label: GIG_ORDER_EVENT_LABELS[row.eventType] ?? row.eventType,
    amountMinor: row.amountMinor,
  }));
}

const GIG_ORDER_LIST_INCLUDE = {
  package: {
    select: {
      tier: true,
      title: true,
      priceMinor: true,
      deliveryDays: true,
      revisionsIncluded: true,
    },
  },
  gig: {
    select: {
      id: true,
      title: true,
      freelancerId: true,
      freelancer: { select: { id: true, displayName: true, ucid: true } },
    },
  },
  review: { select: { id: true, rating: true, createdAt: true } },
} satisfies Prisma.GigOrderInclude;

/**
 * Every order the caller is a party to, newest first.
 *
 * One route serves both sides: the viewer's own party is resolved per row so the
 * client sees "you bought this" and the freelancer sees "you sold this" without
 * either having to pass a role. `role` narrows it when a screen only wants one
 * side.
 */
export async function listGigOrders(params: {
  userId: string;
  role?: "CLIENT" | "FREELANCER" | "ALL";
  limit?: number;
}) {
  const role = params.role ?? "ALL";
  const partyWhere: Prisma.GigOrderWhereInput =
    role === "CLIENT"
      ? { clientId: params.userId }
      : role === "FREELANCER"
        ? { gig: { freelancerId: params.userId } }
        : {
            OR: [
              { clientId: params.userId },
              { gig: { freelancerId: params.userId } },
            ],
          };

  const orders = await prisma.gigOrder.findMany({
    where: partyWhere,
    include: GIG_ORDER_LIST_INCLUDE,
    orderBy: { createdAt: "desc" },
    take: Math.min(Math.max(params.limit ?? 50, 1), 100),
  });

  const clientIds = [
    ...new Set(
      orders.filter((o) => o.clientId !== params.userId).map((o) => o.clientId),
    ),
  ];
  const clients = clientIds.length
    ? await prisma.user.findMany({
        where: { id: { in: clientIds } },
        select: { id: true, displayName: true, ucid: true },
      })
    : [];
  const clientById = new Map(clients.map((c) => [c.id, c]));

  return orders.map((order) => ({
    ...order,
    reference: gigOrderReference(order),
    counterparty:
      order.clientId === params.userId
        ? order.gig.freelancer
        : (clientById.get(order.clientId) ?? null),
    viewerRole:
      order.clientId === params.userId
        ? ("CLIENT" as const)
        : ("FREELANCER" as const),
  }));
}

/**
 * The full record for one order, for the receipt view.
 *
 * Party-only. The amounts are the amounts that were actually charged, not a
 * recomputation: `totalChargeMinor` is written by funding, so what the receipt
 * prints is what the wallet was debited.
 */
export async function getGigOrderRecord(params: {
  orderId: string;
  userId: string;
}) {
  const order = await prisma.gigOrder.findUnique({
    where: { id: params.orderId },
    include: {
      ...GIG_ORDER_LIST_INCLUDE,
      dispute: {
        select: { id: true, stage: true, resolvedAt: true },
      },
    },
  });
  if (!order) throw new GigOrderNotFoundError();

  const viewerRole =
    order.clientId === params.userId
      ? ("CLIENT" as const)
      : order.gig.freelancerId === params.userId
        ? ("FREELANCER" as const)
        : null;
  if (!viewerRole) throw new GigNotPartyError();

  const client = await prisma.user.findUnique({
    where: { id: order.clientId },
    select: { id: true, displayName: true, ucid: true },
  });

  const grossMinor = order.package.priceMinor;
  const chargedMinor = order.totalChargeMinor;
  /**
   * Until the order is funded, `totalChargeMinor` still holds the bare package
   * price: the client fee is written by funding, because that is when it is
   * actually taken. An unpaid receipt must not therefore print a fee of zero
   * and a total that understates the bill, so the same quote the buy dialog
   * shows is computed here for the "total to pay" line.
   */
  // A cancelled order also sits at `escrowState = PAYMENT_PENDING` (the enum has
  // no cancellation state), so the status has to agree before a receipt may
  // offer to take money for it.
  const unpaid =
    order.escrowState === "PAYMENT_PENDING" && order.status === "PENDING_PAYMENT";
  const quote = unpaid && order.packageId ? await quoteGigPackage(order.packageId) : null;
  const trail = await readGigOrderTrail(order.id);

  return {
    ...order,
    reference: gigOrderReference(order),
    viewerRole,
    client,
    receipt: {
      reference: gigOrderReference(order),
      issuedAt: order.createdAt.toISOString(),
      currency: "ETB" as const,
      grossMinor,
      clientFeeMinor: quote ? quote.clientFeeMinor : Math.max(chargedMinor - grossMinor, 0),
      totalChargedMinor: chargedMinor,
      /** What paying now would take: the quote while unpaid, the charge after. */
      totalDueMinor: quote ? quote.totalChargeMinor : chargedMinor,
      feePending: unpaid,
      paidFromWallet: !unpaid,
      escrowState: order.escrowState,
      releasedAt: order.releasedAt?.toISOString() ?? null,
    },
    trail,
  };
}

/**
 * Cancels an order that was never paid for.
 *
 * Only `PENDING_PAYMENT` qualifies: once funds are in escrow the only ways out
 * are delivery plus acceptance, or a dispute. The conditional `updateMany` makes
 * the cancel and a concurrent funding mutually exclusive - whoever touches the
 * row first wins, and the loser is told, rather than a funded order being
 * cancelled underneath a held payment.
 */
export async function cancelUnfundedGigOrder(params: {
  clientId: string;
  orderId: string;
}) {
  const order = await prisma.gigOrder.findUnique({
    where: { id: params.orderId },
    select: { id: true, clientId: true, status: true, escrowState: true },
  });
  if (!order) throw new GigOrderNotFoundError();
  if (order.clientId !== params.clientId) throw new GigNotPartyError();

  const cancelled = await prisma.gigOrder.updateMany({
    where: {
      id: order.id,
      clientId: params.clientId,
      status: "PENDING_PAYMENT",
      escrowState: "PAYMENT_PENDING",
    },
    data: { status: "CANCELLED" },
  });
  if (cancelled.count !== 1) {
    throw new GigInvalidStateError(
      "Only an order that has not been paid for can be cancelled. This one is already in escrow.",
    );
  }

  await recordAuditEvent({
    userId: params.clientId,
    eventType: "GIG_ORDER_CANCELLED",
    entityType: "GigOrder",
    entityId: order.id,
  });

  return prisma.gigOrder.findUniqueOrThrow({ where: { id: order.id } });
}

/**
 * The freelancer's acknowledgement that work has started.
 *
 * `ESCROW_HELD` is the state a funded order rests in until the seller picks it
 * up. Making the acknowledgement explicit gives both sides a moment they can
 * point at ("the order was funded on X, acknowledged on Y") and moves the order
 * into `WORK_IN_PROGRESS`, which is what the existing dashboard vocabulary and
 * the dispute settleability rules already expect. Idempotent from the client's
 * point of view: a second call is a 409, not a duplicate transition.
 */
export async function acknowledgeGigOrder(params: {
  freelancerId: string;
  orderId: string;
}) {
  const order = await prisma.gigOrder.findUnique({
    where: { id: params.orderId },
    include: { gig: { select: { freelancerId: true } } },
  });
  if (!order) throw new GigOrderNotFoundError();
  if (order.gig.freelancerId !== params.freelancerId) throw new GigNotPartyError();

  const started = await prisma.gigOrder.updateMany({
    where: {
      id: order.id,
      escrowState: "ESCROW_HELD",
      status: "ESCROW_HELD",
    },
    data: { escrowState: "WORK_IN_PROGRESS", status: "WORK_IN_PROGRESS" },
  });
  if (started.count !== 1) {
    throw new GigInvalidStateError(
      `Cannot start work on an order in state ${order.status}/${order.escrowState}.`,
    );
  }

  await recordAuditEvent({
    userId: params.freelancerId,
    eventType: "GIG_ORDER_ACKNOWLEDGED",
    entityType: "GigOrder",
    entityId: order.id,
  });

  await notificationQueue.add("gig-order-acknowledged", {
    userId: order.clientId,
    gigOrderId: order.id,
    message: "The freelancer acknowledged your order and has started work.",
  });

  return prisma.gigOrder.findUniqueOrThrow({ where: { id: order.id } });
}