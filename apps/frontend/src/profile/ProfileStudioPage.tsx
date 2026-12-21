import { useEffect, useMemo, useState, type ReactNode } from "react";
import { api } from "../api/client";
import { useI18n } from "../i18n";
import { ProfileRenderer, ProfileStudio } from "./ProfileStudio";
import { useStudioCopy } from "./studioCopy";
import type {
  SectionId,
  StudioDraft,
  StudioPersistence,
  StudioProfile,
  StudioRevision,
} from "./studioTypes";

interface SelfProfilePayload {
  id: string;
  displayName?: string | null;
  bio?: string | null;
  avatarUrl?: string | null;
  isAvailableForWork?: boolean;
  primarySkillId?: string | null;
  skills?: Array<{ id: string; nameEn?: string; nameAm?: string; name?: string }>;
  kyc?: { tier: string; status: string } | null;
  stats?: {
    jobsCompleted: number;
    rating?: { average: number | null; count: number };
    earnedRange?: string;
    memberSince?: string;
  };
  profileStudio?: {
    draft: StudioDraft;
    revision: number;
  } | null;
}

interface StudioWorkspacePayload {
  draft: StudioDraft;
  revision: number;
  publishedRevision: number | null;
  publishedAt: string | null;
  profileVisibility: string;
  moderationHidden: boolean;
  moderationHiddenReason: string | null;
  media: Array<{
    id: string;
    contentType: string;
    sizeBytes: number;
    createdAt: string;
  }>;
}

function localizeSkillName(
  skill: { nameEn?: string; nameAm?: string; name?: string },
  language: string,
): string {
  if (language === "am") return skill.nameAm || skill.nameEn || skill.name || "";
  return skill.nameEn || skill.name || skill.nameAm || "";
}

function buildStudioProfile(
  self: SelfProfilePayload,
  language: string,
  verifiedLabel: string,
): StudioProfile {
  const skills = (self.skills ?? []).map((skill) => ({
    id: skill.id,
    name: localizeSkillName(skill, language),
    primary: skill.id === self.primarySkillId,
  }));
  const primary = skills.find((skill) => skill.primary);
  const verified = self.kyc?.status === "VERIFIED";
  return {
    id: self.id,
    displayName: self.displayName || self.id,
    avatarUrl: self.avatarUrl,
    primarySkill: primary?.name,
    verified,
    verificationLabel: verified ? verifiedLabel : undefined,
    available: Boolean(self.isAvailableForWork),
    skills,
    stats: self.stats
      ? {
          rating: self.stats.rating?.average ?? null,
          reviewCount: self.stats.rating?.count ?? 0,
          jobsCompleted: self.stats.jobsCompleted,
          earnedRange: self.stats.earnedRange ?? "—",
          memberSince: self.stats.memberSince ?? "",
        }
      : undefined,
  };
}

