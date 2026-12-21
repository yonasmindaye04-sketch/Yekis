// === IMPORTS ===
import { z } from "zod";
import type {
  CreateJobInput,
  JobSearchQuery,
  UpdateJobInput,
} from "../../schemas";
import { MilestonePlanItem } from "../../schemas";
import { prisma } from "../../lib/prisma.js";
import { recordAuditEvent } from "../../lib/audit.js";
import { logger } from "../../lib/logger.js";
import { track } from "../../lib/engagement/events.js";
import { broadcastToChannel } from "../../lib/socket.js";
import { notificationQueue } from "../../queue/queues.js";
import {
  isSearchConfigured,
  indexJob,
  searchText,
} from "../search/searchIndex.service.js";
import { recalculateUserStats } from "../profiles/profile.service.js";
import { enqueueJobAnnouncement } from "../publishing/publishing.service.js";

// === MAIN FUNCTIONS ===
export class ForbiddenRoleError extends Error {}
export class JobNotFoundError extends Error {}
export class InvalidJobStateError extends Error {}
export class JobValidationError extends Error {}

const StoredMilestonePlan = z.array(MilestonePlanItem);

function readStoredMilestonePlan(value: unknown): MilestonePlanItem[] {
  const parsed = StoredMilestonePlan.safeParse(value);
  return parsed.success ? parsed.data : [];
}

function assertMilestonePlanFitsBudget(params: {
  milestones: MilestonePlanItem[];
  budgetMinMinor: number;
  budgetMaxMinor: number;
  deadline: Date;
}) {
  if (params.budgetMaxMinor < params.budgetMinMinor) {
    throw new JobValidationError(
      "budgetMax must be greater than or equal to budgetMin.",
    );
  }

  // Legacy rows may have an empty plan. A caller that supplies one — and every
  // new brief does — must keep it inside the budget the brief advertises.
  if (params.milestones.length === 0) return;

  const planMinor = params.milestones.reduce(
    (sum, milestone) => sum + milestone.amount.amountMinor,
    0,
  );
  if (
    planMinor < params.budgetMinMinor ||
    planMinor > params.budgetMaxMinor
  ) {
    throw new JobValidationError(
      "The suggested milestone plan must add up to an amount inside the budget range.",
    );
  }

  const deadlineMs = params.deadline.getTime();
  for (const milestone of params.milestones) {
    if (new Date(`${milestone.dueDate}T00:00:00.000Z`).getTime() > deadlineMs) {
      throw new JobValidationError(
        "A milestone due date cannot be after the brief deadline.",
      );
    }
  }
}

/** Clients (CLIENT or BOTH) post jobs. Freelancer-only accounts cannot. */
export async function createJob(params: {
  clientId: string;
  clientRole: string;
  input: CreateJobInput;
}) {
  if (params.clientRole !== "CLIENT" && params.clientRole !== "BOTH") {
    throw new ForbiddenRoleError("Only client accounts can post jobs.");
  }

  assertMilestonePlanFitsBudget({
    milestones: params.input.proposedMilestones,
    budgetMinMinor: params.input.budgetMin.amountMinor,
    budgetMaxMinor: params.input.budgetMax.amountMinor,
    deadline: new Date(params.input.deadline),
  });

  const job = await prisma.job.create({
    data: {
      clientId: params.clientId,
      title: params.input.title,
      category: params.input.category,
      description: params.input.description,
      budgetMinMinor: params.input.budgetMin.amountMinor,
      budgetMaxMinor: params.input.budgetMax.amountMinor,
      deadline: new Date(params.input.deadline),
      proposedMilestones: params.input.proposedMilestones,
    },
  });

  await recordAuditEvent({
    userId: params.clientId,
    eventType: "JOB_POSTED",
    entityType: "Job",
    entityId: job.id,
    metadata: { category: job.category },
  });

  // Search index upsert â€” no-op unless OPENSEARCH_URL is configured.
  await indexJob(job);

  try {
    await recalculateUserStats(params.clientId);
  } catch (err) {
    logger.warn(
      { err, jobId: job.id, clientId: params.clientId },
      "Failed to recalculate user stats after job creation",
    );
  }

  // The job board is a public feed: every signed-in user may subscribe to the
  // `jobs` channel, so one broadcast reaches every open tab immediately. The
  // sidebar dot and the notification chime both key off this event, which is
  // why a new job no longer waits for the next poll.
  broadcastToChannel("jobs", "jobs:new", {
    job: {
      id: job.id,
      clientId: job.clientId,
      title: job.title,
      category: job.category,
      description: job.description,
      budgetMinMinor: job.budgetMinMinor,
      budgetMaxMinor: job.budgetMaxMinor,
      deadline: job.deadline,
      status: job.status,
      createdAt: job.createdAt,
      proposedMilestones: job.proposedMilestones,
    },
  });

  track({
    userId: params.clientId,
    role: "CLIENT",
    eventName: "job.posted",
    metadata: { jobId: job.id, category: job.category },
  });

  // Publish pipeline: a brief is public the instant it is created, so the
  // marketplace channels are told here. Queued after the row committed, never
  // allowed to fail the post the client just made, and off unless
  // PUBLISH_CHANNEL_ANNOUNCEMENTS is on.
  await enqueueJobAnnouncement(job.id);

  return job;
}

