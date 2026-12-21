import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import {
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  Check,
  CheckCircle2,
  Eye,
  EyeOff,
  FolderOpen,
  GripVertical,
  History,
  ImagePlus,
  Layers,
  LayoutTemplate,
  LoaderCircle,
  Lock,
  Monitor,
  Moon,
  Palette,
  Pencil,
  Plus,
  Redo2,
  Smartphone,
  Star,
  Sun,
  Tablet,
  Trash2,
  Undo2,
  Upload,
  X,
} from "lucide-react";
import { useI18n } from "../i18n";
import { useTheme } from "../theme/ThemeContext";
import { YekisAvatar } from "../components/YekisAvatar";
import {
  sectionCopy,
  useStudioCopy,
  type StudioCopy,
} from "./studioCopy";
import {
  ACCENTS,
  CONTENT_IDS,
  COVERS,
  SECTION_IDS,
  TEMPLATE_FIRST,
  type Accent,
  type ContentSection,
  type ProfileStudioProps,
  type SectionId,
  type StudioDraft,
  type StudioMedia,
  type StudioProfile,
  type StudioProject,
  type StudioRevision,
  type Template,
} from "./studioTypes";
import {
  downloadStudioDraft,
  readStudioDraftFile,
  studioDraftFingerprint as studioFingerprint,
} from "./studioExport";
import "./ProfileStudio.css";

function createEmptyProject(): StudioProject {
  return {
    id: crypto.randomUUID(),
    title: "",
    summary: "",
    description: "",
    category: "",
    role: "",
    tools: "",
    challenge: "",
    solution: "",
    outcome: "",
    featured: false,
    gallery: [],
  };
}

export function createStudioDraft(
  bio?: string | null,
  portfolio: Array<{
    id: string;
    title: string;
    description?: string | null;
    thumbnailUrl?: string | null;
  }> = [],
): StudioDraft {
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
    sections: SECTION_IDS.map((id) => ({
      id,
      visible: ["about", "skills", "portfolio", "reviews"].includes(id),
    })),
    projects: portfolio.map((item) => ({
      id: item.id,
      title: item.title,
      summary: item.description?.slice(0, 220) ?? "",
      description: item.description ?? "",
      category: "",
      role: "",
      tools: "",
      challenge: "",
      solution: "",
      outcome: "",
      featured: false,
      gallery: [],
      cover: item.thumbnailUrl
        ? {
            id: `existing-${item.id}`,
            url: item.thumbnailUrl,
            alt: item.title,
          }
        : undefined,
    })),
  };
}

function labelForOption(
  copy: StudioCopy,
  kind: "template" | "accent" | "cover" | "spacing" | "typography" | "avatarShape" | "mediaShape" | "layout",
  value: string,
): string {
  const key =
    kind === "spacing"
      ? `spacing_${value}`
      : kind === "layout"
        ? `layout_${value}`
        : `${kind}_${value}`;
  return (copy as unknown as Record<string, string>)[key] ?? value;
}

function Options<T extends string>({
  value,
  options,
  onChange,
  labelFor,
  ariaLabel,
}: {
  value: T;
  options: readonly T[];
  onChange: (value: T) => void;
  labelFor: (value: T) => string;
  ariaLabel: string;
}) {
  return (
    <div className="ys-options" role="group" aria-label={ariaLabel}>
      {options.map((option) => (
        <button
          key={option}
          type="button"
          aria-pressed={value === option}
          onClick={() => onChange(option)}
        >
          {labelFor(option)}
        </button>
      ))}
    </div>
  );
}

function Field({
  label,
  value,
  onChange,
  multiline = false,
  maxLength = 200,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  multiline?: boolean;
  maxLength?: number;
}) {
  return (
    <label className="ys-field">
      <span>
        {label}
        <small>
          {value.length}/{maxLength}
        </small>
      </span>

      {multiline ? (
        <textarea
          value={value}
          maxLength={maxLength}
          onChange={(event) => onChange(event.target.value)}
        />
      ) : (
        <input
          value={value}
          maxLength={maxLength}
          onChange={(event) => onChange(event.target.value)}
        />
      )}
    </label>
  );
}

function ProjectImage({
  project,
  placeholder,
}: {
  project: StudioProject;
  placeholder: string;
}) {
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setFailed(false);
  }, [project.cover?.url]);

  if (!project.cover || failed) {
    return (
      <div className="ys-project-placeholder" aria-hidden="true">
        <span>
          {project.title.trim().charAt(0).toUpperCase() || placeholder}
        </span>
      </div>
    );
  }

  return (
    <img
      src={project.cover.url}
      alt={project.cover.alt || project.title}
      loading="lazy"
      decoding="async"
      onError={() => setFailed(true)}
    />
  );
}

function ProjectDialog({
  project,
  onClose,
  copy,
}: {
  project: StudioProject;
  onClose: () => void;
  copy: StudioCopy;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = `ys-project-dialog-${project.id}`;

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;

    dialog.showModal();

    return () => {
      if (dialog.open) dialog.close();
    };
  }, []);

  return (
    <dialog
      ref={ref}
      className="ys-dialog"
      aria-labelledby={titleId}
      onCancel={onClose}
    >
      <header className="ys-dialog-header">
        <h2 id={titleId}>{project.title}</h2>

        <button
          type="button"
          className="ys-icon ys-icon-button"
          aria-label={copy.closeEditor}
          onClick={onClose}
        >
          <X size={20} />
        </button>
      </header>

      <div className="ys-dialog-content">
        {project.cover && (
          <div className="ys-detail-cover">
            <ProjectImage project={project} placeholder={copy.portfolioPlaceholderFallback} />
          </div>
        )}

        <p className="ys-prose">{project.summary}</p>

        {(project.role || project.category) && (
          <dl className="ys-project-meta">
            {project.role && (
              <div>
                <dt>{copy.yourRole}</dt>
                <dd>{project.role}</dd>
              </div>
            )}

            {project.category && (
              <div>
                <dt>{copy.category}</dt>
                <dd>{project.category}</dd>
              </div>
            )}
          </dl>
        )}

        {project.tools && (
          <ul className="ys-skills">
            {project.tools
              .split(",")
              .map((tool) => tool.trim())
              .filter(Boolean)
              .map((tool, index) => (
                <li key={`${tool}-${index}`}>{tool}</li>
              ))}
          </ul>
        )}

        {[
          [copy.projectFields.description, project.description],
          [copy.challenge, project.challenge],
          [copy.solution, project.solution],
          [copy.outcome, project.outcome],
        ].map(
          ([heading, text]) =>
            text && (
              <section key={heading}>
                <h3>{heading}</h3>
                <p className="ys-prose">{text}</p>
              </section>
            ),
        )}

        <div className="ys-gallery">
          {project.gallery.map((image) => (
            <img
              key={image.id}
              src={image.url}
              alt={image.alt}
              loading="lazy"
              decoding="async"
            />
          ))}
        </div>
      </div>
    </dialog>
  );
}

