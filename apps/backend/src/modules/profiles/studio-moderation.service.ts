// === IMPORTS ===
import { prisma } from "../../lib/prisma.js";
import { recordAuditEvent } from "../../lib/audit.js";
import { sanitizeContactInfo } from "../../middleware/circumvention.middleware.js";
import { ProfileStudioDraftSchema } from "../../schemas.js";

// === TYPES ===
export interface ModerationIssue {
  severity: "high" | "medium" | "low";
  kind: "off_platform_contact" | "external_media";
  field: string;
  preview: string;
}

export interface StudioModerationInspection {
  publishedRevision: number | null;
  hiddenAt: string | null;
  hiddenReason: string | null;
  issues: ModerationIssue[];
  preview: unknown | null;
}

// === HELPERS ===
function maskContact(raw: string): string {
  return raw
    .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, "[email]")
    .replace(/\+?\d[\d\s().-]{7,}\d/g, "[phone]");
}

function inspectText(
  issues: ModerationIssue[],
  field: string,
  value: unknown,
  maxPreview = 120,
): void {
  if (typeof value !== "string" || !value.trim()) return;
  const sanitized = sanitizeContactInfo(value).sanitized;
  if (sanitized === value) return;
  issues.push({
    severity: "high",
    kind: "off_platform_contact",
    field,
    preview: maskContact(value).slice(0, maxPreview),
  });
}

function inspectMedia(
  issues: ModerationIssue[],
  field: string,
  media: { url?: unknown; alt?: unknown } | undefined,
): void {
  if (!media) return;
  if (
    typeof media.url === "string" &&
    /^https?:\/\//i.test(media.url) &&
    !media.url.startsWith("/api/v1/users/studio/media/")
  ) {
    issues.push({
      severity: "low",
      kind: "external_media",
      field,
      preview: media.url.slice(0, 120),
    });
  }
  inspectText(issues, `${field}.alt`, media.alt);
}

function inspectDraft(draft: Record<string, unknown>): ModerationIssue[] {
  const issues: ModerationIssue[] = [];
  inspectText(issues, "headline", draft.headline);
  const content =
    draft.content && typeof draft.content === "object"
      ? (draft.content as Record<string, unknown>)
      : {};
  for (const [key, value] of Object.entries(content)) {
    inspectText(issues, `content.${key}`, value);
  }
  const cover =
    draft.cover && typeof draft.cover === "object"
      ? (draft.cover as { media?: { url?: unknown; alt?: unknown } })
      : undefined;
  inspectMedia(issues, "cover.media", cover?.media);

  const projects = Array.isArray(draft.projects) ? draft.projects : [];
  projects.forEach((project, index) => {
    if (!project || typeof project !== "object") return;
    const item = project as Record<string, unknown>;
    for (const key of [
      "title",
      "summary",
      "description",
      "category",
      "role",
      "tools",
      "challenge",
      "solution",
      "outcome",
    ]) {
      inspectText(issues, `projects[${index}].${key}`, item[key]);
    }
    inspectMedia(
      issues,
      `projects[${index}].cover`,
      item.cover as { url?: unknown; alt?: unknown } | undefined,
    );
    const gallery = Array.isArray(item.gallery) ? item.gallery : [];
    gallery.forEach((image, imageIndex) =>
      inspectMedia(
        issues,
        `projects[${index}].gallery[${imageIndex}]`,
        image as { url?: unknown; alt?: unknown } | undefined,
      ),
    );
  });

  return issues;
}

// === MAIN FUNCTIONS ===

