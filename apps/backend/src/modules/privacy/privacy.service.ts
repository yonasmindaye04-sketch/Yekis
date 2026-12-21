// === IMPORTS ===
import { randomBytes } from "node:crypto";
import { Prisma } from "@prisma/client";
import { prisma } from "../../lib/prisma.js";
import { logger } from "../../lib/logger.js";
import { recordAuditEvent } from "../../lib/audit.js";
import { deleteObject } from "../../lib/objectStore.js";
import { chatAttachmentStorageKey } from "../../lib/chatAttachmentKey.js";
import { notificationQueue } from "../../queue/queues.js";

/**
 * PDPP data-subject rights: access, portability and erasure.
 *
 * Legal basis: Personal Data Protection Proclamation No. 1321/2024 (Ethiopia).
 * The Roadmap's own instruction for the erasure tool is the rule this module
 * implements: "wipe marketing data, photos, chat; preserve AML data".
 *
 * WHY ERASURE IS NOT "DELETE THE USER ROW"
 * A User row is the foreign key that almost everything else hangs off —
 * contracts, milestones, ledger accounts, audit rows, dispute evidence. The
 * financial and AML records must survive a data subject's erasure request
 * for ten years, and a record that points at a user id nobody can resolve is
 * not a record a court or the FIC can use. So erasure here is:
 *
 *   - DESTROY: the personal content (profile text, photos, chat, DMs,
 *     marketing preferences, analytics) and the credentials, and
 *   - RETAIN: the AML evidence (identity, KYC, wallet, ledger, transactions,
 *     audit trail, flags, consent history, contracts and dispute evidence),
 *     which the law requires us to keep, and
 *   - CLOSE: the account (suspend it, revoke its sessions) so it can no
 *     longer be used.
 *
 * The account is therefore pseudonymised, not annihilated. The retained set
 * is listed explicitly in the erasure result and in the docs, because "we
 * erased your data" while keeping your identity hash and date of birth would
 * be a misleading answer.
 *
 * WHAT IS ERASED
 *   - Name, display name, bio, avatar, avatar CDN URLs
 *   - Email (replaced by a non-routable placeholder), password, OAuth ids,
 *     Telegram id
 *   - Notification preferences, SMS broadcast preference state and delivery
 *     evidence, notifications, analytics (profile views), featured-placement
 *     logs, behavioural events and lifecycle state
 *   - Support chat and direct-message content the user wrote, and the
 *     attachments they uploaded (bytes included)
 *   - Portfolio items, profile studio drafts, published snapshots and
 *     uploaded studio images, skill claims, and the copy on their gigs,
 *     jobs, proposals, reviews and counter-offers
 *
 * WHAT IS RETAINED, AND WHY
 *   - UCID, Fayda biometric id, date of birth, phone, KYC record and
 *     documents — identity evidence for AML
 *   - Wallet, top-ups, payouts, payments, ledger — financial records
 *   - Audit log, transaction flags, consent history — the compliance trail
 *   - Contracts, milestones, disputes, evidence — the record of what was
 *     agreed and delivered, including the counterparties' rights
 *   - Reviews *about* the user — those are the counterparty's statement
 *
 * The exact retained field list is still pending counsel sign-off (see
 * docs/COMPLIANCE_BLOCKERS.md). The split implemented here follows the
 * Roadmap's wording and is deliberately on the side of retaining too much
 * rather than too little: an over-retention is a complaint, an
 * under-retention is a regulatory breach.
 */

// === CONSTANTS ===
/** Placeholder written over erased free-text fields. */
export const ERASED_TEXT = "[erased]";
/** Placeholder written over erased personal photos. */
export const ERASED_MEDIA = null;
/** Domains that can never be delivered to (RFC 2606 reserved). */
const ERASED_EMAIL_DOMAIN = "erased.invalid";

/**
 * True when an account has already completed the erasure workflow.
 *
 * The user row deliberately survives erasure because financial and AML
 * records still reference it. Its non-routable email is therefore the durable
 * marker that tells the admin directory not to offer another message or
 * deletion for an account that is already closed.
 */
export function isErasedUserEmail(email: string): boolean {
  return email.endsWith(`@${ERASED_EMAIL_DOMAIN}`);
}

/**
 * Deletes every known copy of one attachment. Both the bucket object and the
 * local-disk fallback must be gone before the attachment counts as erased.
 */
async function deleteAttachmentCopies(
  storageKeys: Iterable<string>,
): Promise<{ deleted: number; failures: Array<{ key: string; reason: string }> }> {
  const failures: Array<{ key: string; reason: string }> = [];
  let deleted = 0;

  for (const key of storageKeys) {
    const outcome = await deleteObject(key);
    if (outcome.bucketDeleted && outcome.localBackupDeleted) {
      deleted += 1;
      continue;
    }

    const reason = !outcome.bucketDeleted
      ? outcome.reason ?? "bucket_delete_failed"
      : "local_backup_delete_failed";
    failures.push({ key, reason });
    logger.error(
      { storageKey: key, reason, outcome },
      "Attachment copy could not be erased — account closure is being withheld",
    );
  }

  return { deleted, failures };
}

// === TYPES ===
export class UserNotFoundError extends Error {}
export class ErasureBlockedError extends Error {
  constructor(
    message: string,
    readonly blockers: string[],
  ) {
    super(message);
  }
}

/**
 * Raised when attachment bytes could not be removed from every storage
 * location. The erasure must not report success while a CV or chat upload is
 * still readable, and the database references are deliberately left in place
 * so a later retry can finish the cleanup.
 */