function ProfileRendererInternal({
  profile,
  draft,
  reviews,
  actions,
  editing = false,
  selectedSection,
  onEditSection,
  copy,
}: {
  profile: StudioProfile;
  draft: StudioDraft;
  reviews?: ReactNode;
  actions?: ReactNode;
  editing?: boolean;
  selectedSection?: SectionId;
  onEditSection?: (id: SectionId) => void;
  copy: StudioCopy;
}) {
  const [activeProject, setActiveProject] = useState<StudioProject | null>(
    null,
  );

  const visible = draft.sections.filter(
    (section) => section.visible || section.id === "reviews",
  );

  const featured = draft.projects.filter((project) => project.featured);
  const hasFeatured =
    featured.length > 0 &&
    visible.some((section) => section.id === "featured");

  const projects = hasFeatured
    ? draft.projects.filter((project) => !project.featured)
    : draft.projects;

  const railIds: SectionId[] =
    draft.template === "classic"
      ? ["skills", "languages"]
      : draft.template === "professional"
        ? ["skills", "languages", "education", "certifications"]
        : [];

  const rail = visible.filter((section) => railIds.includes(section.id));
  const main = visible.filter((section) => !railIds.includes(section.id));
  const visibleCount = visible.filter((section) => section.visible).length;

  function projectList(items: StudioProject[], featuredLayout = false) {
    if (!items.length) {
      return editing ? (
        <p className="ys-muted">{copy.addProjectsHint}</p>
      ) : null;
    }

    return (
      <div
        className="ys-project-grid"
        data-layout={featuredLayout ? "featured" : draft.portfolioLayout}
      >
        {items.map((project) => (
          <article key={project.id} className="ys-project-card">
            <button
              type="button"
              className="ys-project-image"
              aria-label={`${copy.preview}: ${project.title}`}
              onClick={() => setActiveProject(project)}
            >
              <ProjectImage
                project={project}
                placeholder={copy.portfolioPlaceholderFallback}
              />
            </button>

            <div className="ys-project-copy">
              {project.category && (
                <span className="ys-eyebrow">{project.category}</span>
              )}

              <h3>
                <button
                  type="button"
                  onClick={() => setActiveProject(project)}
                >
                  {project.title}
                </button>
              </h3>

              {project.summary && <p>{project.summary}</p>}
            </div>
          </article>
        ))}
      </div>
    );
  }

  function sectionContent(id: SectionId): ReactNode {
    switch (id) {
      case "featured":
        return projectList(featured, true);

      case "portfolio":
        return projectList(projects);

      case "skills":
        return profile.skills.length ? (
          <ul className="ys-skills">
            {profile.skills.map((skill) => (
              <li key={skill.id} data-primary={skill.primary}>
                {skill.name}
              </li>
            ))}
          </ul>
        ) : editing ? (
          <p className="ys-muted">{copy.addProfessionalSkills}</p>
        ) : null;

      case "reviews":
        return reviews ?? <p className="ys-muted">{copy.noReviewsYet}</p>;

      default:
        return draft.content[id] ? (
          <p className="ys-prose">{draft.content[id]}</p>
        ) : editing ? (
          <p className="ys-muted">
            {copy.addSectionHint.replace("{section}", sectionCopy(copy, id))}
          </p>
        ) : null;
    }
  }

  function renderSection(id: SectionId) {
    const content = sectionContent(id);
    if (!content) return null;

    return (
      <section
        key={id}
        className="ys-render-section"
        data-selected={editing && selectedSection === id}
      >
        <div className="ys-section-heading">
          <h2>{sectionCopy(copy, id)}</h2>

          {editing && id !== "reviews" && id !== "skills" && (
            <button
              type="button"
              className="ys-edit-inline"
              aria-label={copy.editSection.replace(
                "{name}",
                sectionCopy(copy, id),
              )}
              onClick={() => onEditSection?.(id)}
            >
              <Pencil size={14} />
              {copy.edit}
            </button>
          )}
        </div>

        {content}
      </section>
    );
  }

  return (
    <article
      className="ys-profile"
      data-template={draft.template}
      data-accent={draft.accent}
      data-density={draft.density}
      data-typography={draft.typography}
      data-media={draft.mediaShape}
      data-avatar={draft.avatarShape}
      aria-label={copy.profilePreview}
    >
      {draft.cover.preset !== "none" && (
        <div
          className="ys-cover"
          data-cover={draft.cover.preset}
          data-height={draft.cover.height}
        >
          {draft.cover.preset === "custom" && draft.cover.media && (
            <img
              src={draft.cover.media.url}
              alt=""
              style={{
                objectPosition: `50% ${draft.cover.position}%`,
              }}
            />
          )}
        </div>
      )}

      <header className="ys-masthead">
        <div className="ys-identity">
          <YekisAvatar
            userId={profile.id}
            displayName={profile.displayName}
            avatarUrl={profile.avatarUrl}
            size={88}
            animate="hover"
            className="ys-avatar"
          />

          <div className="ys-identity-copy">
            <div className="ys-name">
              <h1>{profile.displayName}</h1>

              {profile.verified && (
                <span className="ys-verified">
                  <CheckCircle2 size={17} />
                  {profile.verificationLabel ?? copy.verifiedFallback}
                </span>
              )}
            </div>

            {(draft.headline || profile.primarySkill) && (
              <p className="ys-headline">
                {draft.headline || profile.primarySkill}
              </p>
            )}

            <span
              className="ys-availability"
              data-available={profile.available}
            >
              {profile.available
                ? copy.availableForWork
                : copy.currentlyUnavailable}
            </span>
          </div>
        </div>

        {actions && <div className="ys-actions">{actions}</div>}
      </header>

      {profile.stats && (
        <dl className="ys-stats" aria-label={copy.platformReputationAria}>
          <div>
            <dt>{copy.ratingLabel}</dt>
            <dd>
              <Star size={16} />
              {profile.stats.rating?.toFixed(1) ?? "—"}
              <small>({profile.stats.reviewCount})</small>
            </dd>
          </div>

          <div>
            <dt>{copy.jobsCompleted}</dt>
            <dd>{profile.stats.jobsCompleted}</dd>
          </div>

          <div>
            <dt>{copy.earnedLabel}</dt>
            <dd>{profile.stats.earnedRange}</dd>
          </div>

          <div>
            <dt>{copy.memberSince}</dt>
            <dd>{profile.stats.memberSince}</dd>
          </div>
        </dl>
      )}

      {visibleCount === 0 ? (
        <p className="ys-muted">{copy.allSectionsHidden}</p>
      ) : (
        <div className="ys-profile-body" data-split={rail.length > 0}>
          {rail.length > 0 && (
            <aside className="ys-profile-rail">
              {rail.map((section) => renderSection(section.id))}
            </aside>
          )}

          <div className="ys-profile-main">
            {main.map((section) => renderSection(section.id))}
          </div>
        </div>
      )}

      {activeProject && (
        <ProjectDialog
          project={activeProject}
          onClose={() => setActiveProject(null)}
          copy={copy}
        />
      )}
    </article>
  );
}

export function ProfileRenderer({
  profile,
  draft,
  reviews,
  actions,
  editing = false,
  selectedSection,
  onEditSection,
}: {
  profile: StudioProfile;
  draft: StudioDraft;
  reviews?: ReactNode;
  actions?: ReactNode;
  editing?: boolean;
  selectedSection?: SectionId;
  onEditSection?: (id: SectionId) => void;
}) {
  const { copy } = useStudioCopy();
  return (
    <ProfileRendererInternal
      profile={profile}
      draft={draft}
      reviews={reviews}
      actions={actions}
      editing={editing}
      selectedSection={selectedSection}
      onEditSection={onEditSection}
      copy={copy}
    />
  );
}