/**
 * Edit a published brief.
 *
 * Only the posting client may edit it, and only while it is still OPEN. Once
 * a proposal is accepted the Job becomes IN_PROGRESS and its scope is part of
 * a signed contract — changing it from here would rewrite what the freelancer
 * agreed to. Changes at that point belong in a formal change order.
 *
 * The service validates the *merged* values, not just the supplied patch:
 * raising the ceiling alone can still leave the stored milestone plan outside
 * the new range, and shortening the deadline can leave a milestone due after
 * it.
 */
export async function updateJob(params: {
  jobId: string;
  requestingUserId: string;
  input: UpdateJobInput;
}) {
  const job = await prisma.job.findUnique({ where: { id: params.jobId } });
  if (!job) throw new JobNotFoundError();
  if (job.clientId !== params.requestingUserId) {
    throw new ForbiddenRoleError("Not your job posting.");
  }
  if (job.status !== "OPEN") {
    throw new InvalidJobStateError(
      `Cannot edit a job in status ${job.status}.`,
    );
  }

  const budgetMinMinor =
    params.input.budgetMin?.amountMinor ?? job.budgetMinMinor;
  const budgetMaxMinor =
    params.input.budgetMax?.amountMinor ?? job.budgetMaxMinor;
  const deadline = params.input.deadline
    ? new Date(params.input.deadline)
    : job.deadline;
  const proposedMilestones =
    params.input.proposedMilestones ??
    readStoredMilestonePlan(job.proposedMilestones);

  assertMilestonePlanFitsBudget({
    milestones: proposedMilestones,
    budgetMinMinor,
    budgetMaxMinor,
    deadline,
  });

  const updated = await prisma.job.update({
    where: { id: job.id },
    data: {
      ...(params.input.title !== undefined
        ? { title: params.input.title }
        : {}),
      ...(params.input.category !== undefined
        ? { category: params.input.category }
        : {}),
      ...(params.input.description !== undefined
        ? { description: params.input.description }
        : {}),
      ...(params.input.budgetMin !== undefined
        ? { budgetMinMinor }
        : {}),
      ...(params.input.budgetMax !== undefined
        ? { budgetMaxMinor }
        : {}),
      ...(params.input.deadline !== undefined ? { deadline } : {}),
      ...(params.input.proposedMilestones !== undefined
        ? { proposedMilestones }
        : {}),
    },
  });

  await recordAuditEvent({
    userId: params.requestingUserId,
    eventType: "JOB_UPDATED",
    entityType: "Job",
    entityId: updated.id,
    metadata: { fields: Object.keys(params.input) },
  });

  // The search index, the live job board and anyone who already bid all need
  // to see the new brief. A proposal submitted against the old text must not
  // silently become a bid on different scope.
  await indexJob(updated);
  broadcastToChannel("jobs", "jobs:updated", {
    job: {
      id: updated.id,
      clientId: updated.clientId,
      title: updated.title,
      category: updated.category,
      description: updated.description,
      budgetMinMinor: updated.budgetMinMinor,
      budgetMaxMinor: updated.budgetMaxMinor,
      deadline: updated.deadline,
      status: updated.status,
      createdAt: updated.createdAt,
      proposedMilestones: updated.proposedMilestones,
    },
  });

  const activeProposals = await prisma.proposal.findMany({
    where: {
      jobId: updated.id,
      status: { in: ["SUBMITTED", "SHORTLISTED"] },
    },
    select: { freelancerId: true },
  });
  const recipients = [...new Set(activeProposals.map((p) => p.freelancerId))];
  try {
    await Promise.all(
      recipients.map((userId) =>
        notificationQueue.add("job-updated", {
          userId,
          type: "job-updated",
          message: `The brief "${updated.title}" was updated. Review the latest scope before it is awarded.`,
          metadata: { jobId: updated.id },
        }),
      ),
    );
  } catch (err) {
    // The edit is already committed and visible. A notification outage must
    // not turn a successful save into an error the client tries to repeat.
    logger.error(
      { err, jobId: updated.id },
      "Could not notify bidders about the updated brief",
    );
  }

  return updated;
}

