import { useEffect, useMemo, useRef, useState } from "react";
import {
  Upload,
  FileText,
  Folder,
  Search,
  RefreshCw,
  Trash2,
  Eye,
  AlertTriangle,
  Layers,
  HardDriveUpload,
  Sparkles,
  Grid3x3,
  List,
  RotateCcw,
  Save,
} from "lucide-react";
import { cn } from "../utils/cn";
import {
  Badge,
  Button,
  Card,
  CardHeader,
  EmptyState,
  Field,
  Input,
  Progress,
  SearchInput,
  Select,
  Switch,
  Table,
  Td,
  Th,
  Textarea,
  ToggleRow,
} from "../components/Shared";
import {
  PageHeader,
  FilterBar,
  HealthPill,
  StatCard,
} from "../components/layout/Primitives";
import {
  LoadingState,
  ErrorState,
  InlineError,
  InlineNotice,
} from "../components/DataState";
import { useSupportAction, useSupportResource } from "../api/hooks";
import { supportApi } from "../api/controlPlane";
import type {
  KnowledgeDocument,
  RetrievalTestResponse,
} from "../api/controlPlane";
import {
  formatDateTime,
  formatDurationMs,
  formatNumber,
  formatPercent,
  formatScore,
} from "../utils/format";

function readRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function readString(value: unknown, fallback = ""): string {
  return typeof value === "string" ? value : fallback;
}