export function ProfileStudio({
  profile,
  initialDraft,
  initialRevision = null,
  reviews,
  actions,
  persistence,
  onBack,
  onPublished,
}: ProfileStudioProps) {
  const { copy } = useStudioCopy();
  const { language } = useI18n();
  const { theme, setTheme } = useTheme();
  const [draft, setDraft] = useState(initialDraft);
  const [savedFingerprint, setSavedFingerprint] = useState(() =>
    studioFingerprint(initialDraft),
  );
  const [revision, setRevision] = useState(initialRevision);
  const [panel, setPanel] = useState<
    "templates" | "appearance" | "sections" | "portfolio" | "content"
  >("templates");
  const [device, setDevice] = useState<"desktop" | "tablet" | "mobile">(
    "desktop",
  );
  const [preview, setPreview] = useState(false);
  const [mobilePreview, setMobilePreview] = useState(false);
  const [selected, setSelected] = useState<SectionId>("about");
  const [dragging, setDragging] = useState<SectionId | null>(null);
  const [project, setProject] = useState<StudioProject | null>(null);
  const [past, setPast] = useState<StudioDraft[]>([]);
  const [future, setFuture] = useState<StudioDraft[]>([]);
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [status, setStatus] = useState("");
  const [uploading, setUploading] = useState(false);
  const [publishNote, setPublishNote] = useState("");
  const [showPublishConfirm, setShowPublishConfirm] = useState(false);
  const [showLeaveConfirm, setShowLeaveConfirm] = useState(false);
  const [removeTarget, setRemoveTarget] = useState<StudioProject | null>(null);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [revisions, setRevisions] = useState<StudioRevision[]>([]);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historyError, setHistoryError] = useState("");
  const [restoringId, setRestoringId] = useState<string | null>(null);
  const [exportOpen, setExportOpen] = useState(false);
  const [autosaveState, setAutosaveState] = useState<
    "idle" | "saving" | "saved" | "error" | "conflict"
  >("idle");
  const [autosaveAt, setAutosaveAt] = useState<string>("");
  const [autosaveError, setAutosaveError] = useState("");

  const urls = useRef(new Set<string>());
  const draftRef = useRef(draft);
  const revisionRef = useRef(revision);
  const savedFingerprintRef = useRef(savedFingerprint);
  const busyRef = useRef(false);
  const autosaveInFlightRef = useRef(false);
  const autosaveTimerRef = useRef<number | null>(null);
  const lastAutosavedFingerprintRef = useRef(savedFingerprint);
  const unmountingRef = useRef(false);
  const latestDraftRef = useRef(draft);
  const latestRevisionRef = useRef(revision);
  const persistenceRef = useRef(persistence);
  const uploadingRef = useRef(uploading);
  const projectRef = useRef(project);

  const draftFingerprint = studioFingerprint(draft);

  useEffect(() => {
    draftRef.current = draft;
    latestDraftRef.current = draft;
  }, [draft]);

  useEffect(() => {
    revisionRef.current = revision;
    latestRevisionRef.current = revision;
  }, [revision]);

  useEffect(() => {
    savedFingerprintRef.current = savedFingerprint;
    lastAutosavedFingerprintRef.current = savedFingerprint;
  }, [savedFingerprint]);

  useEffect(() => {
    persistenceRef.current = persistence;
  }, [persistence]);

  useEffect(() => {
    uploadingRef.current = uploading;
  }, [uploading]);

  useEffect(() => {
    projectRef.current = project;
  }, [project]);

  const runAutosave = useCallback(async () => {
    const activePersistence = persistenceRef.current;
    if (!activePersistence) return;
    const currentDraft = draftRef.current;
    const currentFingerprint = studioFingerprint(currentDraft);
    if (
      currentFingerprint === savedFingerprintRef.current ||
      currentFingerprint === lastAutosavedFingerprintRef.current ||
      busyRef.current ||
      uploadingRef.current ||
      projectRef.current ||
      autosaveInFlightRef.current
    ) {
      return;
    }

    autosaveInFlightRef.current = true;
    busyRef.current = true;
    setBusy(true);
    setAutosaveState("saving");
    try {
      const saved = await activePersistence.saveDraft(
        currentDraft,
        revisionRef.current,
      );
      const savedFingerprint = studioFingerprint(saved.draft);
      lastAutosavedFingerprintRef.current = savedFingerprint;
      if (!unmountingRef.current) {
        setSavedFingerprint(savedFingerprint);
        setRevision(saved.revision);
        setDirty(
          studioFingerprint(latestDraftRef.current) !== savedFingerprint,
        );
        setAutosaveState("saved");
        setAutosaveAt(
          new Date().toLocaleTimeString(language, {
            hour: "2-digit",
            minute: "2-digit",
          }),
        );
        setAutosaveError("");
      }
    } catch (reason) {
      if (!unmountingRef.current) {
        const message =
          reason instanceof Error ? reason.message : copy.autosaveError;
        const isConflict = message.includes("changed in another session");
        setAutosaveState(isConflict ? "conflict" : "error");
        setAutosaveError(
          isConflict ? copy.autosaveConflict : message || copy.autosaveError,
        );
      }
    } finally {
      autosaveInFlightRef.current = false;
      busyRef.current = false;
      if (!unmountingRef.current) setBusy(false);
    }
  }, [copy.autosaveConflict, copy.autosaveError, language]);

  // Autosave drafts after a calm pause; publishing remains an explicit action.
  useEffect(() => {
    if (!persistence || !dirty || busy || uploading || project) return;
    if (autosaveState === "conflict") return;
    if (autosaveTimerRef.current !== null) {
      window.clearTimeout(autosaveTimerRef.current);
    }
    autosaveTimerRef.current = window.setTimeout(() => {
      autosaveTimerRef.current = null;
      void runAutosave();
    }, 900);
    return () => {
      if (autosaveTimerRef.current !== null) {
        window.clearTimeout(autosaveTimerRef.current);
        autosaveTimerRef.current = null;
      }
    };
  }, [
    draftFingerprint,
    dirty,
    busy,
    uploading,
    project,
    persistence,
    runAutosave,
    autosaveState,
  ]);

  // Attempt one last save when leaving the Studio if the browser allows it.
  useEffect(() => {
    unmountingRef.current = false;
    return () => {
      unmountingRef.current = true;
      const activePersistence = persistenceRef.current;
      if (!activePersistence || busyRef.current || uploadingRef.current || projectRef.current) {
        return;
      }
      const currentDraft = draftRef.current;
      const currentFingerprint = studioFingerprint(currentDraft);
      if (
        currentFingerprint === savedFingerprintRef.current ||
        currentFingerprint === lastAutosavedFingerprintRef.current
      ) {
        return;
      }
      void activePersistence
        .saveDraft(currentDraft, revisionRef.current)
        .catch(() => undefined);
    };
  }, []);
  const publishDialogRef = useRef<HTMLDialogElement | null>(null);
  const leaveDialogRef = useRef<HTMLDialogElement | null>(null);
  const removeDialogRef = useRef<HTMLDialogElement | null>(null);
  const historyDialogRef = useRef<HTMLDialogElement | null>(null);
  const exportDialogRef = useRef<HTMLDialogElement | null>(null);

  const navItems = useMemo(
    () =>
      [
        { id: "templates" as const, label: copy.chooseTemplate, icon: LayoutTemplate },
        { id: "appearance" as const, label: copy.accentColor, icon: Palette },
        { id: "sections" as const, label: copy.arrangeSections, icon: Layers },
        { id: "portfolio" as const, label: copy.portfolioHeading.replace("{count}", String(draft.projects.length)), icon: FolderOpen },
        { id: "content" as const, label: copy.profileContent, icon: Pencil },
      ] satisfies Array<{
        id: typeof panel;
        label: string;
        icon: typeof LayoutTemplate;
      }>,
    [copy, draft.projects.length],
  );

  useEffect(() => {
    const current = urls.current;
    return () => {
      current.forEach((url) => URL.revokeObjectURL(url));
      current.clear();
    };
  }, []);

  useEffect(() => {
    if (!dirty && !project) return;

    const handler = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };

    window.addEventListener("beforeunload", handler);
    return () => window.removeEventListener("beforeunload", handler);
  }, [dirty, project]);

  useEffect(() => {
    const dialogs: Array<{
      open: boolean;
      ref: React.RefObject<HTMLDialogElement | null>;
      close: () => void;
    }> = [
      { open: showPublishConfirm, ref: publishDialogRef, close: () => setShowPublishConfirm(false) },
      { open: showLeaveConfirm, ref: leaveDialogRef, close: () => setShowLeaveConfirm(false) },
      { open: removeTarget !== null, ref: removeDialogRef, close: () => setRemoveTarget(null) },
      { open: historyOpen, ref: historyDialogRef, close: () => setHistoryOpen(false) },
      { open: exportOpen, ref: exportDialogRef, close: () => setExportOpen(false) },
    ];
    for (const item of dialogs) {
      const dialog = item.ref.current;
      if (!dialog) continue;
      if (item.open && !dialog.open) {
        dialog.showModal();
      } else if (!item.open && dialog.open) {
        dialog.close();
      }
    }
  });

  function commit(next: StudioDraft) {
    if (busy) return;
    draftRef.current = next;
    latestDraftRef.current = next;
    setPast((items) => [...items.slice(-39), draft]);
    setFuture([]);
    setDraft(next);
    setDirty(studioFingerprint(next) !== savedFingerprint);
    setStatus("");
    setError("");
    setAutosaveError("");
    if (autosaveState !== "conflict") setAutosaveState("idle");
  }

  function patch(changes: Partial<StudioDraft>) {
    const next = { ...draft, ...changes };
    if (studioFingerprint(next) === savedFingerprint) {
      setDraft(next);
      setDirty(false);
      setStatus(copy.noChanges);
      setError("");
      return;
    }
    commit(next);
  }

  function undo() {
    if (!past.length || busy) return;
    const previous = past[past.length - 1];
    draftRef.current = previous;
    latestDraftRef.current = previous;
    setFuture((items) => [draft, ...items]);
    setDraft(previous);
    setPast((items) => items.slice(0, -1));
    setDirty(studioFingerprint(previous) !== savedFingerprint);
    setStatus("");
  }

  function redo() {
    if (!future.length || busy) return;
    const next = future[0];
    draftRef.current = next;
    latestDraftRef.current = next;
    setFuture((items) => items.slice(1));
    setDraft(next);
    setPast((items) => [...items, draft]);
    setDirty(studioFingerprint(next) !== savedFingerprint);
    setStatus("");
  }

  function chooseTemplate(template: Template) {
    const first = TEMPLATE_FIRST[template];
    const order = [...first, ...SECTION_IDS.filter((id) => !first.includes(id))];

    patch({
      template,
      portfolioLayout:
        template === "minimal" || template === "professional"
          ? "list"
          : template === "studio"
            ? "featured"
            : "grid",
      sections: order.map((id) => ({
        id,
        visible:
          id === "reviews" ||
          !!draft.sections.find((section) => section.id === id)?.visible,
      })),
    });
  }

  function moveSection(id: SectionId, target: number) {
    const sections = [...draft.sections];
    const index = sections.findIndex((item) => item.id === id);
    if (
      index < 0 ||
      target < 0 ||
      target >= sections.length ||
      target === index
    ) {
      return;
    }
    const [item] = sections.splice(index, 1);
    sections.splice(target, 0, item);
    patch({ sections });
  }

  function toggleSection(id: SectionId) {
    if (id === "reviews") return;
    patch({
      sections: draft.sections.map((section) =>
        section.id === id ? { ...section, visible: !section.visible } : section,
      ),
    });
  }

  async function uploadFile(file: File, alt: string): Promise<StudioMedia | null> {
    if (!["image/jpeg", "image/png", "image/webp"].includes(file.type)) {
      setError(copy.invalidImageType);
      return null;
    }
    if (file.size > 10 * 1024 * 1024) {
      setError(copy.imageTooLarge);
      return null;
    }

    if (persistence?.uploadImage) {
      setUploading(true);
      try {
        const uploaded = await persistence.uploadImage(file);
        return { ...uploaded, alt: alt || uploaded.alt || "" };
      } catch (reason) {
        setError(
          reason instanceof Error ? reason.message : copy.uploadFailed,
        );
        return null;
      } finally {
        setUploading(false);
      }
    }

    const url = URL.createObjectURL(file);
    urls.current.add(url);
    return {
      id: crypto.randomUUID(),
      url,
      file,
      alt,
    };
  }

  async function handleSingleFile(
    file: File | undefined,
    alt: string,
    onReady: (media: StudioMedia) => void,
  ) {
    if (!file) return;
    const media = await uploadFile(file, alt);
    if (media) onReady(media);
  }

  function updateProject(changes: Partial<StudioProject>) {
    setProject((current) => (current ? { ...current, ...changes } : current));
  }

  function saveProject() {
    if (!project) return;
    if (!project.title.trim() || !project.summary.trim()) {
      setError(copy.projectTitleSummaryRequired);
      return;
    }

    const projectTitle = project.title.trim();
    const normalizedProject: StudioProject = {
      ...project,
      cover: project.cover
        ? { ...project.cover, alt: project.cover.alt.trim() || projectTitle }
        : undefined,
      gallery: project.gallery.map((image, imageIndex) => ({
        ...image,
        alt: image.alt.trim() || `${projectTitle} ${imageIndex + 1}`,
      })),
    };

    const existing = draft.projects.some(
      (item) => item.id === normalizedProject.id,
    );
    if (!existing && draft.projects.length >= 20) {
      setError(copy.maxProjects);
      return;
    }

    const featuredCount = draft.projects.filter(
      (item) =>
        item.featured && item.id !== normalizedProject.id,
    ).length;
    if (normalizedProject.featured && featuredCount >= 3) {
      setError(copy.maxFeatured);
      return;
    }

    const projects = existing
      ? draft.projects.map((item) =>
          item.id === normalizedProject.id ? normalizedProject : item,
        )
      : [...draft.projects, normalizedProject];

    patch({
      projects,
      sections: draft.sections.map((section) =>
        section.id === "portfolio" ||
        (section.id === "featured" && normalizedProject.featured)
          ? { ...section, visible: true }
          : section,
      ),
    });

    setProject(null);
  }

  function moveProject(index: number, direction: number) {
    const projects = [...draft.projects];
    const target = index + direction;
    if (target < 0 || target >= projects.length) return;
    [projects[index], projects[target]] = [projects[target], projects[index]];
    patch({ projects });
  }

  function editSection(id: SectionId) {
    setSelected(id);
    setPanel(id === "portfolio" || id === "featured" ? "portfolio" : "content");
    setMobilePreview(false);
    requestAnimationFrame(() => {
      document.getElementById(`ys-field-${id}`)?.scrollIntoView({ block: "nearest" });
    });
  }

  function setDraftFromServer(next: StudioDraft, nextRevision: number | null) {
    const nextFingerprint = studioFingerprint(next);
    draftRef.current = next;
    latestDraftRef.current = next;
    revisionRef.current = nextRevision;
    latestRevisionRef.current = nextRevision;
    savedFingerprintRef.current = nextFingerprint;
    lastAutosavedFingerprintRef.current = nextFingerprint;
    setDraft(next);
    setRevision(nextRevision);
    setSavedFingerprint(nextFingerprint);
    setDirty(false);
    setPast([]);
    setFuture([]);
    setAutosaveState("idle");
    setAutosaveError("");
  }

  async function save(publish = false) {
    if (!persistence || busy || project || uploading) return false;
    busyRef.current = true;
    setBusy(true);
    setError("");
    setAutosaveError("");
    try {
      let currentDraft = draft;
      let currentRevision = revision;

      if (dirty || !currentRevision) {
        const saved = await persistence.saveDraft(currentDraft, currentRevision);
        currentDraft = saved.draft;
        currentRevision = saved.revision;
        revisionRef.current = saved.revision;
        latestRevisionRef.current = saved.revision;
        setDraftFromServer(saved.draft, saved.revision);
        setStatus(publish ? "" : copy.draftSaved);
      }

      if (publish && currentRevision) {
        const published = await persistence.publish(currentRevision, publishNote);
        setDraftFromServer(published.draft, published.revision);
        setStatus(copy.profilePublished);
        setPublishNote("");
        setShowPublishConfirm(false);
        onPublished?.(published.draft);
      }
      setAutosaveError("");
      return true;
    } catch (reason) {
      const message =
        reason instanceof Error ? reason.message : copy.unableSave;
      setError(
        message.includes("changed in another session") ? copy.revisionConflict : message,
      );
      return false;
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }

  function requestLeave() {
    if (!dirty && !project) {
      onBack?.();
      return;
    }
    setShowLeaveConfirm(true);
  }

  async function saveAndLeave() {
    if (!persistence || busy) {
      setShowLeaveConfirm(false);
      onBack?.();
      return;
    }
    setShowLeaveConfirm(false);
    const saved = await save(false);
    if (saved) onBack?.();
  }

  function attemptPublish() {
    if (!persistence || busy || project || uploading) return;
    setShowPublishConfirm(true);
  }

  async function openHistory() {
    if (!persistence?.loadRevisions) return;
    setHistoryOpen(true);
    setHistoryLoading(true);
    setHistoryError("");
    try {
      setRevisions(await persistence.loadRevisions());
    } catch (reason) {
      setHistoryError(
        reason instanceof Error ? reason.message : copy.historyEmpty,
      );
    } finally {
      setHistoryLoading(false);
    }
  }

  async function restoreRevision(item: StudioRevision) {
    if (!persistence?.restoreRevision || busy) return;
    setRestoringId(item.id);
    setHistoryError("");
    try {
      const restored = await persistence.restoreRevision(item.id, revision);
      setDraftFromServer(restored.draft, restored.revision);
      setStatus(copy.restoreSuccess);
      setHistoryOpen(false);
    } catch (reason) {
      const message =
        reason instanceof Error ? reason.message : copy.unableSave;
      setHistoryError(
        message.includes("changed in another session")
          ? copy.revisionConflict
          : message,
      );
    } finally {
      setRestoringId(null);
    }
  }

  async function importDraftFile(file: File | undefined) {
    if (!file) return;
    try {
      const imported = await readStudioDraftFile(file);
      commit(imported as StudioDraft);
      setExportOpen(false);
      setStatus(copy.draftSaved);
    } catch (reason) {
      setError(
        reason instanceof Error ? reason.message : copy.unableSave,
      );
    }
  }

  function renderTemplates() {
    return (
      <div className="ys-stack">
        <div>
          <h3>{copy.chooseTemplate}</h3>
          <p className="ys-muted">{copy.chooseTemplateHint}</p>
        </div>

        <div className="ys-template-grid">
          {(
            [
              "classic",
              "showcase",
              "minimal",
              "studio",
              "professional",
            ] as const
          ).map((template) => (
            <button
              key={template}
              type="button"
              className="ys-template"
              aria-label={copy.templateCardHint.replace(
                "{name}",
                labelForOption(copy, "template", template),
              )}
              aria-pressed={draft.template === template}
              onClick={() => chooseTemplate(template)}
            >
              <div className="ys-thumbnail" data-template={template}>
                <div className="ys-thumbnail-cover" />
                <div className="ys-thumbnail-identity">
                  <i />
                  <div>
                    <b />
                    <b />
                  </div>
                </div>
                <div className="ys-thumbnail-stats">
                  <i />
                  <i />
                  <i />
                  <i />
                </div>
                <div className="ys-thumbnail-body">
                  <i />
                  <i />
                  <i />
                </div>
              </div>

              <span>
                {labelForOption(copy, "template", template)}
                {draft.template === template && <Check size={15} />}
              </span>
            </button>
          ))}
        </div>
      </div>
    );
  }

  function renderAppearance() {
    return (
      <div className="ys-stack">
        <section className="ys-group">
          <h3>{copy.accentColor}</h3>
          <p className="ys-muted">{copy.colorsDescription}</p>
          <div className="ys-colors">
            {ACCENTS.map((accent) => (
              <button
                key={accent.id}
                type="button"
                title={labelForOption(copy, "accent", accent.id)}
                aria-label={labelForOption(copy, "accent", accent.id)}
                aria-pressed={draft.accent === accent.id}
                onClick={() => patch({ accent: accent.id as Accent })}
              >
                <span style={{ backgroundColor: accent.color }} />
                {draft.accent === accent.id && <Check size={17} />}
              </button>
            ))}
          </div>
        </section>

        <section className="ys-group">
          <h3>{copy.coverImage}</h3>
          <div className="ys-cover-grid">
            {COVERS.map((preset) => (
              <button
                key={preset}
                type="button"
                aria-pressed={draft.cover.preset === preset}
                onClick={() => patch({ cover: { ...draft.cover, preset } })}
              >
                <span
                  className="ys-cover"
                  data-cover={preset}
                  data-accent={draft.accent}
                />
                {labelForOption(copy, "cover", preset)}
              </button>
            ))}
          </div>

          <label className="ys-secondary ys-upload">
            <Upload size={17} aria-hidden="true" />
            {copy.uploadCover}
            <input
              type="file"
              accept="image/jpeg,image/png,image/webp"
              disabled={uploading}
              onChange={(event) => {
                const file = event.target.files?.[0];
                event.target.value = "";
                void handleSingleFile(file, "", (media) => {
                  patch({
                    cover: { ...draft.cover, preset: "custom", media },
                  });
                });
              }}
            />
          </label>

          {draft.cover.preset === "custom" && (
            <>
              <label className="ys-field">
                <span>{copy.imageAltLabel}</span>
                <input
                  type="text"
                  value={draft.cover.media?.alt ?? ""}
                  maxLength={180}
                  placeholder={copy.imageAltPlaceholder}
                  onChange={(event) =>
                    draft.cover.media &&
                    patch({
                      cover: {
                        ...draft.cover,
                        media: { ...draft.cover.media, alt: event.target.value },
                      },
                    })
                  }
                />
              </label>

              <label className="ys-field">
                <span>{copy.imagePosition}</span>
                <input
                  type="range"
                  min="0"
                  max="100"
                  step={1}
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-valuenow={draft.cover.position}
                  value={draft.cover.position}
                  onChange={(event) =>
                    patch({
                      cover: {
                        ...draft.cover,
                        position: Number(event.target.value),
                      },
                    })
                  }
                />
              </label>

              <button
                type="button"
                className="ys-secondary"
                onClick={() =>
                  patch({
                    cover: { ...draft.cover, preset: "none", media: undefined },
                  })
                }
              >
                {copy.removeCover}
              </button>
            </>
          )}

          {draft.cover.preset !== "none" && (
            <Options
              value={draft.cover.height}
              options={["small", "medium", "large"] as const}
              onChange={(height) => patch({ cover: { ...draft.cover, height } })}
              labelFor={(value) => labelForOption(copy, "cover", value)}
              ariaLabel={copy.coverImage}
            />
          )}
        </section>

        <section className="ys-group">
          <h3>{copy.typography}</h3>
          <Options
            value={draft.typography}
            options={["modern", "editorial", "technical"] as const}
            onChange={(typography) => patch({ typography })}
            labelFor={(value) => labelForOption(copy, "typography", value)}
            ariaLabel={copy.typography}
          />
        </section>

        <section className="ys-group">
          <h3>{copy.contentSpacing}</h3>
          <Options
            value={draft.density}
            options={["compact", "balanced", "spacious"] as const}
            onChange={(density) => patch({ density })}
            labelFor={(value) => labelForOption(copy, "spacing", value)}
            ariaLabel={copy.contentSpacing}
          />
        </section>

        <section className="ys-group">
          <h3>{copy.avatarShape}</h3>
          <Options
            value={draft.avatarShape}
            options={["circle", "rounded"] as const}
            onChange={(avatarShape) => patch({ avatarShape })}
            labelFor={(value) => labelForOption(copy, "avatarShape", value)}
            ariaLabel={copy.avatarShape}
          />
        </section>

        <section className="ys-group">
          <h3>{copy.projectImageCorners}</h3>
          <Options
            value={draft.mediaShape}
            options={["sharp", "soft", "rounded"] as const}
            onChange={(mediaShape) => patch({ mediaShape })}
            labelFor={(value) => labelForOption(copy, "mediaShape", value)}
            ariaLabel={copy.projectImageCorners}
          />
        </section>
      </div>
    );
  }

  function renderSections() {
    return (
      <div className="ys-stack">
        <div>
          <h3>{copy.arrangeSections}</h3>
          <p className="ys-muted">{copy.arrangeSectionsHint}</p>
        </div>

        <div className="ys-locked">
          <Lock size={15} />
          {copy.identityVerification}
        </div>
        <div className="ys-locked">
          <Lock size={15} />
          {copy.platformReputation}
        </div>

        <div className="ys-section-list">
          {draft.sections.map((section, index) => {
            const name = sectionCopy(copy, section.id);
            const sectionVisible = section.id === "reviews" ? true : section.visible;
            return (
              <div
                key={section.id}
                className="ys-section-row"
                data-hidden={!sectionVisible}
                draggable
                onDragStart={(event) => {
                  setDragging(section.id);
                  event.dataTransfer.setData("text/plain", section.id);
                }}
                onDragOver={(event) => event.preventDefault()}
                onDrop={(event) => {
                  event.preventDefault();
                  if (dragging) moveSection(dragging, index);
                  setDragging(null);
                }}
                onDragEnd={() => setDragging(null)}
              >
                <GripVertical size={16} />
                <span>{name}</span>

                <button
                  type="button"
                  className="ys-icon"
                  aria-label={copy.moveSectionUp.replace("{section}", name)}
                  disabled={index === 0}
                  onClick={() => moveSection(section.id, index - 1)}
                >
                  <ArrowUp size={15} />
                </button>

                <button
                  type="button"
                  className="ys-icon"
                  aria-label={copy.moveSectionDown.replace("{section}", name)}
                  disabled={index === draft.sections.length - 1}
                  onClick={() => moveSection(section.id, index + 1)}
                >
                  <ArrowDown size={15} />
                </button>

                {section.id === "reviews" ? (
                  <span className="ys-section-lock" aria-label={copy.editingLocked}>
                    <Lock size={15} />
                  </span>
                ) : (
                  <button
                    type="button"
                    className="ys-icon"
                    aria-label={`${copy.toggleSection.replace("{section}", name)} (${
                      sectionVisible
                        ? copy.sectionVisibilityOn
                        : copy.sectionVisibilityOff
                    })`}
                    aria-pressed={sectionVisible}
                    onClick={() => toggleSection(section.id)}
                  >
                    {sectionVisible ? <Eye size={16} /> : <EyeOff size={16} />}
                  </button>
                )}
              </div>
            );
          })}
        </div>
      </div>
    );
  }

  function renderContent() {
    return (
      <div className="ys-stack">
        <div>
          <h3>{copy.profileContent}</h3>
        </div>

        <Field
          label={copy.headlineLabel}
          value={draft.headline}
          maxLength={120}
          onChange={(headline) => patch({ headline })}
        />

        {CONTENT_IDS.filter((id) =>
          draft.sections.some(
            (section) => section.id === id && section.visible,
          ),
        ).map((id) => (
          <div key={id} id={`ys-field-${id}`}>
            <Field
              label={sectionCopy(copy, id)}
              value={draft.content[id as ContentSection]}
              maxLength={id === "about" ? 3000 : 2000}
              multiline
              onChange={(value) =>
                patch({
                  content: { ...draft.content, [id]: value },
                })
              }
            />
          </div>
        ))}

        <button
          type="button"
          className="ys-secondary"
          onClick={() => setPanel("sections")}
        >
          <Plus size={16} />
          {copy.manageSections}
        </button>
      </div>
    );
  }

  function renderPortfolio() {
    if (project) {
      const fields = [
        ["title", copy.projectFields.title, 120, false],
        ["summary", copy.projectFields.summary, 300, true],
        ["role", copy.projectFields.role, 100, false],
        ["category", copy.projectFields.category, 80, false],
        ["tools", copy.projectFields.tools, 300, false],
        ["description", copy.projectFields.description, 4000, true],
        ["challenge", copy.projectFields.challenge, 1500, true],
        ["solution", copy.projectFields.solution, 1500, true],
        ["outcome", copy.projectFields.outcome, 1500, true],
      ] as const;

      return (
        <div className="ys-stack">
          <div className="ys-section-heading">
            <h2>{copy.projectEditor}</h2>
            <button
              type="button"
              className="ys-icon"
              aria-label={copy.closeEditor}
              onClick={() => setProject(null)}
            >
              <X size={18} />
            </button>
          </div>

          <label className="ys-project-upload ys-upload">
            {project.cover ? (
              <img src={project.cover.url} alt={project.cover.alt} />
            ) : (
              <>
                <ImagePlus size={28} />
                <span>{copy.uploadProjectCover}</span>
              </>
            )}
            <input
              type="file"
              accept="image/jpeg,image/png,image/webp"
              disabled={uploading}
              onChange={(event) => {
                const file = event.target.files?.[0];
                event.target.value = "";
                void handleSingleFile(file, project.title, (cover) =>
                  updateProject({ cover }),
                );
              }}
            />
          </label>

          {project.cover && (
            <>
              <Field
                label={copy.coverDescription}
                value={project.cover.alt}
                maxLength={180}
                onChange={(alt) =>
                  updateProject({
                    cover: { ...project.cover!, alt },
                  })
                }
              />
              <button
                type="button"
                className="ys-secondary"
                onClick={() => updateProject({ cover: undefined })}
              >
                {copy.removeCover}
              </button>
            </>
          )}

          {fields.map(([key, label, maxLength, multiline]) => (
            <Field
              key={key}
              label={label}
              value={String(project[key])}
              maxLength={maxLength}
              multiline={multiline}
              onChange={(value) => updateProject({ [key]: value })}
            />
          ))}

          <section className="ys-group">
            <h3>{copy.gallery.replace("{count}", String(project.gallery.length))}</h3>

            {project.gallery.map((image, index) => (
              <div className="ys-gallery-editor" key={image.id}>
                <img src={image.url} alt={image.alt} />
                <Field
                  label={copy.galleryDescription.replace(
                    "{index}",
                    String(index + 1),
                  )}
                  value={image.alt}
                  maxLength={180}
                  onChange={(alt) =>
                    updateProject({
                      gallery: project.gallery.map((item) =>
                        item.id === image.id ? { ...item, alt } : item,
                      ),
                    })
                  }
                />
                <button
                  type="button"
                  className="ys-secondary"
                  aria-label={copy.removeImage}
                  onClick={() =>
                    updateProject({
                      gallery: project.gallery.filter(
                        (item) => item.id !== image.id,
                      ),
                    })
                  }
                >
                  {copy.removeImage}
                </button>
              </div>
            ))}

            {project.gallery.length < 10 && (
              <label className="ys-secondary ys-upload">
                <ImagePlus size={17} />
                {copy.addGalleryImages}
                <input
                  type="file"
                  multiple
                  accept="image/jpeg,image/png,image/webp"
                  disabled={uploading}
                  onChange={(event) => {
                    const files = Array.from(event.target.files ?? [])
                      .slice(0, 10 - project.gallery.length);
                    event.target.value = "";
                    void (async () => {
                      const images: StudioMedia[] = [];
                      for (const file of files) {
                        const media = await uploadFile(file, "");
                        if (media) images.push(media);
                      }
                      if (images.length) {
                        updateProject({ gallery: [...project.gallery, ...images] });
                      }
                    })();
                  }}
                />
              </label>
            )}
          </section>

          <label className="ys-checkbox">
            <input
              type="checkbox"
              checked={project.featured}
              onChange={(event) =>
                updateProject({ featured: event.target.checked })
              }
            />
            <Star size={16} />
            {copy.featureProject}
          </label>

          <button
            type="button"
            className="ys-primary"
            disabled={uploading}
            onClick={saveProject}
          >
            {copy.saveProjectToDraft}
          </button>

          <button
            type="button"
            className="ys-secondary"
            onClick={() => setProject(null)}
          >
            {copy.cancel}
          </button>
        </div>
      );
    }

    return (
      <div className="ys-stack">
        <div>
          <h3>{copy.portfolioHeading.replace("{count}", String(draft.projects.length))}</h3>
          <p className="ys-muted">{copy.projectCount.replace("{count}", String(draft.projects.length))}</p>
        </div>

        <Options
          value={draft.portfolioLayout}
          options={["grid", "list", "featured"] as const}
          onChange={(portfolioLayout) => patch({ portfolioLayout })}
          labelFor={(value) => labelForOption(copy, "layout", value)}
          ariaLabel={copy.portfolioHeading}
        />

        <button
          type="button"
          className="ys-primary"
          disabled={draft.projects.length >= 20}
          onClick={() => setProject(createEmptyProject())}
        >
          <Plus size={17} />
          {copy.addProject}
        </button>

        {draft.projects.map((item, index) => (
          <div key={item.id} className="ys-project-row">
            <div className="ys-project-row-image">
              <ProjectImage project={item} placeholder={copy.portfolioPlaceholderFallback} />
            </div>

            <div className="ys-project-row-copy">
              <strong>{item.title}</strong>
              {item.featured && <small>{copy.featuredLabel}</small>}
            </div>

            <div className="ys-project-row-actions">
              <button
                type="button"
                className="ys-icon"
                aria-label={copy.moveProjectUp}
                disabled={index === 0}
                onClick={() => moveProject(index, -1)}
              >
                <ArrowUp size={14} />
              </button>
              <button
                type="button"
                className="ys-icon"
                aria-label={copy.moveProjectDown}
                disabled={index === draft.projects.length - 1}
                onClick={() => moveProject(index, 1)}
              >
                <ArrowDown size={14} />
              </button>
              <button
                type="button"
                className="ys-icon"
                aria-label={copy.editProject.replace("{title}", item.title)}
                onClick={() => setProject(item)}
              >
                <Pencil size={14} />
              </button>
              <button
                type="button"
                className="ys-icon ys-danger"
                aria-label={copy.removeProject.replace("{title}", item.title)}
                onClick={() => setRemoveTarget(item)}
              >
                <Trash2 size={14} />
              </button>
            </div>
          </div>
        ))}
      </div>
    );
  }

  const panels = {
    templates: renderTemplates,
    appearance: renderAppearance,
    sections: renderSections,
    portfolio: renderPortfolio,
    content: renderContent,
  } as const;

  const revisionHistoryAvailable = Boolean(
    persistence?.loadRevisions && persistence?.restoreRevision,
  );

  return (
    <div
      className="ys-studio"
      data-preview={preview}
      data-mobile-preview={mobilePreview}
    >
      <header className="ys-toolbar">
        <div className="ys-toolbar-start">
          {onBack && (
            <button
              type="button"
              className="ys-icon"
              aria-label={copy.backToProfile}
              disabled={busy}
              onClick={requestLeave}
            >
              <ArrowLeft size={20} />
            </button>
          )}

          <div>
            <h1>{copy.studioTitle}</h1>
            <span className="ys-status" role="status">
              {!persistence
                ? copy.localPreview
                : autosaveState === "saving"
                  ? copy.savingDraft
                  : busy || uploading
                    ? copy.saving
                    : autosaveState === "saved" && autosaveAt
                      ? copy.savedDraftAt.replace("{time}", autosaveAt)
                      : status ||
                        (savedFingerprint === studioFingerprint(draft) && !dirty
                          ? copy.noChanges
                          : dirty
                            ? copy.unsavedChanges
                            : copy.noChanges)}
            </span>
          </div>
        </div>

        <div className="ys-toolbar-actions">
          <button
            type="button"
            className="ys-icon"
            aria-label={copy.themeToggle}
            title={copy.themeToggle}
            onClick={() => setTheme(theme === "dark" ? "light" : "dark")}
          >
            {theme === "dark" ? <Sun size={18} /> : <Moon size={18} />}
          </button>

          <button
            type="button"
            className="ys-icon"
            aria-label={copy.undo}
            disabled={!past.length || busy || !!project}
            onClick={undo}
          >
            <Undo2 size={18} />
          </button>

          <button
            type="button"
            className="ys-icon"
            aria-label={copy.redo}
            disabled={!future.length || busy || !!project}
            onClick={redo}
          >
            <Redo2 size={18} />
          </button>

          <button
            type="button"
            className="ys-icon"
            aria-label={copy.openHistory}
            disabled={!revisionHistoryAvailable || busy}
            onClick={() => void openHistory()}
          >
            <History size={18} />
          </button>

          <button
            type="button"
            className="ys-secondary"
            aria-pressed={preview}
            onClick={() => setPreview((current) => !current)}
          >
            {preview ? <Pencil size={16} /> : <Eye size={16} />}
            {preview ? copy.edit : copy.preview}
          </button>

          <button
            type="button"
            className="ys-secondary"
            onClick={() => setExportOpen(true)}
          >
            {copy.exportDraft}
          </button>

          <button
            type="button"
            className="ys-secondary"
            disabled={!dirty || busy || !!project || uploading}
            onClick={() => void save()}
          >
            {copy.saveDraft}
          </button>

          <button
            type="button"
            className="ys-primary"
            disabled={!persistence || busy || !!project || uploading}
            title={!persistence ? copy.backendRequired : undefined}
            onClick={attemptPublish}
          >
            {copy.publish}
          </button>
        </div>
      </header>

      {error && (
        <div className="ys-error" role="alert">
          {error}
          <button
            type="button"
            className="ys-icon"
            aria-label={copy.dismissError}
            onClick={() => setError("")}
          >
            <X size={16} />
          </button>
        </div>
      )}

      {autosaveError && (
        <div
          className="ys-error"
          role="alert"
          aria-describedby="ys-autosave-error"
        >
          <span id="ys-autosave-error">
            {autosaveError}
            {autosaveState === "saved" && autosaveAt
              ? ` ${copy.savedDraftAt.replace("{time}", autosaveAt)}`
              : ""}
          </span>
          <button
            type="button"
            className="ys-secondary ys-compact"
            onClick={() => {
              setAutosaveState("idle");
              setAutosaveError("");
              void runAutosave();
            }}
          >
            {copy.retryAutosave}
          </button>
          <button
            type="button"
            className="ys-icon"
            aria-label={copy.dismissError}
            onClick={() => {
              setAutosaveError("");
              if (autosaveState !== "conflict") setAutosaveState("idle");
            }}
          >
            <X size={16} />
          </button>
        </div>
      )}

      {!preview && (
        <div className="ys-mobile-switch">
          <button
            type="button"
            aria-pressed={!mobilePreview}
            onClick={() => setMobilePreview(false)}
          >
            {copy.edit}
          </button>
          <button
            type="button"
            aria-pressed={mobilePreview}
            onClick={() => setMobilePreview(true)}
          >
            {copy.livePreview}
          </button>
        </div>
      )}

      <div className="ys-workspace">
        {!preview && (
          <aside className="ys-sidebar">
            <nav className="ys-navigation" aria-label={copy.editorAria}>
              {navItems.map((item) => {
                const Icon = item.icon;
                return (
                  <button
                    type="button"
                    key={item.id}
                    aria-pressed={panel === item.id}
                    disabled={busy || uploading}
                    onClick={() => setPanel(item.id)}
                  >
                    <Icon size={17} />
                    {item.label}
                  </button>
                );
              })}
            </nav>
            <fieldset className="ys-panel" disabled={busy || uploading}>
              {panels[panel]()}
            </fieldset>
          </aside>
        )}

        <div className="ys-preview">
          <div className="ys-device-bar" role="group" aria-label={copy.livePreview}>
            {(
              [
                ["desktop", copy.deviceDesktop, Monitor],
                ["tablet", copy.deviceTablet, Tablet],
                ["mobile", copy.deviceMobile, Smartphone],
              ] as const
            ).map(([id, label, Icon]) => (
              <button
                key={id}
                type="button"
                aria-label={label}
                title={label}
                aria-pressed={device === id}
                onClick={() => setDevice(id)}
              >
                <Icon size={18} />
              </button>
            ))}
          </div>

          <div className="ys-preview-scroll">
            <div className="ys-preview-frame" data-device={device}>
              <ProfileRendererInternal
                profile={profile}
                draft={draft}
                reviews={reviews}
                actions={actions}
                editing={!preview}
                selectedSection={selected}
                onEditSection={editSection}
                copy={copy}
              />
            </div>
          </div>
        </div>
      </div>

      {showPublishConfirm && (
        <dialog
          ref={publishDialogRef}
          className="ys-dialog ys-confirm-dialog"
          aria-labelledby="ys-publish-title"
          aria-describedby="ys-publish-desc"
          closedby="any"
          onCancel={(event) => {
            event.preventDefault();
            setShowPublishConfirm(false);
          }}
        >
          <div className="ys-confirm-card">
            <h2 id="ys-publish-title">{copy.confirmPublishTitle}</h2>
            <p id="ys-publish-desc">{copy.confirmPublishDesc}</p>
            <label className="ys-field">
              <span>{copy.saveHistoryNoteLabel}</span>
              <input
                value={publishNote}
                maxLength={200}
                placeholder={copy.saveHistoryNotePlaceholder}
                onChange={(event) => setPublishNote(event.target.value)}
              />
            </label>
            <div className="ys-confirm-actions">
              <button
                type="button"
                className="ys-secondary"
                onClick={() => setShowPublishConfirm(false)}
              >
                {copy.cancelBtn}
              </button>
              <button
                type="button"
                className="ys-primary"
                autoFocus
                onClick={() => void save(true)}
              >
                {copy.confirmPublishBtn}
              </button>
            </div>
          </div>
        </dialog>
      )}

      {showLeaveConfirm && (
        <dialog
          ref={leaveDialogRef}
          className="ys-dialog ys-confirm-dialog"
          aria-labelledby="ys-leave-title"
          aria-describedby="ys-leave-desc"
          closedby="any"
          onCancel={(event) => {
            event.preventDefault();
            setShowLeaveConfirm(false);
          }}
        >
          <div className="ys-confirm-card">
            <h2 id="ys-leave-title">{copy.confirmLeaveTitle}</h2>
            <p id="ys-leave-desc">{copy.confirmLeaveDesc}</p>
            {autosaveError && (
              <p className="ys-inline-error" role="alert">
                {autosaveError}
              </p>
            )}
            <div className="ys-confirm-actions">
              <button
                type="button"
                className="ys-secondary"
                autoFocus
                onClick={() => setShowLeaveConfirm(false)}
              >
                {copy.cancelBtn}
              </button>
              {persistence && (
                <button
                  type="button"
                  className="ys-secondary"
                  disabled={busy}
                  onClick={() => void saveAndLeave()}
                >
                  {copy.saveDraft}
                </button>
              )}
              <button
                type="button"
                className="ys-primary"
                onClick={() => {
                  setShowLeaveConfirm(false);
                  onBack?.();
                }}
              >
                {copy.confirmLeaveBtn}
              </button>
            </div>
          </div>
        </dialog>
      )}

      {removeTarget && (
        <dialog
          ref={removeDialogRef}
          className="ys-dialog ys-confirm-dialog"
          aria-labelledby="ys-remove-title"
          aria-describedby="ys-remove-desc"
          closedby="any"
          onCancel={(event) => {
            event.preventDefault();
            setRemoveTarget(null);
          }}
        >
          <div className="ys-confirm-card">
            <h2 id="ys-remove-title">{copy.confirmRemoveTitle}</h2>
            <p id="ys-remove-desc">{copy.confirmRemoveDesc}</p>
            <div className="ys-confirm-actions">
              <button
                type="button"
                className="ys-secondary"
                autoFocus
                onClick={() => setRemoveTarget(null)}
              >
                {copy.cancelBtn}
              </button>
              <button
                type="button"
                className="ys-primary"
                onClick={() => {
                  patch({
                    projects: draft.projects.filter(
                      (entry) => entry.id !== removeTarget.id,
                    ),
                  });
                  setRemoveTarget(null);
                }}
              >
                {copy.confirmRemoveBtn}
              </button>
            </div>
          </div>
        </dialog>
      )}

      {historyOpen && (
        <dialog
          ref={historyDialogRef}
          className="ys-dialog ys-history-dialog"
          aria-labelledby="ys-history-title"
          onCancel={(event) => {
            event.preventDefault();
            setHistoryOpen(false);
          }}
        >
          <div className="ys-history-panel">
            <header className="ys-dialog-header">
              <div>
                <h2 id="ys-history-title">{copy.historyTitle}</h2>
                <p className="ys-muted">{copy.historyHint}</p>
              </div>
              <button
                type="button"
                className="ys-icon"
                aria-label={copy.historyClose}
                onClick={() => setHistoryOpen(false)}
              >
                <X size={18} />
              </button>
            </header>

            <div className="ys-dialog-content">
              {historyError && (
                <p className="ys-inline-error" role="alert">
                  {historyError}
                </p>
              )}
              {historyLoading ? (
                <p className="ys-muted">
                  <LoaderCircle size={16} /> {copy.historyRestoring}
                </p>
              ) : revisions.length === 0 ? (
                <p className="ys-muted">{copy.historyEmpty}</p>
              ) : (
                <ul className="ys-history-list">
                  {revisions.map((item) => (
                    <li key={item.id}>
                      <div>
                        <strong>
                          {copy.revisionLabel.replace(
                            "{number}",
                            String(item.revision),
                          )}
                        </strong>
                        <span className="ys-muted">
                          {new Date(item.publishedAt).toLocaleString(language)}
                        </span>
                        {item.note && <p>{item.note}</p>}
                      </div>
                      <button
                        type="button"
                        className="ys-secondary"
                        disabled={busy || restoringId !== null}
                        onClick={() => void restoreRevision(item)}
                      >
                        {restoringId === item.id
                          ? copy.historyRestoring
                          : copy.historyRestore}
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        </dialog>
      )}

      {exportOpen && (
        <dialog
          ref={exportDialogRef}
          className="ys-dialog ys-confirm-dialog"
          aria-labelledby="ys-export-title"
          onCancel={(event) => {
            event.preventDefault();
            setExportOpen(false);
          }}
        >
          <div className="ys-confirm-card">
            <h2 id="ys-export-title">{copy.exportDraft}</h2>
            <p id="ys-export-desc">{copy.exportHint}</p>
            <div className="ys-confirm-actions">
              <button
                type="button"
                className="ys-secondary"
                onClick={() => setExportOpen(false)}
              >
                {copy.cancelBtn}
              </button>
              <button
                type="button"
                className="ys-secondary"
                onClick={() => downloadStudioDraft(draft)}
              >
                {copy.exportDraft}
              </button>
              <label className="ys-primary ys-upload">
                <Upload size={16} />
                {copy.importDraft}
                <input
                  type="file"
                  accept="application/json,.json"
                  onChange={(event) => {
                    const file = event.target.files?.[0];
                    event.target.value = "";
                    void importDraftFile(file);
                  }}
                />
              </label>
            </div>
          </div>
        </dialog>
      )}
    </div>
  );
}