export function ProfileStudioPage({
  onBack,
  onPublished,
}: {
  onBack?: () => void;
  onPublished?: (draft: StudioDraft) => void;
}) {
  const { t, language } = useI18n();
  const { copy } = useStudioCopy();
  const [workspace, setWorkspace] = useState<StudioWorkspacePayload | null>(
    null,
  );
  const [self, setSelf] = useState<SelfProfilePayload | null>(null);
  const [loadError, setLoadError] = useState("");
  const [loading, setLoading] = useState(true);
  const [retryKey, setRetryKey] = useState(0);
  const [reviewsNode, setReviewsNode] = useState<ReactNode>(null);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setLoadError("");
    Promise.all([api.getSelfProfile("me"), api.getProfileStudio()])
      .then(async ([selfProfile, studio]) => {
        if (cancelled) return;
        const loadedSelf = selfProfile as SelfProfilePayload;
        setSelf(loadedSelf);
        setWorkspace(studio as StudioWorkspacePayload);
        try {
          const reviewResponse = await api.getReviews(loadedSelf.id);
          const items = Array.isArray(reviewResponse)
            ? reviewResponse
            : (reviewResponse as { items?: unknown[] })?.items ?? [];
          if (cancelled) return;
          setReviewsNode(
            items.length === 0 ? (
              <p className="ys-muted">{copy.noReviewsYet}</p>
            ) : (
              <ul className="pv-reviews-list">
                {(items as Array<{
                  id: string;
                  rating: number;
                  comment?: string | null;
                  authorName?: string | null;
                  reviewerName?: string | null;
                  author?: { displayName?: string | null } | null;
                  createdAt?: string | null;
                }>).map((review) => (
                  <li key={review.id} className="pv-review-item">
                    <div className="pv-review-header">
                      <div
                        className="review-rating"
                        role="img"
                        aria-label={String(review.rating)}
                      >
                        {[...Array(5)].map((_, index) => (
                          <span
                            key={index}
                            aria-hidden="true"
                            className={index < review.rating ? "filled" : "empty"}
                          />
                        ))}
                      </div>
                      <div className="pv-review-meta">
                        {(review.authorName ||
                          review.reviewerName ||
                          review.author?.displayName) && (
                          <strong className="pv-reviewer-name">
                            {review.authorName ||
                              review.reviewerName ||
                              review.author?.displayName}
                          </strong>
                        )}
                        {review.createdAt && (
                          <time
                            className="pv-review-date"
                            dateTime={review.createdAt}
                          >
                            {new Date(review.createdAt).toLocaleDateString(
                              language,
                            )}
                          </time>
                        )}
                      </div>
                    </div>
                    {review.comment && (
                      <p className="pv-review-comment">{review.comment}</p>
                    )}
                  </li>
                ))}
              </ul>
            ),
          );
        } catch {
          if (!cancelled) {
            setReviewsNode(
              <p className="ys-muted">{copy.noReviewsYet}</p>,
            );
          }
        }
      })
      .catch((reason: unknown) => {
        if (cancelled) return;
        setLoadError(
          reason instanceof Error
            ? reason.message
            : t.workspace.profile.studioLoadError,
        );
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [retryKey, t.workspace.profile.studioLoadError]);

  const studioProfile = useMemo(
    () =>
      self ? buildStudioProfile(self, language, copy.verifiedFallback) : null,
    [copy.verifiedFallback, language, self],
  );

  const persistence = useMemo<StudioPersistence | undefined>(() => {
    if (!workspace) return undefined;
    return {
      saveDraft: async (draft, revision) => {
        const saved = (await api.saveProfileStudioDraft(draft, revision)) as {
          draft: StudioDraft;
          revision: number;
        };
        setWorkspace((current) =>
          current
            ? {
                ...current,
                draft: saved.draft,
                revision: saved.revision,
              }
            : current,
        );
        return saved;
      },
      publish: async (revision, note) => {
        const published = (await api.publishProfileStudio(
          revision,
          note,
        )) as {
          draft: StudioDraft;
          revision: number;
          publishedRevision?: number;
          publishedAt?: string | null;
        };
        setWorkspace((current) =>
          current
            ? {
                ...current,
                draft: published.draft,
                revision: published.revision,
                publishedRevision:
                  published.publishedRevision ?? current.publishedRevision,
                publishedAt: published.publishedAt ?? current.publishedAt,
                moderationHidden: false,
                moderationHiddenReason: null,
              }
            : current,
        );
        return published;
      },
      uploadImage: async (file) => {
        const uploaded = (await api.uploadProfileStudioMedia(file)) as {
          id: string;
          url: string;
          alt: string;
          contentType: string;
          sizeBytes: number;
          createdAt: string;
        };
        setWorkspace((current) =>
          current
            ? {
                ...current,
                media: [
                  {
                    id: uploaded.id,
                    contentType: uploaded.contentType,
                    sizeBytes: uploaded.sizeBytes,
                    createdAt: uploaded.createdAt,
                  },
                  ...current.media,
                ],
              }
            : current,
        );
        return { id: uploaded.id, url: uploaded.url, alt: uploaded.alt };
      },
      loadRevisions: async () =>
        (await api.getProfileStudioRevisions()) as StudioRevision[],
      restoreRevision: async (revisionId) => {
        const restored = (await api.restoreProfileStudioRevision(
          revisionId,
        )) as {
          draft: StudioDraft;
          revision: number;
          publishedRevision?: number;
          publishedAt?: string | null;
        };
        setWorkspace((current) =>
          current
            ? {
                ...current,
                draft: restored.draft,
                revision: restored.revision,
                publishedRevision:
                  restored.publishedRevision ?? current.publishedRevision,
                publishedAt: restored.publishedAt ?? current.publishedAt,
                moderationHidden: false,
                moderationHiddenReason: null,
              }
            : current,
        );
        return restored;
      },
    };
  }, [workspace !== null]);

  if (loading) {
    return (
      <div className="ys-studio" aria-busy="true">
        <div className="ys-toolbar">
          <div>
            <h1>{copy.studioTitle}</h1>
            <span className="ys-status" role="status">
              {t.workspace.profile.studioLoading}
            </span>
          </div>
        </div>
      </div>
    );
  }

  if (loadError || !workspace || !self || !studioProfile) {
    return (
      <div className="ys-studio">
        <div className="ys-error" role="alert">
          <span>{loadError || t.workspace.profile.studioLoadError}</span>
          <button
            type="button"
            className="ys-secondary"
            onClick={() => setRetryKey((key) => key + 1)}
          >
            {t.workspace.profile.studioRetry}
          </button>
        </div>
      </div>
    );
  }

  return (
    <>
      {workspace.moderationHidden && (
        <div className="ys-error" role="alert">
          <span>
            {copy.moderationHiddenNotice}
            {workspace.moderationHiddenReason
              ? ` ${workspace.moderationHiddenReason}`
              : ""}
          </span>
        </div>
      )}
      <ProfileStudio
        profile={studioProfile}
        initialDraft={workspace.draft}
        initialRevision={workspace.revision}
        reviews={reviewsNode}
        persistence={persistence}
        onBack={onBack}
        onPublished={(draft) => {
          setWorkspace((current) =>
            current
              ? {
                  ...current,
                  draft,
                  moderationHidden: false,
                  moderationHiddenReason: null,
                }
              : current,
          );
          onPublished?.(draft);
        }}
      />
    </>
  );
}

export function PublishedStudioPreview({
  profile,
  draft,
  actions,
  reviews,
  editing = false,
  selectedSection,
  onEditSection,
}: {
  profile: StudioProfile;
  draft: StudioDraft;
  actions?: ReactNode;
  reviews?: ReactNode;
  editing?: boolean;
  selectedSection?: SectionId;
  onEditSection?: (id: SectionId) => void;
}) {
  return (
    <ProfileRenderer
      profile={profile}
      draft={draft}
      actions={actions}
      reviews={reviews}
      editing={editing}
      selectedSection={selectedSection}
      onEditSection={onEditSection}
    />
  );
}
