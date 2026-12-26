import { useEffect, useMemo, useState } from "react";
import {
  BookOpen,
  Download,
  HelpCircle,
  MessageSquareText,
  PenLine,
  RefreshCw,
  ThumbsDown,
  X,
} from "lucide-react";
import { cn } from "../utils/cn";
import {
  Badge,
  Button,
  Callout,
  Card,
  CardHeader,
  Divider,
  EmptyState,
  Input,
  SearchInput,
  Table,
  Tabs,
  Td,
  Textarea,
  Th,
  type Tone,
} from "../components/Shared";
import {
  FilterBar,
  PageHeader,
  Section,
  StatCard,
} from "../components/layout/Primitives";
import { ErrorState, InlineError, LoadingState } from "../components/DataState";
import { useSupportAction, useSupportResource } from "../api/hooks";
import {
  downloadCsv,
  supportApi,
  type KnowledgeDraftPreview,
  type QuestionInsightRow,
  type QuestionInsightsData,
} from "../api/controlPlane";
import type { RouteId } from "../components/layout/nav";
import {
  formatDateTime,
  formatDurationMs,
  formatNumber,
  formatPercent,
  formatRelative,
  titleCase,
  truncateText,
} from "../utils/format";

const periods = [
  { value: "24h", label: "24 hours" },
  { value: "7d", label: "7 days" },
  { value: "30d", label: "30 days" },
  { value: "90d", label: "90 days" },
] as const;
type PeriodKey = (typeof periods)[number]["value"];

type TabKey = "top" | "uncovered" | "unhelpful";

const confidenceTone: Record<string, Tone> = {
  HIGH: "success",
  MEDIUM: "warning",
  LOW: "danger",
};

function matchesQuery(row: { question?: string; prompt?: string }, query: string) {
  if (!query) return true;
  const needle = query.toLowerCase();
  return (
    (row.question ?? "").toLowerCase().includes(needle) ||
    (row.prompt ?? "").toLowerCase().includes(needle)
  );
}

function CoverageBadge({ row }: { row: QuestionInsightRow }) {
  return row.covered ? (
    <Badge tone="success" dot>
      Covered
    </Badge>
  ) : (
    <Badge tone="danger" dot>
      Not covered
    </Badge>
  );
}

function QuestionTable({
  rows,
  emptyTitle,
  emptyDescription,
  onDraft,
}: {
  rows: QuestionInsightRow[];
  emptyTitle: string;
  emptyDescription: string;
  /** When given, every row offers a one-click path to a knowledge draft. */
  onDraft?: (row: QuestionInsightRow) => void;
}) {
  if (rows.length === 0) {
    return (
      <Card padded={false}>
        <EmptyState
          icon={<MessageSquareText className="h-5 w-5" />}
          title={emptyTitle}
          description={emptyDescription}
        />
      </Card>
    );
  }
  return (
    <Card padded={false}>
      <Table>
        <thead>
          <tr>
            <Th>Question</Th>
            <Th align="right">Asks</Th>
            <Th align="right">Members</Th>
            <Th>Coverage</Th>
            <Th align="right">Grounded</Th>
            <Th>Confidence</Th>
            <Th>Articles</Th>
            <Th align="right">Last asked</Th>
            {onDraft && <Th align="right">Draft</Th>}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.key} className="align-top">
              <Td className="max-w-[380px]">
                <p className="break-words font-medium text-[var(--tx-primary)]">
                  {row.question}
                </p>
                <p className="mt-0.5 text-[11.5px] text-[var(--tx-tertiary)]">
                  {row.intents.length > 0
                    ? row.intents.map(titleCase).join(" · ")
                    : "No intent recorded"}
                  {row.actionRequests > 0
                    ? ` · ${row.actionRequests} action request${row.actionRequests === 1 ? "" : "s"}`
                    : ""}
                </p>
              </Td>
              <Td align="right" className="font-semibold tabular-nums text-[var(--tx-primary)]">
                {formatNumber(row.count)}
              </Td>
              <Td align="right" className="tabular-nums">
                {formatNumber(row.members)}
              </Td>
              <Td>
                <CoverageBadge row={row} />
                <p className="mt-0.5 text-[11px] text-[var(--tx-tertiary)]">
                  {row.coveredTurns} covered · {row.notCoveredTurns} not
                </p>
              </Td>
              <Td align="right" className="tabular-nums">
                {formatNumber(row.groundedTurns)}
              </Td>
              <Td>
                {row.lowestConfidence ? (
                  <Badge tone={confidenceTone[row.lowestConfidence] ?? "neutral"} dot>
                    {titleCase(row.lowestConfidence)}
                  </Badge>
                ) : (
                  <span className="text-[var(--tx-tertiary)]">-</span>
                )}
              </Td>
              <Td className="max-w-[220px]">
                {row.sources.length > 0 ? (
                  <span className="flex flex-wrap gap-1">
                    {row.sources.map((source) => (
                      <Badge key={source} tone="info">
                        {source}
                      </Badge>
                    ))}
                  </span>
                ) : (
                  <span className="text-[var(--tx-tertiary)]">None cited</span>
                )}
              </Td>
              <Td align="right" className="whitespace-nowrap">
                {formatRelative(row.lastAskedAt)}
              </Td>
              {onDraft && (
                <Td align="right">
                  <Button
                    variant="secondary"
                    size="xs"
                    icon={<PenLine className="h-3 w-3" />}
                    onClick={() => onDraft(row)}
                    title={`Draft a knowledge article from “${row.question}”`}
                  >
                    Draft article
                  </Button>
                </Td>
              )}
            </tr>
          ))}
        </tbody>
      </Table>
    </Card>
  );
}

