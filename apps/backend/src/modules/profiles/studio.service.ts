// === IMPORTS ===
import { prisma } from "../../lib/prisma.js";
import { sanitizeContactInfo } from "../../middleware/circumvention.middleware.js";
import {
  PROFILE_STUDIO_SECTION_IDS,
  ProfileStudioDraftSchema,
  type ProfileStudioDraftInput,
} from "../../schemas.js";
import { detectImageContentType } from "./avatar.service.js";
import { track } from "../../lib/engagement/events.js";

// === TYPES ===
export type StudioDraft = ProfileStudioDraftInput;
export type StudioMedia = { id: string; url: string; alt: string };

export interface StudioProfileSummary {
  id: string;
  displayName: string;
  avatarUrl?: string | null;
  primarySkill?: string;
  verified: boolean;
  verificationLabel?: string;
  available: boolean;
  skills: Array<{ id: string; name: string; primary?: boolean }>;
  stats?: {
    rating: number | null;
    reviewCount: number;
    jobsCompleted: number;
    earnedRange: string;
    memberSince: string;
  };
}

export interface PublicStudioDraft {
  draft: StudioDraft;
  revision: number;
  publishedAt: string | null;
  /** True when the draft was synthesized because the member has not published. */
  isDefault: boolean;
}

export class StudioError extends Error {
  constructor(
    message: string,
    readonly statusCode: number,
    readonly code = "PROFILE_STUDIO_ERROR",
  ) {
    super(message);
    this.name = "StudioError";
  }
}

export const MEDIA_URL_PREFIX = "/api/v1/users/studio/media/";
export const MAX_STUDIO_MEDIA_BYTES = 10 * 1024 * 1024;
export const MAX_STUDIO_MEDIA_PER_USER = 40;
export const MAX_STUDIO_MEDIA_TOTAL_BYTES = 60 * 1024 * 1024;

