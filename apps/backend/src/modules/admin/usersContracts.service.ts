// === IMPORTS ===
import { prisma } from "../../lib/prisma.js";
import { resolveUserDisplayName } from "../../lib/userDisplayName.js";
import { env } from "../../config/env.js";
import { isErasedUserEmail } from "../privacy/privacy.service.js";

// === MAIN FUNCTIONS ===
/**
 * List users with common operational filters — clients and freelancers,
 * with optional search across email, phone, display name, and UCID.
 */
export async function listUsers(params: {
  page: number;
  limit: number;
  role?: string;
  q?: string;
}) {
  const { page, limit, role, q } = params;
  const where: Record<string, unknown> = {};
  if (role && role !== "ALL") {
    where.role = role;
  }
  if (q && q.length >= 2) {
    where.OR = [
      { email: { contains: q, mode: "insensitive" } },
      { phone: { contains: q } },
      { displayName: { contains: q, mode: "insensitive" } },
      { firstName: { contains: q, mode: "insensitive" } },
      { lastName: { contains: q, mode: "insensitive" } },
      { kyc: { is: { fullName: { contains: q, mode: "insensitive" } } } },
      { ucid: { contains: q, mode: "insensitive" } },
    ];
  }
  const [rawItems, total] = await prisma.$transaction([
    prisma.user.findMany({
      where,
      select: {
        id: true,
        ucid: true,
        email: true,
        phone: true,
        firstName: true,
        lastName: true,
        displayName: true,
        kyc: { select: { fullName: true } },
        role: true,
        staffRole: true,
        isSuspended: true,
        cachedKycTier: true,
        cachedKycStatus: true,
        createdAt: true,
        profileCompleteness: true,
        profileViewCount: true,
      },
      orderBy: { createdAt: "desc" },
      skip: (page - 1) * limit,
      take: limit,
    }),
    prisma.user.count({ where }),
  ]);
  const items = rawItems.map(({ kyc, ...user }) => ({
    ...user,
    isErased: isErasedUserEmail(user.email),
    displayName: resolveUserDisplayName({
      displayName: user.displayName,
      firstName: user.firstName,
      lastName: user.lastName,
      kycFullName: kyc?.fullName,
    }),
  }));
  return { items, total, page, pageSize: limit };
}

/**
 * Full user profile with activity rollup — used by the Admin user detail view.
 */
export async function getUserSummary(
  userId: string,
  options: { includeAuditEvidence?: boolean } = {},
) {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    include: {
      kyc: {
        select: {
          tier: true,
          status: true,
          nextReviewDueAt: true,
          fullName: true,
        },
      },
      wallet: { select: { balanceMinor: true } },
      _count: {
        select: {
          jobsPosted: true,
          proposals: true,
          contractsAsClient: true,
          contractsAsFreelancer: true,
          gigsOwned: true,
          gigOrders: true,
        },
      },
    },
  });
  if (!user) return null;
  const [recentConversations, recentAudit] = await Promise.all([
    prisma.conversation.findMany({
      where: { creatorId: userId, type: "SUPPORT" },
      orderBy: { updatedAt: "desc" },
      take: 8,
      select: { id: true, subject: true, status: true, updatedAt: true },
    }),
    prisma.auditLog.findMany({
      where: {
        OR: [
          { userId },
          { entityType: "User", entityId: userId },
          { metadata: { path: ["targetUserId"], equals: userId } },
          { metadata: { path: ["creditedTo"], equals: userId } },
        ],
      },
      orderBy: { createdAt: "desc" },
      take: 12,
      select: { id: true, eventType: true, entityType: true, entityId: true, createdAt: true, actorRole: true, userId: true, metadata: true },
    }),
  ]);

  return {
    user: {
      id: user.id,
      ucid: user.ucid,
      email: user.email,
      phone: user.phone,
      firstName: user.firstName,
      lastName: user.lastName,
      displayName: resolveUserDisplayName({
        displayName: user.displayName,
        firstName: user.firstName,
        lastName: user.lastName,
        kycFullName: user.kyc?.fullName,
      }),
      role: user.role,
      staffRole: user.staffRole,
      isSuspended: user.isSuspended,
      isErased: isErasedUserEmail(user.email),
      emailVerified: user.emailVerified,
      cachedKycTier: user.cachedKycTier,
      cachedKycStatus: user.cachedKycStatus,
      createdAt: user.createdAt,
      createdAtIso: user.createdAt.toISOString(),
      profileCompleteness: user.profileCompleteness,
      profileViews: user.profileViewCount,
    },
    kyc: user.kyc
      ? {
          tier: user.kyc.tier,
          status: user.kyc.status,
          nextReviewDueAt: user.kyc.nextReviewDueAt,
        }
      : null,
    walletBalance: user.wallet?.balanceMinor ?? 0,
    activity: {
      jobsPosted: user._count.jobsPosted,
      proposalsSubmitted: user._count.proposals,
      contractsAsClient: user._count.contractsAsClient,
      contractsAsFreelancer: user._count.contractsAsFreelancer,
      gigsOwned: user._count.gigsOwned,
      gigOrders: user._count.gigOrders,
    },
    recentConversations,
    recentAudit: recentAudit.map((entry) => ({
      ...entry,
      // A deletion reason and retained-category list are audit evidence, not
      // ordinary profile metadata. Users with only `users.view` may see the
      // event timeline, but the evidence payload is withheld unless the
      // current role also has `audit.view`.
      metadata: options.includeAuditEvidence ? entry.metadata : null,
    })),
  };
}