export async function searchJobs(query: JobSearchQuery & { q?: string }) {
  // OpenSearch path (typo-tolerant, relevance-scored) when configured; the
  // Postgres path below remains the fallback so search never hard-fails.
  if (isSearchConfigured() && query.q) {
    const hits = await searchText("jobs", query.q, 100);
    if (hits) {
      const ids = hits.map((h) => h.id);
      const byId = new Map(hits.map((h) => [h.id, h.score]));
      const rows = await prisma.job.findMany({
        where: {
          id: { in: ids },
          status: query.status,
          ...(query.category ? { category: query.category } : {}),
        },
        include: { _count: { select: { proposals: true } } },
      });
      const sorted = rows
        .sort((a, b) => (byId.get(b.id) ?? 0) - (byId.get(a.id) ?? 0))
        .slice((query.page - 1) * query.pageSize, query.page * query.pageSize);
      return {
        items: sorted,
        total: rows.length,
        page: query.page,
        pageSize: query.pageSize,
      };
    }
  }

  const where = {
    ...(query.category ? { category: query.category } : {}),
    status: query.status,
  };

  const [items, total] = await prisma.$transaction([
    prisma.job.findMany({
      where,
      orderBy: { createdAt: "desc" },
      skip: (query.page - 1) * query.pageSize,
      take: query.pageSize,
      include: { _count: { select: { proposals: true } } },
    }),
    prisma.job.count({ where }),
  ]);

  return { items, total, page: query.page, pageSize: query.pageSize };
}

/**
 * Which freelancer skill categories are relevant to each job category.
 * A freelancer matches a brief when one of their skills falls in one of these.
 */
const JOB_TO_SKILL_CATEGORIES: Record<string, string[]> = {
  WEB_APP_DEVELOPMENT: ["DEVELOPMENT", "ENGINEERING"],
  GRAPHIC_DESIGN: ["DESIGN"],
  DIGITAL_MARKETING: ["MARKETING"],
  CONTENT_WRITING: ["WRITING"],
  TRANSLATION: ["TRANSLATION"],
  DATA_ENTRY: ["DATA_ENTRY"],
  VIDEO_PRODUCTION: ["VIDEO_AUDIO"],
  ACCOUNTING_BOOKKEEPING: ["BUSINESS"],
  LEGAL_RESEARCH: ["OTHER"],
  DATA_ANALYTICS: ["DATA_ENTRY", "ENGINEERING"],
};

/** Freelancers at or above this profile completeness also see briefs outside their skills. */
export const HIGH_COMPLETENESS_THRESHOLD = 80;

const FEED_CANDIDATE_LIMIT = 200;

