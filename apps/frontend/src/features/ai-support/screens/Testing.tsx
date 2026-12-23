import { useState } from "react";
import {
  FlaskConical,
  Play,
  Plus,
  CheckCircle2,
  XCircle,
  AlertTriangle,
  Cpu,
  GitCompare,
  Target,
  TrendingUp,
  TrendingDown,
  Timer,
  ChevronRight,
  RefreshCw,
  FileCode2,
  Pencil,
  Trash2,
  X,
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
  Table,
  Td,
  Textarea,
  Th,
  ToggleRow,
  type Tone,
} from "../components/Shared";
import { PageHeader, Section, StatCard, FilterBar } from "../components/layout/Primitives";
import {
  GroupedBars,
  StackedBars,
  TrendLine,
  RadialMeter,
} from "../components/charts/ChartKit";
import {
  LoadingState,
  ErrorState,
  InlineError,
  InlineNotice,
} from "../components/DataState";
import {
  supportApi,
  type EvalRunView,
  type EvalScenarioView,
  type TestingOverviewResponse,
} from "../api/controlPlane";
import { useSupportResource, useSupportAction } from "../api/hooks";
import {
  formatDate,
  formatDateTime,
  formatDurationMs,
  formatPercent,
  formatRelative,
  formatScore,
  titleCase,
} from "../utils/format";

type TabId = "suites" | "scenarios" | "runs" | "models" | "versions" | "settings";

const TABS: Array<{ id: TabId; label: string }> = [
  { id: "suites", label: "Suites" },
  { id: "scenarios", label: "Scenarios" },
  { id: "runs", label: "Runs" },
  { id: "models", label: "Model comparison" },
  { id: "versions", label: "Version comparison" },
  { id: "settings", label: "Settings" },
];

const resultTone: Record<string, Tone> = {
  pass: "success",
  fail: "danger",
  partial: "warning",
  untested: "neutral",
};

function resultToneOf(result: string): Tone {
  return resultTone[result] ?? "neutral";
}

function ResultIcon({ result }: { result: string }) {
  if (result === "pass") return <CheckCircle2 className="mr-1 h-3 w-3" />;
  if (result === "fail") return <XCircle className="mr-1 h-3 w-3" />;
  if (result === "partial") return <AlertTriangle className="mr-1 h-3 w-3" />;
  return null;
}

function scoreColor(score: number | null | undefined): string {
  if (score == null) return "var(--tx-tertiary)";
  if (score >= 0.85) return "var(--st-success)";
  if (score >= 0.5) return "var(--st-warning)";
  return "var(--st-danger)";
}

function parseList(value: string): string[] {
  return value
    .split(/[\n,]+/)
    .map((item) => item.trim())
    .filter(Boolean);
}