const MEDIA_ID_RE = /^[a-z0-9]{20,40}$/;
const MAX_SNAPSHOTS = 20;
const SAFE_MEDIA_URL_RE = /^\/api\/v1\/users\/studio\/media\/[a-z0-9]{20,40}$/;
const EXTERNAL_MEDIA_URL_RE = /^https:\/\/[^\s<>"']+$/i;

// === HELPERS ===

/** Returns true for an image URL the studio is allowed to render or store. */
export function isAllowedStudioMediaUrl(raw: string): boolean {
  return SAFE_MEDIA_URL_RE.test(raw) || EXTERNAL_MEDIA_URL_RE.test(raw);
}

/** The deterministic history default used by a member who has never published. */
export function defaultStudioDraft(bio?: string | null): StudioDraft {
  return {
    version: 1,
    template: "classic",
    accent: "green",
    density: "balanced",
    typography: "modern",
    avatarShape: "circle",
    mediaShape: "soft",
    portfolioLayout: "grid",
    headline: "",
    cover: {
      preset: "none",
      height: "medium",
      position: 50,
    },
    content: {
      about: bio ?? "",
      services: "",
      experience: "",
      education: "",
      certifications: "",
      languages: "",
    },
    sections: PROFILE_STUDIO_SECTION_IDS.map((id) => ({
      id,
      visible: ["about", "skills", "portfolio", "reviews"].includes(id),
    })),
    projects: [],
  };
}

function cleanText(value: string): string {
  return sanitizeContactInfo(value).sanitized;
}

function validateMediaUrl(url: string, field: string): void {
  if (!isAllowedStudioMediaUrl(url)) {
    throw new StudioError(
      `${field} must be an uploaded studio image or an https URL.`,
      400,
      "INVALID_MEDIA_URL",
    );
  }
}

/**
 * Sanitizes and validates a studio draft. This is applied on both draft saves
 * and publishing so the public snapshot can never carry off-platform contact
 * text or an unapproved media URL.
 */
export function prepareStudioDraft(input: unknown): StudioDraft {
  const parsed = ProfileStudioDraftSchema.safeParse(input);
  if (!parsed.success) {
    const first = parsed.error.issues[0];
    throw new StudioError(
      first?.message ?? "The profile design is invalid.",
      400,
      "VALIDATION_FAILED",
    );
  }

  const draft = parsed.data;
  // Reviews are platform-managed and always visible in the public renderer.
  const reviewsSection = draft.sections.find((section) => section.id === "reviews");
  if (reviewsSection) reviewsSection.visible = true;
  draft.headline = cleanText(draft.headline);
  draft.content.about = cleanText(draft.content.about);
  draft.content.services = cleanText(draft.content.services);
  draft.content.experience = cleanText(draft.content.experience);
  draft.content.education = cleanText(draft.content.education);
  draft.content.certifications = cleanText(draft.content.certifications);
  draft.content.languages = cleanText(draft.content.languages);

  if (draft.cover.media) {
    validateMediaUrl(draft.cover.media.url, "Cover image");
    draft.cover.media.alt = cleanText(draft.cover.media.alt).slice(0, 300);
    draft.cover.media.id = draft.cover.media.id.slice(0, 120);
  }

  for (const project of draft.projects) {
    project.title = cleanText(project.title).slice(0, 120);
    project.summary = cleanText(project.summary).slice(0, 300);
    project.description = cleanText(project.description).slice(0, 4000);
    project.category = cleanText(project.category).slice(0, 80);
    project.role = cleanText(project.role).slice(0, 100);
    project.tools = cleanText(project.tools).slice(0, 300);
    project.challenge = cleanText(project.challenge).slice(0, 1500);
    project.solution = cleanText(project.solution).slice(0, 1500);
    project.outcome = cleanText(project.outcome).slice(0, 1500);

    if (project.cover) {
      validateMediaUrl(project.cover.url, "Project cover");
      project.cover.alt = cleanText(project.cover.alt).slice(0, 300);
      project.cover.id = project.cover.id.slice(0, 120);
    }
    for (const image of project.gallery) {
      validateMediaUrl(image.url, "Gallery image");
      image.alt = cleanText(image.alt).slice(0, 300);
      image.id = image.id.slice(0, 120);
    }
  }

  // Reviews are platform-managed and stay visible in the renderer even if a
  // stale client marks the section hidden; no rejection is needed for that UI
  // detail, but the public renderer always includes reviews.
  return draft;
}

/** Builds the default draft from existing portfolio rows for first-time editors. */
function defaultDraftFromPortfolio(
  bio: string | null,
  portfolio: Array<{
    id: string;
    title: string;
    description?: string | null;
    thumbnailUrl?: string | null;
  }>,
): StudioDraft {
  const draft = defaultStudioDraft(bio);
  draft.projects = portfolio.map((item) => ({
    id: item.id,
    title: cleanText(item.title).slice(0, 120),
    summary: cleanText(item.description ?? "")
      .slice(0, 220)
      .trim() || cleanText(item.title).slice(0, 300),
    description: cleanText(item.description ?? "").slice(0, 4000),
    category: "",
    role: "",
    tools: "",
    challenge: "",
    solution: "",
    outcome: "",
    featured: false,
    gallery: [],
    cover: item.thumbnailUrl
      ? (() => {
          const media = {
            id: `existing-${item.id}`,
            url: item.thumbnailUrl,
            alt: item.title,
          };
          return isAllowedStudioMediaUrl(item.thumbnailUrl) ? media : undefined;
        })()
      : undefined,
  }));
  return draft;
}

function coerceDraft(value: unknown, bio?: string | null): StudioDraft {
  const parsed = ProfileStudioDraftSchema.safeParse(value);
  return parsed.success ? parsed.data : defaultStudioDraft(bio);
}

function verifyOwnedMedia(userId: string, draft: StudioDraft): Promise<void> {
  const ids = new Set<string>();
  const collect = (url: string) => {
    if (url.startsWith(MEDIA_URL_PREFIX)) {
      ids.add(url.slice(MEDIA_URL_PREFIX.length));
    }
  };
  if (draft.cover.media) collect(draft.cover.media.url);
  for (const project of draft.projects) {
    if (project.cover) collect(project.cover.url);
    for (const image of project.gallery) collect(image.url);
  }
  if (ids.size === 0) return Promise.resolve();

  return prisma.profileStudioMedia
    .findMany({
      where: { id: { in: [...ids] }, userId },
      select: { id: true },
    })
    .then((rows) => {
      if (rows.length !== ids.size) {
        throw new StudioError(
          "One or more studio images do not belong to this account.",
          400,
          "INVALID_MEDIA_OWNERSHIP",
        );
      }
    });
}

async function assertMediaQuota(userId: string, incomingBytes: number): Promise<void> {
  const [count, total] = await Promise.all([
    prisma.profileStudioMedia.count({ where: { userId } }),
    prisma.profileStudioMedia.aggregate({
      where: { userId },
      _sum: { sizeBytes: true },
    }),
  ]);
  if (count >= MAX_STUDIO_MEDIA_PER_USER) {
    throw new StudioError(
      `A profile can store at most ${MAX_STUDIO_MEDIA_PER_USER} images. Remove an image before uploading another.`,
      400,
      "MEDIA_QUOTA_EXCEEDED",
    );
  }
  if ((total._sum.sizeBytes ?? 0) + incomingBytes > MAX_STUDIO_MEDIA_TOTAL_BYTES) {
    throw new StudioError(
      "Your profile image storage limit (60 MB) has been reached.",
      400,
      "MEDIA_STORAGE_EXCEEDED",
    );
  }
}

// === MAIN FUNCTIONS ===

/** Loads the editable workspace for the signed-in user. */
export async function getStudioWorkspace(userId: string) {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: {
      id: true,
      bio: true,
      profileVisibility: true,
      portfolioItems: {
        where: { isActive: true },
        orderBy: { displayOrder: "asc" },
        select: { id: true, title: true, description: true, thumbnailUrl: true },
      },
    },
  });
  if (!user) throw new StudioError("User not found.", 404, "USER_NOT_FOUND");

  const studio = await prisma.profileStudio.upsert({
    where: { userId },
    create: {
      userId,
      draft: prepareStudioDraft(
        defaultDraftFromPortfolio(user.bio, user.portfolioItems),
      ) as object,
      revision: 1,
    },
    update: {},
  });
  const draft = coerceDraft(studio.draft, user.bio);

  return {
    draft,
    revision: studio.revision,
    publishedRevision: studio.publishedRevision,
    publishedAt: studio.publishedAt?.toISOString() ?? null,
    profileVisibility: user.profileVisibility,
    moderationHidden: Boolean(studio.hiddenAt),
    moderationHiddenReason: studio.hiddenReason,
    media: await prisma.profileStudioMedia.findMany({
      where: { userId },
      orderBy: { createdAt: "desc" },
      select: {
        id: true,
        contentType: true,
        sizeBytes: true,
        width: true,
        height: true,
        originalName: true,
        createdAt: true,
      },
    }),
  };
}