/**
 * Personalised open-brief feed for a freelancer.
 *
 * 1. Briefs whose category matches the freelancer's skills come first, ranked by
 *    skill strength (primary skill counts double), profile completeness and recency.
 * 2. Freelancers with a high profile completeness (>= HIGH_COMPLETENESS_THRESHOLD)
 *    then see the remaining open briefs, after the matches.
 * 3. A freelancer with no skills yet gets the plain recent list, flagged
 *    `matchingAvailable: false` so the UI can prompt them to add skills.
 */
export async function getFreelancerFeed(params: {
  userId: string;
  page: number;
  pageSize: number;
}) {
  const user = await prisma.user.findUnique({
    where: { id: params.userId },
    select: {
      profileCompleteness: true,
      primarySkillId: true,
      primarySkill: { select: { category: true } },
      skills: { select: { skill: { select: { id: true, category: true } } } },
    },
  });
  if (!user) throw new JobNotFoundError();

  const completeness = user.profileCompleteness ?? 0;
  const isHighCompleteness = completeness >= HIGH_COMPLETENESS_THRESHOLD;

  // Skill count per category; the primary skill's category counts double.
  const skillCountByCategory = new Map<string, number>();
  for (const { skill } of user.skills) {
    skillCountByCategory.set(
      skill.category,
      (skillCountByCategory.get(skill.category) ?? 0) + 1,
    );
  }
  if (user.primarySkill) {
    const cat = user.primarySkill.category;
    skillCountByCategory.set(cat, (skillCountByCategory.get(cat) ?? 0) + 2);
  }
  const hasSkills = skillCountByCategory.size > 0;

  const candidates = await prisma.job.findMany({
    where: { status: "OPEN" },
    orderBy: { createdAt: "desc" },
    take: FEED_CANDIDATE_LIMIT,
    include: { _count: { select: { proposals: true } } },
  });

  const now = Date.now();
  const scored = candidates.map((job) => {
    const relevantCategories = JOB_TO_SKILL_CATEGORIES[job.category] ?? [];
    let skillStrength = 0;
    for (const cat of relevantCategories) {
      skillStrength += skillCountByCategory.get(cat) ?? 0;
    }
    const matched = skillStrength > 0;
    const ageDays = (now - job.createdAt.getTime()) / 86_400_000;
    const recencyScore = Math.max(0, 10 - ageDays); // up to 10, decays over 10 days
    const score =
      (matched ? 100 + Math.min(skillStrength, 10) * 5 : 0) +
      completeness * 0.2 + // up to +20 for a complete profile
      recencyScore;
    return { job, matched, score };
  });

  let visible = scored;
  if (hasSkills) {
    visible = scored.filter(
      (s) => s.matched || isHighCompleteness,
    );
  }

  visible.sort((a, b) => {
    if (a.matched !== b.matched) return a.matched ? -1 : 1;
    return b.score - a.score;
  });

  const start = (params.page - 1) * params.pageSize;
  const pageItems = visible.slice(start, start + params.pageSize);

  return {
    items: pageItems.map(({ job, matched, score }) => ({
      ...job,
      matchScore: Math.round(score),
      matchedSkills: matched,
    })),
    total: visible.length,
    page: params.page,
    pageSize: params.pageSize,
    matchingAvailable: hasSkills,
  };
}

export async function getJobById(jobId: string) {
  const job = await prisma.job.findUnique({ where: { id: jobId } });
  if (!job) throw new JobNotFoundError();
  return job;
}

/** Only the posting client can cancel, and only while still OPEN (no accepted proposal yet). */
export async function cancelJob(params: {
  jobId: string;
  requestingUserId: string;
}) {
  const job = await prisma.job.findUnique({ where: { id: params.jobId } });
  if (!job) throw new JobNotFoundError();
  if (job.clientId !== params.requestingUserId)
    throw new ForbiddenRoleError("Not your job posting.");
  if (job.status !== "OPEN") {
    throw new InvalidJobStateError(
      `Cannot cancel a job in status ${job.status}.`,
    );
  }

  const updated = await prisma.job.update({
    where: { id: job.id },
    data: { status: "CANCELLED" },
  });

  await recordAuditEvent({
    userId: params.requestingUserId,
    eventType: "JOB_CANCELLED",
    entityType: "Job",
    entityId: job.id,
  });

  return updated;
}