export class ErasureStorageError extends Error {
  constructor(
    readonly pendingAttachmentCount: number,
    readonly failureReasons: string[],
  ) {
    super(
      "Erasure could not remove every attachment copy; the account was not closed.",
    );
    this.name = "ErasureStorageError";
  }
}

/**
 * Raised when the target or the acting administrator changed while the
 * erasure sequence was running. The final account transition is refused so a
 * newly promoted staff member is not erased and a demoted administrator does
 * not finish an action their current role no longer authorizes.
 */
export class ErasureStateChangedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ErasureStateChangedError";
  }
}

export interface ErasureBlocker {
  code: string;
  message: string;
}

export interface ErasureResult {
  performedAt: string;
  erased: {
    profileFields: number;
    supportChatMessages: number;
    directMessages: number;
    chatAttachmentsDeleted: number;
    proposalsScrubbed: number;
    jobsScrubbed: number;
    gigsScrubbed: number;
    gigOrdersScrubbed: number;
    reviewsScrubbed: number;
    portfolioItemsDeleted: number;
    skillsDeleted: number;
    notificationsDeleted: number;
    profileViewsDeleted: number;
    featuredLogsDeleted: number;
    authArtefactsDeleted: number;
    engagementEventsDeleted: number;
    lifecycleRowsDeleted: number;
    messageSendsDeleted: number;
    notificationPreferencesDeleted: number;
    proposalAttachmentsDeleted: number;
    personalRecordsDeleted: number;
    smsBroadcastDeliveriesDeleted: number;
    avatarsDeleted: number;
    profileStudioDeleted: number;
    profileStudioRevisionsDeleted: number;
    profileStudioMediaDeleted: number;
  };
  retained: readonly string[];
  accountClosed: boolean;
}

/**
 * Who initiated an erasure and which request produced it.
 *
 * A data-subject request has no staff actor. An administrator-triggered
 * erasure must instead name that administrator, their role, the mandatory
 * reason and the request/IP correlation fields so the immutable audit row
 * answers who closed the account and why.
 */
export interface ErasureContext {
  initiatedBy?: "DATA_SUBJECT" | "ADMIN";
  actorUserId?: string;
  actorRole?: string | null;
  reason?: string;
  requestId?: string;
  ipAddress?: string | null;
}

// === MAIN FUNCTIONS ===

/**
 * Builds the complete data-subject export.
 *
 * The previous implementation of `GET /users/me/export` returned an account
 * summary with a handful of counters — not the "complete archive" the API
 * docs claimed it was. This returns everything the platform actually holds
 * about the user, grouped by category, including the content and the
 * compliance records.
 */