/**
 * List contracts with pagination, filters, and party names.
 */
export async function listContracts(params: {
  page: number;
  limit: number;
  status?: string;
  q?: string;
}) {
  const { page, limit, status, q } = params;
  const where: Record<string, unknown> = {};
  if (status && status !== "ALL") {
    where.status = status;
  }
  if (q && q.length >= 2) {
    where.OR = [
      { client: { displayName: { contains: q, mode: "insensitive" } } },
      { client: { firstName: { contains: q, mode: "insensitive" } } },
      { client: { lastName: { contains: q, mode: "insensitive" } } },
      { client: { email: { contains: q, mode: "insensitive" } } },
      { freelancer: { displayName: { contains: q, mode: "insensitive" } } },
      { freelancer: { firstName: { contains: q, mode: "insensitive" } } },
      { freelancer: { lastName: { contains: q, mode: "insensitive" } } },
      { freelancer: { email: { contains: q, mode: "insensitive" } } },
      { job: { title: { contains: q, mode: "insensitive" } } },
      { id: { contains: q, mode: "insensitive" } },
    ];
  }
  const [rawItems, total] = await prisma.$transaction([
    prisma.contract.findMany({
      where,
      select: {
        id: true,
        status: true,
        createdAt: true,
        clientAcceptedAt: true,
        freelancerAcceptedAt: true,
        cancellableUntil: true,
        client: {
          select: {
            id: true,
            email: true,
            displayName: true,
            firstName: true,
            lastName: true,
            role: true,
          },
        },
        freelancer: {
          select: {
            id: true,
            email: true,
            displayName: true,
            firstName: true,
            lastName: true,
            role: true,
          },
        },
        job: {
          select: { id: true, title: true, category: true, status: true },
        },
        _count: { select: { milestones: true } },
      },
      orderBy: { createdAt: "desc" },
      skip: (page - 1) * limit,
      take: limit,
    }),
    prisma.contract.count({ where }),
  ]);
  const items = rawItems.map((contract) => ({
    ...contract,
    client: contract.client
      ? {
          id: contract.client.id,
          email: contract.client.email,
          displayName: resolveUserDisplayName(contract.client),
          role: contract.client.role,
        }
      : contract.client,
    freelancer: contract.freelancer
      ? {
          id: contract.freelancer.id,
          email: contract.freelancer.email,
          displayName: resolveUserDisplayName(contract.freelancer),
          role: contract.freelancer.role,
        }
      : contract.freelancer,
  }));
  return { items, total, page, pageSize: limit };
}

/**
 * Contract detail including milestones, payments, disputes, and audit trail.
 */
export async function getContractDetail(contractId: string) {
  const contract = await prisma.contract.findUnique({
    where: { id: contractId },
    include: {
      client: {
        select: {
          id: true,
          email: true,
          phone: true,
          firstName: true,
          lastName: true,
          displayName: true,
          cachedKycTier: true,
          cachedKycStatus: true,
        },
      },
      freelancer: {
        select: {
          id: true,
          email: true,
          phone: true,
          firstName: true,
          lastName: true,
          displayName: true,
          cachedKycTier: true,
          cachedKycStatus: true,
        },
      },
      job: { select: { id: true, title: true, category: true, status: true, description: true } },
      milestones: true,
      disputes: { select: { id: true, stage: true, category: true } },
      reviews: true,
    },
  });
  if (!contract) return null;

  const milestoneIds = contract.milestones.map((m) => m.id);
  const [payments, audits] = await Promise.all([
    prisma.paymentTransaction.findMany({
      where: { milestoneId: { in: milestoneIds } },
      include: { milestone: { select: { title: true } } },
      orderBy: { createdAt: "desc" },
    }),
    prisma.auditLog.findMany({
      where: { entityType: "Contract", entityId: contractId },
      orderBy: { createdAt: "asc" },
    }),
  ]);

  const totalEscrowMinor = contract.milestones
    .filter((m) =>
      ["ESCROW_HELD", "SUBMITTED_FOR_REVIEW", "WORK_IN_PROGRESS"].includes(
        m.escrowState,
      ),
    )
    .reduce((sum, m) => sum + m.amountMinor, 0);

  return {
    contract: {
      id: contract.id,
      status: contract.status,
      cancellableUntil: contract.cancellableUntil,
      createdAt: contract.createdAt,
      jobTitle: contract.job.title,
      jobCategory: contract.job.category,
      clientAcceptedAt: contract.clientAcceptedAt,
      freelancerAcceptedAt: contract.freelancerAcceptedAt,
    },
    parties: {
      client: contract.client
        ? {
            ...contract.client,
            displayName: resolveUserDisplayName(contract.client),
          }
        : contract.client,
      freelancer: contract.freelancer
        ? {
            ...contract.freelancer,
            displayName: resolveUserDisplayName(contract.freelancer),
          }
        : contract.freelancer,
    },
    job: contract.job,
    milestones: contract.milestones,
    payments,
    disputes: contract.disputes,
    reviews: contract.reviews ?? [],
    audits,
    totals: {
      escrowHeldMinor: totalEscrowMinor,
      milestoneCount: contract.milestones.length,
    },
    feeConfiguration: {
      freelancerFeeRate: env.PLATFORM_FEE_RATE_FREELANCER,
      clientFeeRate: env.PLATFORM_FEE_RATE_CLIENT,
      providerFeeRate: env.PAYMENT_PROVIDER_FEE_RATE,
      withholdingEnabled: env.TIN_FEATURE_ENABLED,
    },
  };
}