/**
 * Question Insights — what members actually ask YekisBot, and where the
 * knowledge base does not answer.
 *
 * Read-only: it aggregates the recorded assistant turns (`AiInvocation`) and
 * member ratings (`AiAssistantFeedback`). It never changes what the assistant
 * says; writing an article for an uncovered question stays a staff decision in
 * the Knowledge Base screen.
 */
export function QuestionInsightsScreen({
  onNavigate,
}: {
  onNavigate?: (route: RouteId) => void;
}) {
  const [range, setRange] = useState<PeriodKey>("7d");
  const [tab, setTab] = useState<TabKey>("top");
  const [query, setQuery] = useState("");

  // Draft-an-article dialog: the question it was drafted from, the server-built
  // preview, the staff-edited fields and whether it has been saved yet.
  const [draftRow, setDraftRow] = useState<QuestionInsightRow | null>(null);
  const [draft, setDraft] = useState<KnowledgeDraftPreview | null>(null);
  const [draftTitle, setDraftTitle] = useState("");
  const [draftCollection, setDraftCollection] = useState("");
  const [draftContent, setDraftContent] = useState("");
  const [draftSavedAs, setDraftSavedAs] = useState<"draft" | "published" | null>(
    null,
  );

  const resource = useSupportResource(
    () => supportApi.insights({ range, limit: 50 }),
    [range],
  );
  const exportAction = useSupportAction((value: string) =>
    supportApi.exportInsights(value),
  );
  const previewAction = useSupportAction((row: QuestionInsightRow) =>
    supportApi.draftKnowledgePreview({ questionKeys: [row.key] }),
  );
  const saveAction = useSupportAction(
    (input: Parameters<typeof supportApi.saveKnowledgeDraft>[0]) =>
      supportApi.saveKnowledgeDraft(input),
  );

  const openDraft = async (row: QuestionInsightRow) => {
    setDraftRow(row);
    setDraft(null);
    setDraftSavedAs(null);
    const preview = await previewAction.run(row);
    if (!preview) return;
    setDraft(preview);
    setDraftTitle(preview.title);
    setDraftCollection(preview.collection);
    setDraftContent(preview.content);
  };

  const closeDraft = () => {
    setDraftRow(null);
    setDraft(null);
    setDraftSavedAs(null);
    previewAction.clearError();
    saveAction.clearError();
  };

  const saveDraft = async (publish: boolean) => {
    if (!draftRow) return;
    const saved = await saveAction.run({
      questionKeys: [draftRow.key],
      title: draftTitle,
      collection: draftCollection,
      content: draftContent,
      ...(publish ? { publish: true } : {}),
    });
    if (saved) setDraftSavedAs(publish ? "published" : "draft");
  };

  // Escape closes the draft dialog; the backdrop click does the same.
  useEffect(() => {
    if (!draftRow) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      setDraftRow(null);
      setDraft(null);
      setDraftSavedAs(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [draftRow]);

  const data: QuestionInsightsData | null = resource.data;
  const summary = data?.summary ?? null;
  const isStale = data != null && data.range !== range;
  const showLoading = resource.loading && (!data || isStale);
  const showData = Boolean(data) && !isStale && !resource.error;

  const questions = useMemo(
    () => (data?.questions ?? []).filter((row) => matchesQuery(row, query)),
    [data, query],
  );
  const uncovered = useMemo(
    () => (data?.uncovered ?? []).filter((row) => matchesQuery(row, query)),
    [data, query],
  );
  const unhelpful = useMemo(
    () =>
      (data?.unhelpful ?? []).filter((row) =>
        matchesQuery({ prompt: row.prompt, question: row.comment ?? "" }, query),
      ),
    [data, query],
  );

  const exportCsv = async () => {
    const file = await exportAction.run(range);
    if (file) downloadCsv(file);
  };

  const openKnowledgeBase = () => onNavigate?.("knowledge");

  return (
    <div className="pb-12">
      <PageHeader
        title="Question Insights"
        description="What members ask YekisBot, how well the knowledge base answers them, and which questions no article covers yet."
        actions={
          <>
            <Button
              variant="secondary"
              size="md"
              icon={<RefreshCw className="h-3.5 w-3.5" />}
              onClick={resource.refetch}
            >
              Refresh
            </Button>
            <Button
              variant="primary"
              size="md"
              icon={<Download className="h-3.5 w-3.5" />}
              loading={exportAction.pending}
              onClick={exportCsv}
            >
              Export CSV
            </Button>
          </>
        }
      >
        <FilterBar>
          <div className="flex items-center gap-1.5 px-1 text-[12px] font-medium text-[var(--tx-tertiary)]">
            <MessageSquareText className="h-3.5 w-3.5" />
            <span className="hidden xl:inline">Period</span>
          </div>
          <div className="inline-flex items-center gap-0.5 rounded-lg border border-[var(--bd-default)] bg-[var(--bg-inset)] p-0.5">
            {periods.map((p) => (
              <button
                key={p.value}
                onClick={() => setRange(p.value)}
                aria-pressed={range === p.value}
                className={cn(
                  "h-7 rounded-[6px] px-2.5 text-[12px] font-semibold transition-colors",
                  range === p.value
                    ? "bg-[var(--bg-surface)] text-[var(--tx-primary)] shadow-[var(--sh-card)]"
                    : "text-[var(--tx-tertiary)] hover:text-[var(--tx-secondary)]",
                )}
              >
                {p.label}
              </button>
            ))}
          </div>
          <Divider />
          <SearchInput
            className="w-full max-w-[320px]"
            placeholder="Filter questions…"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            aria-label="Filter questions"
          />
          {data && (
            <span className="px-1 text-[11.5px] text-[var(--tx-tertiary)]">
              {formatDateTime(data.from)} → {formatDateTime(data.to)}
            </span>
          )}
        </FilterBar>
      </PageHeader>

      {exportAction.error && (
        <div className="px-4 pt-4 sm:px-6">
          <InlineError message={exportAction.error} />
        </div>
      )}

      {showLoading && <LoadingState label="Loading question insights..." rows={5} />}
      {resource.error && (
        <div className="px-4 pt-4 sm:px-6">
          <ErrorState message={resource.error} onRetry={resource.refetch} />
        </div>
      )}

      {showData && data && summary && (
        <>
          <div className="px-4 pt-4 sm:px-6">
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-3 xl:grid-cols-6">
              <StatCard
                label="Answered turns"
                value={formatNumber(summary.totalTurns)}
                footnote={`${formatNumber(summary.uniqueQuestions)} distinct questions`}
                icon={<MessageSquareText className="h-4 w-4" />}
                tone="info"
              />
              <StatCard
                label="Coverage"
                value={formatPercent(summary.coveredPct)}
                footnote={`${formatNumber(summary.coveredTurns)} turns cited an article`}
                icon={<BookOpen className="h-4 w-4" />}
                tone="accent"
              />
              <StatCard
                label="Not covered"
                value={formatNumber(summary.notCoveredTurns)}
                footnote="No article cleared the relevance floor"
                icon={<HelpCircle className="h-4 w-4" />}
                tone={summary.notCoveredTurns > 0 ? "warning" : "success"}
              />
              <StatCard
                label="Unique members"
                value={formatNumber(summary.uniqueMembers)}
                footnote={`${formatNumber(summary.uniqueQuestions)} distinct questions`}
                icon={<MessageSquareText className="h-4 w-4" />}
                tone="purple"
              />
              <StatCard
                label="Rated helpful"
                value={formatPercent(summary.helpfulPct)}
                footnote={`${formatNumber(summary.helpfulCount)} of ${formatNumber(summary.feedbackCount)} ratings`}
                icon={<ThumbsDown className="h-4 w-4" />}
                tone={
                  summary.helpfulPct == null
                    ? "neutral"
                    : summary.helpfulPct >= 70
                      ? "success"
                      : "warning"
                }
              />
              <StatCard
                label="Avg latency"
                value={formatDurationMs(summary.avgLatencyMs)}
                footnote={`${formatNumber(summary.aiAnsweredTurns)} model · ${formatNumber(summary.knowledgeAnsweredTurns)} knowledge`}
                icon={<RefreshCw className="h-4 w-4" />}
                tone="neutral"
              />
            </div>
          </div>

          {summary.truncated && (
            <div className="px-4 pt-3 sm:px-6">
              <Callout tone="warning">
                The window held more than 5,000 turns; the figures above cover
                the most recent 5,000 only.
              </Callout>
            </div>
          )}

          {data.topIntents.length > 0 && (
            <div className="px-4 pt-5 sm:px-6">
              <Section
                title="Ask patterns by intent"
                description="How the recorded turns split across the intents the router detected, and how many were answered from an article."
              >
                <Card padded={false}>
                  <Table>
                    <thead>
                      <tr>
                        <Th>Intent</Th>
                        <Th align="right">Turns</Th>
                        <Th align="right">Covered</Th>
                        <Th align="right">Not covered</Th>
                        <Th align="right">Coverage</Th>
                      </tr>
                    </thead>
                    <tbody>
                      {data.topIntents.map((row) => (
                        <tr key={row.intent}>
                          <Td className="font-medium text-[var(--tx-primary)]">
                            {titleCase(row.intent)}
                          </Td>
                          <Td align="right" className="tabular-nums">
                            {formatNumber(row.count)}
                          </Td>
                          <Td align="right" className="tabular-nums">
                            {formatNumber(row.covered)}
                          </Td>
                          <Td align="right" className="tabular-nums">
                            {formatNumber(row.notCovered)}
                          </Td>
                          <Td align="right" className="tabular-nums">
                            {formatPercent(
                              row.count === 0 ? null : (row.covered / row.count) * 100,
                            )}
                          </Td>
                        </tr>
                      ))}
                    </tbody>
                  </Table>
                </Card>
              </Section>
            </div>
          )}

          <div className="px-4 pt-5 sm:px-6">
            <Section
              title="Questions"
              description="Grouped by wording, so case and punctuation variants count as one question. Ratings are attached to the same group."
              action={
                <Tabs
                  tabs={[
                    { id: "top", label: "Top questions", count: questions.length },
                    {
                      id: "uncovered",
                      label: "Not covered",
                      count: uncovered.length,
                    },
                    {
                      id: "unhelpful",
                      label: "Unhelpful answers",
                      count: unhelpful.length,
                    },
                  ]}
                  value={tab}
                  onChange={(id) => setTab(id as TabKey)}
                />
              }
            >
              {tab === "top" && (
                <QuestionTable
                  rows={questions}
                  emptyTitle="No questions recorded in this window"
                  emptyDescription="Once members ask YekisBot, the questions appear here with how often they were asked and which article answered."
                  onDraft={openDraft}
                />
              )}

              {tab === "uncovered" && (
                <div className="space-y-3">
                  <Callout tone="info">
                    These questions got no article above the relevance floor, so
                    the assistant could only point to Support. Write one for the
                    most asked questions in the Knowledge Base — the assistant
                    answers from it on the next turn.
                  </Callout>
                  <QuestionTable
                    rows={uncovered}
                    emptyTitle="Every question in this window was covered"
                    emptyDescription="No question fell below the relevance floor. Widen the period or wait for new activity."
                    onDraft={openDraft}
                  />
                  {uncovered.length > 0 && onNavigate && (
                    <div className="flex justify-end">
                      <Button
                        variant="secondary"
                        size="sm"
                        icon={<BookOpen className="h-3.5 w-3.5" />}
                        onClick={openKnowledgeBase}
                      >
                        Open Knowledge Base
                      </Button>
                    </div>
                  )}
                </div>
              )}

              {tab === "unhelpful" &&
                (unhelpful.length === 0 ? (
                  <Card padded={false}>
                    <EmptyState
                      icon={<ThumbsDown className="h-5 w-5" />}
                      title="No unhelpful ratings in this window"
                      description="Ratings members give under an answer appear here with their comment, so a bad answer can be traced to the question that produced it."
                    />
                  </Card>
                ) : (
                  <Card padded={false}>
                    <CardHeader
                      title="Answers members rated unhelpful"
                      description="Question text, comments and answer excerpts are redacted before they reach this console."
                    />
                    <Table>
                      <thead>
                        <tr>
                          <Th>Question</Th>
                          <Th>Member comment</Th>
                          <Th>Answer shown</Th>
                          <Th>Articles</Th>
                          <Th align="right">Rated</Th>
                        </tr>
                      </thead>
                      <tbody>
                        {unhelpful.map((row) => (
                          <tr key={row.id} className="align-top">
                            <Td className="max-w-[280px] break-words font-medium text-[var(--tx-primary)]">
                              {row.prompt || "-"}
                            </Td>
                            <Td className="max-w-[240px] break-words">
                              {row.comment ? (
                                truncateText(row.comment, 160)
                              ) : (
                                <span className="text-[var(--tx-tertiary)]">
                                  No comment
                                </span>
                              )}
                            </Td>
                            <Td className="max-w-[240px] break-words">
                              {row.answerExcerpt ? (
                                truncateText(row.answerExcerpt, 160)
                              ) : (
                                <span className="text-[var(--tx-tertiary)]">-</span>
                              )}
                            </Td>
                            <Td className="max-w-[160px]">
                              {row.sources.length > 0 ? (
                                <span className="flex flex-wrap gap-1">
                                  {row.sources.map((source) => (
                                    <Badge key={source} tone="info">
                                      {source}
                                    </Badge>
                                  ))}
                                </span>
                              ) : (
                                <span className="text-[var(--tx-tertiary)]">
                                  None cited
                                </span>
                              )}
                            </Td>
                            <Td align="right" className="whitespace-nowrap">
                              {formatDateTime(row.createdAt)}
                            </Td>
                          </tr>
                        ))}
                      </tbody>
                    </Table>
                  </Card>
                ))}
            </Section>
          </div>
        </>
      )}
      {draftRow && (
        <div
          className="fixed inset-0 z-[60] flex items-center justify-center p-4"
          style={{ background: "rgba(4, 10, 8, 0.55)" }}
          onClick={closeDraft}
          role="dialog"
          aria-modal="true"
          aria-labelledby="yekis-draft-title"
        >
          <div
            className="flex max-h-[88vh] w-full max-w-3xl flex-col overflow-hidden rounded-xl border border-[var(--bd-default)] bg-[var(--bg-surface)] shadow-[var(--sh-card)]"
            onClick={(event) => event.stopPropagation()}
          >
            <CardHeader
              title="Draft an article from this question"
              description="The body is generated from the recorded questions. Review and edit it, then save a draft or publish it."
              action={
                <Button
                  variant="ghost"
                  size="sm"
                  icon={<X className="h-3.5 w-3.5" />}
                  onClick={closeDraft}
                  aria-label="Close draft dialog"
                >
                  Close
                </Button>
              }
            />
            <div className="scroll-thin min-h-0 flex-1 space-y-3 overflow-y-auto p-5">
              {previewAction.error && <InlineError message={previewAction.error} />}
              {previewAction.pending && !draft && (
                <LoadingState label="Drafting the article..." rows={3} />
              )}

              {draft && (
                <>
                  <div className="grid gap-3 sm:grid-cols-2">
                    <label className="block">
                      <span className="mb-1 block text-[12px] font-medium text-[var(--tx-secondary)]">
                        Title
                      </span>
                      <Input
                        value={draftTitle}
                        maxLength={200}
                        onChange={(event) => setDraftTitle(event.target.value)}
                      />
                    </label>
                    <label className="block">
                      <span className="mb-1 block text-[12px] font-medium text-[var(--tx-secondary)]">
                        Collection
                      </span>
                      <Input
                        value={draftCollection}
                        maxLength={120}
                        onChange={(event) =>
                          setDraftCollection(event.target.value)
                        }
                      />
                    </label>
                  </div>

                  <label className="block">
                    <span className="mb-1 block text-[12px] font-medium text-[var(--tx-secondary)]">
                      Article body — plain text, what members will be answered
                      from
                    </span>
                    <Textarea
                      value={draftContent}
                      rows={14}
                      onChange={(event) => setDraftContent(event.target.value)}
                    />
                  </label>

                  <Callout tone="warning">
                    <span id="yekis-draft-title" className="font-semibold">
                      A draft is not answerable by members.
                    </span>{" "}
                    It is stored with status <strong>DRAFT</strong>, which
                    retrieval ignores, until a staff member publishes it.
                  </Callout>

                  <Section
                    title="Recorded source questions"
                    description="What members actually asked, how often, and which articles already answered part of it."
                    dense
                  >
                    <ul className="space-y-1.5">
                      {draft.sourceQuestions.map((source) => (
                        <li
                          key={source.key}
                          className="rounded-lg border border-[var(--bd-subtle)] bg-[var(--bg-inset)] px-3 py-2 text-[12px] text-[var(--tx-secondary)]"
                        >
                          <span className="font-medium text-[var(--tx-primary)]">
                            {source.question}
                          </span>{" "}
                          — {source.asks} ask{source.asks === 1 ? "" : "s"},{" "}
                          {source.members} member{source.members === 1 ? "" : "s"},{" "}
                          {source.coveredTurns} covered /{" "}
                          {source.notCoveredTurns} not covered
                          {source.citedArticles.length > 0
                            ? ` · cited ${source.citedArticles.join(", ")}`
                            : " · no article cited"}
                        </li>
                      ))}
                    </ul>
                  </Section>

                  {draft.suggestedKeywords.length > 0 && (
                    <p className="text-[12px] text-[var(--tx-tertiary)]">
                      Suggested keywords: {draft.suggestedKeywords.join(", ")}
                    </p>
                  )}
                </>
              )}

              {saveAction.error && <InlineError message={saveAction.error} />}

              {draftSavedAs && (
                <Callout
                  tone={draftSavedAs === "published" ? "success" : "info"}
                  title={
                    draftSavedAs === "published"
                      ? "Published to the knowledge base"
                      : "Saved as a draft"
                  }
                >
                  {draftSavedAs === "published"
                    ? "The article is chunked and indexed; the assistant can answer from it on the next turn."
                    : "The article is stored as a draft and stays invisible to retrieval until you publish it from the Knowledge Base."}
                </Callout>
              )}
            </div>

            <div className="flex shrink-0 flex-wrap items-center justify-end gap-2 border-t border-[var(--bd-subtle)] px-5 py-3">
              {draftSavedAs ? (
                <>
                  {onNavigate && (
                    <Button
                      variant="secondary"
                      size="md"
                      icon={<BookOpen className="h-3.5 w-3.5" />}
                      onClick={() => onNavigate("knowledge")}
                    >
                      Open Knowledge Base
                    </Button>
                  )}
                  <Button variant="primary" size="md" onClick={closeDraft}>
                    Done
                  </Button>
                </>
              ) : (
                <>
                  <Button variant="ghost" size="md" onClick={closeDraft}>
                    Cancel
                  </Button>
                  <Button
                    variant="secondary"
                    size="md"
                    loading={saveAction.pending}
                    disabled={!draft || saveAction.pending}
                    onClick={() => saveDraft(false)}
                  >
                    Save as draft
                  </Button>
                  <Button
                    variant="primary"
                    size="md"
                    loading={saveAction.pending}
                    disabled={!draft || saveAction.pending}
                    onClick={() => saveDraft(true)}
                  >
                    Save & publish
                  </Button>
                </>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export default QuestionInsightsScreen;