export async function buildUserDataExport(userId: string) {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    include: {
      kyc: {
        include: { documents: { select: { id: true, documentType: true, uploadedAt: true } } },
      },
      wallet: true,
      consents: { orderBy: { grantedAt: "asc" } },
      jobsPosted: {
        include: { proposals: { select: { id: true, coverLetter: true, status: true, createdAt: true } } },
        orderBy: { createdAt: "desc" },
      },
      proposals: {
        include: { counterOffer: true, job: { select: { id: true, title: true } } },
        orderBy: { createdAt: "desc" },
      },
      contractsAsClient: {
        include: {
          milestones: true,
          disputes: { include: { evidence: true } },
          reviews: true,
        },
        orderBy: { createdAt: "desc" },
      },
      contractsAsFreelancer: {
        include: {
          milestones: true,
          disputes: { include: { evidence: true } },
          reviews: true,
        },
        orderBy: { createdAt: "desc" },
      },
      notifications: { orderBy: { createdAt: "desc" } },
      chatMessages: { orderBy: { createdAt: "asc" } },
      sentDirectMessages: { orderBy: { createdAt: "asc" } },
      directThreadsAsClient: { include: { messages: true } },
      directThreadsAsFreelancer: { include: { messages: true } },
      conversationParticipants: { include: { conversation: true } },
      conversationsCreated: { include: { messages: true } },
      portfolioItems: true,
      profileStudio: true,
      profileStudioRevisions: {
        orderBy: { publishedAt: "desc" },
        select: { id: true, revision: true, note: true, publishedAt: true, draft: true },
      },
      profileStudioMedia: {
        orderBy: { createdAt: "asc" },
        select: {
          id: true,
          contentType: true,
          sizeBytes: true,
          width: true,
          height: true,
          originalName: true,
          createdAt: true,
        },
      },
      skills: true,
      gigsOwned: { include: { packages: true, orders: true } },
      gigOrders: { include: { gig: { select: { id: true, title: true } } } },
      reviewsGiven: true,
      reviewsReceived: true,
      gigAuthored: true,
      gigReceived: true,
      walletTopUps: true,
      payouts: true,
      transactionFlags: true,
      featuredLogs: true,
      engagementEvents: { orderBy: { occurredAt: "asc" } },
      lifecycleStates: { orderBy: { role: "asc" } },
      messageSends: { orderBy: { createdAt: "asc" } },
      broadcastEmailDeliveries: { orderBy: { createdAt: "asc" } },
      broadcastSmsDeliveries: {
        orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      },
      notificationPreference: true,
    },
  });

  if (!user) throw new UserNotFoundError("User not found.");

  const wallet = user.wallet;
  const topUps = user.walletTopUps;
  const payouts = user.payouts;
  const contracts = [...user.contractsAsClient, ...user.contractsAsFreelancer];

  return {
    platform: "Yekis Jobs",
    schemaVersion: 2,
    exportedAt: new Date().toISOString(),
    notice:
      "This archive contains every category of personal data Yekis holds about you. " +
      "Categories marked as retained in the erasure flow are financial and AML records " +
      "that Ethiopian law requires us to retain for ten years.",

    account: {
      id: user.id,
      ucid: user.ucid,
      email: user.email,
      phone: user.phone,
      phoneVerified: !!user.phoneVerifiedAt,
      role: user.role,
      staffRole: user.staffRole,
      languagePreference: user.languagePreference,
      timezone: user.timezone,
      isSuspended: user.isSuspended,
      isComplianceHeld: user.isComplianceHeld,
      circumventionAlertCount: user.circumventionAlertCount,
      createdAt: user.createdAt,
      updatedAt: user.updatedAt,
    },

    profile: {
      firstName: user.firstName,
      lastName: user.lastName,
      displayName: user.displayName,
      bio: user.bio,
      avatarUrl: user.avatarUrl,
      avatarCdnUrls: user.avatarCdnUrls,
      primarySkillId: user.primarySkillId,
      isAvailableForWork: user.isAvailableForWork,
      profileVisibility: user.profileVisibility,
      profileCompleteness: user.profileCompleteness,
      notificationSettings: user.notificationSettings,
      emailBroadcastOptOutAt: user.emailBroadcastOptOutAt,
      smsBroadcastOptOutAt: user.smsBroadcastOptOutAt,
      smsBroadcastPreference: {
        optedOut: user.smsBroadcastOptOutAt !== null,
        optedOutAt: user.smsBroadcastOptOutAt,
      },
      guideProgress: user.guideProgress,
      skills: user.skills,
      portfolioItems: user.portfolioItems,
      profileStudio: user.profileStudio,
      profileStudioRevisions: user.profileStudioRevisions,
      profileStudioMedia: user.profileStudioMedia,
    },

    verification: {
      // The KycRecord is authoritative; `User.cachedKycStatus` is a
      // denormalised copy that defaults to PENDING. Reading the cache first
      // meant a user whose KYC had been verified was still reported as
      // PENDING — which is exactly the kind of wrong answer a data-subject
      // access request must not give.
      kycTier: user.kyc?.tier ?? user.cachedKycTier ?? "TIER_1",
      kycStatus: user.kyc?.status ?? user.cachedKycStatus ?? "PENDING",
      kycRecord: user.kyc,
      kycDocuments: user.kyc?.documents ?? [],
    },

    financials: {
      currency: "ETB",
      balanceMinor: wallet?.balanceMinor ?? 0,
      totalEarnedNetMinor: user.totalEarnedNetMinor,
      totalSpentGrossMinor: user.totalSpentGrossMinor,
      topUps,
      payouts,
    },

    marketplaceActivity: {
      jobsPosted: user.jobsPosted,
      proposals: user.proposals,
      contracts,
      gigsOwned: user.gigsOwned,
      gigOrders: user.gigOrders,
      reviewsGiven: user.reviewsGiven,
      reviewsReceived: user.reviewsReceived,
      gigReviewsAuthored: user.gigAuthored,
      gigReviewsReceived: user.gigReceived,
      featuredLogs: user.featuredLogs,
    },

    communications: {
      consentRecords: user.consents,
      notifications: user.notifications,
      supportConversations: user.conversationParticipants.map((p) => p.conversation),
      conversationsCreated: user.conversationsCreated,
      supportMessages: user.chatMessages,
      directThreadsAsClient: user.directThreadsAsClient,
      directThreadsAsFreelancer: user.directThreadsAsFreelancer,
      directMessages: user.sentDirectMessages,
      broadcastEmailDeliveries: user.broadcastEmailDeliveries,
      broadcastSmsDeliveries: user.broadcastSmsDeliveries,
    },

    // Behavioural analytics the platform derived about the person. Included
    // because a data-subject access request must cover derived data too, not
    // only the content they typed.
    engagement: {
      lastActiveAt: user.lastActiveAt,
      events: user.engagementEvents,
      lifecycleStates: user.lifecycleStates,
      // The reminders the member received, and the choices they made about
      // receiving them. Both are derived data about the person.
      messageSends: user.messageSends,
      notificationPreference: user.notificationPreference,
    },

    compliance: {
      transactionFlags: user.transactionFlags,
      note:
        "Audit-log entries are retained for ten years under AML record-keeping rules. " +
        "They are written append-only and are not deleted when an account is erased.",
    },

    activityCounts: {
      jobsPosted: user.jobsPosted.length,
      proposalsSubmitted: user.proposals.length,
      contractsAsClient: user.contractsAsClient.length,
      contractsAsFreelancer: user.contractsAsFreelancer.length,
      notificationsReceived: user.notifications.length,
      supportMessagesSent: user.chatMessages.length,
      directMessagesSent: user.sentDirectMessages.length,
      portfolioItems: user.portfolioItems.length,
      profileStudioMedia: user.profileStudioMedia.length,
      profileStudioRevisions: user.profileStudioRevisions.length,
      gigsOwned: user.gigsOwned.length,
    },
  };
}

/**
 * Works out whether the account can be erased right now.
 *
 * A user who still has money in flight cannot simply be erased: the escrow
 * they funded, the payout they are waiting on, or the dispute they are party
 * to all need their counterparty to be able to claim against them. Erasing
 * the identity out from under an open transaction would leave the other side
 * unable to recover what they paid for.
 *
 * So the request is refused with a specific list of what has to be resolved
 * first, rather than half-performed.
 */