/** Builds a staff-only moderation view of a member's published profile design. */
export async function inspectProfileStudio(
  targetUserId: string,
): Promise<StudioModerationInspection> {
  const user = await prisma.user.findUnique({
    where: { id: targetUserId },
    select: { id: true },
  });
  if (!user) {
    throw Object.assign(new Error("User not found."), { statusCode: 404 });
  }
  const studio = await prisma.profileStudio.findUnique({
    where: { userId: targetUserId },
    select: {
      draft: true,
      publishedRevision: true,
      hiddenAt: true,
      hiddenReason: true,
    },
  });

  // Staff review the live public snapshot when one exists. A working draft may
  // contain unpublished text, so the raw draft is never returned to staff.
  let snapshotDraft: unknown = null;
  if (studio?.publishedRevision) {
    const snapshot = await prisma.profileStudioRevision.findFirst({
      where: { userId: targetUserId, revision: studio.publishedRevision },
      select: { draft: true },
    });
    snapshotDraft = snapshot?.draft ?? null;
  }
  const draft = snapshotDraft;
  const issues =
    draft && typeof draft === "object"
      ? inspectDraft(draft as Record<string, unknown>)
      : [];
  return {
    preview: draft ?? null,
    publishedRevision: studio?.publishedRevision ?? null,
    hiddenAt: studio?.hiddenAt?.toISOString() ?? null,
    hiddenReason: studio?.hiddenReason ?? null,
    issues,
  };
}

/** Hides the public studio snapshot while retaining the member's private draft. */
export async function hideProfileStudioForModeration(params: {
  targetUserId: string;
  actorUserId: string;
  actorRole: string | null;
  reason: string;
  reportId?: string;
}) {
  const studio = await prisma.profileStudio.findUnique({
    where: { userId: params.targetUserId },
    select: { id: true, hiddenAt: true, publishedRevision: true },
  });
  if (!studio) {
    return { hidden: false, alreadyHidden: false };
  }
  const reason = params.reason.trim().slice(0, 300);
  if (studio.hiddenAt) {
    return { hidden: true, alreadyHidden: true };
  }
  await prisma.$transaction(async (tx) => {
    await tx.profileStudio.update({
      where: { id: studio.id },
      data: {
        hiddenAt: new Date(),
        hiddenByStaffId: params.actorUserId,
        hiddenReason: reason || "Hidden by moderation.",
      },
    });
    await recordAuditEvent({
      userId: params.actorUserId,
      actorRole: params.actorRole,
      eventType: "PROFILE_STUDIO_HIDDEN",
      entityType: "ProfileStudio",
      entityId: studio.id,
      previousState: { hidden: false },
      newState: { hidden: true, hiddenReason: reason || "Hidden by moderation." },
      metadata: {
        targetUserId: params.targetUserId,
        publishedRevision: studio.publishedRevision,
        reportId: params.reportId,
      },
      tx,
    });
  });
  return { hidden: true, alreadyHidden: false };
}

/** Clears a prior takedown when a report is closed with no action. */
export async function restoreProfileStudioForModeration(params: {
  targetUserId: string;
  actorUserId: string;
  actorRole: string | null;
  reason?: string;
}) {
  const studio = await prisma.profileStudio.findUnique({
    where: { userId: params.targetUserId },
    select: { id: true, hiddenAt: true },
  });
  if (!studio || !studio.hiddenAt) {
    return { restored: false };
  }
  await prisma.$transaction(async (tx) => {
    await tx.profileStudio.update({
      where: { id: studio.id },
      data: {
        hiddenAt: null,
        hiddenByStaffId: null,
        hiddenReason: null,
      },
    });
    await recordAuditEvent({
      userId: params.actorUserId,
      actorRole: params.actorRole,
      eventType: "PROFILE_STUDIO_RESTORED",
      entityType: "ProfileStudio",
      entityId: studio.id,
      previousState: { hidden: true },
      newState: { hidden: false },
      metadata: {
        targetUserId: params.targetUserId,
        reason: params.reason,
      },
      tx,
    });
  });
  return { restored: true };
}

/** Re-sanitizes a stored draft after schema changes (used by diagnostics). */
export function validateStoredStudioDraft(draft: unknown): boolean {
  return ProfileStudioDraftSchema.safeParse(draft).success;
}