function readNumber(value: unknown, fallback = 0): number {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

function readBoolean(value: unknown, fallback = false): boolean {
  return typeof value === "boolean" ? value : fallback;
}

interface KnowledgeSettingsDraft {
  scopeRules: {
    restrictToBusinessCollections: boolean;
    excludeStaleCollections: boolean;
    requireTwoSourceConfirmation: boolean;
  };
  processing: {
    chunkSizeTokens: number;
    overlapPercent: number;
    extractTables: boolean;
    detectLanguage: boolean;
    piiRedaction: boolean;
    autoEmbed: boolean;
  };
}

function settingsDraftFromRecord(
  raw: Record<string, unknown> | null | undefined,
): KnowledgeSettingsDraft {
  const record = readRecord(raw);
  const scopeRules = readRecord(record.scopeRules);
  const processing = readRecord(record.processing);
  return {
    scopeRules: {
      restrictToBusinessCollections: readBoolean(
        scopeRules.restrictToBusinessCollections,
      ),
      excludeStaleCollections: readBoolean(scopeRules.excludeStaleCollections),
      requireTwoSourceConfirmation: readBoolean(
        scopeRules.requireTwoSourceConfirmation,
      ),
    },
    processing: {
      chunkSizeTokens: readNumber(processing.chunkSizeTokens),
      overlapPercent: readNumber(processing.overlapPercent),
      extractTables: readBoolean(processing.extractTables),
      detectLanguage: readBoolean(processing.detectLanguage),
      piiRedaction: readBoolean(processing.piiRedaction),
      autoEmbed: readBoolean(processing.autoEmbed),
    },
  };
}

function buildSettingsPatch(
  server: KnowledgeSettingsDraft,
  draft: KnowledgeSettingsDraft,
): Record<string, unknown> {
  const patch: Record<string, unknown> = {};
  const scopeRules: Record<string, boolean> = {};
  if (
    draft.scopeRules.restrictToBusinessCollections !==
    server.scopeRules.restrictToBusinessCollections
  ) {
    scopeRules.restrictToBusinessCollections =
      draft.scopeRules.restrictToBusinessCollections;
  }
  if (
    draft.scopeRules.excludeStaleCollections !==
    server.scopeRules.excludeStaleCollections
  ) {
    scopeRules.excludeStaleCollections =
      draft.scopeRules.excludeStaleCollections;
  }
  if (
    draft.scopeRules.requireTwoSourceConfirmation !==
    server.scopeRules.requireTwoSourceConfirmation
  ) {
    scopeRules.requireTwoSourceConfirmation =
      draft.scopeRules.requireTwoSourceConfirmation;
  }
  if (Object.keys(scopeRules).length > 0) patch.scopeRules = scopeRules;

  const processing: Record<string, unknown> = {};
  if (draft.processing.chunkSizeTokens !== server.processing.chunkSizeTokens) {
    processing.chunkSizeTokens = draft.processing.chunkSizeTokens;
  }
  if (draft.processing.overlapPercent !== server.processing.overlapPercent) {
    processing.overlapPercent = draft.processing.overlapPercent;
  }
  if (draft.processing.extractTables !== server.processing.extractTables) {
    processing.extractTables = draft.processing.extractTables;
  }
  if (draft.processing.detectLanguage !== server.processing.detectLanguage) {
    processing.detectLanguage = draft.processing.detectLanguage;
  }
  if (draft.processing.piiRedaction !== server.processing.piiRedaction) {
    processing.piiRedaction = draft.processing.piiRedaction;
  }
  if (draft.processing.autoEmbed !== server.processing.autoEmbed) {
    processing.autoEmbed = draft.processing.autoEmbed;
  }
  if (Object.keys(processing).length > 0) patch.processing = processing;
  return patch;
}

type DiagnosticTone = "neutral" | "success" | "warning" | "danger" | "info";

interface DiagnosticCollection {
  name: string;
  docs: number;
  chunks: number;
  scope: boolean;
  freshness: number;
  status: string;
  latestUpdate: string | null;
}

interface DiagnosticsData {
  retrievalMode: string;
  chunks: number | null;
  statusCounts: Array<{ status: string; count: number }>;
  collections: DiagnosticCollection[];
  settings: KnowledgeSettingsDraft;
  collectionWeights: Array<{ name: string; weight: number }>;
  generatedAt: string | null;
}

function statusTone(status: string): DiagnosticTone {
  const value = status.toLowerCase();
  if (value.includes("index") || value.includes("complete") || value.includes("active")) {
    return "success";
  }
  if (value.includes("fail") || value.includes("error")) return "danger";
  if (value.includes("process") || value.includes("pending")) return "warning";
  if (value.includes("archiv")) return "neutral";
  return "info";
}

function parseDiagnostics(
  raw: Record<string, unknown> | null,
): DiagnosticsData | null {
  if (!raw) return null;
  const statusCountsRecord = readRecord(raw.statusCounts);
  const settingsRecord = readRecord(raw.settings);
  const weightsRecord = readRecord(settingsRecord.collectionWeights);
  const statusCounts = Object.entries(statusCountsRecord).flatMap(
    ([status, count]) =>
      typeof count === "number" && Number.isFinite(count)
        ? [{ status, count }]
        : [],
  );
  const collectionWeights = Object.entries(weightsRecord).flatMap(
    ([name, weight]) =>
      typeof weight === "number" && Number.isFinite(weight)
        ? [{ name, weight }]
        : [],
  );
  const rawCollections = Array.isArray(raw.collections)
    ? raw.collections
    : [];
  const collections = rawCollections.flatMap((item) => {
    const record = readRecord(item);
    const name = readString(record.name);
    if (!name) return [];
    return [
      {
        name,
        docs: readNumber(record.docs),
        chunks: readNumber(record.chunks),
        scope: readBoolean(record.scope),
        freshness: readNumber(record.freshness),
        status: readString(record.status, "unknown"),
        latestUpdate:
          typeof record.latestUpdate === "string" ? record.latestUpdate : null,
      },
    ];
  });
  const chunksValue = raw.chunks;
  return {
    retrievalMode: readString(raw.retrievalMode),
    chunks:
      typeof chunksValue === "number" && Number.isFinite(chunksValue)
        ? chunksValue
        : null,
    statusCounts,
    collections,
    settings: settingsDraftFromRecord(settingsRecord),
    collectionWeights,
    generatedAt: typeof raw.generatedAt === "string" ? raw.generatedAt : null,
  };
}

const TEXT_FILE_NAME = /\.(txt|md|markdown|csv|json|html?|xml|log|ya?ml)$/i;

export function KnowledgeScreen() {
  const [tab, setTab] = useState("documents");
  const [query, setQuery] = useState("");
  const [debouncedQuery, setDebouncedQuery] = useState("");
  const [collectionFilter, setCollectionFilter] = useState("");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [view, setView] = useState<"table" | "grid">("table");
  const [notice, setNotice] = useState<string | null>(null);

  const [settingsDraft, setSettingsDraft] = useState<KnowledgeSettingsDraft>(
    () => settingsDraftFromRecord(null),
  );
  const [settingsFormError, setSettingsFormError] = useState<string | null>(
    null,
  );
  const [reindexingId, setReindexingId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [scopePendingName, setScopePendingName] = useState<string | null>(null);

  const [testQuery, setTestQuery] = useState("");
  const [topK, setTopK] = useState("");
  const [testValidationError, setTestValidationError] = useState<string | null>(
    null,
  );
  const [retrievalResult, setRetrievalResult] =
    useState<RetrievalTestResponse | null>(null);

  const [uploadOpen, setUploadOpen] = useState(false);
  const [dragOver, setDragOver] = useState(false);
  const [uploadTitle, setUploadTitle] = useState("");
  const [uploadCollection, setUploadCollection] = useState("");
  const [uploadContent, setUploadContent] = useState("");
  const [uploadFileName, setUploadFileName] = useState("");
  const [uploadMimeType, setUploadMimeType] = useState("");
  const [uploadFormError, setUploadFormError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedQuery(query.trim());
    }, 300);
    return () => window.clearTimeout(timer);
  }, [query]);

  const resource = useSupportResource(
    () =>
      supportApi.knowledge({
        q: debouncedQuery || undefined,
        collection: collectionFilter || undefined,
      }),
    [debouncedQuery, collectionFilter],
  );
  const data = resource.data;
  const documents = data?.documents ?? [];
  const collections = data?.collections ?? [];
  const activeDoc =
    documents.find((document) => document.id === selectedId) ?? null;

  const detailResource = useSupportResource(
    async () => (activeDoc ? supportApi.knowledgeDocument(activeDoc.id) : null),
    [activeDoc?.id],
  );
  const diagnosticsResource = useSupportResource(
    () => supportApi.knowledgeDiagnostics(),
    [],
  );

  const uploadAction = useSupportAction(
    (input: {
      title: string;
      content: string;
      collection?: string;
      fileName?: string;
      mimeType?: string;
      sourceType?: string;
    }) => supportApi.uploadKnowledge(input),
  );
  const deleteAction = useSupportAction((id: string) =>
    supportApi.deleteKnowledgeDocument(id),
  );
  const reindexAllAction = useSupportAction(() =>
    supportApi.reindexAllKnowledge(),
  );
  const reindexDocAction = useSupportAction((id: string) =>
    supportApi.reindexKnowledge(id),
  );
  const retrievalAction = useSupportAction(
    (input: { query: string; topK?: number }) =>
      supportApi.retrievalTest(input),
  );
  const scopeAction = useSupportAction((name: string, inScope: boolean) =>
    supportApi.setCollectionScope(name, inScope),
  );
  const settingsAction = useSupportAction((patch: Record<string, unknown>) =>
    supportApi.updateKnowledgeSettings(patch),
  );
  const settingsReloadAction = useSupportAction(() =>
    supportApi.knowledgeSettings(),
  );

  const serverSettings = useMemo(
    () => settingsDraftFromRecord(data?.settings),
    [data?.settings],
  );
  const settingsKey = JSON.stringify(serverSettings);
  useEffect(() => {
    setSettingsDraft(JSON.parse(settingsKey) as KnowledgeSettingsDraft);
  }, [settingsKey]);

  const settingsPatch = useMemo(
    () => buildSettingsPatch(serverSettings, settingsDraft),
    [serverSettings, settingsDraft],
  );
  const settingsDirty = Object.keys(settingsPatch).length > 0;
  const diagnostics = useMemo(
    () => parseDiagnostics(diagnosticsResource.data),
    [diagnosticsResource.data],
  );

  useEffect(() => {
    if (!uploadOpen && !selectedId) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      if (uploadOpen) {
        setUploadOpen(false);
        setUploadFormError(null);
      } else {
        setSelectedId(null);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [uploadOpen, selectedId]);

  if (resource.loading && !data) {
    return (
      <div className="pb-12">
        <PageHeader
          title="Knowledge Base"
          description="Everything the agent can draw on — and a clear view of whether each source is actually searchable."
        />
        <LoadingState label="Loading knowledge base..." rows={5} />
      </div>
    );
  }

  if (resource.error && !data) {
    return (
      <div className="pb-12">
        <PageHeader
          title="Knowledge Base"
          description="Everything the agent can draw on — and a clear view of whether each source is actually searchable."
        />
        <ErrorState
          title="Could not load knowledge base"
          message={resource.error}
          onRetry={resource.refetch}
        />
      </div>
    );
  }

  if (!data) {
    return (
      <div className="pb-12">
        <PageHeader
          title="Knowledge Base"
          description="Everything the agent can draw on — and a clear view of whether each source is actually searchable."
        />
        <LoadingState label="Preparing knowledge base..." rows={4} />
      </div>
    );
  }

  const stats = data.stats;
  const previewDetail =
    activeDoc &&
    detailResource.data &&
    detailResource.data.document.id === activeDoc.id
      ? detailResource.data
      : null;
  const topKText = topK.trim();
  const parsedTopK = topKText === "" ? undefined : Number(topKText);
  const topKValid =
    parsedTopK === undefined ||
    (Number.isInteger(parsedTopK) && parsedTopK >= 1 && parsedTopK <= 20);

  const resetUploadForm = () => {
    setUploadTitle("");
    setUploadCollection("");
    setUploadContent("");
    setUploadFileName("");
    setUploadMimeType("");
    setUploadFormError(null);
  };

  const openUpload = () => {
    resetUploadForm();
    uploadAction.clearError();
    setUploadOpen(true);
  };

  const closeUpload = () => {
    setUploadOpen(false);
    setUploadFormError(null);
    uploadAction.clearError();
  };

  const handleFile = (file: File) => {
    if (file.name.includes(".") && !TEXT_FILE_NAME.test(file.name)) {
      setUploadFormError(
        "Only text-based documents (.txt, .md, .csv, .json, .html) can be uploaded.",
      );
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      const text = typeof reader.result === "string" ? reader.result : "";
      setUploadContent(text);
      setUploadFileName(file.name);
      setUploadMimeType(file.type || "text/plain");
      setUploadFormError(null);
      setUploadTitle((current) =>
        current.trim()
          ? current
          : file.name
              .replace(/\.[^.]+$/, "")
              .slice(0, 200),
      );
    };
    reader.onerror = () => {
      setUploadFormError("Could not read the selected file.");
    };
    reader.readAsText(file);
  };

  const handleUpload = async () => {
    const title = uploadTitle.trim();
    const trimmedContent = uploadContent.trim();
    if (title.length < 2 || title.length > 200) {
      setUploadFormError("Title must be between 2 and 200 characters.");
      return;
    }
    if (trimmedContent.length < 10) {
      setUploadFormError("Document content must be at least 10 characters.");
      return;
    }
    if (trimmedContent.length > 600_000) {
      setUploadFormError("Document content must be at most 600,000 characters.");
      return;
    }
    setUploadFormError(null);
    setNotice(null);
    const result = await uploadAction.run({
      title,
      content: uploadContent,
      ...(uploadCollection.trim()
        ? { collection: uploadCollection.trim() }
        : {}),
      ...(uploadFileName ? { fileName: uploadFileName } : {}),
      ...(uploadMimeType ? { mimeType: uploadMimeType } : {}),
    });
    if (result) {
      setUploadOpen(false);
      resetUploadForm();
      setNotice(`Uploaded "${result.document.title}".`);
      resource.refetch();
      diagnosticsResource.refetch();
    }
  };

  const handleReindexAll = async () => {
    setNotice(null);
    const result = await reindexAllAction.run();
    if (result) {
      setNotice(
        `Re-indexed ${formatNumber(result.documents)} documents (${formatNumber(result.chunks)} chunks).`,
      );
      resource.refetch();
      diagnosticsResource.refetch();
    }
  };

  const handleReindexDoc = async (document: KnowledgeDocument) => {
    setNotice(null);
    setReindexingId(document.id);
    try {
      const result = await reindexDocAction.run(document.id);
      if (result) {
        setNotice(
          `Re-indexed "${document.title}" (${formatNumber(result.chunks.length)} chunks).`,
        );
        resource.refetch();
        diagnosticsResource.refetch();
        detailResource.refetch();
      }
    } finally {
      setReindexingId(null);
    }
  };

  const handleDeleteDoc = async (document: KnowledgeDocument) => {
    if (!window.confirm(`Delete "${document.title}" from the knowledge base?`)) {
      return;
    }
    setNotice(null);
    setDeletingId(document.id);
    try {
      const result = await deleteAction.run(document.id);
      if (result?.ok) {
        if (selectedId === document.id) setSelectedId(null);
        setNotice(`Deleted "${document.title}".`);
        resource.refetch();
        diagnosticsResource.refetch();
      }
    } finally {
      setDeletingId(null);
    }
  };

  const handleScopeToggle = async (
    collection: { name: string },
    inScope: boolean,
  ) => {
    setNotice(null);
    setScopePendingName(collection.name);
    try {
      const result = await scopeAction.run(collection.name, inScope);
      if (result) {
        setNotice(
          `Collection "${collection.name}" ${inScope ? "included in" : "excluded from"} retrieval.`,
        );
        resource.refetch();
        diagnosticsResource.refetch();
      }
    } finally {
      setScopePendingName(null);
    }
  };

  const handleSaveSettings = async () => {
    if (!settingsDirty) return;
    const chunkSize = settingsDraft.processing.chunkSizeTokens;
    const overlap = settingsDraft.processing.overlapPercent;
    if (
      !Number.isFinite(chunkSize) ||
      !Number.isInteger(chunkSize) ||
      chunkSize < 100 ||
      chunkSize > 4000
    ) {
      setSettingsFormError(
        "Chunk size must be a whole number between 100 and 4000 tokens.",
      );
      return;
    }
    if (!Number.isFinite(overlap) || overlap < 0 || overlap > 50) {
      setSettingsFormError("Chunk overlap must be between 0 and 50 percent.");
      return;
    }
    setSettingsFormError(null);
    setNotice(null);
    const result = await settingsAction.run(settingsPatch);
    if (result) {
      resource.setData((previous) =>
        previous ? { ...previous, settings: result.settings } : previous,
      );
      setSettingsDraft(settingsDraftFromRecord(result.settings));
      setNotice("Knowledge settings saved.");
      resource.refetch();
      diagnosticsResource.refetch();
    }
  };

  const handleReloadSettings = async () => {
    setSettingsFormError(null);
    setNotice(null);
    const result = await settingsReloadAction.run();
    if (result) {
      setSettingsDraft(settingsDraftFromRecord(result.settings));
      resource.setData((previous) =>
        previous ? { ...previous, settings: result.settings } : previous,
      );
      setNotice("Knowledge settings reloaded from the server.");
      diagnosticsResource.refetch();
    }
  };

  const handleResetSettings = () => {
    setSettingsDraft(
      JSON.parse(JSON.stringify(serverSettings)) as KnowledgeSettingsDraft,
    );
    setSettingsFormError(null);
    settingsAction.clearError();
    settingsReloadAction.clearError();
  };

  const updateScopeRule = (
    key: keyof KnowledgeSettingsDraft["scopeRules"],
    value: boolean,
  ) => {
    setSettingsDraft((previous) => ({
      ...previous,
      scopeRules: { ...previous.scopeRules, [key]: value },
    }));
    setSettingsFormError(null);
    setNotice(null);
  };

  const updateProcessing = (
    key: keyof KnowledgeSettingsDraft["processing"],
    value: number | boolean,
  ) => {
    setSettingsDraft((previous) => ({
      ...previous,
      processing: {
        ...previous.processing,
        [key]: value,
      } as KnowledgeSettingsDraft["processing"],
    }));
    setSettingsFormError(null);
    setNotice(null);
  };

  const handleRetrievalTest = async () => {
    const queryText = testQuery.trim();
    if (queryText.length < 2 || queryText.length > 600) {
      setTestValidationError("Query must be between 2 and 600 characters.");
      return;
    }
    if (!topKValid) {
      setTestValidationError(
        "Top-K must be a whole number between 1 and 20, or left blank for the server default.",
      );
      return;
    }
    setTestValidationError(null);
    setNotice(null);
    setRetrievalResult(null);
    const result = await retrievalAction.run({
      query: queryText,
      ...(parsedTopK !== undefined ? { topK: parsedTopK } : {}),
    });
    if (result) setRetrievalResult(result);
  };

  return (
    <div className="pb-12">
      <PageHeader
        title="Knowledge Base"
        description="Everything the agent can draw on — and a clear view of whether each source is actually searchable."
        actions={
          <>
            <Button
              variant="secondary"
              size="md"
              icon={<RefreshCw className="h-3.5 w-3.5" />}
              loading={reindexAllAction.pending}
              disabled={reindexAllAction.pending}
              onClick={() => void handleReindexAll()}
            >
              Re-index all
            </Button>
            <Button
              variant="primary"
              size="md"
              icon={<Upload className="h-3.5 w-3.5" />}
              onClick={openUpload}
            >
              Upload documents
            </Button>
          </>
        }
      >
        <FilterBar>
          <div className="inline-flex items-center gap-0.5 rounded-lg border border-[var(--bd-default)] bg-[var(--bg-inset)] p-0.5">
            {[
              { id: "documents", label: "Documents" },
              { id: "collections", label: "Collections" },
              { id: "retrieval", label: "Retrieval test" },
              { id: "settings", label: "Settings" },
              { id: "diagnostics", label: "Diagnostics" },
            ].map((item) => (
              <button
                key={item.id}
                onClick={() => setTab(item.id)}
                aria-pressed={tab === item.id}
                className={cn(
                  "h-7 rounded-[6px] px-2.5 text-[12px] font-medium transition-colors",
                  tab === item.id
                    ? "bg-[var(--bg-raised)] text-[var(--tx-primary)] shadow-[var(--sh-card)]"
                    : "text-[var(--tx-tertiary)] hover:text-[var(--tx-secondary)]",
                )}
              >
                {item.label}
              </button>
            ))}
          </div>
          {resource.loading && (
            <Badge tone="info" dot>
              Refreshing…
            </Badge>
          )}
          {tab === "documents" && (
            <>
              <SearchInput
                placeholder="Search documents…"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                className="w-full max-w-xs"
              />
              <div className="w-44">
                <Select
                  value={collectionFilter}
                  onChange={(e) => setCollectionFilter(e.target.value)}
                  aria-label="Filter by collection"
                >
                  <option value="">All collections</option>
                  {collections.map((collection) => (
                    <option key={collection.name} value={collection.name}>
                      {collection.name}
                      {collection.scope ? "" : " (excluded)"}
                    </option>
                  ))}
                </Select>
              </div>
              <div className="ml-auto flex items-center gap-1.5">
                <div className="inline-flex items-center gap-0.5 rounded-lg border border-[var(--bd-default)] bg-[var(--bg-inset)] p-0.5">
                  <button
                    onClick={() => setView("table")}
                    className={cn(
                      "inline-flex h-6 w-7 items-center justify-center rounded-[5px]",
                      view === "table"
                        ? "bg-[var(--bg-raised)] text-[var(--tx-primary)]"
                        : "text-[var(--tx-tertiary)]",
                    )}
                    aria-label="Table view"
                  >
                    <List className="h-3.5 w-3.5" />
                  </button>
                  <button
                    onClick={() => setView("grid")}
                    className={cn(
                      "inline-flex h-6 w-7 items-center justify-center rounded-[5px]",
                      view === "grid"
                        ? "bg-[var(--bg-raised)] text-[var(--tx-primary)]"
                        : "text-[var(--tx-tertiary)]",
                    )}
                    aria-label="Grid view"
                  >
                    <Grid3x3 className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            </>
          )}
        </FilterBar>
      </PageHeader>

      {resource.error && (
        <div className="px-4 pt-4 sm:px-6">
          <ErrorState
            title="Could not refresh knowledge base"
            message={resource.error}
            onRetry={resource.refetch}
          />
        </div>
      )}
      {(reindexAllAction.error ||
        deleteAction.error ||
        reindexDocAction.error) && (
        <div className="px-4 pt-4 sm:px-6">
          <InlineError
            message={
              reindexAllAction.error ??
              deleteAction.error ??
              reindexDocAction.error
            }
          />
        </div>
      )}
      {notice && (
        <div className="px-4 pt-4 sm:px-6">
          <InlineNotice message={notice} />
        </div>
      )}

      {/* ------------------------------ STATS -------------------------------- */}
      <div className="px-4 pt-4 sm:px-6">
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <StatCard
            label="Documents"
            value={formatNumber(stats.documents)}
            tone="neutral"
            icon={<FileText className="h-3.5 w-3.5" />}
            footnote={`${formatNumber(stats.indexed)} indexed · ${formatNumber(stats.processing)} processing${stats.draft > 0 ? ` · ${formatNumber(stats.draft)} awaiting review` : ""}`}
          />
          <StatCard
            label="Indexed chunks"
            value={formatNumber(stats.chunks)}
            tone="accent"
            icon={<Layers className="h-3.5 w-3.5" />}
            footnote={`${formatNumber(stats.stale)} stale documents`}
          />
          <StatCard
            label="Collections in scope"
            value={`${formatNumber(stats.collectionsInScope)} / ${formatNumber(stats.collections)}`}
            tone="info"
            icon={<Folder className="h-3.5 w-3.5" />}
            footnote={`${formatNumber(stats.collectionsExcluded)} collections excluded from retrieval`}
          />
          <StatCard
            label="Needs attention"
            value={formatNumber(stats.failed + stats.stale)}
            tone="danger"
            icon={<AlertTriangle className="h-3.5 w-3.5" />}
            footnote={`${formatNumber(stats.failed)} failed · ${formatNumber(stats.stale)} stale`}
          />
        </div>
      </div>

      {/* ---------------------------- DOCUMENTS ------------------------------ */}
      {tab === "documents" && (
        <div className="space-y-3 px-4 pt-4 sm:px-6">
          {documents.length === 0 ? (
            <Card padded={false}>
              <EmptyState
                compact
                icon={<FileText className="h-5 w-5" />}
                title={
                  debouncedQuery || collectionFilter
                    ? "No documents match these filters"
                    : "No documents yet"
                }
                description={
                  debouncedQuery || collectionFilter
                    ? "Try a different search term or collection, or clear the filters to see every document."
                    : "Upload a text document or paste content to build the searchable knowledge base."
                }
                action={
                  debouncedQuery || collectionFilter ? (
                    <Button
                      variant="secondary"
                      size="sm"
                      icon={<RotateCcw className="h-3.5 w-3.5" />}
                      onClick={() => {
                        setQuery("");
                        setDebouncedQuery("");
                        setCollectionFilter("");
                      }}
                    >
                      Clear filters
                    </Button>
                  ) : (
                    <Button
                      variant="primary"
                      size="sm"
                      icon={<Upload className="h-3.5 w-3.5" />}
                      onClick={openUpload}
                    >
                      Upload documents
                    </Button>
                  )
                }
              />
            </Card>
          ) : view === "table" ? (
            <Card padded={false}>
              <Table>
                <thead>
                  <tr>
                    <Th>Document</Th>
                    <Th>Collection</Th>
                    <Th>Status</Th>
                    <Th align="right">Chunks</Th>
                    <Th>Size</Th>
                    <Th>Coverage</Th>
                    <Th>Updated</Th>
                    <Th align="right">Actions</Th>
                  </tr>
                </thead>
                <tbody>
                  {documents.map((document) => (
                    <tr
                      key={document.id}
                      className="align-top hover:bg-[var(--bd-subtle)]"
                    >
                      <Td className="min-w-[200px]">
                        <p className="font-medium text-[var(--tx-primary)]">
                          {document.title}
                        </p>
                        <p className="mt-0.5 text-[10.5px] text-[var(--tx-tertiary)]">
                          {document.fileName || document.type || "-"} ·{" "}
                          {document.owner || "-"}
                        </p>
                      </Td>
                      <Td>
                        <Badge tone="neutral">
                          {document.collection || "-"}
                        </Badge>
                      </Td>
                      <Td>
                        <HealthPill status={document.status} />
                      </Td>
                      <Td align="right" className="tabular-nums">
                        {formatNumber(document.chunks)}
                      </Td>
                      <Td>{document.size || "-"}</Td>
                      <Td>
                        {document.coverage == null ? (
                          "-"
                        ) : (
                          <div className="flex items-center gap-2">
                            <Progress
                              value={document.coverage}
                              tone="accent"
                              size="sm"
                              className="w-16"
                            />
                            <span className="tabular-nums">
                              {formatPercent(document.coverage, 0)}
                            </span>
                          </div>
                        )}
                      </Td>
                      <Td className="whitespace-nowrap">
                        {formatDateTime(document.updatedAt)}
                      </Td>
                      <Td align="right">
                        <div className="flex items-center justify-end gap-1">
                          <Button
                            variant="ghost"
                            size="xs"
                            icon={<Eye className="h-3.5 w-3.5" />}
                            onClick={() => setSelectedId(document.id)}
                          >
                            Preview
                          </Button>
                          <Button
                            variant="ghost"
                            size="xs"
                            icon={<RefreshCw className="h-3.5 w-3.5" />}
                            loading={reindexingId === document.id}
                            disabled={
                              reindexingId !== null || deletingId !== null
                            }
                            onClick={() => void handleReindexDoc(document)}
                          >
                            Reindex
                          </Button>
                          <Button
                            variant="danger"
                            size="xs"
                            icon={<Trash2 className="h-3.5 w-3.5" />}
                            loading={deletingId === document.id}
                            disabled={
                              deletingId !== null || reindexingId !== null
                            }
                            onClick={() => void handleDeleteDoc(document)}
                          >
                            Delete
                          </Button>
                        </div>
                      </Td>
                    </tr>
                  ))}
                </tbody>
              </Table>
            </Card>
          ) : (
            <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
              {documents.map((document) => (
                <Card key={document.id} className="flex flex-col">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p
                        className="truncate text-[13px] font-semibold text-[var(--tx-primary)]"
                        title={document.title}
                      >
                        {document.title}
                      </p>
                      <p className="mt-0.5 truncate text-[11.5px] text-[var(--tx-tertiary)]">
                        {document.collection || "-"} ·{" "}
                        {document.fileName || document.type || "-"}
                      </p>
                    </div>
                    <HealthPill status={document.status} />
                  </div>
                  <dl className="mt-3 grid grid-cols-2 gap-x-3 gap-y-2 text-[11.5px]">
                    <div>
                      <dt className="text-[var(--tx-tertiary)]">Chunks</dt>
                      <dd className="font-medium tabular-nums text-[var(--tx-primary)]">
                        {formatNumber(document.chunks)}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-[var(--tx-tertiary)]">Size</dt>
                      <dd className="font-medium text-[var(--tx-primary)]">
                        {document.size || "-"}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-[var(--tx-tertiary)]">Owner</dt>
                      <dd className="truncate font-medium text-[var(--tx-primary)]">
                        {document.owner || "-"}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-[var(--tx-tertiary)]">Updated</dt>
                      <dd className="font-medium text-[var(--tx-primary)]">
                        {formatDateTime(document.updatedAt)}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-[var(--tx-tertiary)]">Coverage</dt>
                      <dd className="font-medium text-[var(--tx-primary)]">
                        {document.coverage == null
                          ? "-"
                          : formatPercent(document.coverage, 0)}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-[var(--tx-tertiary)]">Source</dt>
                      <dd className="truncate font-medium text-[var(--tx-primary)]">
                        {document.sourceType || "-"}
                      </dd>
                    </div>
                  </dl>
                  <div className="mt-4 flex flex-wrap items-center gap-1.5 border-t border-[var(--bd-subtle)] pt-3">
                    <Button
                      variant="ghost"
                      size="xs"
                      icon={<Eye className="h-3.5 w-3.5" />}
                      onClick={() => setSelectedId(document.id)}
                    >
                      Preview
                    </Button>
                    <Button
                      variant="ghost"
                      size="xs"
                      icon={<RefreshCw className="h-3.5 w-3.5" />}
                      loading={reindexingId === document.id}
                      disabled={reindexingId !== null || deletingId !== null}
                      onClick={() => void handleReindexDoc(document)}
                    >
                      Reindex
                    </Button>
                    <Button
                      variant="danger"
                      size="xs"
                      icon={<Trash2 className="h-3.5 w-3.5" />}
                      loading={deletingId === document.id}
                      disabled={deletingId !== null || reindexingId !== null}
                      onClick={() => void handleDeleteDoc(document)}
                    >
                      Delete
                    </Button>
                  </div>
                </Card>
              ))}
            </div>
          )}
        </div>
      )}

      {/* ---------------------------- COLLECTIONS ---------------------------- */}
      {tab === "collections" && (
        <div className="space-y-3 px-4 pt-4 sm:px-6">
          <InlineError message={scopeAction.error} />
          {collections.length === 0 ? (
            <Card padded={false}>
              <EmptyState
                compact
                icon={<Folder className="h-5 w-5" />}
                title="No collections yet"
                description="Collections are created from the collection assigned to each uploaded document."
                action={
                  <Button
                    variant="primary"
                    size="sm"
                    icon={<Upload className="h-3.5 w-3.5" />}
                    onClick={openUpload}
                  >
                    Upload documents
                  </Button>
                }
              />
            </Card>
          ) : (
            collections.map((collection) => (
              <Card key={collection.name} padded={false}>
                <div className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="flex h-6 w-6 items-center justify-center rounded-md bg-[var(--ac-soft)] text-[var(--ac-text)]">
                        <Folder className="h-3.5 w-3.5" />
                      </span>
                      <p className="text-[13px] font-semibold text-[var(--tx-primary)]">
                        {collection.name}
                      </p>
                      <HealthPill status={collection.status} />
                      <Badge
                        tone={collection.scope ? "success" : "neutral"}
                        dot
                      >
                        {collection.scope ? "In scope" : "Excluded"}
                      </Badge>
                    </div>
                    <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 pl-8 text-[11.5px] text-[var(--tx-tertiary)]">
                      <span>
                        {formatNumber(collection.docs)}{" "}
                        {collection.docs === 1 ? "document" : "documents"}
                      </span>
                      <span>{formatNumber(collection.chunks)} chunks</span>
                      <span>
                        Freshness {formatPercent(collection.freshness, 0)}
                      </span>
                      <span>
                        Latest update{" "}
                        {collection.latestUpdate
                          ? formatDateTime(collection.latestUpdate)
                          : "-"}
                      </span>
                    </div>
                  </div>
                  <div className="flex shrink-0 flex-wrap items-center gap-2 pl-8 sm:pl-0">
                    <Button
                      variant="ghost"
                      size="xs"
                      onClick={() => {
                        setCollectionFilter(collection.name);
                        setTab("documents");
                      }}
                    >
                      View documents
                    </Button>
                    <span
                      className="text-[11.5px] text-[var(--tx-tertiary)]"
                      aria-live="polite"
                    >
                      {scopePendingName === collection.name
                        ? "Updating scope…"
                        : "Retrieval scope"}
                    </span>
                    <Switch
                      checked={collection.scope}
                      onChange={(value) =>
                        void handleScopeToggle(collection, value)
                      }
                      disabled={scopePendingName !== null}
                      label={`Include ${collection.name} in retrieval scope`}
                    />
                  </div>
                </div>
              </Card>
            ))
          )}
        </div>
      )}

      {/* ---------------------------- RETRIEVAL ------------------------------ */}
      {tab === "retrieval" && (
        <div className="space-y-4 px-4 pt-4 sm:px-6">
          <Card>
            <CardHeader
              title="Retrieval test"
              description="Run a live query against the knowledge index and inspect the passages returned."
            />
            <form
              className="space-y-4 p-4"
              onSubmit={(event) => {
                event.preventDefault();
                void handleRetrievalTest();
              }}
            >
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-[1fr_160px]">
                <Field
                  label="Test query"
                  required
                  htmlFor="retrievalQuery"
                  hint="2–600 characters"
                >
                  <Input
                    id="retrievalQuery"
                    value={testQuery}
                    onChange={(event) => {
                      setTestQuery(event.target.value);
                      setTestValidationError(null);
                    }}
                    maxLength={600}
                    placeholder="Type a customer question or search phrase"
                    autoComplete="off"
                  />
                </Field>
                <Field
                  label="Top-K"
                  htmlFor="retrievalTopK"
                  hint="1–20; blank uses the server default"
                >
                  <Input
                    id="retrievalTopK"
                    type="number"
                    min={1}
                    max={20}
                    step={1}
                    value={topK}
                    onChange={(event) => {
                      setTopK(event.target.value);
                      setTestValidationError(null);
                    }}
                    placeholder="Default"
                  />
                </Field>
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <InlineError
                  message={testValidationError ?? retrievalAction.error}
                />
                <Button
                  type="submit"
                  variant="primary"
                  size="md"
                  icon={<Sparkles className="h-3.5 w-3.5" />}
                  loading={retrievalAction.pending}
                  disabled={retrievalAction.pending}
                  className="ml-auto"
                >
                  Run retrieval test
                </Button>
              </div>
            </form>
          </Card>

          {retrievalResult && (
            <Card padded={false}>
              <CardHeader
                title={`Results for "${retrievalResult.query}"`}
                description={`Generated ${formatDateTime(retrievalResult.generatedAt)}`}
                action={
                  <Badge
                    tone={retrievalResult.used ? "success" : "warning"}
                    dot
                  >
                    {retrievalResult.used ? "Used" : "Not used"}
                  </Badge>
                }
              />
              <div className="space-y-3 p-4">
                <div className="flex flex-wrap items-center gap-2">
                  <Badge tone="info">
                    Mode: {retrievalResult.mode || "-"}
                  </Badge>
                  <Badge tone="neutral">
                    Top-K: {formatNumber(retrievalResult.topK)}
                  </Badge>
                  <Badge tone="accent">
                    Latency: {formatDurationMs(retrievalResult.latencyMs)}
                  </Badge>
                  <Badge tone="purple">
                    Vector hits: {formatNumber(retrievalResult.vectorHits)}
                  </Badge>
                  <Badge tone="info">
                    Lexical hits: {formatNumber(retrievalResult.lexicalHits)}
                  </Badge>
                  <Badge tone="neutral">
                    {formatNumber(retrievalResult.results.length)} passages
                  </Badge>
                </div>
                {retrievalResult.error && (
                  <InlineError
                    message={`Retrieval error: ${retrievalResult.error}`}
                  />
                )}
                {retrievalResult.results.length === 0 ? (
                  <EmptyState
                    compact
                    icon={<Search className="h-5 w-5" />}
                    title="No passages returned"
                    description={
                      retrievalResult.error
                        ? "The retrieval provider reported an error; see the message above."
                        : "No indexed passages matched this query."
                    }
                  />
                ) : (
                  <ul className="space-y-2">
                    {retrievalResult.results.map((hit, index) => (
                      <li
                        key={`${hit.id}-${index}`}
                        className="rounded-lg border border-[var(--bd-default)] bg-[var(--bg-inset)] p-3"
                      >
                        <div className="flex flex-wrap items-start justify-between gap-2">
                          <div className="min-w-0">
                            <p className="text-[13px] font-semibold text-[var(--tx-primary)]">
                              {hit.title || "-"}
                            </p>
                            <p className="mt-0.5 font-mono text-[10.5px] text-[var(--tx-tertiary)]">
                              {hit.id}
                            </p>
                          </div>
                          <div className="flex shrink-0 items-center gap-2">
                            <Badge tone="neutral">
                              {hit.collection || "Uncategorised"}
                            </Badge>
                            <Badge tone="accent">
                              Score: {formatScore(hit.score)}
                            </Badge>
                          </div>
                        </div>
                        <p className="mt-2 whitespace-pre-wrap break-words text-[12px] leading-5 text-[var(--tx-secondary)]">
                          {hit.excerpt || hit.body || "-"}
                        </p>
                        <p className="mt-2 text-[10.5px] text-[var(--tx-tertiary)]">
                          Source: {hit.sourceType || "-"}
                        </p>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </Card>
          )}
        </div>
      )}

      {/* ----------------------------- SETTINGS ------------------------------ */}
      {tab === "settings" && (
        <div className="space-y-4 px-4 pt-4 sm:px-6">
          <Card padded={false}>
            <CardHeader
              title="Knowledge settings"
              description="Scope and chunking rules applied to knowledge retrieval and indexing."
              action={
                <Badge tone={settingsDirty ? "warning" : "neutral"} dot>
                  {settingsDirty
                    ? `${Object.keys(settingsPatch).length} unsaved ${
                        Object.keys(settingsPatch).length === 1
                          ? "change"
                          : "changes"
                      }`
                    : "Saved"}
                </Badge>
              }
            />
            <div className="space-y-5 p-4">
              <div>
                <h3 className="text-[12.5px] font-semibold text-[var(--tx-primary)]">
                  Scope rules
                </h3>
                <p className="mt-0.5 text-[11.5px] text-[var(--tx-tertiary)]">
                  Default rules for collections without an explicit override.
                </p>
                <div className="mt-2 divide-y divide-[var(--bd-subtle)] rounded-lg border border-[var(--bd-default)] px-3">
                  <ToggleRow
                    label="Restrict to business collections"
                    description="Only search collections that are in scope for retrieval."
                    checked={
                      settingsDraft.scopeRules.restrictToBusinessCollections
                    }
                    onChange={(value) =>
                      updateScopeRule("restrictToBusinessCollections", value)
                    }
                    disabled={settingsAction.pending}
                  />
                  <ToggleRow
                    label="Exclude stale collections"
                    description="Skip collections with no recent document updates."
                    checked={settingsDraft.scopeRules.excludeStaleCollections}
                    onChange={(value) =>
                      updateScopeRule("excludeStaleCollections", value)
                    }
                    disabled={settingsAction.pending}
                  />
                  <ToggleRow
                    label="Require two-source confirmation"
                    description="Ask for content supported by at least two retrieved sources."
                    checked={
                      settingsDraft.scopeRules.requireTwoSourceConfirmation
                    }
                    onChange={(value) =>
                      updateScopeRule("requireTwoSourceConfirmation", value)
                    }
                    disabled={settingsAction.pending}
                  />
                </div>
              </div>

              <div>
                <h3 className="text-[12.5px] font-semibold text-[var(--tx-primary)]">
                  Processing
                </h3>
                <p className="mt-0.5 text-[11.5px] text-[var(--tx-tertiary)]">
                  Applied when documents are uploaded or re-indexed.
                </p>
                <div className="mt-2 grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <Field
                    label="Chunk size (tokens)"
                    htmlFor="chunkSizeTokens"
                    hint="Whole number between 100 and 4000"
                  >
                    <Input
                      id="chunkSizeTokens"
                      type="number"
                      min={100}
                      max={4000}
                      step={1}
                      value={settingsDraft.processing.chunkSizeTokens}
                      onChange={(event) =>
                        updateProcessing(
                          "chunkSizeTokens",
                          Number(event.target.value),
                        )
                      }
                      disabled={settingsAction.pending}
                    />
                  </Field>
                  <Field
                    label="Chunk overlap (%)"
                    htmlFor="overlapPercent"
                    hint="Between 0 and 50 percent"
                  >
                    <Input
                      id="overlapPercent"
                      type="number"
                      min={0}
                      max={50}
                      step={0.5}
                      value={settingsDraft.processing.overlapPercent}
                      onChange={(event) =>
                        updateProcessing(
                          "overlapPercent",
                          Number(event.target.value),
                        )
                      }
                      disabled={settingsAction.pending}
                    />
                  </Field>
                </div>
                <div className="mt-3 divide-y divide-[var(--bd-subtle)] rounded-lg border border-[var(--bd-default)] px-3">
                  <ToggleRow
                    label="Extract tables"
                    description="Preserve tabular structure as text chunks."
                    checked={settingsDraft.processing.extractTables}
                    onChange={(value) =>
                      updateProcessing("extractTables", value)
                    }
                    disabled={settingsAction.pending}
                  />
                  <ToggleRow
                    label="Detect language"
                    description="Detect the document language during processing."
                    checked={settingsDraft.processing.detectLanguage}
                    onChange={(value) =>
                      updateProcessing("detectLanguage", value)
                    }
                    disabled={settingsAction.pending}
                  />
                  <ToggleRow
                    label="PII redaction"
                    description="Redact personal data before storing chunks."
                    checked={settingsDraft.processing.piiRedaction}
                    onChange={(value) => updateProcessing("piiRedaction", value)}
                    disabled={settingsAction.pending}
                  />
                  <ToggleRow
                    label="Auto-embed"
                    description="Generate embeddings automatically after chunking."
                    checked={settingsDraft.processing.autoEmbed}
                    onChange={(value) => updateProcessing("autoEmbed", value)}
                    disabled={settingsAction.pending}
                  />
                </div>
              </div>

              <div className="space-y-2 border-t border-[var(--bd-subtle)] pt-4">
                <InlineError
                  message={
                    settingsFormError ??
                    settingsAction.error ??
                    settingsReloadAction.error
                  }
                />
                <div className="flex flex-wrap items-center justify-end gap-2">
                  <Button
                    variant="ghost"
                    size="md"
                    icon={<RotateCcw className="h-3.5 w-3.5" />}
                    disabled={
                      !settingsDirty ||
                      settingsAction.pending ||
                      settingsReloadAction.pending
                    }
                    onClick={handleResetSettings}
                  >
                    Discard
                  </Button>
                  <Button
                    variant="secondary"
                    size="md"
                    icon={<RefreshCw className="h-3.5 w-3.5" />}
                    loading={settingsReloadAction.pending}
                    disabled={
                      settingsAction.pending || settingsReloadAction.pending
                    }
                    onClick={() => void handleReloadSettings()}
                  >
                    Reload from server
                  </Button>
                  <Button
                    variant="primary"
                    size="md"
                    icon={<Save className="h-3.5 w-3.5" />}
                    loading={settingsAction.pending}
                    disabled={
                      !settingsDirty ||
                      settingsAction.pending ||
                      settingsReloadAction.pending
                    }
                    onClick={() => void handleSaveSettings()}
                  >
                    Save settings
                  </Button>
                </div>
              </div>
            </div>
          </Card>
        </div>
      )}

      {/* ---------------------------- DIAGNOSTICS ---------------------------- */}
      {tab === "diagnostics" && (
        <div className="space-y-4 px-4 pt-4 sm:px-6">
          {diagnosticsResource.loading && !diagnosticsResource.data ? (
            <LoadingState label="Loading knowledge diagnostics..." rows={4} />
          ) : diagnosticsResource.error && !diagnosticsResource.data ? (
            <ErrorState
              title="Could not load knowledge diagnostics"
              message={diagnosticsResource.error}
              onRetry={diagnosticsResource.refetch}
            />
          ) : diagnostics ? (
            <>
              {diagnosticsResource.error && (
                <InlineError message={diagnosticsResource.error} />
              )}
              <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
                <Card padded={false}>
                  <CardHeader
                    title="Retrieval runtime"
                    description="Reported by the live diagnostics endpoint"
                    action={
                      <Button
                        variant="ghost"
                        size="xs"
                        icon={<RefreshCw className="h-3 w-3" />}
                        loading={diagnosticsResource.loading}
                        disabled={diagnosticsResource.loading}
                        onClick={diagnosticsResource.refetch}
                      >
                        Refresh
                      </Button>
                    }
                  />
                  <dl className="divide-y divide-[var(--bd-subtle)] px-4">
                    {[
                      {
                        label: "Retrieval mode",
                        value: diagnostics.retrievalMode || "-",
                      },
                      {
                        label: "Total chunks",
                        value:
                          diagnostics.chunks == null
                            ? "-"
                            : formatNumber(diagnostics.chunks),
                      },
                      {
                        label: "Generated at",
                        value: diagnostics.generatedAt
                          ? formatDateTime(diagnostics.generatedAt)
                          : "-",
                      },
                    ].map((row) => (
                      <div
                        key={row.label}
                        className="flex items-center justify-between gap-3 py-2.5 text-[12px]"
                      >
                        <dt className="text-[var(--tx-tertiary)]">
                          {row.label}
                        </dt>
                        <dd className="font-medium tabular-nums text-[var(--tx-primary)]">
                          {row.value}
                        </dd>
                      </div>
                    ))}
                  </dl>
                </Card>

                <Card padded={false}>
                  <CardHeader
                    title="Document status counts"
                    description="Active documents grouped by stored status"
                  />
                  {diagnostics.statusCounts.length === 0 ? (
                    <EmptyState
                      compact
                      icon={<FileText className="h-5 w-5" />}
                      title="No status counts"
                      description="No active documents were reported by diagnostics."
                    />
                  ) : (
                    <div className="flex flex-wrap gap-2 p-4">
                      {diagnostics.statusCounts.map((item) => (
                        <Badge
                          key={item.status}
                          tone={statusTone(item.status)}
                        >
                          {item.status}: {formatNumber(item.count)}
                        </Badge>
                      ))}
                    </div>
                  )}
                </Card>
              </div>

              <Card padded={false}>
                <CardHeader
                  title="Effective knowledge settings"
                  description="Settings currently applied by the backend"
                />
                <div className="space-y-4 p-4">
                  <dl className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
                    <div>
                      <dt className="text-[11.5px] text-[var(--tx-tertiary)]">
                        Chunk size
                      </dt>
                      <dd className="mt-0.5 text-[13px] font-medium text-[var(--tx-primary)]">
                        {formatNumber(
                          diagnostics.settings.processing.chunkSizeTokens,
                        )}{" "}
                        tokens
                      </dd>
                    </div>
                    <div>
                      <dt className="text-[11.5px] text-[var(--tx-tertiary)]">
                        Chunk overlap
                      </dt>
                      <dd className="mt-0.5 text-[13px] font-medium text-[var(--tx-primary)]">
                        {diagnostics.settings.processing.overlapPercent}%
                      </dd>
                    </div>
                    {[
                      {
                        label: "Restrict to business collections",
                        value:
                          diagnostics.settings.scopeRules
                            .restrictToBusinessCollections,
                      },
                      {
                        label: "Exclude stale collections",
                        value:
                          diagnostics.settings.scopeRules
                            .excludeStaleCollections,
                      },
                      {
                        label: "Require two-source confirmation",
                        value:
                          diagnostics.settings.scopeRules
                            .requireTwoSourceConfirmation,
                      },
                      {
                        label: "Extract tables",
                        value: diagnostics.settings.processing.extractTables,
                      },
                      {
                        label: "Detect language",
                        value: diagnostics.settings.processing.detectLanguage,
                      },
                      {
                        label: "PII redaction",
                        value: diagnostics.settings.processing.piiRedaction,
                      },
                      {
                        label: "Auto-embed",
                        value: diagnostics.settings.processing.autoEmbed,
                      },
                    ].map((item) => (
                      <div key={item.label}>
                        <dt className="text-[11.5px] text-[var(--tx-tertiary)]">
                          {item.label}
                        </dt>
                        <dd className="mt-1">
                          <Badge tone={item.value ? "success" : "neutral"} dot>
                            {item.value ? "On" : "Off"}
                          </Badge>
                        </dd>
                      </div>
                    ))}
                  </dl>
                  <div>
                    <p className="text-[11.5px] text-[var(--tx-tertiary)]">
                      Collection weights
                    </p>
                    {diagnostics.collectionWeights.length === 0 ? (
                      <p className="mt-1 text-[12px] text-[var(--tx-secondary)]">
                        No collection weights configured.
                      </p>
                    ) : (
                      <div className="mt-1.5 flex flex-wrap gap-2">
                        {diagnostics.collectionWeights.map((item) => (
                          <Badge key={item.name} tone="info">
                            {item.name}: {item.weight}
                          </Badge>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              </Card>

              <Card padded={false}>
                <CardHeader
                  title="Collections"
                  description="Per-collection diagnostics snapshot"
                  action={
                    <Badge tone="neutral">
                      {formatNumber(diagnostics.collections.length)} collections
                    </Badge>
                  }
                />
                {diagnostics.collections.length === 0 ? (
                  <EmptyState
                    compact
                    icon={<Folder className="h-5 w-5" />}
                    title="No collections reported"
                    description="Diagnostics reported no collections for active documents."
                  />
                ) : (
                  <Table>
                    <thead>
                      <tr>
                        <Th>Collection</Th>
                        <Th>Status</Th>
                        <Th>Scope</Th>
                        <Th align="right">Documents</Th>
                        <Th align="right">Chunks</Th>
                        <Th>Freshness</Th>
                        <Th>Latest update</Th>
                      </tr>
                    </thead>
                    <tbody>
                      {diagnostics.collections.map((collection) => (
                        <tr key={collection.name}>
                          <Td className="font-medium text-[var(--tx-primary)]">
                            {collection.name}
                          </Td>
                          <Td>
                            <Badge
                              tone={statusTone(collection.status)}
                              dot
                            >
                              {collection.status}
                            </Badge>
                          </Td>
                          <Td>
                            <Badge
                              tone={collection.scope ? "success" : "neutral"}
                            >
                              {collection.scope ? "In scope" : "Excluded"}
                            </Badge>
                          </Td>
                          <Td align="right" className="tabular-nums">
                            {formatNumber(collection.docs)}
                          </Td>
                          <Td align="right" className="tabular-nums">
                            {formatNumber(collection.chunks)}
                          </Td>
                          <Td>{formatPercent(collection.freshness, 0)}</Td>
                          <Td>
                            {collection.latestUpdate
                              ? formatDateTime(collection.latestUpdate)
                              : "-"}
                          </Td>
                        </tr>
                      ))}
                    </tbody>
                  </Table>
                )}
              </Card>
            </>
          ) : null}
        </div>
      )}

      {/* ---------------------------- UPLOAD MODAL --------------------------- */}
      {uploadOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="upload-modal-title"
        >
          <div
            className="absolute inset-0 bg-black/55 backdrop-blur-[2px]"
            onClick={closeUpload}
          />
          <form
            className="sheet-in relative flex max-h-[90vh] w-full max-w-lg flex-col overflow-hidden rounded-xl border border-[var(--bd-default)] bg-[var(--bg-overlay)] shadow-[var(--sh-pop)]"
            onSubmit={(event) => {
              event.preventDefault();
              void handleUpload();
            }}
          >
            <div className="flex items-center justify-between border-b border-[var(--bd-subtle)] px-4 py-3">
              <h3
                id="upload-modal-title"
                className="text-[14px] font-semibold text-[var(--tx-primary)]"
              >
                Upload documents
              </h3>
              <button
                type="button"
                onClick={closeUpload}
                className="text-[12px] text-[var(--tx-tertiary)] hover:text-[var(--tx-primary)]"
              >
                Cancel
              </button>
            </div>
            <div className="scroll-thin min-h-0 flex-1 space-y-4 overflow-y-auto p-4">
              <div
                onDragOver={(event) => {
                  event.preventDefault();
                  setDragOver(true);
                }}
                onDragLeave={() => setDragOver(false)}
                onDrop={(event) => {
                  event.preventDefault();
                  setDragOver(false);
                  const file = event.dataTransfer.files?.[0];
                  if (file) handleFile(file);
                }}
                className={cn(
                  "flex flex-col items-center justify-center rounded-lg border border-dashed px-4 py-5 text-center transition-colors",
                  dragOver
                    ? "border-[var(--ac-primary)] bg-[var(--ac-soft)]"
                    : "border-[var(--bd-strong)] bg-[var(--bg-inset)]",
                )}
              >
                <HardDriveUpload className="h-5 w-5 text-[var(--tx-tertiary)]" />
                <p className="mt-2 text-[12px] text-[var(--tx-secondary)]">
                  Drag a text file here, or choose one from your device.
                </p>
                <p className="mt-0.5 text-[11px] text-[var(--tx-tertiary)]">
                  Supported: .txt, .md, .csv, .json, .html, .xml, .log, .yaml
                </p>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept=".txt,.md,.markdown,.csv,.json,.html,.htm,.xml,.log,.yaml,.yml,text/plain,text/markdown,text/csv,application/json,text/html,application/xml,text/xml"
                  className="sr-only"
                  aria-label="Document file"
                  tabIndex={-1}
                  onChange={(event) => {
                    const file = event.target.files?.[0];
                    event.target.value = "";
                    if (file) handleFile(file);
                  }}
                />
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  className="mt-3"
                  icon={<Upload className="h-3.5 w-3.5" />}
                  onClick={() => fileInputRef.current?.click()}
                >
                  Choose file
                </Button>
                {uploadFileName && (
                  <p className="mt-2 break-all text-[11.5px] text-[var(--tx-tertiary)]">
                    Loaded {uploadFileName} ·{" "}
                    {formatNumber(uploadContent.length)} characters
                  </p>
                )}
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <Field
                  label="Title"
                  required
                  htmlFor="uploadTitle"
                  hint="2–200 characters"
                >
                  <Input
                    id="uploadTitle"
                    value={uploadTitle}
                    maxLength={200}
                    onChange={(event) => setUploadTitle(event.target.value)}
                    placeholder="Enter a document title"
                  />
                </Field>
                <Field
                  label="Collection"
                  htmlFor="uploadCollection"
                  hint="Optional; defaults to Uncategorised"
                >
                  <Select
                    id="uploadCollection"
                    value={uploadCollection}
                    onChange={(event) =>
                      setUploadCollection(event.target.value)
                    }
                  >
                    <option value="">Uncategorised</option>
                    {collections.map((collection) => (
                      <option key={collection.name} value={collection.name}>
                        {collection.name}
                      </option>
                    ))}
                  </Select>
                </Field>
              </div>

              <Field
                label="Document content"
                required
                htmlFor="uploadContent"
                hint="Minimum 10 characters, maximum 600,000. The backend chunks and indexes this content."
              >
                <Textarea
                  id="uploadContent"
                  value={uploadContent}
                  onChange={(event) => setUploadContent(event.target.value)}
                  className="min-h-[160px] font-mono text-[12px]"
                  placeholder="Paste document content here, or load a text file above."
                />
              </Field>
              <InlineError message={uploadFormError ?? uploadAction.error} />
            </div>
            <div className="flex items-center justify-end gap-2 border-t border-[var(--bd-subtle)] px-4 py-3">
              <Button
                type="button"
                variant="ghost"
                size="md"
                onClick={closeUpload}
              >
                Cancel
              </Button>
              <Button
                type="submit"
                variant="primary"
                size="md"
                icon={<Upload className="h-3.5 w-3.5" />}
                loading={uploadAction.pending}
                disabled={uploadAction.pending}
              >
                Upload document
              </Button>
            </div>
          </form>
        </div>
      )}

      {/* -------------------------- DOCUMENT PREVIEW ------------------------- */}
      {selectedId && activeDoc && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="doc-preview-title"
        >
          <div
            className="absolute inset-0 bg-black/55 backdrop-blur-[2px]"
            onClick={() => setSelectedId(null)}
          />
          <div className="sheet-in relative flex max-h-[88vh] w-full max-w-3xl flex-col overflow-hidden rounded-xl border border-[var(--bd-default)] bg-[var(--bg-overlay)] shadow-[var(--sh-pop)]">
            <div className="flex items-start justify-between gap-3 border-b border-[var(--bd-subtle)] px-4 py-3">
              <div className="min-w-0">
                <h3
                  id="doc-preview-title"
                  className="truncate text-[14px] font-semibold text-[var(--tx-primary)]"
                >
                  {activeDoc.title}
                </h3>
                <p className="mt-0.5 truncate text-[11.5px] text-[var(--tx-tertiary)]">
                  {activeDoc.collection || "-"} ·{" "}
                  {activeDoc.fileName || activeDoc.type || "-"} ·{" "}
                  {activeDoc.size || "-"}
                </p>
              </div>
              <Button
                variant="ghost"
                size="xs"
                onClick={() => setSelectedId(null)}
              >
                Close
              </Button>
            </div>
            <div className="scroll-thin min-h-0 flex-1 space-y-4 overflow-y-auto p-4">
              <div className="flex flex-wrap items-center gap-2">
                <HealthPill status={activeDoc.status} />
                <Badge tone="neutral">
                  Raw status: {activeDoc.rawStatus || "-"}
                </Badge>
                <Badge tone="neutral">
                  Chunks: {formatNumber(activeDoc.chunks)}
                </Badge>
                <Badge tone="neutral">Owner: {activeDoc.owner || "-"}</Badge>
                <Badge tone="neutral">
                  Updated: {formatDateTime(activeDoc.updatedAt)}
                </Badge>
                <Badge tone="neutral">
                  Coverage:{" "}
                  {activeDoc.coverage == null
                    ? "-"
                    : formatPercent(activeDoc.coverage, 0)}
                </Badge>
                <Badge tone="neutral">
                  Source: {activeDoc.sourceType || "-"}
                </Badge>
                <Badge tone="neutral">MIME: {activeDoc.mimeType || "-"}</Badge>
              </div>

              {!previewDetail ? (
                detailResource.error ? (
                  <ErrorState
                    title="Could not load document"
                    message={detailResource.error}
                    onRetry={detailResource.refetch}
                  />
                ) : (
                  <LoadingState label="Loading document content..." rows={3} />
                )
              ) : (
                <>
                  <div>
                    <h4 className="text-[12.5px] font-semibold text-[var(--tx-primary)]">
                      Content
                    </h4>
                    <div className="scroll-thin mt-1.5 max-h-64 overflow-y-auto rounded-lg border border-[var(--bd-default)] bg-[var(--bg-inset)] p-3">
                      <pre className="whitespace-pre-wrap break-words font-mono text-[11.5px] leading-5 text-[var(--tx-secondary)]">
                        {previewDetail.content || "-"}
                      </pre>
                    </div>
                  </div>
                  <div>
                    <h4 className="text-[12.5px] font-semibold text-[var(--tx-primary)]">
                      Chunks ({formatNumber(previewDetail.chunks.length)})
                    </h4>
                    {previewDetail.chunks.length === 0 ? (
                      <EmptyState
                        compact
                        icon={<Layers className="h-5 w-5" />}
                        title="No chunks stored"
                        description="Re-index this document to regenerate its chunks."
                      />
                    ) : (
                      <ul className="mt-1.5 space-y-2">
                        {previewDetail.chunks.map((chunk) => (
                          <li
                            key={chunk.id}
                            className="rounded-lg border border-[var(--bd-default)] bg-[var(--bg-inset)] p-2.5"
                          >
                            <div className="flex flex-wrap items-center justify-between gap-2 text-[10.5px] text-[var(--tx-tertiary)]">
                              <span className="font-mono">
                                Chunk #{chunk.index}
                              </span>
                              <span>
                                {chunk.tokenCount == null
                                  ? "Tokens: -"
                                  : `Tokens: ${formatNumber(chunk.tokenCount)}`}{" "}
                                · {formatDateTime(chunk.createdAt)}
                              </span>
                            </div>
                            <p className="mt-1.5 whitespace-pre-wrap break-words text-[11.5px] leading-5 text-[var(--tx-secondary)]">
                              {chunk.content || "-"}
                            </p>
                            <p className="mt-1 truncate font-mono text-[10px] text-[var(--tx-tertiary)]">
                              Hash: {chunk.hash || "-"}
                            </p>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                </>
              )}
            </div>
            <div className="space-y-2 border-t border-[var(--bd-subtle)] px-4 py-3">
              <InlineError
                message={deleteAction.error ?? reindexDocAction.error}
              />
              <div className="flex flex-wrap items-center justify-end gap-2">
                <Button
                  variant="secondary"
                  size="sm"
                  icon={<RefreshCw className="h-3.5 w-3.5" />}
                  loading={reindexingId === activeDoc.id}
                  disabled={reindexingId !== null || deletingId !== null}
                  onClick={() => void handleReindexDoc(activeDoc)}
                >
                  Reindex document
                </Button>
                <Button
                  variant="danger"
                  size="sm"
                  icon={<Trash2 className="h-3.5 w-3.5" />}
                  loading={deletingId === activeDoc.id}
                  disabled={deletingId !== null || reindexingId !== null}
                  onClick={() => void handleDeleteDoc(activeDoc)}
                >
                  Delete document
                </Button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
