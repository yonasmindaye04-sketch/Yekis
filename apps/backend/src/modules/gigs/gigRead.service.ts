import { prisma } from "../../lib/prisma.js";

/**
 * Minimal, caller-scoped reads for the read-only agent tools.
 *
 * These mirror the ownership predicates of the member gig routes but select
 * only the fields an answer needs: no descriptions, requirements, uploads,
 * moderation notes, buyer/seller names or account identifiers.
 */

export interface GigPackageSummary {
  tier: string;
  title: string;
  priceMinor: number;
  deliveryDays: number;
}

export interface GigSummary {
  id: string;
  title: string;
  category: string;
  status: string;
  ratingAverage: number;
  ratingCount: number;
  orderCount: number;
  createdAt: string;
  packages: GigPackageSummary[];
}

export interface GigOrderSummary {
  id: string;
  gigTitle: string;
  packageTitle: string;
  role: "CLIENT" | "FREELANCER";
  status: string;
  escrowState: string;
  totalChargeMinor: number;
  revisionStatus: string;
  revisionsUsed: number;
  createdAt: string;
  submittedAt: string | null;
  autoReleaseAt: string | null;
  releasedAt: string | null;
  hasDispute: boolean;
  hasReview: boolean;
}

function clampLimit(limit: number): number {
  return Math.max(1, Math.min(10, Math.trunc(limit)));
}

/** The seller's own gigs, newest first, with package prices and order counts. */
export async function listGigSummaries(
  userId: string,
  limit = 3,
): Promise<GigSummary[]> {
  const gigs = await prisma.gig.findMany({
    where: { freelancerId: userId },
    orderBy: { createdAt: "desc" },
    take: clampLimit(limit),
    select: {
      id: true,
      title: true,
      category: true,
      status: true,
      ratingAverage: true,
      ratingCount: true,
      createdAt: true,
      packages: {
        orderBy: { priceMinor: "asc" },
        select: {
          tier: true,
          title: true,
          priceMinor: true,
          deliveryDays: true,
        },
      },
      _count: { select: { orders: true } },
    },
  });
  return gigs.map((gig) => ({
    id: gig.id,
    title: gig.title,
    category: gig.category,
    status: gig.status,
    ratingAverage: gig.ratingAverage,
    ratingCount: gig.ratingCount,
    orderCount: gig._count.orders,
    createdAt: gig.createdAt.toISOString(),
    packages: gig.packages.map((pkg) => ({
      tier: pkg.tier,
      title: pkg.title,
      priceMinor: pkg.priceMinor,
      deliveryDays: pkg.deliveryDays,
    })),
  }));
}

const GIG_ORDER_SELECT = {
  id: true,
  status: true,
  escrowState: true,
  totalChargeMinor: true,
  revisionStatus: true,
  revisionsUsed: true,
  createdAt: true,
  submittedAt: true,
  autoReleaseAt: true,
  releasedAt: true,
  gig: { select: { title: true } },
  package: { select: { title: true } },
  dispute: { select: { id: true } },
  review: { select: { id: true } },
} as const;

/**
 * The member's own gig orders in both directions: orders they placed as the
 * buyer and orders placed on their gigs as the seller. Counterparty names and
 * requirement answers are not selected.
 */
export async function listGigOrderSummaries(
  userId: string,
  limit = 3,
): Promise<GigOrderSummary[]> {
  const take = clampLimit(limit);
  const [buyerOrders, sellerOrders] = await Promise.all([
    prisma.gigOrder.findMany({
      where: { clientId: userId },
      orderBy: { createdAt: "desc" },
      take,
      select: GIG_ORDER_SELECT,
    }),
    prisma.gigOrder.findMany({
      where: { gig: { freelancerId: userId } },
      orderBy: { createdAt: "desc" },
      take,
      select: GIG_ORDER_SELECT,
    }),
  ]);

  // Self-orders are rejected when created, but the map keeps the result a set
  // even if a legacy row happens to match both sides.
  const byId = new Map<string, GigOrderSummary>();
  const add = (
    orders: typeof buyerOrders,
    role: GigOrderSummary["role"],
  ) => {
    for (const order of orders) {
      if (byId.has(order.id)) continue;
      byId.set(order.id, {
        id: order.id,
        gigTitle: order.gig.title,
        packageTitle: order.package.title,
        role,
        status: order.status,
        escrowState: order.escrowState,
        totalChargeMinor: order.totalChargeMinor,
        revisionStatus: order.revisionStatus,
        revisionsUsed: order.revisionsUsed,
        createdAt: order.createdAt.toISOString(),
        submittedAt: order.submittedAt?.toISOString() ?? null,
        autoReleaseAt: order.autoReleaseAt?.toISOString() ?? null,
        releasedAt: order.releasedAt?.toISOString() ?? null,
        hasDispute: Boolean(order.dispute),
        hasReview: Boolean(order.review),
      });
    }
  };
  add(buyerOrders, "CLIENT");
  add(sellerOrders, "FREELANCER");

  return [...byId.values()]
    .sort((left, right) => right.createdAt.localeCompare(left.createdAt))
    .slice(0, take);
}