export async function findErasureBlockers(
  userId: string,
  audience: "member" | "admin" = "member",
  db: Prisma.TransactionClient = prisma,
): Promise<ErasureBlocker[]> {
  const blockers: ErasureBlocker[] = [];

  const [
    balance,
    pendingPayouts,
    pendingTopUps,
    activeContracts,
    openDisputes,
    activeGigOrders,
  ] = await Promise.all([
    db.wallet.findUnique({
      where: { userId },
      select: { balanceMinor: true },
    }),
    db.payoutTransaction.count({
      where: { userId, status: { in: ["PENDING", "PROCESSING"] } },
    }),
    db.walletTopUp.count({
      where: { userId, status: { in: ["PENDING", "CHECKOUT_PENDING"] } },
    }),
    db.contract.count({
      where: {
        OR: [{ clientId: userId }, { freelancerId: userId }],
        status: "ACTIVE",
      },
    }),
    db.dispute.count({
      where: {
        stage: { notIn: ["RESOLVED"] },
        contract: { OR: [{ clientId: userId }, { freelancerId: userId }] },
      },
    }),
    db.gigOrder.count({
      where: {
        OR: [{ clientId: userId }, { gig: { freelancerId: userId } }],
        status: {
          in: [
            "PENDING_PAYMENT",
            "ESCROW_HELD",
            "WORK_IN_PROGRESS",
            "SUBMITTED_FOR_REVIEW",
            "DISPUTED",
          ],
        },
      },
    }),
  ]);

  const copy = audience === "admin"
    ? {
        wallet:
          "The wallet still holds funds. Resolve or withdraw the balance before closing this account.",
        payout: (count: number) =>
          `${count} withdrawal(s) are still processing. Wait for them to settle before closing this account.`,
        topup: (count: number) =>
          `${count} top-up(s) are still in progress. Wait for them to settle before closing this account.`,
        contract: (count: number) =>
          `${count} active contract(s) must be completed or terminated before this account can be closed.`,
        dispute: (count: number) =>
          `${count} open dispute(s) must be resolved before this account can be closed.`,
        gigOrder: (count: number) =>
          `${count} active gig order(s) must be completed or cancelled before this account can be closed.`,
      }
    : {
        wallet:
          "Your wallet still holds funds. Withdraw the balance before requesting erasure.",
        payout: (count: number) =>
          `You have ${count} withdrawal(s) still processing. Wait for them to settle.`,
        topup: (count: number) =>
          `You have ${count} top-up(s) still in progress. Wait for them to settle.`,
        contract: (count: number) =>
          `You have ${count} active contract(s). Complete or terminate them first.`,
        dispute: (count: number) =>
          `You have ${count} open dispute(s). Let them resolve first.`,
        gigOrder: (count: number) =>
          `You have ${count} active gig order(s). Complete or cancel them first.`,
      };

  if ((balance?.balanceMinor ?? 0) > 0) {
    blockers.push({
      code: "WALLET_BALANCE",
      message: copy.wallet,
    });
  }
  if (pendingPayouts > 0) {
    blockers.push({
      code: "PENDING_PAYOUT",
      message: copy.payout(pendingPayouts),
    });
  }
  if (pendingTopUps > 0) {
    blockers.push({
      code: "PENDING_TOPUP",
      message: copy.topup(pendingTopUps),
    });
  }
  if (activeContracts > 0) {
    blockers.push({
      code: "ACTIVE_CONTRACT",
      message: copy.contract(activeContracts),
    });
  }
  if (openDisputes > 0) {
    blockers.push({
      code: "OPEN_DISPUTE",
      message: copy.dispute(openDisputes),
    });
  }
  if (activeGigOrders > 0) {
    blockers.push({
      code: "ACTIVE_GIG_ORDER",
      message: copy.gigOrder(activeGigOrders),
    });
  }

  return blockers;
}

/**
 * Erases the data subject's personal data, preserving the AML and financial
 * records the law requires us to keep, and closes the account.
 *
 * Runs as a sequence of scoped operations rather than one transaction:
 * object-store deletes are network calls that must not be held open across a
 * database transaction, and the row-level work is small enough per table that
 * a failure part-way leaves a recoverable state (and an audit record saying
 * exactly how far it got).
 */