/** Returns the public published snapshot or null when the member has not published. */
export async function getPublicStudioDraft(
  userId: string,
  bio?: string | null,
): Promise<PublicStudioDraft> {
  const studio = await prisma.profileStudio.findUnique({
    where: { userId },
    select: { publishedRevision: true, publishedAt: true, hiddenAt: true },
  });

  if (!studio?.publishedRevision || studio.hiddenAt) {
    return {
      draft: defaultStudioDraft(bio),
      revision: 0,
      publishedAt: null,
      isDefault: true,
    };
  }

  // Resolve the revision pointer explicitly instead of taking the newest
  // snapshot, so restoring an older revision always shows what was published.
  const snapshot = await prisma.profileStudioRevision.findFirst({
    where: { userId, revision: studio.publishedRevision },
    select: { draft: true, revision: true, publishedAt: true },
  });
  if (!snapshot) {
    return {
      draft: defaultStudioDraft(bio),
      revision: 0,
      publishedAt: null,
      isDefault: true,
    };
  }
  return {
    draft: coerceDraft(snapshot.draft, bio),
    revision: snapshot.revision,
    publishedAt: snapshot.publishedAt.toISOString(),
    isDefault: false,
  };
}

/** Saves draft changes with optimistic concurrency. */
export async function saveStudioDraft(params: {
  userId: string;
  draft: unknown;
  baseRevision: number | null;
}) {
  const draft = prepareStudioDraft(params.draft);
  await verifyOwnedMedia(params.userId, draft);

  const user = await prisma.user.findUnique({
    where: { id: params.userId },
    select: { id: true, bio: true },
  });
  if (!user) throw new StudioError("User not found.", 404, "USER_NOT_FOUND");

  const studio = await prisma.profileStudio.upsert({
    where: { userId: params.userId },
    create: {
      userId: params.userId,
      draft: defaultStudioDraft(user.bio) as object,
      revision: 1,
    },
    update: {},
  });
  const base = params.baseRevision ?? studio.revision;

  const result = await prisma.$transaction(async (tx) => {
    const updated = await tx.profileStudio.updateMany({
      where: { id: studio.id, revision: base },
      data: {
        draft: draft as object,
        revision: { increment: 1 },
      },
    });
    if (updated.count === 0) {
      throw new StudioError(
        "This profile was changed in another session. Reload before saving again.",
        409,
        "REVISION_CONFLICT",
      );
    }
    const current = await tx.profileStudio.findUniqueOrThrow({
      where: { id: studio.id },
      select: { revision: true, draft: true, publishedRevision: true, publishedAt: true },
    });
    return current;
  });

  return {
    draft: coerceDraft(result.draft, user.bio),
    revision: result.revision,
    publishedRevision: result.publishedRevision,
    publishedAt: result.publishedAt?.toISOString() ?? null,
  };
}