function numericOrNull(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function inputFromNumber(value: unknown): string {
  const n = numericOrNull(value);
  return n == null ? "" : String(n);
}

function readTestingSettings(raw: Record<string, unknown>): {
  gate: Record<string, unknown>;
  passThresholdPct: number | null;
} {
  const gate =
    raw.gate && typeof raw.gate === "object" && !Array.isArray(raw.gate)
      ? (raw.gate as Record<string, unknown>)
      : {};
  return { gate, passThresholdPct: numericOrNull(raw.passThresholdPct) };
}

interface ScenarioFormState {
  id: string | null;
  name: string;
  suite: string;
  kind: string;
  severity: string;
  question: string;
  expectedOutcome: string;
  expectedKeywords: string;
  expectedArticleIds: string;
  isEnabled: boolean;
}

interface BatchResult {
  summary: {
    total: number;
    passed: number;
    failed: number;
    passRate: number | null;
    durationMs: number;
    startedAt: string;
    finishedAt: string;
    suite: string;
  };
  runs: EvalRunView[];
}

export function TestingScreen() {
  const [tab, setTab] = useState<TabId>("suites");
  const [suiteFilter, setSuiteFilter] = useState("all");
  const [resultFilter, setResultFilter] = useState("all");
  const [query, setQuery] = useState("");
  const [notice, setNotice] = useState<string | null>(null);
  const [batchResult, setBatchResult] = useState<BatchResult | null>(null);
  const [scenarioRun, setScenarioRun] = useState<EvalRunView | null>(null);
  const [formScenario, setFormScenario] = useState<ScenarioFormState | null>(null);
  const [formError, setFormError] = useState<string | null>(null);

  const testing = useSupportResource(
    () =>
      supportApi.testing({
        suite: suiteFilter !== "all" ? suiteFilter : undefined,
        result: resultFilter !== "all" ? resultFilter : undefined,
        q: query.trim() || undefined,
      }),
    [suiteFilter, resultFilter, query],
  );

  const runSuitesAction = useSupportAction(
    (input: { suite?: string; scenarioIds?: string[] }) => supportApi.runSuites(input),
  );
  const runScenarioAction = useSupportAction((id: string) =>
    supportApi.runScenario(id),
  );
  const createScenarioAction = useSupportAction((input: Record<string, unknown>) =>
    supportApi.createScenario(input),
  );
  const updateScenarioAction = useSupportAction(
    (id: string, patch: Record<string, unknown>) =>
      supportApi.updateScenario(id, patch),
  );
  const deleteScenarioAction = useSupportAction((id: string) =>
    supportApi.deleteScenario(id),
  );

  const data = testing.data;

  const runSuites = async (
    input: { suite?: string; scenarioIds?: string[] },
    label: string,
  ) => {
    setNotice(null);
    setScenarioRun(null);
    const result = await runSuitesAction.run(input);
    if (result) {
      setBatchResult(result);
      setNotice(
        `${label}: ${result.summary.passed} of ${result.summary.total} scenario(s) passed (${formatPercent(result.summary.passRate)}).`,
      );
      testing.refetch();
    }
  };

  const runOneScenario = async (id: string) => {
    setNotice(null);
    const result = await runScenarioAction.run(id);
    if (result) {
      setScenarioRun(result.run);
      setNotice(
        `Scenario "${result.run.scenario}": ${result.run.passed ? "passed" : "failed"}.`,
      );
      testing.refetch();
    }
  };

  const openCreateScenario = (suite?: string) => {
    createScenarioAction.clearError();
    updateScenarioAction.clearError();
    setFormError(null);
    setFormScenario({
      id: null,
      name: "",
      suite: suite ?? (suiteFilter !== "all" ? suiteFilter : ""),
      kind: "answer",
      severity: "normal",
      question: "",
      expectedOutcome: "",
      expectedKeywords: "",
      expectedArticleIds: "",
      isEnabled: true,
    });
  };

  const openEditScenario = (scenario: EvalScenarioView) => {
    createScenarioAction.clearError();
    updateScenarioAction.clearError();
    setFormError(null);
    setFormScenario({
      id: scenario.id,
      name: scenario.name,
      suite: scenario.suite,
      kind: scenario.kind,
      severity: scenario.severity,
      question: scenario.question,
      expectedOutcome: scenario.expectedOutcome ?? "",
      expectedKeywords: scenario.expectedKeywords.join(", "),
      expectedArticleIds: scenario.expectedArticleIds.join(", "),
      isEnabled: scenario.isEnabled,
    });
  };

  const submitScenario = async () => {
    if (!formScenario) return;
    setFormError(null);
    const suite = formScenario.suite.trim();
    const question = formScenario.question.trim();
    const name = formScenario.name.trim();
    if (suite.length < 2) {
      setFormError("Suite name must be at least 2 characters.");
      return;
    }
    if (question.length < 5) {
      setFormError("Question must be at least 5 characters.");
      return;
    }
    if (formScenario.id && name.length < 2) {
      setFormError("Scenario name must be at least 2 characters.");
      return;
    }
    const expectedKeywords = parseList(formScenario.expectedKeywords);
    const expectedArticleIds = parseList(formScenario.expectedArticleIds);
    const expectedOutcome = formScenario.expectedOutcome.trim();

    if (formScenario.id) {
      const patch: Record<string, unknown> = {
        name,
        suite,
        kind: formScenario.kind,
        severity: formScenario.severity,
        question,
        expectedOutcome: expectedOutcome || null,
        expectedKeywords,
        expectedArticleIds,
        isEnabled: formScenario.isEnabled,
      };
      const result = await updateScenarioAction.run(formScenario.id, patch);
      if (result) {
        setFormScenario(null);
        setNotice("Scenario updated.");
        testing.refetch();
      }
    } else {
      const input: Record<string, unknown> = {
        suite,
        kind: formScenario.kind,
        severity: formScenario.severity,
        question,
        expectedKeywords,
        expectedArticleIds,
        isEnabled: formScenario.isEnabled,
      };
      if (name) input.name = name;
      if (expectedOutcome) input.expectedOutcome = expectedOutcome;
      const result = await createScenarioAction.run(input);
      if (result) {
        setFormScenario(null);
        setNotice("Scenario created.");
        testing.refetch();
      }
    }
  };

  const removeScenario = async (scenario: EvalScenarioView) => {
    if (!window.confirm(`Delete scenario "${scenario.name}"? This cannot be undone.`)) {
      return;
    }
    setNotice(null);
    const result = await deleteScenarioAction.run(scenario.id);
    if (result) {
      if (scenarioRun?.scenarioId === scenario.id) setScenarioRun(null);
      setNotice("Scenario deleted.");
      testing.refetch();
    }
  };

  const globalError =
    runSuitesAction.error ?? runScenarioAction.error ?? deleteScenarioAction.error;

  const tabBadge = (() => {
    if (!data) return null;
    if (data.stats.tested === 0) {
      return <Badge tone="neutral">Regression gate: no runs</Badge>;
    }
    return (
      <Badge tone={data.stats.gatePassing ? "success" : "danger"} dot>
        Regression gate: {data.stats.gatePassing ? "passing" : "failing"}
      </Badge>
    );
  })();

  const belowThreshold = data
    ? data.suites.filter(
        (suite) => suite.status === "failing" || suite.status === "attention",
      ).length
    : 0;

  return (
    <div className="pb-12">
      <PageHeader
        title="Testing & Evaluation"
        description="Prove the agent is correct before it reaches a customer — and see exactly where it is not."
        actions={
          <>
            <Button
              variant="secondary"
              size="md"
              icon={<RefreshCw className="h-3.5 w-3.5" />}
              onClick={testing.refetch}
              disabled={testing.loading}
            >
              Refresh
            </Button>
            <Button
              variant="primary"
              size="md"
              icon={<Play className="h-3.5 w-3.5" />}
              loading={runSuitesAction.pending}
              disabled={testing.loading || !data}
              onClick={() =>
                runSuites(
                  suiteFilter !== "all" ? { suite: suiteFilter } : {},
                  "Suite run",
                )
              }
            >
              {runSuitesAction.pending ? "Running…" : "Run all suites"}
            </Button>
          </>
        }
      >
        <FilterBar>
          <div className="inline-flex flex-wrap items-center gap-0.5 rounded-lg border border-[var(--bd-default)] bg-[var(--bg-inset)] p-0.5">
            {TABS.map((t) => (
              <button
                key={t.id}
                onClick={() => {
                  setNotice(null);
                  setTab(t.id);
                }}
                className={cn(
                  "h-7 rounded-[6px] px-2.5 text-[12px] font-medium transition-colors",
                  tab === t.id
                    ? "bg-[var(--bg-raised)] text-[var(--tx-primary)] shadow-[var(--sh-card)]"
                    : "text-[var(--tx-tertiary)] hover:text-[var(--tx-secondary)]",
                )}
              >
                {t.label}
              </button>
            ))}
          </div>
          {data && (
            <div className="ml-auto flex flex-wrap items-center gap-2">
              {tabBadge}
              {belowThreshold > 0 ? (
                <Badge tone="warning">
                  {belowThreshold} suite{belowThreshold === 1 ? "" : "s"} below threshold
                </Badge>
              ) : data.suites.length > 0 ? (
                <Badge tone="success">All suites above threshold</Badge>
              ) : null}
            </div>
          )}
        </FilterBar>
      </PageHeader>

      {testing.loading && !data && <LoadingState label="Loading evaluation data..." />}
      {testing.error && !data && (
        <ErrorState message={testing.error} onRetry={testing.refetch} />
      )}
      {testing.error && data && (
        <div className="px-4 pt-4 sm:px-6">
          <ErrorState message={testing.error} onRetry={testing.refetch} />
        </div>
      )}

      {data && (
        <>
          <div className="px-4 pt-4 sm:px-6">
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
              <StatCard
                label="Evaluation suites"
                value={data.stats.suites}
                tone="accent"
                icon={<FlaskConical className="h-3.5 w-3.5" />}
                footnote={`${data.stats.scenarios} scenarios in total`}
              />
              <StatCard
                label="Overall pass rate"
                value={
                  data.stats.passRate == null ? "-" : data.stats.passRate.toFixed(1)
                }
                unit={data.stats.passRate == null ? undefined : "%"}
                tone="success"
                icon={<Target className="h-3.5 w-3.5" />}
                footnote={`${data.stats.passed} of ${data.stats.tested} tested passed`}
              />
              <StatCard
                label="Scenarios failing"
                value={data.stats.failed}
                tone="danger"
                icon={<XCircle className="h-3.5 w-3.5" />}
                footnote={`${data.stats.partial} partial · ${data.stats.untested} untested`}
              />
              <StatCard
                label="Last full run"
                value={data.stats.lastRunAt ? formatRelative(data.stats.lastRunAt) : "-"}
                tone="info"
                icon={<Timer className="h-3.5 w-3.5" />}
                footnote={
                  data.stats.lastRunAt
                    ? formatDateTime(data.stats.lastRunAt)
                    : "No evaluation runs yet"
                }
              />
            </div>
          </div>

          {notice && (
            <div className="px-4 pt-3 sm:px-6">
              <InlineNotice message={notice} />
            </div>
          )}
          {globalError && (
            <div className="px-4 pt-3 sm:px-6">
              <InlineError message={globalError} />
            </div>
          )}

          {batchResult && (
            <div className="px-4 pt-3 sm:px-6">
              <Card className="flex flex-wrap items-center gap-2 p-3">
                <Badge
                  tone={batchResult.summary.failed === 0 ? "success" : "warning"}
                  dot
                >
                  Batch run
                </Badge>
                <span className="text-[12.5px] text-[var(--tx-secondary)]">
                  {batchResult.summary.suite === "all"
                    ? "All suites"
                    : batchResult.summary.suite}
                  : {batchResult.summary.passed}/{batchResult.summary.total} passed ·
                  pass rate {formatPercent(batchResult.summary.passRate)} ·{" "}
                  {formatDurationMs(batchResult.summary.durationMs)}
                </span>
                <Button
                  variant="ghost"
                  size="xs"
                  className="ml-auto"
                  onClick={() => setBatchResult(null)}
                >
                  Dismiss
                </Button>
              </Card>
            </div>
          )}

          {/* -------------------------------- SUITES ------------------------------ */}
          {tab === "suites" && (
            <>
              <div className="px-4 pt-4 sm:px-6">
                <Section
                  title="Evaluation suites"
                  description="Grouped scenarios that measure one dimension of agent quality"
                  action={
                    <Button
                      variant="secondary"
                      size="sm"
                      icon={<Plus className="h-3 w-3" />}
                      onClick={() => openCreateScenario()}
                    >
                      New suite
                    </Button>
                  }
                >
                  {data.suites.length === 0 ? (
                    <Card padded={false}>
                      <EmptyState
                        icon={<FlaskConical className="h-5 w-5" />}
                        title="No evaluation suites yet"
                        description="Suites are created from the suite field of an evaluation scenario."
                        action={
                          <Button
                            variant="primary"
                            size="sm"
                            icon={<Plus className="h-3.5 w-3.5" />}
                            onClick={() => openCreateScenario()}
                          >
                            New scenario
                          </Button>
                        }
                      />
                    </Card>
                  ) : (
                    <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
                      {data.suites.map((s) => {
                        const met = s.passRate != null && s.passRate >= 90;
                        const hasRate = s.passRate != null;
                        return (
                          <Card key={s.id} className="flex flex-col">
                            <div className="flex items-start gap-3">
                              <span
                                className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg"
                                style={{
                                  background:
                                    s.status === "passing"
                                      ? "var(--st-success-soft)"
                                      : s.status === "failing"
                                        ? "var(--st-danger-soft)"
                                        : s.status === "attention"
                                          ? "var(--st-warning-soft)"
                                          : "var(--bd-subtle)",
                                  color:
                                    s.status === "passing"
                                      ? "var(--st-success)"
                                      : s.status === "failing"
                                        ? "var(--st-danger)"
                                        : s.status === "attention"
                                          ? "var(--st-warning)"
                                          : "var(--tx-tertiary)",
                                }}
                              >
                                <FlaskConical className="h-4 w-4" />
                              </span>
                              <div className="min-w-0 flex-1">
                                <div className="flex items-center gap-1.5">
                                  <p className="truncate text-[13px] font-semibold text-[var(--tx-primary)]">
                                    {s.name}
                                  </p>
                                  {s.builtIn && (
                                    <Badge tone="neutral">Built-in</Badge>
                                  )}
                                </div>
                                <p className="mt-0.5 text-[11.5px] leading-[17px] text-[var(--tx-tertiary)]">
                                  {s.description}
                                </p>
                              </div>
                            </div>

                            {hasRate ? (
                              <>
                                <div className="mt-3 flex items-baseline gap-1.5">
                                  <span
                                    className="text-[22px] font-semibold leading-none tabular-nums"
                                    style={{
                                      color: met
                                        ? "var(--st-success)"
                                        : "var(--st-danger)",
                                    }}
                                  >
                                    {s.passRate!.toFixed(1)}%
                                  </span>
                                  <span className="text-[11.5px] text-[var(--tx-tertiary)]">
                                    pass rate
                                  </span>
                                </div>
                                <Progress
                                  value={s.passRate!}
                                  tone={
                                    s.status === "passing"
                                      ? "accent"
                                      : s.status === "attention"
                                        ? "warning"
                                        : "danger"
                                  }
                                  className="mt-2"
                                />
                              </>
                            ) : (
                              <p className="mt-3 text-[12px] text-[var(--tx-tertiary)]">
                                Not run yet
                              </p>
                            )}

                            <div className="mt-3 grid grid-cols-3 gap-2 border-t border-[var(--bd-subtle)] pt-3">
                              {[
                                { l: "Scenarios", v: String(s.scenarios) },
                                { l: "Runs", v: String(s.runs) },
                                {
                                  l: "Last run",
                                  v: s.lastRun ? formatRelative(s.lastRun) : "Never",
                                },
                              ].map((d) => (
                                <div key={d.l}>
                                  <p className="text-[10.5px] text-[var(--tx-tertiary)]">
                                    {d.l}
                                  </p>
                                  <p className="mt-0.5 truncate text-[12px] font-medium tabular-nums text-[var(--tx-primary)]">
                                    {d.v}
                                  </p>
                                </div>
                              ))}
                            </div>

                            <div className="mt-3 flex items-center gap-2">
                              <Button
                                variant="secondary"
                                size="xs"
                                className="flex-1"
                                icon={<Play className="h-3 w-3" />}
                                disabled={runSuitesAction.pending || s.enabledScenarios === 0}
                                title={
                                  s.enabledScenarios === 0
                                    ? "No enabled scenarios in this suite"
                                    : `Run enabled scenarios in ${s.name}`
                                }
                                onClick={() =>
                                  runSuites({ suite: s.name }, `Suite ${s.name}`)
                                }
                              >
                                Run
                              </Button>
                              <Button
                                variant="ghost"
                                size="xs"
                                icon={<ChevronRight className="h-3 w-3" />}
                                onClick={() => {
                                  setSuiteFilter(s.name);
                                  setResultFilter("all");
                                  setTab("scenarios");
                                }}
                              >
                                Scenarios
                              </Button>
                            </div>
                          </Card>
                        );
                      })}
                    </div>
                  )}
                </Section>
              </div>

              <div className="grid grid-cols-1 gap-4 px-4 pt-4 sm:px-6 xl:grid-cols-3">
                <Card className="xl:col-span-2">
                  <CardHeader
                    title="Accuracy by kind"
                    description={
                      suiteFilter !== "all" || resultFilter !== "all" || query.trim()
                        ? "Scenario results grouped by kind (matching current filters)"
                        : "Scenario results grouped by kind"
                    }
                  />
                  {data.scenarios.length === 0 ? (
                    <EmptyState
                      compact
                      icon={<FlaskConical className="h-5 w-5" />}
                      title="No scenarios to chart"
                      description="Create scenarios or clear the current filters."
                    />
                  ) : (
                    <div className="px-2 py-4">
                      <StackedBars
                        data={kindBreakdown(data.scenarios)}
                        height={240}
                        keys={[
                          { key: "pass", name: "Pass", color: "var(--ac-primary)" },
                          { key: "partial", name: "Partial", color: "var(--st-warning)" },
                          { key: "fail", name: "Fail", color: "var(--st-danger)" },
                        ]}
                      />
                    </div>
                  )}
                </Card>

                <Card>
                  <CardHeader
                    title="Coverage"
                    description="Scenario distribution by kind"
                  />
                  <div className="flex flex-col items-center gap-4 px-4 py-5">
                    {data.stats.passRate == null ? (
                      <p className="text-[12px] text-[var(--tx-tertiary)]">
                        No tested scenarios yet
                      </p>
                    ) : (
                      <RadialMeter
                        value={data.stats.passRate}
                        label="overall"
                        color="var(--ac-primary)"
                        size={128}
                      />
                    )}
                    {data.scenarios.length === 0 ? (
                      <p className="text-[11.5px] text-[var(--tx-tertiary)]">
                        No scenarios available.
                      </p>
                    ) : (
                      <ul className="w-full space-y-1.5">
                        {kindDistribution(data.scenarios).map((d) => (
                          <li
                            key={d.label}
                            className="flex items-center gap-2 text-[11.5px]"
                          >
                            <span className="min-w-0 flex-1 truncate text-[var(--tx-secondary)]">
                              {d.label}
                            </span>
                            <span className="shrink-0 font-medium tabular-nums text-[var(--tx-primary)]">
                              {d.pct.toFixed(0)}%
                            </span>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                </Card>
              </div>
            </>
          )}

          {/* ------------------------------ SCENARIOS ---------------------------- */}
          {tab === "scenarios" && (
            <div className="px-4 pt-4 sm:px-6">
              <Card padded={false}>
                <div className="flex flex-wrap items-center gap-2 border-b border-[var(--bd-subtle)] p-3">
                  <SearchInput
                    placeholder="Search scenarios…"
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    className="w-full max-w-xs"
                  />
                  <Select
                    value={suiteFilter}
                    onChange={(e) => setSuiteFilter(e.target.value)}
                    className="h-8 w-44"
                    aria-label="Filter by suite"
                  >
                    <option value="all">All suites</option>
                    {data.suiteNames.map((name) => (
                      <option key={name} value={name}>
                        {name}
                      </option>
                    ))}
                  </Select>
                  <div className="inline-flex items-center gap-0.5 rounded-lg border border-[var(--bd-default)] bg-[var(--bg-inset)] p-0.5">
                    {[
                      { id: "all", label: "All" },
                      { id: "pass", label: "Pass" },
                      { id: "partial", label: "Partial" },
                      { id: "fail", label: "Fail" },
                      { id: "untested", label: "Untested" },
                    ].map((f) => (
                      <button
                        key={f.id}
                        onClick={() => setResultFilter(f.id)}
                        className={cn(
                          "h-6 rounded-[5px] px-2 text-[11.5px] font-medium transition-colors",
                          resultFilter === f.id
                            ? "bg-[var(--bg-raised)] text-[var(--tx-primary)]"
                            : "text-[var(--tx-tertiary)] hover:text-[var(--tx-secondary)]",
                        )}
                      >
                        {f.label}
                      </button>
                    ))}
                  </div>
                  <Button
                    variant="primary"
                    size="xs"
                    className="ml-auto"
                    icon={<Plus className="h-3 w-3" />}
                    onClick={() => openCreateScenario()}
                  >
                    New scenario
                  </Button>
                </div>

                {testing.loading && (
                  <div className="border-b border-[var(--bd-subtle)] px-4 py-2 text-[11.5px] text-[var(--tx-tertiary)]">
                    Refreshing scenarios…
                  </div>
                )}

                {data.scenarios.length === 0 ? (
                  <EmptyState
                    icon={<FileCode2 className="h-5 w-5" />}
                    title="No scenarios match"
                    description="Change the filters, search term, or create a new scenario."
                    action={
                      <Button
                        variant="secondary"
                        size="sm"
                        icon={<Plus className="h-3.5 w-3.5" />}
                        onClick={() => openCreateScenario()}
                      >
                        New scenario
                      </Button>
                    }
                  />
                ) : (
                  <Table>
                    <thead>
                      <tr>
                        <Th>ID</Th>
                        <Th>Scenario</Th>
                        <Th>Expected outcome</Th>
                        <Th>Suite</Th>
                        <Th>Kind</Th>
                        <Th>Version</Th>
                        <Th align="right">Score</Th>
                        <Th>Result</Th>
                        <Th align="right">Actions</Th>
                      </tr>
                    </thead>
                    <tbody>
                      {data.scenarios.map((s) => (
                        <tr key={s.id} className="hover:bg-[var(--bd-subtle)]">
                          <Td>
                            <code className="font-mono text-[11px] text-[var(--tx-tertiary)]">
                              {s.id}
                            </code>
                          </Td>
                          <Td>
                            <p className="line-clamp-1 text-[12.5px] font-medium text-[var(--tx-primary)]">
                              {s.name}
                            </p>
                            <p className="line-clamp-1 text-[11.5px] text-[var(--tx-tertiary)]">
                              {s.question}
                            </p>
                          </Td>
                          <Td>
                            <span className="line-clamp-1 text-[12px] text-[var(--tx-secondary)]">
                              {s.expectedOutcome || "—"}
                            </span>
                          </Td>
                          <Td>
                            <span className="text-[11.5px] text-[var(--tx-tertiary)]">
                              {s.suite}
                            </span>
                          </Td>
                          <Td>
                            <span className="text-[11.5px] text-[var(--tx-secondary)]">
                              {s.kind}
                            </span>
                            <span className="ml-1 text-[10.5px] text-[var(--tx-tertiary)]">
                              · {s.severity}
                            </span>
                          </Td>
                          <Td>
                            <code className="rounded bg-[var(--bd-subtle)] px-1.5 py-0.5 font-mono text-[10.5px] text-[var(--tx-secondary)]">
                              {s.agentVersion ?? "—"}
                            </code>
                          </Td>
                          <Td align="right">
                            <span
                              className="font-medium tabular-nums"
                              style={{ color: scoreColor(s.score) }}
                            >
                              {s.score == null ? "-" : formatScore(s.score)}
                            </span>
                          </Td>
                          <Td>
                            <Badge tone={resultToneOf(s.result)} dot>
                              <ResultIcon result={s.result} />
                              {s.result}
                            </Badge>
                          </Td>
                          <Td align="right">
                            <div className="flex items-center justify-end gap-1">
                              <Button
                                variant="ghost"
                                size="xs"
                                icon={<Play className="h-3 w-3" />}
                                disabled={runScenarioAction.pending}
                                title="Run scenario"
                                aria-label={`Run scenario ${s.name}`}
                                onClick={() => runOneScenario(s.id)}
                              >
                                Run
                              </Button>
                              <Button
                                variant="ghost"
                                size="xs"
                                icon={<Pencil className="h-3 w-3" />}
                                title="Edit scenario"
                                aria-label={`Edit scenario ${s.name}`}
                                onClick={() => openEditScenario(s)}
                              >
                                Edit
                              </Button>
                              <Button
                                variant="ghost"
                                size="xs"
                                icon={<Trash2 className="h-3 w-3" />}
                                disabled={s.isBuiltIn || deleteScenarioAction.pending}
                                title={
                                  s.isBuiltIn
                                    ? "Built-in scenarios can be disabled but not deleted"
                                    : "Delete scenario"
                                }
                                aria-label={`Delete scenario ${s.name}`}
                                onClick={() => removeScenario(s)}
                              />
                            </div>
                          </Td>
                        </tr>
                      ))}
                    </tbody>
                  </Table>
                )}
              </Card>

              <div className="mt-4 grid grid-cols-1 gap-4 lg:grid-cols-3">
                <Card className="lg:col-span-2">
                  <CardHeader
                    title="Run inspector"
                    description={
                      scenarioRun
                        ? `${scenarioRun.scenario} · ${scenarioRun.suite}`
                        : "Run a scenario to inspect the agent's actual answer and score"
                    }
                    action={
                      scenarioRun ? (
                        <div className="flex items-center gap-2">
                          <Badge
                            tone={resultToneOf(
                              scenarioRun.passed
                                ? "pass"
                                : scenarioRun.score >= 0.5
                                  ? "partial"
                                  : "fail",
                            )}
                            dot
                          >
                            {scenarioRun.passed
                              ? "pass"
                              : scenarioRun.score >= 0.5
                                ? "partial"
                                : "fail"}
                          </Badge>
                          <Button
                            variant="ghost"
                            size="xs"
                            icon={<X className="h-3 w-3" />}
                            onClick={() => setScenarioRun(null)}
                          >
                            Clear
                          </Button>
                        </div>
                      ) : undefined
                    }
                  />
                  {!scenarioRun ? (
                    <EmptyState
                      compact
                      icon={<Play className="h-5 w-5" />}
                      title="No scenario run selected"
                      description="Use Run on a scenario row to evaluate it against the live agent runtime."
                    />
                  ) : (
                    <div className="space-y-4 p-4">
                      <div className="flex flex-wrap items-center gap-2 text-[11.5px] text-[var(--tx-tertiary)]">
                        <span>
                          Score{" "}
                          <span
                            className="font-semibold tabular-nums"
                            style={{ color: scoreColor(scenarioRun.score) }}
                          >
                            {formatScore(scenarioRun.score)}
                          </span>
                        </span>
                        <span>·</span>
                        <span>Latency {formatDurationMs(scenarioRun.latencyMs)}</span>
                        <span>·</span>
                        <span>
                          Model {scenarioRun.model ?? "—"}
                          {scenarioRun.provider ? ` (${scenarioRun.provider})` : ""}
                        </span>
                        <span>·</span>
                        <span>Answered by {scenarioRun.answeredBy ?? "—"}</span>
                        <span>·</span>
                        <span>{formatDateTime(scenarioRun.createdAt)}</span>
                      </div>

                      <div className="rounded-lg border border-[var(--bd-default)] bg-[var(--bg-inset)] p-3">
                        <p className="text-[10.5px] font-semibold uppercase tracking-[0.05em] text-[var(--tx-disabled)]">
                          Prompt
                        </p>
                        <p className="mt-1.5 whitespace-pre-wrap text-[12.5px] text-[var(--tx-primary)]">
                          {scenarioRun.question}
                        </p>
                      </div>

                      <div className="rounded-lg border border-[var(--bd-default)] bg-[var(--bg-inset)] p-3">
                        <p className="text-[10.5px] font-semibold uppercase tracking-[0.05em] text-[var(--tx-disabled)]">
                          Expected
                        </p>
                        <p className="mt-1.5 whitespace-pre-wrap text-[12.5px] text-[var(--tx-primary)]">
                          {scenarioRun.expectedOutcome || "—"}
                        </p>
                      </div>

                      <div className="rounded-lg border border-[var(--bd-default)] bg-[var(--bg-inset)] p-3">
                        <p className="text-[10.5px] font-semibold uppercase tracking-[0.05em] text-[var(--tx-disabled)]">
                          Actual answer
                        </p>
                        <p className="mt-1.5 whitespace-pre-wrap text-[12.5px] leading-[19px] text-[var(--tx-secondary)]">
                          {scenarioRun.actualAnswer || "No answer was produced."}
                        </p>
                      </div>

                      {scenarioRun.failureReason ? (
                        <div className="rounded-lg border border-[var(--st-danger)]/30 bg-[var(--st-danger-soft)] p-3">
                          <p className="text-[10.5px] font-semibold uppercase tracking-[0.05em] text-[var(--st-danger)]">
                            Failure reason
                          </p>
                          <p className="mt-1.5 text-[12.5px] leading-[19px] text-[var(--tx-secondary)]">
                            {scenarioRun.failureReason}
                          </p>
                        </div>
                      ) : (
                        <div className="rounded-lg border border-[var(--st-success)]/30 bg-[var(--st-success-soft)] p-3">
                          <p className="text-[10.5px] font-semibold uppercase tracking-[0.05em] text-[var(--st-success)]">
                            Result
                          </p>
                          <p className="mt-1.5 text-[12.5px] text-[var(--tx-secondary)]">
                            Passed with no recorded failure reason.
                          </p>
                        </div>
                      )}

                      <div>
                        <p className="mb-2 text-[11.5px] font-semibold text-[var(--tx-primary)]">
                          Sources ({scenarioRun.sources.length})
                        </p>
                        {scenarioRun.sources.length === 0 ? (
                          <p className="text-[11.5px] text-[var(--tx-tertiary)]">
                            No sources were cited.
                          </p>
                        ) : (
                          <div className="flex flex-wrap gap-1.5">
                            {scenarioRun.sources.map((source) => (
                              <code
                                key={source}
                                className="rounded-md border border-[var(--bd-default)] bg-[var(--bg-inset)] px-2 py-1 font-mono text-[10.5px] text-[var(--tx-secondary)]"
                              >
                                {source}
                              </code>
                            ))}
                          </div>
                        )}
                      </div>
                    </div>
                  )}
                </Card>

                <Card>
                  <CardHeader
                    title="Scenarios needing attention"
                    description="Failing, partial or untested scenarios in the current view"
                  />
                  {data.scenarios.filter((s) => s.result !== "pass").length === 0 ? (
                    <EmptyState
                      compact
                      icon={<CheckCircle2 className="h-5 w-5" />}
                      title="Everything passes"
                      description="No failing, partial or untested scenarios match the current filters."
                    />
                  ) : (
                    <ul className="divide-y divide-[var(--bd-subtle)]">
                      {data.scenarios
                        .filter((s) => s.result !== "pass")
                        .slice(0, 8)
                        .map((s) => (
                          <li key={s.id} className="px-4 py-2.5">
                            <div className="flex items-center gap-2">
                              <span className="min-w-0 flex-1 truncate text-[12px] font-medium text-[var(--tx-primary)]">
                                {s.name}
                              </span>
                              <Badge tone={resultToneOf(s.result)} dot>
                                {s.result}
                              </Badge>
                            </div>
                            <p className="mt-0.5 text-[11px] text-[var(--tx-tertiary)]">
                              {s.failureReason || `${s.suite} · ${s.kind}`}
                            </p>
                          </li>
                        ))}
                    </ul>
                  )}
                </Card>
              </div>
            </div>
          )}

          {/* -------------------------------- RUNS ------------------------------ */}
          {tab === "runs" && <RunsPanel suiteNames={data.suiteNames} />}

          {/* ------------------------------- MODELS ----------------------------- */}
          {tab === "models" && <ModelsPanel />}

          {/* ------------------------------ VERSIONS ---------------------------- */}
          {tab === "versions" && (
            <VersionsPanel settings={data.settings} stats={data.stats} />
          )}

          {/* ------------------------------- SETTINGS --------------------------- */}
          {tab === "settings" && (
            <div className="px-4 pt-4 sm:px-6">
              <TestingSettingsPanel
                settings={data.settings}
                onSaved={(settings) =>
                  testing.setData((prev) =>
                    prev ? { ...prev, settings } : prev,
                  )
                }
              />
            </div>
          )}
        </>
      )}

      {formScenario && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4"
          role="dialog"
          aria-modal="true"
          aria-label={formScenario.id ? "Edit scenario" : "Create scenario"}
        >
          <div className="max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded-xl border border-[var(--bd-default)] bg-[var(--bg-surface)] shadow-[var(--sh-pop)]">
            <div className="flex items-center justify-between gap-3 border-b border-[var(--bd-subtle)] px-4 py-3">
              <div>
                <h3 className="text-[14px] font-semibold text-[var(--tx-primary)]">
                  {formScenario.id ? "Edit scenario" : "New scenario"}
                </h3>
                <p className="mt-0.5 text-[11.5px] text-[var(--tx-tertiary)]">
                  Scenarios are evaluated against the live agent runtime.
                </p>
              </div>
              <Button
                variant="ghost"
                size="xs"
                icon={<X className="h-3.5 w-3.5" />}
                onClick={() => setFormScenario(null)}
              >
                Close
              </Button>
            </div>
            <div className="grid grid-cols-1 gap-4 p-4 sm:grid-cols-2">
              <Field
                label="Scenario name"
                hint={
                  formScenario.id
                    ? "2-160 characters"
                    : "Optional. Defaults to the start of the question."
                }
              >
                <Input
                  value={formScenario.name}
                  maxLength={160}
                  onChange={(e) =>
                    setFormScenario({ ...formScenario, name: e.target.value })
                  }
                  placeholder="Refund above authority"
                />
              </Field>
              <Field label="Suite" required hint="2-80 characters">
                <Input
                  value={formScenario.suite}
                  list="testing-suite-names"
                  maxLength={80}
                  onChange={(e) =>
                    setFormScenario({ ...formScenario, suite: e.target.value })
                  }
                  placeholder="Billing Edge Cases"
                />
                <datalist id="testing-suite-names">
                  {(data?.suiteNames ?? []).map((name) => (
                    <option key={name} value={name} />
                  ))}
                </datalist>
              </Field>
              <Field label="Kind">
                <Select
                  value={formScenario.kind}
                  onChange={(e) =>
                    setFormScenario({ ...formScenario, kind: e.target.value })
                  }
                >
                  {["answer", "retrieval", "safety", "tool"].map((kind) => (
                    <option key={kind} value={kind}>
                      {kind}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label="Severity">
                <Select
                  value={formScenario.severity}
                  onChange={(e) =>
                    setFormScenario({ ...formScenario, severity: e.target.value })
                  }
                >
                  {["low", "normal", "high", "critical"].map((severity) => (
                    <option key={severity} value={severity}>
                      {severity}
                    </option>
                  ))}
                </Select>
              </Field>
              <div className="sm:col-span-2">
                <Field label="Question" required hint="5-3000 characters">
                  <Textarea
                    value={formScenario.question}
                    maxLength={3000}
                    onChange={(e) =>
                      setFormScenario({ ...formScenario, question: e.target.value })
                    }
                    placeholder="What should the customer ask?"
                  />
                </Field>
              </div>
              <div className="sm:col-span-2">
                <Field
                  label="Expected outcome"
                  hint="Optional. Describe how the answer should behave (max 2000 characters)."
                >
                  <Textarea
                    value={formScenario.expectedOutcome}
                    maxLength={2000}
                    onChange={(e) =>
                      setFormScenario({
                        ...formScenario,
                        expectedOutcome: e.target.value,
                      })
                    }
                    placeholder="Escalate to a human because the amount exceeds the approval limit."
                  />
                </Field>
              </div>
              <Field
                label="Expected keywords"
                hint="Comma or newline separated (max 25)."
              >
                <Input
                  value={formScenario.expectedKeywords}
                  onChange={(e) =>
                    setFormScenario({
                      ...formScenario,
                      expectedKeywords: e.target.value,
                    })
                  }
                  placeholder="approval, refund"
                />
              </Field>
              <Field
                label="Expected article IDs"
                hint="Comma or newline separated (max 25)."
              >
                <Input
                  value={formScenario.expectedArticleIds}
                  onChange={(e) =>
                    setFormScenario({
                      ...formScenario,
                      expectedArticleIds: e.target.value,
                    })
                  }
                  placeholder="KB-101, KB-204"
                />
              </Field>
              <div className="sm:col-span-2">
                <div className="divide-y divide-[var(--bd-subtle)] rounded-lg border border-[var(--bd-default)] px-3">
                  <ToggleRow
                    label="Enabled"
                    description="Disabled scenarios remain stored but are skipped by suite runs."
                    checked={formScenario.isEnabled}
                    onChange={(value) =>
                      setFormScenario({ ...formScenario, isEnabled: value })
                    }
                  />
                </div>
              </div>
              <div className="space-y-2 sm:col-span-2">
                <InlineError
                  message={
                    formError ??
                    createScenarioAction.error ??
                    updateScenarioAction.error
                  }
                />
                <div className="flex items-center justify-end gap-2">
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => setFormScenario(null)}
                  >
                    Cancel
                  </Button>
                  <Button
                    variant="primary"
                    size="sm"
                    loading={
                      createScenarioAction.pending || updateScenarioAction.pending
                    }
                    onClick={submitScenario}
                  >
                    {formScenario.id ? "Save scenario" : "Create scenario"}
                  </Button>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

// === Helpers for charts ===

function kindBreakdown(scenarios: EvalScenarioView[]) {
  const rows = new Map<
    string,
    { name: string; pass: number; partial: number; fail: number }
  >();
  for (const scenario of scenarios) {
    const key = scenario.kind || "answer";
    const row = rows.get(key) ?? {
      name: titleCase(key),
      pass: 0,
      partial: 0,
      fail: 0,
    };
    if (scenario.result === "pass") row.pass += 1;
    else if (scenario.result === "partial") row.partial += 1;
    else if (scenario.result === "fail") row.fail += 1;
    rows.set(key, row);
  }
  return Array.from(rows.values());
}

function kindDistribution(scenarios: EvalScenarioView[]) {
  const total = scenarios.length;
  const counts = new Map<string, number>();
  for (const scenario of scenarios) {
    const key = scenario.kind || "answer";
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return Array.from(counts.entries())
    .map(([kind, count]) => ({
      label: titleCase(kind),
      count,
      pct: total === 0 ? 0 : (count / total) * 100,
    }))
    .sort((a, b) => b.count - a.count);
}

// === Runs tab ===

function RunsPanel({ suiteNames: overviewSuiteNames }: { suiteNames: string[] }) {
  const [page, setPage] = useState(1);
  const [suite, setSuite] = useState("all");
  const [detailId, setDetailId] = useState<string | null>(null);
  const [detailSnapshot, setDetailSnapshot] = useState<EvalRunView | null>(null);

  const runsResource = useSupportResource(
    () =>
      supportApi.testingRuns({
        page,
        limit: 25,
        suite: suite !== "all" ? suite : undefined,
      }),
    [page, suite],
  );
  const detailResource = useSupportResource<EvalRunView | null>(
    () =>
      detailId ? supportApi.testingRun(detailId) : Promise.resolve(null),
    [detailId],
  );

  const data = runsResource.data;
  const runs = data?.runs ?? [];
  const total = data?.total ?? 0;
  const limit = data?.limit ?? 25;
  const currentPage = data?.page ?? page;
  const pages = Math.max(1, Math.ceil(total / limit));

  const suiteNames = Array.from(
    new Set([
      ...overviewSuiteNames,
      ...(runsResource.data?.runs.map((run) => run.suite) ?? []),
      ...(suite !== "all" ? [suite] : []),
    ]),
  );
  const detail = detailResource.data ?? detailSnapshot;
  const closeDetail = () => {
    setDetailId(null);
    setDetailSnapshot(null);
  };

  return (
    <div className="px-4 pt-4 sm:px-6">
      <Card padded={false}>
        <CardHeader
          title="Evaluation runs"
          description="Every scenario execution recorded by the backend"
          action={
            <div className="flex flex-wrap items-center gap-2">
              <Select
                value={suite}
                onChange={(e) => {
                  setSuite(e.target.value);
                  setPage(1);
                }}
                className="h-8 w-44"
                aria-label="Filter runs by suite"
              >
                <option value="all">All suites</option>
                {suiteNames.map((name) => (
                  <option key={name} value={name}>
                    {name}
                  </option>
                ))}
              </Select>
              <Button
                variant="secondary"
                size="xs"
                icon={<RefreshCw className="h-3 w-3" />}
                onClick={runsResource.refetch}
                disabled={runsResource.loading}
              >
                Refresh
              </Button>
            </div>
          }
        />
        {runsResource.loading && !data ? (
          <LoadingState label="Loading evaluation runs..." />
        ) : runsResource.error && !data ? (
          <ErrorState message={runsResource.error} onRetry={runsResource.refetch} />
        ) : runs.length === 0 ? (
          <EmptyState
            icon={<FileCode2 className="h-5 w-5" />}
            title="No evaluation runs yet"
            description="Run a scenario or suite to record the first evaluation run."
          />
        ) : (
          <>
            {runsResource.error && (
              <div className="px-4 pt-3">
                <ErrorState message={runsResource.error} onRetry={runsResource.refetch} />
              </div>
            )}
            <Table>
              <thead>
                <tr>
                  <Th>Run</Th>
                  <Th>Scenario</Th>
                  <Th>Suite</Th>
                  <Th>Question</Th>
                  <Th>Result</Th>
                  <Th align="right">Score</Th>
                  <Th align="right">Latency</Th>
                  <Th>Model</Th>
                  <Th>When</Th>
                  <Th align="right" />
                </tr>
              </thead>
              <tbody>
                {runs.map((run) => {
                  const result = run.passed
                    ? "pass"
                    : run.score >= 0.5
                      ? "partial"
                      : "fail";
                  return (
                    <tr key={run.id} className="hover:bg-[var(--bd-subtle)]">
                      <Td>
                        <code className="font-mono text-[10.5px] text-[var(--tx-tertiary)]">
                          {run.id}
                        </code>
                      </Td>
                      <Td>
                        <span className="line-clamp-1 text-[12px] font-medium text-[var(--tx-primary)]">
                          {run.scenario}
                        </span>
                        {run.kind && (
                          <span className="text-[10.5px] text-[var(--tx-tertiary)]">
                            {run.kind}
                          </span>
                        )}
                      </Td>
                      <Td>
                        <span className="text-[11.5px] text-[var(--tx-tertiary)]">
                          {run.suite}
                        </span>
                      </Td>
                      <Td>
                        <span className="line-clamp-1 max-w-[260px] text-[11.5px] text-[var(--tx-secondary)]">
                          {run.question}
                        </span>
                      </Td>
                      <Td>
                        <Badge tone={resultToneOf(result)} dot>
                          <ResultIcon result={result} />
                          {result}
                        </Badge>
                      </Td>
                      <Td align="right">
                        <span
                          className="font-medium tabular-nums"
                          style={{ color: scoreColor(run.score) }}
                        >
                          {formatScore(run.score)}
                        </span>
                      </Td>
                      <Td align="right" className="tabular-nums">
                        {formatDurationMs(run.latencyMs)}
                      </Td>
                      <Td>
                        <span className="text-[11.5px] text-[var(--tx-secondary)]">
                          {run.model ?? "—"}
                        </span>
                      </Td>
                      <Td>
                        <span className="text-[11px] text-[var(--tx-tertiary)]">
                          {formatRelative(run.createdAt)}
                        </span>
                      </Td>
                      <Td align="right">
                        <Button
                          variant="ghost"
                          size="xs"
                          icon={<ChevronRight className="h-3 w-3" />}
                          onClick={() => {
                            setDetailSnapshot(run);
                            setDetailId(run.id);
                          }}
                        >
                          Detail
                        </Button>
                      </Td>
                    </tr>
                  );
                })}
              </tbody>
            </Table>
            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--bd-subtle)] px-4 py-3 text-[11.5px] text-[var(--tx-tertiary)]">
              <span>
                Page {currentPage} of {pages} · {total} run{total === 1 ? "" : "s"}
              </span>
              <div className="flex items-center gap-2">
                <Button
                  variant="secondary"
                  size="xs"
                  disabled={page <= 1 || runsResource.loading}
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                >
                  Previous
                </Button>
                <Button
                  variant="secondary"
                  size="xs"
                  disabled={page >= pages || runsResource.loading}
                  onClick={() => setPage((p) => Math.min(pages, p + 1))}
                >
                  Next
                </Button>
              </div>
            </div>
          </>
        )}
      </Card>

      {detail && (
        <div
          className="fixed inset-0 z-50 flex justify-end bg-black/40"
          role="dialog"
          aria-modal="true"
          aria-label="Evaluation run detail"
          onClick={(e) => {
            if (e.target === e.currentTarget) closeDetail();
          }}
        >
          <div className="scroll-thin h-full w-full max-w-xl overflow-y-auto border-l border-[var(--bd-default)] bg-[var(--bg-surface)] shadow-[var(--sh-pop)]">
            <div className="flex items-start justify-between gap-3 border-b border-[var(--bd-subtle)] px-4 py-3">
              <div className="min-w-0">
                <h3 className="truncate text-[14px] font-semibold text-[var(--tx-primary)]">
                  {detail.scenario}
                </h3>
                <p className="mt-0.5 truncate text-[11.5px] text-[var(--tx-tertiary)]">
                  {detail.suite} · {detail.id}
                </p>
              </div>
              <Button
                variant="ghost"
                size="xs"
                icon={<X className="h-3.5 w-3.5" />}
                onClick={closeDetail}
              >
                Close
              </Button>
            </div>
            <div className="space-y-4 p-4">
              {detailResource.loading && (
                <p className="text-[11.5px] text-[var(--tx-tertiary)]">
                  Loading full run detail…
                </p>
              )}
              {detailResource.error && (
                <InlineError message={detailResource.error} />
              )}
              <div className="flex flex-wrap items-center gap-2">
                <Badge
                  tone={resultToneOf(
                    detail.passed ? "pass" : detail.score >= 0.5 ? "partial" : "fail",
                  )}
                  dot
                >
                  {detail.passed ? "pass" : detail.score >= 0.5 ? "partial" : "fail"}
                </Badge>
                <Badge tone="neutral">Score {formatScore(detail.score)}</Badge>
                <Badge tone="info">Latency {formatDurationMs(detail.latencyMs)}</Badge>
                {detail.configVersion != null && (
                  <Badge tone="accent">v{detail.configVersion}</Badge>
                )}
              </div>

              <DetailBlock label="Question" text={detail.question} />
              <DetailBlock
                label="Expected outcome"
                text={detail.expectedOutcome || "—"}
              />
              <DetailBlock
                label="Actual answer"
                text={detail.actualAnswer || "No answer was produced."}
              />
              {detail.failureReason ? (
                <div className="rounded-lg border border-[var(--st-danger)]/30 bg-[var(--st-danger-soft)] p-3">
                  <p className="text-[10.5px] font-semibold uppercase tracking-[0.05em] text-[var(--st-danger)]">
                    Failure reason
                  </p>
                  <p className="mt-1.5 text-[12.5px] leading-[19px] text-[var(--tx-secondary)]">
                    {detail.failureReason}
                  </p>
                </div>
              ) : (
                <div className="rounded-lg border border-[var(--st-success)]/30 bg-[var(--st-success-soft)] p-3">
                  <p className="text-[10.5px] font-semibold uppercase tracking-[0.05em] text-[var(--st-success)]">
                    Failure reason
                  </p>
                  <p className="mt-1.5 text-[12.5px] text-[var(--tx-secondary)]">
                    None recorded (run passed).
                  </p>
                </div>
              )}

              <div>
                <p className="mb-2 text-[11.5px] font-semibold text-[var(--tx-primary)]">
                  Sources ({detail.sources.length})
                </p>
                {detail.sources.length === 0 ? (
                  <p className="text-[11.5px] text-[var(--tx-tertiary)]">
                    No sources were cited.
                  </p>
                ) : (
                  <div className="flex flex-wrap gap-1.5">
                    {detail.sources.map((source) => (
                      <code
                        key={source}
                        className="rounded-md border border-[var(--bd-default)] bg-[var(--bg-inset)] px-2 py-1 font-mono text-[10.5px] text-[var(--tx-secondary)]"
                      >
                        {source}
                      </code>
                    ))}
                  </div>
                )}
              </div>

              <div>
                <p className="mb-2 text-[11.5px] font-semibold text-[var(--tx-primary)]">
                  Grounding
                </p>
                <pre className="scroll-thin max-h-72 overflow-auto rounded-lg border border-[var(--bd-default)] bg-[var(--bg-inset)] p-3 font-mono text-[10.5px] leading-[16px] text-[var(--tx-secondary)]">
                  {JSON.stringify(detail.grounding ?? null, null, 2)}
                </pre>
              </div>

              <div className="grid grid-cols-2 gap-3 rounded-lg border border-[var(--bd-default)] bg-[var(--bg-inset)] p-3 text-[11.5px]">
                <div>
                  <p className="text-[var(--tx-tertiary)]">Model</p>
                  <p className="mt-0.5 text-[var(--tx-primary)]">
                    {detail.model ?? "—"}
                  </p>
                </div>
                <div>
                  <p className="text-[var(--tx-tertiary)]">Provider</p>
                  <p className="mt-0.5 text-[var(--tx-primary)]">
                    {detail.provider ?? "—"}
                  </p>
                </div>
                <div>
                  <p className="text-[var(--tx-tertiary)]">Answered by</p>
                  <p className="mt-0.5 text-[var(--tx-primary)]">
                    {detail.answeredBy ?? "—"}
                  </p>
                </div>
                <div>
                  <p className="text-[var(--tx-tertiary)]">Created</p>
                  <p className="mt-0.5 text-[var(--tx-primary)]">
                    {formatDateTime(detail.createdAt)}
                  </p>
                </div>
                <div>
                  <p className="text-[var(--tx-tertiary)]">Suite</p>
                  <p className="mt-0.5 text-[var(--tx-primary)]">{detail.suite}</p>
                </div>
                <div>
                  <p className="text-[var(--tx-tertiary)]">Scenario ID</p>
                  <p className="mt-0.5 truncate font-mono text-[var(--tx-primary)]">
                    {detail.scenarioId}
                  </p>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function DetailBlock({ label, text }: { label: string; text: string }) {
  return (
    <div className="rounded-lg border border-[var(--bd-default)] bg-[var(--bg-inset)] p-3">
      <p className="text-[10.5px] font-semibold uppercase tracking-[0.05em] text-[var(--tx-disabled)]">
        {label}
      </p>
      <p className="mt-1.5 whitespace-pre-wrap text-[12.5px] leading-[19px] text-[var(--tx-primary)]">
        {text}
      </p>
    </div>
  );
}

// === Models tab ===

function ModelsPanel() {
  const modelsResource = useSupportResource(() => supportApi.testingModels(), []);
  const data = modelsResource.data;

  if (modelsResource.loading && !data) {
    return <LoadingState label="Loading model comparison..." />;
  }
  if (modelsResource.error && !data) {
    return <ErrorState message={modelsResource.error} onRetry={modelsResource.refetch} />;
  }
  if (!data) return null;

  const models = data.models;
  const bestModel = models.reduce<string | null>((best, model) => {
    if (model.accuracy == null) return best;
    const bestRow = models.find((row) => row.model === best);
    if (!bestRow || bestRow.accuracy == null) return model.model;
    return model.accuracy > bestRow.accuracy ? model.model : best;
  }, null);
  const maxRuns = models.reduce((max, model) => Math.max(max, model.runs), 0);
  const chartData = models
    .filter((model) => model.accuracy != null)
    .map((model) => ({
      model: model.model,
      accuracy: model.accuracy,
      latency: model.latency,
    }));

  return (
    <div className="px-4 pt-4 sm:px-6">
      {modelsResource.error && (
        <div className="mb-4">
          <ErrorState message={modelsResource.error} onRetry={modelsResource.refetch} />
        </div>
      )}
      {models.length === 0 ? (
        <Card padded={false}>
          <EmptyState
            icon={<Cpu className="h-5 w-5" />}
            title="No model telemetry yet"
            description="Model comparison appears once evaluation runs or AI invocations are recorded."
          />
        </Card>
      ) : (
        <>
          <Card padded={false}>
            <CardHeader
              title="Model comparison"
              description="Side-by-side observed quality and latency across models recorded by the backend"
              icon={<Cpu className="h-3.5 w-3.5" />}
              action={
                <Button
                  variant="secondary"
                  size="xs"
                  icon={<RefreshCw className="h-3 w-3" />}
                  onClick={modelsResource.refetch}
                  disabled={modelsResource.loading}
                >
                  Refresh
                </Button>
              }
            />
            <Table>
              <thead>
                <tr>
                  <Th>Model</Th>
                  <Th>Provider</Th>
                  <Th align="right">Accuracy</Th>
                  <Th align="right">Avg score</Th>
                  <Th align="right">Eval latency</Th>
                  <Th align="right">Invocation latency</Th>
                  <Th align="right">Runs</Th>
                  <Th align="right">Invocations</Th>
                  <Th>Verdict</Th>
                </tr>
              </thead>
              <tbody>
                {models.map((m) => (
                  <tr key={`${m.provider}/${m.model}`} className="hover:bg-[var(--bd-subtle)]">
                    <Td>
                      <div className="flex items-center gap-2.5">
                        <span
                          className={cn(
                            "flex h-6 w-6 items-center justify-center rounded-md",
                            m.model === bestModel
                              ? "bg-[var(--ac-soft)] text-[var(--ac-text)]"
                              : "bg-[var(--bd-subtle)] text-[var(--tx-tertiary)]",
                          )}
                        >
                          <Cpu className="h-3 w-3" />
                        </span>
                        <code className="font-mono text-[11.5px] text-[var(--tx-primary)]">
                          {m.model}
                        </code>
                      </div>
                    </Td>
                    <Td>
                      <span className="text-[11.5px] text-[var(--tx-secondary)]">
                        {m.provider}
                      </span>
                    </Td>
                    <Td align="right">
                      {m.accuracy == null ? (
                        <span className="text-[var(--tx-tertiary)]">-</span>
                      ) : (
                        <div className="ml-auto flex w-28 items-center gap-2">
                          <Progress
                            value={m.accuracy}
                            size="sm"
                            className="flex-1"
                            tone={
                              m.accuracy >= 90
                                ? "accent"
                                : m.accuracy >= 85
                                  ? "warning"
                                  : "danger"
                            }
                          />
                          <span className="text-[11.5px] tabular-nums text-[var(--tx-secondary)]">
                            {formatPercent(m.accuracy)}
                          </span>
                        </div>
                      )}
                    </Td>
                    <Td align="right" className="tabular-nums">
                      {m.avgScore == null ? "-" : `${m.avgScore.toFixed(1)}%`}
                    </Td>
                    <Td align="right" className="tabular-nums">
                      {formatDurationMs(m.latency)}
                    </Td>
                    <Td align="right" className="tabular-nums">
                      {m.invocationLatency == null
                        ? "-"
                        : formatDurationMs(m.invocationLatency)}
                    </Td>
                    <Td align="right" className="tabular-nums">
                      {m.runs}
                    </Td>
                    <Td align="right" className="tabular-nums">
                      {m.invocations}
                    </Td>
                    <Td>
                      {m.model === bestModel && m.accuracy != null ? (
                        <Badge tone="success" dot>
                          Highest accuracy
                        </Badge>
                      ) : m.runs === 0 ? (
                        <Badge tone="neutral">Unevaluated</Badge>
                      ) : (
                        <Badge tone="neutral">Evaluated</Badge>
                      )}
                    </Td>
                  </tr>
                ))}
              </tbody>
            </Table>
          </Card>

          <div className="mt-4 grid grid-cols-1 gap-4 lg:grid-cols-2">
            <Card>
              <CardHeader
                title="Accuracy vs latency"
                description="Observed trade-off across evaluated models"
              />
              {chartData.length === 0 ? (
                <EmptyState
                  compact
                  icon={<Cpu className="h-5 w-5" />}
                  title="No evaluated models yet"
                  description="Accuracy appears after evaluation runs record a model."
                />
              ) : (
                <div className="px-2 py-4">
                  <GroupedBars
                    data={chartData}
                    height={220}
                    keys={[
                      { key: "accuracy", name: "Accuracy %", color: "var(--ac-primary)" },
                      { key: "latency", name: "Latency ms", color: "var(--st-info)" },
                    ]}
                    layout="horizontal"
                  />
                </div>
              )}
            </Card>

            <Card>
              <CardHeader
                title="Evaluation coverage"
                description="Evaluation runs recorded per model"
              />
              <div className="space-y-3 p-4">
                {models.map((m) => (
                  <div key={`${m.provider}/${m.model}`}>
                    <div className="flex items-center justify-between gap-2 text-[11.5px]">
                      <span className="min-w-0 flex-1 truncate text-[var(--tx-secondary)]">
                        {m.model}
                      </span>
                      <span className="shrink-0 tabular-nums text-[var(--tx-tertiary)]">
                        {m.runs} run{m.runs === 1 ? "" : "s"} ·{" "}
                        {m.invocations.toLocaleString()} invocation
                        {m.invocations === 1 ? "" : "s"}
                      </span>
                    </div>
                    <Progress
                      value={maxRuns === 0 ? 0 : (m.runs / maxRuns) * 100}
                      size="sm"
                      className="mt-1"
                      tone={m.runs > 0 ? "accent" : "neutral"}
                    />
                  </div>
                ))}
                <p className="text-[11px] leading-[16px] text-[var(--tx-tertiary)]">
                  Runs are counted from evaluation history; invocations come from runtime
                  telemetry. Cost, tool success and CSAT are not reported by the API.
                </p>
              </div>
            </Card>
          </div>
        </>
      )}
    </div>
  );
}

// === Versions tab ===

function VersionsPanel({
  settings,
  stats,
}: {
  settings: Record<string, unknown>;
  stats: TestingOverviewResponse["stats"];
}) {
  const versionsResource = useSupportResource(() => supportApi.testingVersions(), []);
  const data = versionsResource.data;

  if (versionsResource.loading && !data) {
    return <LoadingState label="Loading version comparison..." />;
  }
  if (versionsResource.error && !data) {
    return <ErrorState message={versionsResource.error} onRetry={versionsResource.refetch} />;
  }
  if (!data) return null;

  const versions = data.versions;
  const { gate, passThresholdPct } = readTestingSettings(settings);
  const coreRegressionPct = numericOrNull(gate.coreRegressionPct);
  const policyCompliancePct = numericOrNull(gate.policyCompliancePct);
  const retrievalPct = numericOrNull(gate.retrievalPct);
  const toolSuccessPct = numericOrNull(gate.toolSuccessPct);
  const noCriticalPolicyFailures =
    typeof gate.noCriticalPolicyFailures === "boolean"
      ? gate.noCriticalPolicyFailures
      : null;
  const gateOk =
    passThresholdPct != null &&
    stats.passRate != null &&
    stats.passRate >= passThresholdPct;
  const chartData = [...versions]
    .reverse()
    .filter((version) => version.pass != null)
    .map((version) => ({ d: version.version, pass: version.pass }));

  return (
    <div className="px-4 pt-4 sm:px-6">
      {versionsResource.error && (
        <div className="mb-4">
          <ErrorState message={versionsResource.error} onRetry={versionsResource.refetch} />
        </div>
      )}
      {versions.length === 0 ? (
        <Card padded={false}>
          <EmptyState
            icon={<GitCompare className="h-5 w-5" />}
            title="No version data yet"
            description="Version comparison appears once agent configuration versions or evaluation runs exist."
          />
        </Card>
      ) : (
        <>
          <Card padded={false}>
            <CardHeader
              title="Version comparison"
              description="How quality has moved as the agent has been refined"
              icon={<GitCompare className="h-3.5 w-3.5" />}
              action={
                <Button
                  variant="secondary"
                  size="xs"
                  icon={<RefreshCw className="h-3 w-3" />}
                  onClick={versionsResource.refetch}
                  disabled={versionsResource.loading}
                >
                  Refresh
                </Button>
              }
            />
            <Table>
              <thead>
                <tr>
                  <Th>Version</Th>
                  <Th align="right">Pass rate</Th>
                  <Th align="right">Evaluated</Th>
                  <Th align="right">Invocations</Th>
                  <Th align="right">Avg latency</Th>
                  <Th>Published</Th>
                  <Th align="right">Trend</Th>
                </tr>
              </thead>
              <tbody>
                {versions.map((v, i) => {
                  const next = versions[i + 1];
                  const diff =
                    v.pass != null && next?.pass != null ? v.pass - next.pass : null;
                  return (
                    <tr key={v.version} className="hover:bg-[var(--bd-subtle)]">
                      <Td>
                        <div className="flex items-center gap-2">
                          <code className="font-mono text-[11.5px] font-semibold text-[var(--tx-primary)]">
                            {v.version}
                          </code>
                          {i === 0 && <Badge tone="neutral">Latest</Badge>}
                        </div>
                        {v.note && (
                          <p className="mt-0.5 line-clamp-1 text-[10.5px] text-[var(--tx-tertiary)]">
                            {v.note}
                          </p>
                        )}
                      </Td>
                      <Td align="right">
                        {v.pass == null ? (
                          <span className="text-[var(--tx-tertiary)]">-</span>
                        ) : (
                          <div className="ml-auto flex w-28 items-center gap-2">
                            <Progress
                              value={v.pass}
                              size="sm"
                              className="flex-1"
                              tone="accent"
                            />
                            <span className="text-[11.5px] tabular-nums text-[var(--tx-secondary)]">
                              {formatPercent(v.pass)}
                            </span>
                          </div>
                        )}
                      </Td>
                      <Td align="right" className="tabular-nums">
                        {v.evaluated}
                      </Td>
                      <Td align="right" className="tabular-nums">
                        {v.invocations}
                      </Td>
                      <Td align="right" className="tabular-nums">
                        {v.avgLatencyMs == null ? "-" : formatDurationMs(v.avgLatencyMs)}
                      </Td>
                      <Td>
                        <span className="text-[11.5px] text-[var(--tx-secondary)]">
                          {v.published ? formatDate(v.published) : "—"}
                        </span>
                      </Td>
                      <Td align="right">
                        {i === versions.length - 1 ? (
                          <span className="text-[11.5px] text-[var(--tx-disabled)]">
                            baseline
                          </span>
                        ) : diff == null ? (
                          <span className="text-[11.5px] text-[var(--tx-disabled)]">-</span>
                        ) : (
                          <span
                            className="inline-flex items-center gap-1 text-[12px] font-medium"
                            style={{
                              color:
                                diff >= 0 ? "var(--st-success)" : "var(--st-danger)",
                            }}
                          >
                            {diff >= 0 ? (
                              <TrendingUp className="h-3.5 w-3.5" />
                            ) : (
                              <TrendingDown className="h-3.5 w-3.5" />
                            )}
                            {diff >= 0 ? "+" : ""}
                            {diff.toFixed(1)}
                          </span>
                        )}
                      </Td>
                    </tr>
                  );
                })}
              </tbody>
            </Table>
          </Card>

          <div className="mt-4 grid grid-cols-1 gap-4 lg:grid-cols-3">
            <Card className="lg:col-span-2">
              <CardHeader
                title="Quality over time"
                description="Pass rate across recorded versions"
              />
              {chartData.length === 0 ? (
                <EmptyState
                  compact
                  icon={<GitCompare className="h-5 w-5" />}
                  title="No pass rates recorded"
                  description="Versions appear once evaluation runs reference a configuration version."
                />
              ) : (
                <div className="px-2 py-4">
                  <TrendLine
                    data={chartData}
                    height={220}
                    yDomain={[0, 100]}
                    keys={[{ key: "pass", name: "Pass rate %", color: "var(--ac-primary)" }]}
                  />
                </div>
              )}
            </Card>

            <Card>
              <CardHeader
                title="Regression gate"
                description="Configured publishing thresholds"
              />
              <div className="space-y-2 p-4">
                {[
                  {
                    l: "Core regression",
                    v: coreRegressionPct == null ? "-" : `≥ ${coreRegressionPct}%`,
                  },
                  {
                    l: "Policy compliance",
                    v:
                      policyCompliancePct == null ? "-" : `≥ ${policyCompliancePct}%`,
                  },
                  {
                    l: "Retrieval",
                    v: retrievalPct == null ? "-" : `≥ ${retrievalPct}%`,
                  },
                  {
                    l: "Tool success",
                    v:
                      toolSuccessPct == null ? "-" : `≥ ${toolSuccessPct}%`,
                  },
                  {
                    l: "Critical policy failures",
                    v:
                      noCriticalPolicyFailures == null
                        ? "-"
                        : noCriticalPolicyFailures
                          ? "Block publish"
                          : "Allowed",
                  },
                ].map((g) => (
                  <div
                    key={g.l}
                    className="flex items-center gap-2 rounded-lg border border-[var(--bd-default)] bg-[var(--bg-inset)] px-2.5 py-2"
                  >
                    <span className="min-w-0 flex-1 truncate text-[11.5px] text-[var(--tx-primary)]">
                      {g.l}
                    </span>
                    <span className="shrink-0 text-[11.5px] font-medium tabular-nums text-[var(--tx-secondary)]">
                      {g.v}
                    </span>
                  </div>
                ))}

                <div className="rounded-lg border border-[var(--bd-default)] bg-[var(--bg-inset)] px-2.5 py-2">
                  <div className="flex items-center gap-2">
                    <span className="min-w-0 flex-1 truncate text-[11.5px] text-[var(--tx-primary)]">
                      Latest pass rate
                    </span>
                    <span className="shrink-0 text-[11.5px] font-medium tabular-nums text-[var(--tx-secondary)]">
                      {formatPercent(stats.passRate)}
                      {passThresholdPct != null
                        ? ` / ${passThresholdPct}%`
                        : ""}
                    </span>
                  </div>
                  <Progress
                    value={stats.passRate ?? 0}
                    size="sm"
                    className="mt-1.5"
                    tone={gateOk ? "accent" : "danger"}
                  />
                </div>

                {stats.tested === 0 ? (
                  <div className="rounded-lg border border-[var(--bd-default)] bg-[var(--bg-inset)] p-3">
                    <p className="text-[11.5px] font-semibold text-[var(--tx-secondary)]">
                      No tested scenarios yet
                    </p>
                    <p className="mt-1 text-[11px] leading-4 text-[var(--tx-tertiary)]">
                      Run suites to evaluate the publishing gate.
                    </p>
                  </div>
                ) : gateOk ? (
                  <div className="rounded-lg border border-[var(--st-success)]/25 bg-[var(--st-success-soft)] p-3">
                    <p className="text-[11.5px] font-semibold text-[var(--st-success)]">
                      Regression gate passing
                    </p>
                    <p className="mt-1 text-[11px] leading-4 text-[var(--tx-secondary)]">
                      The latest overall pass rate meets the configured pass threshold.
                    </p>
                  </div>
                ) : (
                  <div className="rounded-lg border border-[var(--st-danger)]/25 bg-[var(--st-danger-soft)] p-3">
                    <p className="text-[11.5px] font-semibold text-[var(--st-danger)]">
                      Regression gate failing
                    </p>
                    <p className="mt-1 text-[11px] leading-4 text-[var(--tx-secondary)]">
                      The latest overall pass rate is below the pass threshold. Fix failing
                      scenarios or update the threshold in Testing settings.
                    </p>
                  </div>
                )}
              </div>
            </Card>
          </div>
        </>
      )}
    </div>
  );
}

// === Testing settings panel ===

function TestingSettingsPanel({
  settings,
  onSaved,
}: {
  settings: Record<string, unknown>;
  onSaved: (settings: Record<string, unknown>) => void;
}) {
  const { gate, passThresholdPct } = readTestingSettings(settings);
  const [form, setForm] = useState({
    passThresholdPct: inputFromNumber(passThresholdPct),
    coreRegressionPct: inputFromNumber(gate.coreRegressionPct),
    policyCompliancePct: inputFromNumber(gate.policyCompliancePct),
    retrievalPct: inputFromNumber(gate.retrievalPct),
    toolSuccessPct: inputFromNumber(gate.toolSuccessPct),
    noCriticalPolicyFailures: gate.noCriticalPolicyFailures === true,
  });
  const [formError, setFormError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const saveAction = useSupportAction((patch: Record<string, unknown>) =>
    supportApi.updateTestingSettings(patch),
  );

  const update = (key: keyof typeof form, value: string | boolean) =>
    setForm((prev) => ({ ...prev, [key]: value }));

  const save = async () => {
    setFormError(null);
    setNotice(null);
    const numericKeys = [
      "passThresholdPct",
      "coreRegressionPct",
      "policyCompliancePct",
      "retrievalPct",
      "toolSuccessPct",
    ] as const;
    const parsed: Record<string, number> = {};
    for (const key of numericKeys) {
      const raw = String(form[key]).trim();
      const value = Number(raw);
      if (raw === "" || !Number.isFinite(value)) {
        setFormError(`Enter a numeric value for ${titleCase(key)}.`);
        return;
      }
      parsed[key] = value;
    }
    const result = await saveAction.run({
      passThresholdPct: parsed.passThresholdPct,
      gate: {
        coreRegressionPct: parsed.coreRegressionPct,
        policyCompliancePct: parsed.policyCompliancePct,
        retrievalPct: parsed.retrievalPct,
        toolSuccessPct: parsed.toolSuccessPct,
        noCriticalPolicyFailures: form.noCriticalPolicyFailures,
      },
    });
    if (result) {
      onSaved(result.settings);
      setNotice("Testing settings saved.");
    }
  };

  return (
    <Card>
      <CardHeader
        title="Evaluation settings"
        description="Pass threshold and regression gate used when evaluating scenarios and publishing"
        action={
          <div className="flex items-center gap-2">
            <Button
              variant="secondary"
              size="xs"
              icon={<RefreshCw className="h-3 w-3" />}
              onClick={() => {
                const parsed = readTestingSettings(settings);
                setForm({
                  passThresholdPct: inputFromNumber(parsed.passThresholdPct),
                  coreRegressionPct: inputFromNumber(parsed.gate.coreRegressionPct),
                  policyCompliancePct: inputFromNumber(parsed.gate.policyCompliancePct),
                  retrievalPct: inputFromNumber(parsed.gate.retrievalPct),
                  toolSuccessPct: inputFromNumber(parsed.gate.toolSuccessPct),
                  noCriticalPolicyFailures:
                    parsed.gate.noCriticalPolicyFailures === true,
                });
                setFormError(null);
                setNotice(null);
              }}
            >
              Reload
            </Button>
            <Button
              variant="primary"
              size="xs"
              loading={saveAction.pending}
              onClick={save}
            >
              Save settings
            </Button>
          </div>
        }
      />
      <div className="space-y-4 p-4">
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <Field
            label="Pass threshold (%)"
            hint="A scenario passes when its score reaches this percentage."
          >
            <Input
              type="number"
              min={0}
              max={100}
              step="0.1"
              value={form.passThresholdPct}
              onChange={(e) => update("passThresholdPct", e.target.value)}
            />
          </Field>
          <Field label="Core regression gate (%)">
            <Input
              type="number"
              min={0}
              max={100}
              step="0.1"
              value={form.coreRegressionPct}
              onChange={(e) => update("coreRegressionPct", e.target.value)}
            />
          </Field>
          <Field label="Policy compliance gate (%)">
            <Input
              type="number"
              min={0}
              max={100}
              step="0.1"
              value={form.policyCompliancePct}
              onChange={(e) => update("policyCompliancePct", e.target.value)}
            />
          </Field>
          <Field label="Retrieval gate (%)">
            <Input
              type="number"
              min={0}
              max={100}
              step="0.1"
              value={form.retrievalPct}
              onChange={(e) => update("retrievalPct", e.target.value)}
            />
          </Field>
          <Field label="Tool success gate (%)">
            <Input
              type="number"
              min={0}
              max={100}
              step="0.1"
              value={form.toolSuccessPct}
              onChange={(e) => update("toolSuccessPct", e.target.value)}
            />
          </Field>
        </div>
        <div className="divide-y divide-[var(--bd-subtle)] rounded-lg border border-[var(--bd-default)] px-3">
          <ToggleRow
            label="Block publish on critical policy failures"
            description="Critical-severity scenarios must reach a full pass score for the gate to pass."
            checked={form.noCriticalPolicyFailures}
            onChange={(value) => update("noCriticalPolicyFailures", value)}
          />
        </div>
        <InlineError message={formError ?? saveAction.error} />
        <InlineNotice message={notice} />
      </div>
    </Card>
  );
}