export async function eraseUserData(
  userId: string,
  context: ErasureContext = {},
): Promise<ErasureResult> {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { id: true, ucid: true, email: true, phone: true, isSuspended: true },
  });
  if (!user) throw new UserNotFoundError("User not found.");

  const blockers = await findErasureBlockers(userId);
  if (blockers.length > 0) {
    throw new ErasureBlockedError(
      "Erasure cannot proceed until the outstanding items below are resolved.",
      blockers.map((b) => b.code),
    );
  }

  const performedAt = new Date();
  const counts = {
    profileFields: 0,
    supportChatMessages: 0,
    directMessages: 0,
    chatAttachmentsDeleted: 0,
    proposalsScrubbed: 0,
    jobsScrubbed: 0,
    gigsScrubbed: 0,
    gigOrdersScrubbed: 0,
    reviewsScrubbed: 0,
    portfolioItemsDeleted: 0,
    skillsDeleted: 0,
    notificationsDeleted: 0,
    profileViewsDeleted: 0,
    featuredLogsDeleted: 0,
    authArtefactsDeleted: 0,
    engagementEventsDeleted: 0,
    lifecycleRowsDeleted: 0,
    messageSendsDeleted: 0,
    notificationPreferencesDeleted: 0,
    proposalAttachmentsDeleted: 0,
    personalRecordsDeleted: 0,
    smsBroadcastDeliveriesDeleted: 0,
    avatarsDeleted: 0,
    profileStudioDeleted: 0,
    profileStudioRevisionsDeleted: 0,
    profileStudioMediaDeleted: 0,
  };

  // --- 1. Chat content and the bytes behind it ---------------------------
  //
  // Support chat. Conversations the user created are entirely theirs (the
  // signed-out support widget), so their subject and the visitor's contact
  // address go too. Resolve them before collecting attachment keys: a staff
  // reply in one of those conversations can also carry an uploaded file whose
  // bytes belong to the closed account's support history.
  const createdConversations = await prisma.conversation.findMany({
    where: { creatorId: userId },
    select: { id: true },
  });
  const createdConversationIds = createdConversations.map((c) => c.id);

  // Collect EVERY attachment key BEFORE nulling a reference or scrubbing a
  // row, or the bytes become unreachable afterwards. Proposal attachments are
  // collected here too so that one storage failure cannot leave the account
  // half-scrubbed: the object-store work all happens before the first
  // personal-content mutation.
  const chatAttachmentReferences = (
    await prisma.chatMessage.findMany({
      where: {
        attachmentUrl: { not: null },
        OR: [
          { senderId: userId },
          ...(createdConversationIds.length > 0
            ? [{ conversationId: { in: createdConversationIds } }]
            : []),
        ],
      },
      select: { attachmentUrl: true },
    })
  )
    .map((m) => m.attachmentUrl)
    .filter((reference): reference is string => !!reference);

  const chatAttachmentKeys = new Set<string>();
  const attachmentFailures: Array<{ key: string; reason: string }> = [];
  for (const reference of chatAttachmentReferences) {
    const key = chatAttachmentStorageKey(reference);
    if (key) {
      chatAttachmentKeys.add(key);
    } else {
      // The reference cannot be resolved to an object-store key, so the bytes
      // cannot be deleted. Reporting success would leave the upload readable
      // to anybody who retained the reference, so this blocks the closure.
      logger.error(
        { userId, reference },
        "Chat attachment reference was not a recognised storage key — erasure is being withheld",
      );
      attachmentFailures.push({ key: reference, reason: "unrecognised_reference" });
    }
  }

  // Proposal attachments are private objects owned by the freelancer. Clear
  // the database references AND delete the bytes; otherwise the CV or portfolio
  // excerpt remains readable to anyone who retained its storage key.
  const proposalsWithAttachments = await prisma.proposal.findMany({
    where: { freelancerId: userId },
    select: { attachmentPaths: true },
  });
  const proposalAttachmentKeys = new Set<string>();
  for (const proposal of proposalsWithAttachments) {
    for (const storageKey of proposal.attachmentPaths) {
      const segments = storageKey.split("/");
      const isSafeKey =
        storageKey.startsWith("proposal-attachments/") &&
        !storageKey.includes("\\") &&
        segments.every((segment) => segment && segment !== "." && segment !== "..");
      if (isSafeKey) {
        proposalAttachmentKeys.add(storageKey);
      } else {
        logger.error(
          { userId, storageKey },
          "Proposal attachment reference was not a safe storage key — erasure is being withheld",
        );
        attachmentFailures.push({ key: storageKey, reason: "unrecognised_reference" });
      }
    }
  }

  const chatAttachmentDeletion = await deleteAttachmentCopies(chatAttachmentKeys);
  const proposalAttachmentDeletion = await deleteAttachmentCopies(
    proposalAttachmentKeys,
  );
  counts.chatAttachmentsDeleted = chatAttachmentDeletion.deleted;
  counts.proposalAttachmentsDeleted = proposalAttachmentDeletion.deleted;

  const storageFailures = [
    ...attachmentFailures,
    ...chatAttachmentDeletion.failures,
    ...proposalAttachmentDeletion.failures,
  ];
  if (storageFailures.length > 0) {
    // Nothing personal has been scrubbed yet: the account stays usable and
    // the failure is auditable, so the cleanup can be retried once storage
    // is healthy again.
    throw new ErasureStorageError(
      storageFailures.length,
      storageFailures.map((failure) => failure.reason),
    );
  }

  const chatScrub = await prisma.chatMessage.updateMany({
    where: { senderId: userId },
    data: { body: ERASED_TEXT, attachmentUrl: null },
  });
  counts.supportChatMessages += chatScrub.count;

  if (createdConversationIds.length > 0) {
    const convoScrub = await prisma.chatMessage.updateMany({
      where: { conversationId: { in: createdConversationIds } },
      data: { body: ERASED_TEXT, attachmentUrl: null },
    });
    counts.supportChatMessages += convoScrub.count;

    await prisma.conversation.updateMany({
      where: { id: { in: createdConversationIds } },
      data: { subject: ERASED_TEXT, contactEmail: null },
    });
  }

  // Direct messages: the user's own words only. The other party's messages
  // are the other party's data.
  const dmScrub = await prisma.directMessage.updateMany({
    where: { senderId: userId },
    data: { body: ERASED_TEXT },
  });
  counts.directMessages += dmScrub.count;

  // --- 2. Marketplace copy ------------------------------------------------
  //
  // The proposal attachment bytes were already deleted above, before any row
  // was scrubbed. Only the database references remain to be cleared here.
  const proposalScrub = await prisma.proposal.updateMany({
    where: { freelancerId: userId },
    data: {
      coverLetter: ERASED_TEXT,
      screeningAnswers: Prisma.DbNull,
      attachmentPaths: [],
    },
  });
  counts.proposalsScrubbed += proposalScrub.count;

  const jobScrub = await prisma.job.updateMany({
    where: { clientId: userId },
    data: {
      title: ERASED_TEXT,
      description: ERASED_TEXT,
      screeningQuestions: Prisma.DbNull,
      status: "CANCELLED",
    },
  });
  counts.jobsScrubbed += jobScrub.count;

  const counterScrub = await prisma.counterOffer.updateMany({
    where: { proposedByClientId: userId },
    data: { message: ERASED_TEXT },
  });
  counts.proposalsScrubbed += counterScrub.count;

  // Reviews the user WROTE: their words are their data. Reviews ABOUT them
  // are the counterparty's statement about the counterparty's own experience
  // and are left alone.
  const reviewScrub = await prisma.review.updateMany({
    where: { authorId: userId },
    data: { comment: ERASED_TEXT, response: null },
  });
  counts.reviewsScrubbed += reviewScrub.count;

  const gigReviewScrub = await prisma.gigReview.updateMany({
    where: { authorId: userId },
    data: { comment: ERASED_TEXT, response: null },
  });
  counts.reviewsScrubbed += gigReviewScrub.count;

  // Gigs: a gig with orders cannot be deleted (the orders reference it and
  // are financial records), so it is archived and its copy scrubbed. A gig
  // with no orders is pure catalogue data and goes entirely.
  const gigsWithOrders = await prisma.gig.findMany({
    where: { freelancerId: userId, orders: { some: {} } },
    select: { id: true },
  });
  const gigIdsWithOrders = gigsWithOrders.map((g) => g.id);

  if (gigIdsWithOrders.length > 0) {
    const gigScrub = await prisma.gig.updateMany({
      where: { id: { in: gigIdsWithOrders } },
      data: {
        title: ERASED_TEXT,
        description: ERASED_TEXT,
        tags: [],
        faqJson: Prisma.DbNull,
        requirements: Prisma.JsonNull,
        thumbnailUrl: null,
        mediaUrls: [],
        status: "ARCHIVED",
      },
    });
    counts.gigsScrubbed += gigScrub.count;
  }

  const gigsWithoutOrders = await prisma.gig.deleteMany({
    where: { freelancerId: userId, orders: { none: {} } },
  });
  counts.gigsScrubbed += gigsWithoutOrders.count;

  // Gig orders remain as financial/transaction records, but the free-text and
  // delivery fields are personal content. Clear the buyer's requirements,
  // revision note and delivery reference while retaining the order status,
  // charge, timestamps and content hash needed for settlement evidence.
  const gigOrderScrub = await prisma.gigOrder.updateMany({
    where: {
      OR: [{ clientId: userId }, { gig: { freelancerId: userId } }],
    },
    data: {
      requirementsAnswer: Prisma.DbNull,
      deliverableUrl: null,
      revisionRequestNote: null,
    },
  });
  counts.gigOrdersScrubbed += gigOrderScrub.count;

  // Deliverables uploaded against milestones.
  const deliverableScrub = await prisma.milestone.updateMany({
    where: { contract: { OR: [{ clientId: userId }, { freelancerId: userId }] } },
    data: { deliverableUrl: null },
  });

  // Portfolio and skills.
  const portfolioDeleted = await prisma.portfolioItem.deleteMany({
    where: { userId },
  });
  counts.portfolioItemsDeleted += portfolioDeleted.count;

  // Profile Studio: drafts, published snapshots and uploaded media bytes are
  // all personal content. Delete them explicitly even though `onDelete:
  // Cascade` would only fire if the User row itself were removed.
  const studioMediaDeleted = await prisma.profileStudioMedia.deleteMany({
    where: { userId },
  });
  counts.profileStudioMediaDeleted += studioMediaDeleted.count;
  const studioRevisionsDeleted = await prisma.profileStudioRevision.deleteMany({
    where: { userId },
  });
  counts.profileStudioRevisionsDeleted += studioRevisionsDeleted.count;
  const studioDeleted = await prisma.profileStudio.deleteMany({
    where: { userId },
  });
  counts.profileStudioDeleted += studioDeleted.count;

  const skillsDeleted = await prisma.userSkill.deleteMany({ where: { userId } });
  counts.skillsDeleted += skillsDeleted.count;

  // --- 3. Marketing and analytics ----------------------------------------
  //
  // Consent rows are never deleted: they are the record of what the user
  // agreed to. Marketing and analytics are revoked by appending a
  // `granted: false` row, which is how consent is expressed everywhere else
  // in this codebase.
  await prisma.consentRecord.createMany({
    data: [
      {
        userId,
        purpose: "marketing_communications",
        granted: false,
      },
      {
        userId,
        purpose: "analytics",
        granted: false,
      },
    ],
  });

  const notificationDeleted = await prisma.notification.deleteMany({
    where: { userId },
  });
  counts.notificationsDeleted += notificationDeleted.count;

  // Profile views are analytics in both directions: views the user made and
  // views of the user's profile.
  const profileViewsDeleted = await prisma.profileView.deleteMany({
    where: { OR: [{ viewerId: userId }, { targetUserId: userId }] },
  });
  counts.profileViewsDeleted += profileViewsDeleted.count;

  const featuredDeleted = await prisma.featuredLog.deleteMany({
    where: { userId },
  });
  counts.featuredLogsDeleted += featuredDeleted.count;

  // Behavioural analytics: the event log and the lifecycle rows derived from
  // it are personal data about the person, not compliance evidence. They go.
  const engagementDeleted = await prisma.engagementEvent.deleteMany({
    where: { userId },
  });
  counts.engagementEventsDeleted += engagementDeleted.count;

  const lifecycleDeleted = await prisma.userLifecycle.deleteMany({
    where: { userId },
  });
  counts.lifecycleRowsDeleted += lifecycleDeleted.count;

  // The lifecycle send log and the member's channel/mute choice are personal
  // data about the person, not compliance evidence. They go with the rest of
  // the behavioural data.
  const messageSendsDeleted = await prisma.messageSend.deleteMany({
    where: { userId },
  });
  counts.messageSendsDeleted += messageSendsDeleted.count;

  const notificationPreferencesDeleted = await prisma.notificationPreference.deleteMany({
    where: { userId },
  });
  counts.notificationPreferencesDeleted += notificationPreferencesDeleted.count;

  // Operational rows tied only to this person. Their database foreign keys
  // cascade when a User row is physically deleted, but compliant erasure
  // deliberately keeps that row, so each personal row has to go explicitly.
  //
  // SMS delivery evidence contains the phone captured for that send and the
  // provider outcome. It is marketing-delivery evidence, not the AML identity
  // record, so it goes. The account's own phone remains retained below as the
  // AML join key for this person's financial history.
  const [
    pushSubscriptions,
    workspaceReminders,
    savedTalent,
    chatEmailReminders,
    emailCodes,
    telegramBroadcastDeliveries,
    emailBroadcastDeliveries,
    smsBroadcastDeliveries,
  ] = await Promise.all([
    prisma.pushSubscription.deleteMany({ where: { userId } }),
    prisma.workspaceReminder.deleteMany({ where: { userId } }),
    prisma.savedTalent.deleteMany({
      where: { OR: [{ userId }, { talentId: userId }] },
    }),
    prisma.chatEmailReminder.deleteMany({ where: { userId } }),
    prisma.emailVerificationCode.deleteMany({
      where: { OR: [{ userId }, { email: user.email }] },
    }),
    prisma.telegramBroadcastDelivery.deleteMany({ where: { userId } }),
    prisma.broadcastEmailDelivery.deleteMany({ where: { userId } }),
    prisma.broadcastSmsDelivery.deleteMany({ where: { userId } }),
    prisma.conversationParticipant.updateMany({
      where: { userId },
      data: { lastReadAt: null },
    }),
  ]);
  counts.smsBroadcastDeliveriesDeleted = smsBroadcastDeliveries.count;
  counts.personalRecordsDeleted +=
    pushSubscriptions.count +
    workspaceReminders.count +
    savedTalent.count +
    chatEmailReminders.count +
    emailCodes.count +
    telegramBroadcastDeliveries.count +
    emailBroadcastDeliveries.count +
    smsBroadcastDeliveries.count;

  // --- 4. Credentials and auth artefacts ---------------------------------
  const [resetTokens, telegramCodes, phoneCodes] = await Promise.all([
    prisma.passwordResetToken.deleteMany({ where: { userId } }),
    prisma.telegramLoginCode.deleteMany({ where: { userId } }),
    prisma.phoneVerificationCode.deleteMany({ where: { userId } }),
  ]);
  counts.authArtefactsDeleted +=
    resetTokens.count + telegramCodes.count + phoneCodes.count;

  // --- 5. The account itself ---------------------------------------------
  //
  // The email is replaced rather than nulled (the column is unique and
  // non-null) and the password is randomised, so the old credentials cannot
  // be used to get back in. `isSuspended` plus a session-version bump closes
  // every session that is currently open.
  //
  // The UCID, phone, date of birth and Fayda biometric id are deliberately
  // NOT touched: they are the AML join keys for this person's financial
  // history, and the records that use them must stay usable.

  // The photo bytes are a separate table, so nulling `avatarUrl` alone would
  // leave the face on disk. Delete them first; the FK would only cascade when
  // the User row itself is deleted, and erasure deliberately keeps that row.
  const avatars = await prisma.userAvatar.deleteMany({ where: { userId } });
  counts.avatarsDeleted += avatars.count;

  const erasedEmail = `erased-${user.ucid}@${ERASED_EMAIL_DOMAIN}`;
  counts.profileFields += 1;

  // --- 6. Record what happened -------------------------------------------
  //
  // A staff-triggered erasure keeps the same privacy event but names the
  // administrator, their role and the mandatory reason. The actor field is
  // therefore the staff member for an admin action and the data subject for
  // a self-service request.
  //
  // The final account transition and its mandatory PRIVACY_DATA_ERASED row
  // commit together. If the audit insert fails, the account is not closed and
  // the API cannot report a successful erasure without durable evidence.
  const initiatedBy = context.initiatedBy ?? "DATA_SUBJECT";
  const auditActorUserId =
    initiatedBy === "ADMIN" ? context.actorUserId ?? userId : userId;

  await prisma.$transaction(
    async (tx) => {
      const currentTarget = await tx.user.findUnique({
        where: { id: userId },
        select: { email: true, staffRole: true },
      });
      if (!currentTarget || isErasedUserEmail(currentTarget.email)) {
        throw new ErasureStateChangedError(
          "The account was closed by another request before this erasure could finish.",
        );
      }
      if (currentTarget.staffRole) {
        throw new ErasureStateChangedError(
          "The target became a staff member while the erasure was running.",
        );
      }

      if (initiatedBy === "ADMIN") {
        const currentActor = await tx.user.findUnique({
          where: { id: auditActorUserId },
          select: { staffRole: true, isSuspended: true },
        });
        if (
          !currentActor ||
          currentActor.isSuspended ||
          currentActor.staffRole !== (context.actorRole ?? null)
        ) {
          throw new ErasureStateChangedError(
            "The administrator's role or account state changed while the erasure was running.",
          );
        }
      }

      // Recheck the live obligations at the final transition. The earlier
      // preflight prevents known blockers from starting erasure; this
      // serializable read also catches an obligation created while the
      // cleanup sequence was running.
      const finalBlockers = await findErasureBlockers(
        userId,
        initiatedBy === "ADMIN" ? "admin" : "member",
        tx,
      );
      if (finalBlockers.length > 0) {
        throw new ErasureBlockedError(
          "Erasure cannot proceed until the outstanding items below are resolved.",
          finalBlockers.map((blocker) => blocker.code),
        );
      }

      await tx.user.update({
        where: { id: userId },
        data: {
          email: erasedEmail,
          passwordHash: randomBytes(48).toString("hex"),
          passwordSetAt: null,
          firstName: "",
          lastName: "",
          displayName: null,
          bio: null,
          avatarUrl: null,
          avatarCdnUrls: Prisma.DbNull,
          primarySkillId: null,
          notificationSettings: Prisma.DbNull,
          guideProgress: Prisma.DbNull,
          languagePreference: "en",
          timezone: "Africa/Addis_Ababa",
          googleId: null,
          appleId: null,
          facebookId: null,
          telegramUserId: null,
          telegramChatId: null,
          emailVerified: false,
          emailVerifiedAt: null,
          emailBroadcastOptOutAt: null,
          // The retained `phone` is an AML join key, not a live broadcast
          // destination. Clearing its verification stamp ensures a closed
          // account cannot become SMS-eligible again even if later reactivated.
          phoneVerifiedAt: null,
          // Broadcast-channel choices are personal preference data. Clearing the
          // SMS flag does not erase `phone`, whose AML retention is documented
          // above and in the retained-category list below.
          smsBroadcastOptOutAt: null,
          lastActiveAt: null,
          profileViewCount: 0,
          lastFeaturedAt: null,
          isAvailableForWork: false,
          profileVisibility: "PRIVATE",
          profileCompleteness: 0,
          isSuspended: true,
          sessionVersion: { increment: 1 },
        },
      });

      // A queue worker or broadcast transaction that started before this
      // transaction may have written a fresh delivery row after the cleanup
      // phase above. Delete all such personal delivery evidence again inside
      // the closing transaction; updateMany-only workers can never recreate it.
      const [lateTelegramDeliveries, lateEmailDeliveries, lateSmsDeliveries] =
        await Promise.all([
          tx.telegramBroadcastDelivery.deleteMany({ where: { userId } }),
          tx.broadcastEmailDelivery.deleteMany({ where: { userId } }),
          tx.broadcastSmsDelivery.deleteMany({ where: { userId } }),
        ]);
      counts.personalRecordsDeleted +=
        lateTelegramDeliveries.count + lateEmailDeliveries.count + lateSmsDeliveries.count;
      counts.smsBroadcastDeliveriesDeleted += lateSmsDeliveries.count;

      await recordAuditEvent({
        userId: auditActorUserId,
        eventType: "PRIVACY_DATA_ERASED",
        entityType: "User",
        entityId: userId,
        metadata: {
          ucid: user.ucid,
          performedAt: performedAt.toISOString(),
          erased: counts,
          retainedCategories: RETAINED_CATEGORIES,
          initiatedBy,
          ...(initiatedBy === "ADMIN"
            ? { targetUserId: userId, reason: context.reason ?? "" }
            : {}),
        },
        actorRole: context.actorRole ?? null,
        requestId: context.requestId,
        ipAddress: context.ipAddress ?? null,
        previousState: { isSuspended: user.isSuspended, accountClosed: false },
        newState: {
          isSuspended: true,
          accountClosed: true,
          personalDataErased: true,
        },
        tx,
      });
    },
    { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
  );

  // Tell the user it happened, from inside the platform. The wording is
  // deliberately accurate for both entry points: the account may have been
  // closed by its owner or by an administrator.
  //
  // The account is already closed and PRIVACY_DATA_ERASED is already durable
  // at this point. A Redis outage must therefore not turn a completed erasure
  // into a failed API response: the caller would retry, receive
  // ACCOUNT_ALREADY_CLOSED, and never receive the successful result.
  try {
    await notificationQueue.add("account-erased", {
      userId,
      message:
        "Your personal data has been erased and your account has been closed. " +
        "Financial and AML records are retained as Ethiopian law requires.",
      metadata: { performedAt: performedAt.toISOString(), initiatedBy },
    });
  } catch (err) {
    logger.error(
      { err, userId },
      "Account erasure completed but the account-erased notification could not be queued",
    );
  }

  logger.info(
    { userId, counts },
    "PDPP erasure completed — personal content destroyed, AML records retained",
  );

  return {
    performedAt: performedAt.toISOString(),
    erased: counts,
    retained: RETAINED_CATEGORIES,
    accountClosed: true,
  };
}

/**
 * The categories of data an erasure request does NOT destroy, and why.
 *
 * Returned to the data subject in the erasure result so the answer is never
 * a bare "done": they are told exactly what was kept.
 */
export const RETAINED_CATEGORIES = [
  "Identity evidence: UCID, date of birth, Fayda biometric id, phone number",
  "KYC record and uploaded KYC documents",
  "Wallet balance, top-ups, withdrawals and payment transactions",
  "Double-entry ledger journals and entries",
  "Audit log (ten-year retention)",
  "Transaction monitoring flags and suspicious-transaction report records",
  "Consent history",
  "Contracts, milestones, disputes and dispute evidence",
  "Gig order transactions, settlement status and deliverable hashes",
  "Profile reports, abuse findings and staff moderation notes",
  "Reviews written about the user by other people",
] as const;