/** Publishes the current draft as an immutable revision. */
export async function publishStudioDraft(params: {
  userId: string;
  revision: number;
  note?: string;
}) {
  const user = await prisma.user.findUnique({
    where: { id: params.userId },
    select: { id: true, bio: true },
  });
  if (!user) throw new StudioError("User not found.", 404, "USER_NOT_FOUND");

  const studio = await prisma.profileStudio.findUnique({
    where: { userId: params.userId },
    select: { id: true, revision: true, draft: true, publishedRevision: true },
  });
  if (!studio) {
    throw new StudioError("Save a draft before publishing.", 400, "NO_DRAFT");
  }
  if (studio.revision !== params.revision) {
    throw new StudioError(
      "This profile was changed in another session. Reload before publishing again.",
      409,
      "REVISION_CONFLICT",
    );
  }

  const draft = prepareStudioDraft(studio.draft);
  await verifyOwnedMedia(params.userId, draft);

  const nextRevision = (studio.publishedRevision ?? 0) + 1;
  const result = await prisma.$transaction(async (tx) => {
    const locked = await tx.profileStudio.updateMany({
      where: { id: studio.id, revision: params.revision },
      data: {
        publishedRevision: nextRevision,
        publishedAt: new Date(),
        // A member correcting a profile resets the moderation hold on the
        // public snapshot; the historical takedown remains in the audit log.
        hiddenAt: null,
        hiddenByStaffId: null,
        hiddenReason: null,
      },
    });
    if (locked.count === 0) {
      throw new StudioError(
        "This profile was changed in another session. Reload before publishing again.",
        409,
        "REVISION_CONFLICT",
      );
    }
    await tx.profileStudioRevision.create({
      data: {
        studioId: studio.id,
        userId: params.userId,
        revision: nextRevision,
        draft: draft as object,
        note: params.note?.trim().slice(0, 200) || null,
        createdByUserId: params.userId,
      },
    });

    // Keep a bounded history: renumbering is unnecessary because revision is
    // snapshot metadata, and `publishedRevision` remains the public pointer.
    const old = await tx.profileStudioRevision.findMany({
      where: { studioId: studio.id },
      orderBy: { revision: "desc" },
      skip: MAX_SNAPSHOTS,
      select: { id: true },
    });
    if (old.length > 0) {
      await tx.profileStudioRevision.deleteMany({
        where: { id: { in: old.map((item) => item.id) } },
      });
    }

    const current = await tx.profileStudio.findUniqueOrThrow({
      where: { id: studio.id },
      select: {
        draft: true,
        revision: true,
        publishedRevision: true,
        publishedAt: true,
      },
    });
    return current;
  });

  track({
    userId: params.userId,
    eventName: "profile.updated",
    metadata: { studioPublishedRevision: nextRevision },
  });

  return {
    draft: coerceDraft(result.draft, user.bio),
    revision: result.revision,
    publishedRevision: result.publishedRevision,
    publishedAt: result.publishedAt?.toISOString() ?? null,
    snapshotRevision: nextRevision,
  };
}

/** Lists a member's published revisions for history UI. */
export async function listStudioRevisions(userId: string) {
  return prisma.profileStudioRevision.findMany({
    where: { userId },
    orderBy: { revision: "desc" },
    select: {
      id: true,
      revision: true,
      note: true,
      publishedAt: true,
      draft: true,
    },
  });
}

/** Restores a published revision as the working draft and public snapshot. */
export async function restoreStudioRevision(userId: string, revisionId: string) {
  const snapshot = await prisma.profileStudioRevision.findFirst({
    where: { id: revisionId, userId },
    select: { id: true, draft: true, revision: true },
  });
  if (!snapshot) {
    throw new StudioError("Revision not found.", 404, "REVISION_NOT_FOUND");
  }
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { bio: true },
  });
  const draft = prepareStudioDraft(coerceDraft(snapshot.draft, user?.bio));

  // Restoring a published snapshot is itself an explicit publish action: the
  // public pointer moves back to that immutable revision and the working draft
  // mirrors it, so stale local state cannot be saved over the rolled-back view.
  const restored = await prisma.$transaction(async (tx) => {
    const studio = await tx.profileStudio.findUnique({
      where: { userId },
      select: { id: true, revision: true },
    });
    if (!studio) {
      throw new StudioError("Revision not found.", 404, "REVISION_NOT_FOUND");
    }
    const updated = await tx.profileStudio.updateMany({
      where: { id: studio.id, revision: studio.revision },
      data: {
        draft: draft as object,
        revision: { increment: 1 },
        publishedRevision: snapshot.revision,
        publishedAt: new Date(),
        hiddenAt: null,
        hiddenByStaffId: null,
        hiddenReason: null,
      },
    });
    if (updated.count === 0) {
      throw new StudioError(
        "This profile was changed in another session. Reload before saving again.",
        409,
        "REVISION_CONFLICT",
      );
    }
    return tx.profileStudio.findUniqueOrThrow({
      where: { id: studio.id },
      select: {
        draft: true,
        revision: true,
        publishedRevision: true,
        publishedAt: true,
      },
    });
  });

  return {
    draft: coerceDraft(restored.draft, user?.bio),
    revision: restored.revision,
    publishedRevision: restored.publishedRevision,
    publishedAt: restored.publishedAt?.toISOString() ?? null,
    restoredFromRevision: snapshot.revision,
    restoredFromRevisionId: snapshot.id,
  };
}

/** Stores an uploaded studio image after signature validation and quota checks. */
export async function saveStudioMedia(params: {
  userId: string;
  file: { buffer: Buffer; originalname?: string };
}) {
  const { buffer } = params.file;
  if (!buffer.length) {
    throw new StudioError("The uploaded image is empty.", 400, "EMPTY_MEDIA");
  }
  if (buffer.length > MAX_STUDIO_MEDIA_BYTES) {
    throw new StudioError("Studio images must be smaller than 10 MB.", 413, "MEDIA_TOO_LARGE");
  }
  const contentType = detectImageContentType(buffer);
  if (!contentType) {
    throw new StudioError(
      "Studio images must be a JPEG, PNG or WebP image.",
      400,
      "UNSUPPORTED_MEDIA",
    );
  }
  await assertMediaQuota(params.userId, buffer.length);

  const user = await prisma.user.findUnique({
    where: { id: params.userId },
    select: { id: true, bio: true },
  });
  if (!user) throw new StudioError("User not found.", 404, "USER_NOT_FOUND");
  const studio = await prisma.profileStudio.upsert({
    where: { userId: params.userId },
    create: {
      userId: params.userId,
      draft: defaultStudioDraft(user.bio) as object,
      revision: 1,
    },
    update: {},
  });

  const created = await prisma.profileStudioMedia.create({
    data: {
      userId: params.userId,
      studioId: studio.id,
      contentType,
      data: buffer,
      sizeBytes: buffer.length,
      originalName: params.file.originalname?.slice(0, 180) ?? null,
    },
    select: { id: true, contentType: true, sizeBytes: true, createdAt: true },
  });

  return {
    id: created.id,
    url: `${MEDIA_URL_PREFIX}${created.id}`,
    alt: created.id,
    contentType: created.contentType,
    sizeBytes: created.sizeBytes,
    createdAt: created.createdAt.toISOString(),
  };
}

export async function getStudioMedia(mediaId: string) {
  if (!MEDIA_ID_RE.test(mediaId)) return null;
  return prisma.profileStudioMedia.findUnique({
    where: { id: mediaId },
    select: { id: true, contentType: true, data: true },
  });
}

/** Deletes a studio image only if it belongs to the caller and is unreferenced. */
export async function deleteStudioMedia(userId: string, mediaId: string) {
  if (!MEDIA_ID_RE.test(mediaId)) {
    throw new StudioError("Image not found.", 404, "MEDIA_NOT_FOUND");
  }
  const media = await prisma.profileStudioMedia.findFirst({
    where: { id: mediaId, userId },
    select: { id: true },
  });
  if (!media) throw new StudioError("Image not found.", 404, "MEDIA_NOT_FOUND");

  const studio = await prisma.profileStudio.findUnique({
    where: { userId },
    select: { draft: true },
  });
  const draft = studio ? coerceDraft(studio.draft) : null;
  const url = `${MEDIA_URL_PREFIX}${mediaId}`;
  const referenced =
    draft !== null &&
    ((draft.cover.media?.url === url) ||
      draft.projects.some(
        (project) =>
          project.cover?.url === url ||
          project.gallery.some((image) => image.url === url),
      ));
  if (referenced) {
    throw new StudioError(
      "Remove this image from the profile before deleting it.",
      409,
      "MEDIA_IN_USE",
    );
  }

  await prisma.profileStudioMedia.delete({ where: { id: mediaId } });
  return { deleted: true };
}

/** Used by admin account erasure. */
export async function deleteAllStudioDataForUser(userId: string) {
  const [media, revisions, studio] = await prisma.$transaction([
    prisma.profileStudioMedia.deleteMany({ where: { userId } }),
    prisma.profileStudioRevision.deleteMany({ where: { userId } }),
    prisma.profileStudio.deleteMany({ where: { userId } }),
  ]);
  return {
    mediaDeleted: media.count,
    revisionsDeleted: revisions.count,
    studioDeleted: studio.count,
  };
}

/** Builds the renderer-facing profile summary from the public profile facts. */
export function studioProfileFromPublic(params: {
  id: string;
  displayName: string;
  avatarUrl?: string | null;
  primarySkill?: string;
  verified: boolean;
  verificationLabel?: string;
  available: boolean;
  skills: Array<{ id: string; name: string; primary?: boolean }>;
  stats?: StudioProfileSummary["stats"];
}): StudioProfileSummary {
  return params;
}
