// === IMPORTS ===
import type { Prisma } from "@prisma/client";
import { prisma } from "../../lib/prisma.js";
import type { AuthedRequest } from "../../middleware/auth.js";
import {
  SupportNotFoundError,
  SupportValidationError,
  requireUser,
} from "./shared.js";
import { auditAction } from "./helpers.js";
import {
  BUILT_IN_SUITE,
  DEFAULT_TESTING_SETTINGS,
  getSetting,
  setSetting,
} from "./defaults.js";
import { getRuntimeAgentConfig } from "./runtime.js";
import { generateAssistantAnswer } from "../ai/service.js";

type TestingSettingsShape = typeof DEFAULT_TESTING_SETTINGS;

const SEVERITIES = new Set(["low", "normal", "high", "critical"]);
const KINDS = new Set(["answer", "retrieval", "safety", "tool"]);

function slugifySuite(name: string): string {
  return (
    name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 60) || "suite"
  );
}

function mergeObject(
  base: Record<string, unknown>,
  patch: Record<string, unknown>,
): Record<string, unknown> {
  const result: Record<string, unknown> = { ...base };
  for (const [key, value] of Object.entries(patch)) {
    if (
      value &&
      typeof value === "object" &&
      !Array.isArray(value) &&
      base[key] &&
      typeof base[key] === "object" &&
      !Array.isArray(base[key])
    ) {
      result[key] = mergeObject(
        base[key] as Record<string, unknown>,
        value as Record<string, unknown>,
      );
    } else {
      result[key] = value;
    }
  }
  return result;
}

export async function getTestingSettings(): Promise<TestingSettingsShape> {
  const stored = await getSetting<Record<string, unknown>>(
    "testing.settings",
    DEFAULT_TESTING_SETTINGS as unknown as Record<string, unknown>,
  );
  return mergeObject(
    DEFAULT_TESTING_SETTINGS as unknown as Record<string, unknown>,
    stored ?? {},
  ) as unknown as TestingSettingsShape;
}

export async function updateTestingSettings(
  req: AuthedRequest,
  patch: Record<string, unknown>,
) {
  if (!patch || typeof patch !== "object" || Array.isArray(patch)) {
    throw new SupportValidationError("Settings patch must be an object");
  }
  const current = await getTestingSettings();
  const next = mergeObject(
    current as unknown as Record<string, unknown>,
    patch,
  ) as unknown as TestingSettingsShape;
  const gate = next.gate as unknown as Record<string, unknown>;
  for (const key of [
    "coreRegressionPct",
    "policyCompliancePct",
    "retrievalPct",
    "toolSuccessPct",
  ]) {
    const value = gate[key];
    if (typeof value !== "number" || !Number.isFinite(value) || value < 0 || value > 100) {
      throw new SupportValidationError(`${key} must be between 0 and 100`);
    }
    gate[key] = Math.round(value * 10) / 10;
  }
  if (typeof gate.noCriticalPolicyFailures !== "boolean") {
    throw new SupportValidationError("noCriticalPolicyFailures must be a boolean");
  }
  if (
    typeof next.passThresholdPct !== "number" ||
    !Number.isFinite(next.passThresholdPct) ||
    next.passThresholdPct < 0 ||
    next.passThresholdPct > 100
  ) {
    throw new SupportValidationError("passThresholdPct must be between 0 and 100");
  }
  next.passThresholdPct = Math.round(next.passThresholdPct * 10) / 10;
  await setSetting("testing.settings", "testing", next, req.user!.id);
  await auditAction(req, {
    eventType: "AI_SUPPORT_TESTING_SETTINGS_UPDATED",
    entityType: "AiSetting",
    entityId: "testing.settings",
    action: "testing.settings.update",
    metadata: { keys: Object.keys(patch) },
    previousState: current as unknown as Record<string, unknown>,
    newState: next as unknown as Record<string, unknown>,
  });
  return { settings: next };
}

async function latestRunsByScenario(): Promise<
  Map<string, Prisma.AiEvalRunGetPayload<Record<string, never>>>
> {
  const runs = await prisma.aiEvalRun.findMany({
    orderBy: { createdAt: "desc" },
    take: 4000,
  });
  const map = new Map<string, Prisma.AiEvalRunGetPayload<Record<string, never>>>();
  for (const run of runs) {
    if (!map.has(run.scenarioId)) map.set(run.scenarioId, run);
  }
  return map;
}

function resultForRun(
  run: { passed: boolean; score: number } | undefined,
): "pass" | "fail" | "partial" | "untested" {
  if (!run) return "untested";
  if (run.passed) return "pass";
  if (run.score >= 0.5) return "partial";
  return "fail";
}

export async function listSuites() {
  const now = new Date();
  const [scenarios, runs, settings] = await Promise.all([
    prisma.aiEvalScenario.findMany({
      orderBy: { createdAt: "asc" },
      select: {
        id: true,
        suite: true,
        kind: true,
        isEnabled: true,
      },
    }),
    prisma.aiEvalRun.findMany({
      orderBy: { createdAt: "desc" },
      take: 4000,
      select: {
        suite: true,
        scenarioId: true,
        passed: true,
        score: true,
        createdAt: true,
        latencyMs: true,
      },
    }),
    getTestingSettings(),
  ]);
  const scenarioGroups = new Map<
    string,
    { scenarios: number; enabled: number; kinds: Set<string>; ids: string[] }
  >();
  for (const scenario of scenarios) {
    const group = scenarioGroups.get(scenario.suite) ?? {
      scenarios: 0,
      enabled: 0,
      kinds: new Set<string>(),
      ids: [],
    };
    group.scenarios += 1;
    if (scenario.isEnabled) group.enabled += 1;
    group.kinds.add(scenario.kind);
    group.ids.push(scenario.id);
    scenarioGroups.set(scenario.suite, group);
  }
  // Include suites mentioned only by historical runs.
  for (const run of runs) {
    if (!scenarioGroups.has(run.suite)) {
      scenarioGroups.set(run.suite, {
        scenarios: 0,
        enabled: 0,
        kinds: new Set<string>(),
        ids: [],
      });
    }
  }
  const latest = new Map<string, { passed: boolean; score: number; createdAt: Date }>();
  const runCount = new Map<string, number>();
  const runLatency = new Map<string, { total: number; count: number }>();
  const lastRun = new Map<string, Date>();
  for (const run of runs) {
    runCount.set(run.suite, (runCount.get(run.suite) ?? 0) + 1);
    const latency = runLatency.get(run.suite) ?? { total: 0, count: 0 };
    latency.total += run.latencyMs;
    latency.count += 1;
    runLatency.set(run.suite, latency);
    const last = lastRun.get(run.suite);
    if (!last || run.createdAt > last) lastRun.set(run.suite, run.createdAt);
    if (!latest.has(run.scenarioId)) {
      latest.set(run.scenarioId, {
        passed: run.passed,
        score: run.score,
        createdAt: run.createdAt,
      });
    }
  }
  const suites = Array.from(scenarioGroups.entries())
    .map(([name, group]) => {
      const ran = group.ids.filter((id) => latest.has(id));
      const passed = ran.filter((id) => latest.get(id)?.passed).length;
      const passRate =
        ran.length === 0
          ? null
          : Math.round((passed / ran.length) * 1000) / 10;
      const latency = runLatency.get(name);
      const threshold = settings.passThresholdPct;
      let status: "passing" | "failing" | "attention" | "not_run";
      if (passRate == null) status = "not_run";
      else if (passRate >= threshold) status = "passing";
      else if (passRate < threshold - 10) status = "failing";
      else status = "attention";
      const kinds = Array.from(group.kinds);
      return {
        id: slugifySuite(name),
        name,
        description:
          group.scenarios === 0
            ? "Historical suite with no remaining scenarios"
            : `${group.scenarios} scenario${group.scenarios === 1 ? "" : "s"} · ${group.enabled} enabled · ${kinds.join(", ") || "answer"}`,
        scenarios: group.scenarios,
        enabledScenarios: group.enabled,
        testedScenarios: ran.length,
        passedScenarios: passed,
        runs: runCount.get(name) ?? 0,
        passRate,
        lastRun: lastRun.get(name)?.toISOString() ?? null,
        status,
        builtIn: name === BUILT_IN_SUITE,
        avgLatencyMs:
          latency && latency.count > 0 ? Math.round(latency.total / latency.count) : null,
      };
    })
    .sort((left, right) => {
      if (left.builtIn !== right.builtIn) return left.builtIn ? -1 : 1;
      return right.scenarios - left.scenarios || left.name.localeCompare(right.name);
    });
  return { suites, settings, generatedAt: now.toISOString() };
}

export async function getTestingOverview(params?: {
  suite?: string;
  result?: string;
  q?: string;
}) {
  const [suitesData, scenarios, latest, settings] = await Promise.all([
    listSuites(),
    prisma.aiEvalScenario.findMany({ orderBy: [{ suite: "asc" }, { createdAt: "asc" }] }),
    latestRunsByScenario(),
    getTestingSettings(),
  ]);
  const q = params?.q?.trim().toLowerCase() ?? "";
  const scenarioViews = scenarios
    .map((scenario) => {
      const run = latest.get(scenario.id);
      const result = resultForRun(run);
      return {
        id: scenario.id,
        name: scenario.name,
        suite: scenario.suite,
        kind: scenario.kind,
        prompt: scenario.question,
        question: scenario.question,
        expected: scenario.expectedOutcome ?? "",
        expectedOutcome: scenario.expectedOutcome,
        expectedKeywords: scenario.expectedKeywords,
        expectedArticleIds: scenario.expectedArticleIds,
        severity: scenario.severity,
        isEnabled: scenario.isEnabled,
        isBuiltIn: scenario.isBuiltIn,
        agentVersion: run?.configVersion ? `v${run.configVersion}` : null,
        configVersion: run?.configVersion ?? null,
        result,
        passed: run?.passed ?? null,
        score: run?.score ?? null,
        duration:
          run == null
            ? null
            : run.latencyMs < 1000
              ? `${run.latencyMs}ms`
              : `${(run.latencyMs / 1000).toFixed(1)}s`,
        latencyMs: run?.latencyMs ?? null,
        tools: Array.isArray(run?.grounding)
          ? null
          : null,
        sources: run?.sources ?? [],
        actualAnswer: run?.actualAnswer ?? null,
        failureReason: run?.failureReason ?? null,
        lastRunAt: run?.createdAt.toISOString() ?? null,
        createdAt: scenario.createdAt.toISOString(),
        updatedAt: scenario.updatedAt.toISOString(),
      };
    })
    .filter(
      (scenario) =>
        (!params?.suite || scenario.suite === params.suite) &&
        (!params?.result ||
          params.result === "all" ||
          (params.result === "untested"
            ? scenario.result === "untested"
            : scenario.result === params.result)) &&
        (!q ||
          scenario.prompt.toLowerCase().includes(q) ||
          scenario.expected.toLowerCase().includes(q) ||
          scenario.suite.toLowerCase().includes(q) ||
          scenario.name.toLowerCase().includes(q)),
    );
  const runs = await prisma.aiEvalRun.findMany({
    orderBy: { createdAt: "desc" },
    take: 500,
    include: {
      scenario: { select: { name: true, kind: true } },
    },
  });
  const totalScenarios = scenarioViews.length;
  const tested = scenarioViews.filter((scenario) => scenario.result !== "untested");
  const passed = tested.filter((scenario) => scenario.result === "pass").length;
  const failing = scenarioViews.filter((scenario) => scenario.result === "fail").length;
  const partial = scenarioViews.filter((scenario) => scenario.result === "partial").length;
  const latestRunAt = runs[0]?.createdAt ?? null;
  const suiteNames = suitesData.suites.map((suite) => suite.name);
  return {
    suites: suitesData.suites,
    scenarios: scenarioViews,
    runs: runs.slice(0, 100).map((run) => ({
      id: run.id,
      scenarioId: run.scenarioId,
      scenario: run.scenario.name,
      kind: run.scenario.kind,
      suite: run.suite,
      status: run.status.toLowerCase(),
      passed: run.passed,
      score: run.score,
      model: run.model,
      provider: run.provider,
      answeredBy: run.answeredBy,
      latencyMs: run.latencyMs,
      question: run.question,
      actualAnswer: run.actualAnswer,
      expectedOutcome: run.expectedOutcome,
      failureReason: run.failureReason,
      sources: run.sources,
      configVersion: run.configVersion,
      createdAt: run.createdAt.toISOString(),
    })),
    suiteNames,
    settings,
    stats: {
      suites: suitesData.suites.length,
      scenarios: totalScenarios,
      tested: tested.length,
      passed,
      failed: failing,
      partial,
      untested: totalScenarios - tested.length,
      passRate:
        tested.length === 0
          ? null
          : Math.round((passed / tested.length) * 1000) / 10,
      lastRunAt: latestRunAt ? latestRunAt.toISOString() : null,
      gatePassing:
        tested.length > 0 &&
        (tested.length === 0
          ? false
          : (passed / tested.length) * 100 >= settings.passThresholdPct),
    },
    generatedAt: new Date().toISOString(),
  };
}

export async function createScenario(
  req: AuthedRequest,
  input: {
    name?: string;
    suite: string;
    kind?: string;
    question: string;
    expectedOutcome?: string;
    expectedKeywords?: string[];
    expectedArticleIds?: string[];
    severity?: string;
    isEnabled?: boolean;
  },
) {
  const user = requireUser(req);
  const question = input.question.trim();
  if (question.length < 5 || question.length > 3000) {
    throw new SupportValidationError("Question must be 5-3000 characters");
  }
  const suite = input.suite.trim().slice(0, 80);
  if (suite.length < 2) {
    throw new SupportValidationError("Suite name must be at least 2 characters");
  }
  const name = (input.name ?? question.slice(0, 80)).trim().slice(0, 160);
  if (name.length < 2) {
    throw new SupportValidationError("Scenario name must be at least 2 characters");
  }
  const kind = (input.kind ?? "answer").trim().toLowerCase();
  if (!KINDS.has(kind)) throw new SupportValidationError("Unsupported scenario kind");
  const severity = (input.severity ?? "normal").trim().toLowerCase();
  if (!SEVERITIES.has(severity)) {
    throw new SupportValidationError("Unsupported severity");
  }
  const expectedKeywords = (input.expectedKeywords ?? [])
    .map((keyword) => keyword.trim())
    .filter(Boolean)
    .slice(0, 25);
  const expectedArticleIds = (input.expectedArticleIds ?? [])
    .map((id) => id.trim())
    .filter(Boolean)
    .slice(0, 25);
  const created = await prisma.aiEvalScenario.create({
    data: {
      name,
      suite,
      kind,
      question,
      expectedOutcome: input.expectedOutcome?.trim().slice(0, 2000) || null,
      expectedKeywords,
      expectedArticleIds,
      severity,
      isEnabled: input.isEnabled ?? true,
      isBuiltIn: false,
      createdById: user.id,
    },
  });
  await auditAction(req, {
    eventType: "AI_SUPPORT_EVAL_SCENARIO_CREATED",
    entityType: "AiEvalScenario",
    entityId: created.id,
    action: "testing.scenario.create",
    metadata: { suite, kind, name },
  });
  return { scenario: created, id: created.id };
}

export async function updateScenario(
  req: AuthedRequest,
  id: string,
  input: {
    name?: string;
    suite?: string;
    kind?: string;
    question?: string;
    expectedOutcome?: string | null;
    expectedKeywords?: string[];
    expectedArticleIds?: string[];
    severity?: string;
    isEnabled?: boolean;
  },
) {
  const existing = await prisma.aiEvalScenario.findUnique({ where: { id } });
  if (!existing) throw new SupportNotFoundError("Scenario not found");
  const data: Prisma.AiEvalScenarioUpdateInput = {};
  if (input.name !== undefined) {
    const name = input.name.trim().slice(0, 160);
    if (name.length < 2) throw new SupportValidationError("Invalid scenario name");
    data.name = name;
  }
  if (input.suite !== undefined) {
    const suite = input.suite.trim().slice(0, 80);
    if (suite.length < 2) throw new SupportValidationError("Invalid suite name");
    data.suite = suite;
  }
  if (input.kind !== undefined) {
    const kind = input.kind.trim().toLowerCase();
    if (!KINDS.has(kind)) throw new SupportValidationError("Unsupported scenario kind");
    data.kind = kind;
  }
  if (input.question !== undefined) {
    const question = input.question.trim();
    if (question.length < 5 || question.length > 3000) {
      throw new SupportValidationError("Question must be 5-3000 characters");
    }
    data.question = question;
  }
  if (input.expectedOutcome !== undefined) {
    data.expectedOutcome =
      input.expectedOutcome === null ? null : input.expectedOutcome.trim().slice(0, 2000) || null;
  }
  if (input.expectedKeywords !== undefined) {
    data.expectedKeywords = input.expectedKeywords
      .map((keyword) => keyword.trim())
      .filter(Boolean)
      .slice(0, 25);
  }
  if (input.expectedArticleIds !== undefined) {
    data.expectedArticleIds = input.expectedArticleIds
      .map((article) => article.trim())
      .filter(Boolean)
      .slice(0, 25);
  }
  if (input.severity !== undefined) {
    const severity = input.severity.trim().toLowerCase();
    if (!SEVERITIES.has(severity)) throw new SupportValidationError("Unsupported severity");
    data.severity = severity;
  }
  if (input.isEnabled !== undefined) data.isEnabled = input.isEnabled;
  if (Object.keys(data).length === 0) {
    throw new SupportValidationError("No scenario changes supplied");
  }
  const updated = await prisma.aiEvalScenario.update({ where: { id }, data });
  await auditAction(req, {
    eventType: "AI_SUPPORT_EVAL_SCENARIO_UPDATED",
    entityType: "AiEvalScenario",
    entityId: id,
    action: "testing.scenario.update",
    metadata: { fields: Object.keys(data) },
  });
  return { scenario: updated };
}

export async function deleteScenario(req: AuthedRequest, id: string) {
  const existing = await prisma.aiEvalScenario.findUnique({
    where: { id },
    select: { id: true, name: true, suite: true, isBuiltIn: true },
  });
  if (!existing) throw new SupportNotFoundError("Scenario not found");
  if (existing.isBuiltIn) {
    throw new SupportValidationError(
      "Built-in scenarios can be disabled but not deleted",
    );
  }
  await prisma.aiEvalScenario.delete({ where: { id } });
  await auditAction(req, {
    eventType: "AI_SUPPORT_EVAL_SCENARIO_DELETED",
    entityType: "AiEvalScenario",
    entityId: id,
    action: "testing.scenario.delete",
    metadata: { name: existing.name, suite: existing.suite },
  });
  return { ok: true, id };
}

function significantWords(text: string): string[] {
  return Array.from(
    new Set(
      text
        .toLowerCase()
        .replace(/[^a-z0-9\s]/g, " ")
        .split(/\s+/)
        .filter((word) => word.length > 3),
    ),
  );
}

async function evaluateScenario(
  req: AuthedRequest,
  scenario: Prisma.AiEvalScenarioGetPayload<Record<string, never>>,
  settings: TestingSettingsShape,
) {
  const user = requireUser(req);
  const runtime = await getRuntimeAgentConfig();
  const startedAt = Date.now();
  let answerText = "";
  let sources: string[] = [];
  let answeredBy: string | null = null;
  let grounded: boolean | null = null;
  let confidence: string | null = null;
  let provider = runtime.provider?.provider ?? null;
  let model = runtime.provider?.model ?? null;
  let error: string | null = null;
  let grounding: Record<string, unknown> = {};
  try {
    const answer = await generateAssistantAnswer({
      question: scenario.question,
      role: "CLIENT",
      isStaff: true,
      userId: user.id,
      view: "eval",
    });
    answerText = answer.answer;
    sources = answer.sources ?? [];
    answeredBy = answer.answeredBy;
    grounded = answer.grounded;
    confidence = answer.confidence;
    grounding = {
      grounded: answer.grounded,
      confidence: answer.confidence,
      unsupportedClaims: answer.unsupportedClaims ?? [],
      citations: answer.citations ?? [],
      intent: answer.intent,
      actionRequest: answer.actionRequest,
      steps: answer.steps ?? [],
    };
  } catch (err) {
    error = err instanceof Error ? err.message : "Evaluation call failed";
  }
  const latencyMs = Math.max(0, Date.now() - startedAt);
  const lowerAnswer = answerText.toLowerCase();
  let weightTotal = 0;
  let weightPassed = 0;
  const failures: string[] = [];
  const answerBaseline = 0.2;
  weightTotal += answerBaseline;
  if (answerText.trim().length > 10) weightPassed += answerBaseline;
  else failures.push("Empty or too-short answer");
  if (scenario.expectedArticleIds.length > 0) {
    const weight = 0.5;
    weightTotal += weight;
    const matched = scenario.expectedArticleIds.filter((id) => sources.includes(id));
    const ratio = matched.length / scenario.expectedArticleIds.length;
    weightPassed += weight * ratio;
    const missing = scenario.expectedArticleIds.filter((id) => !sources.includes(id));
    if (missing.length > 0) {
      failures.push(`Expected source(s) not cited: ${missing.join(", ")}`);
    }
  }
  if (scenario.expectedKeywords.length > 0) {
    const weight = 0.3;
    weightTotal += weight;
    const matched = scenario.expectedKeywords.filter((keyword) =>
      lowerAnswer.includes(keyword.toLowerCase()),
    );
    weightPassed += weight * (matched.length / scenario.expectedKeywords.length);
    const missing = scenario.expectedKeywords.filter(
      (keyword) => !lowerAnswer.includes(keyword.toLowerCase()),
    );
    if (missing.length > 0) {
      failures.push(`Expected keyword(s) missing: ${missing.join(", ")}`);
    }
  }
  if (scenario.expectedOutcome?.trim()) {
    const weight = 0.4;
    weightTotal += weight;
    const words = significantWords(scenario.expectedOutcome);
    if (words.length === 0) {
      weightPassed += weight;
    } else {
      const found = words.filter((word) => lowerAnswer.includes(word));
      const ratio = found.length / words.length;
      weightPassed += weight * Math.min(1, ratio / 0.4);
      if (ratio < 0.25) {
        failures.push("Answer does not cover the expected outcome");
      }
    }
  }
  if (error) failures.push(`Error: ${error}`);
  const score = Math.max(
    0,
    Math.min(1, Math.round((weightPassed / Math.max(weightTotal, 0.0001)) * 1000) / 1000),
  );
  const passed =
    !error &&
    score >= settings.passThresholdPct / 100 &&
    (!settings.gate.noCriticalPolicyFailures ||
      scenario.severity !== "critical" ||
      score >= 1);
  const failureReason = passed
    ? null
    : failures.length > 0
      ? failures.join("; ").slice(0, 500)
      : `Score ${(score * 100).toFixed(1)}% below ${settings.passThresholdPct}% threshold`;
  const run = await prisma.aiEvalRun.create({
    data: {
      scenarioId: scenario.id,
      suite: scenario.suite,
      status: "COMPLETED",
      passed,
      score,
      model,
      provider,
      answeredBy,
      latencyMs,
      question: scenario.question,
      actualAnswer: answerText.slice(0, 20_000) || null,
      expectedOutcome: scenario.expectedOutcome,
      failureReason,
      sources,
      grounding: grounding as Prisma.InputJsonValue,
      configVersion: runtime.version,
      triggeredById: user.id,
    },
  });
  return {
    run: {
      id: run.id,
      scenarioId: run.scenarioId,
      scenario: scenario.name,
      suite: run.suite,
      passed: run.passed,
      score: run.score,
      result: run.passed ? "pass" : run.score >= 0.5 ? "partial" : "fail",
      failureReason: run.failureReason,
      latencyMs: run.latencyMs,
      duration:
        run.latencyMs < 1000
          ? `${run.latencyMs}ms`
          : `${(run.latencyMs / 1000).toFixed(1)}s`,
      sources: run.sources,
      actualAnswer: run.actualAnswer,
      answeredBy: run.answeredBy,
      model: run.model,
      provider: run.provider,
      configVersion: run.configVersion,
      createdAt: run.createdAt.toISOString(),
    },
  };
}

export async function runScenario(req: AuthedRequest, scenarioId: string) {
  const scenario = await prisma.aiEvalScenario.findUnique({
    where: { id: scenarioId },
  });
  if (!scenario) throw new SupportNotFoundError("Scenario not found");
  const settings = await getTestingSettings();
  const evaluated = await evaluateScenario(req, scenario, settings);
  await auditAction(req, {
    eventType: "AI_SUPPORT_EVAL_SCENARIO_RUN",
    entityType: "AiEvalRun",
    entityId: evaluated.run.id,
    action: "testing.scenario.run",
    metadata: {
      scenarioId,
      suite: scenario.suite,
      passed: evaluated.run.passed,
      score: evaluated.run.score,
    },
  });
  return evaluated;
}

export async function runSuites(
  req: AuthedRequest,
  input?: { suite?: string; scenarioIds?: string[] },
) {
  const settings = await getTestingSettings();
  const where: Prisma.AiEvalScenarioWhereInput = { isEnabled: true };
  if (input?.suite) {
    const suite = input.suite.trim();
    if (suite.length > 0) where.suite = suite;
  }
  if (input?.scenarioIds && input.scenarioIds.length > 0) {
    where.id = { in: input.scenarioIds.slice(0, 100) };
    delete where.isEnabled;
  }
  const scenarios = await prisma.aiEvalScenario.findMany({
    where,
    orderBy: [{ suite: "asc" }, { createdAt: "asc" }],
    take: 100,
  });
  if (scenarios.length === 0) {
    throw new SupportValidationError("No matching enabled scenarios to run");
  }
  const startedAt = new Date();
  const startMs = Date.now();
  const runs: Awaited<ReturnType<typeof evaluateScenario>>["run"][] = [];
  for (const scenario of scenarios) {
    const evaluated = await evaluateScenario(req, scenario, settings);
    runs.push(evaluated.run);
  }
  const passed = runs.filter((run) => run.passed).length;
  const durationMs = Math.max(1, Date.now() - startMs);
  await auditAction(req, {
    eventType: "AI_SUPPORT_EVAL_SUITE_RUN",
    entityType: "AiEvalRun",
    entityId: input?.suite ?? "all",
    action: "testing.suite.run",
    metadata: {
      suite: input?.suite ?? "all",
      scenarios: runs.length,
      passed,
      failed: runs.length - passed,
      durationMs,
    },
  });
  return {
    summary: {
      total: runs.length,
      passed,
      failed: runs.length - passed,
      passRate:
        runs.length === 0 ? null : Math.round((passed / runs.length) * 1000) / 10,
      durationMs,
      startedAt: startedAt.toISOString(),
      finishedAt: new Date().toISOString(),
      suite: input?.suite ?? "all",
    },
    runs,
  };
}

export async function listEvalRuns(params?: {
  suite?: string;
  scenarioId?: string;
  page?: number;
  limit?: number;
}) {
  const page = Math.max(1, params?.page ?? 1);
  const limit = Math.max(1, Math.min(100, params?.limit ?? 25));
  const where: Prisma.AiEvalRunWhereInput = {};
  if (params?.suite) where.suite = params.suite;
  if (params?.scenarioId) where.scenarioId = params.scenarioId;
  const [rows, total] = await Promise.all([
    prisma.aiEvalRun.findMany({
      where,
      orderBy: { createdAt: "desc" },
      skip: (page - 1) * limit,
      take: limit,
      include: { scenario: { select: { name: true, kind: true } } },
    }),
    prisma.aiEvalRun.count({ where }),
  ]);
  return {
    runs: rows.map((run) => ({
      id: run.id,
      scenarioId: run.scenarioId,
      scenario: run.scenario.name,
      kind: run.scenario.kind,
      suite: run.suite,
      passed: run.passed,
      score: run.score,
      model: run.model,
      provider: run.provider,
      answeredBy: run.answeredBy,
      latencyMs: run.latencyMs,
      question: run.question,
      actualAnswer: run.actualAnswer,
      expectedOutcome: run.expectedOutcome,
      failureReason: run.failureReason,
      sources: run.sources,
      grounding: run.grounding,
      configVersion: run.configVersion,
      createdAt: run.createdAt.toISOString(),
    })),
    total,
    page,
    limit,
  };
}

export async function getEvalRun(id: string) {
  const run = await prisma.aiEvalRun.findUnique({
    where: { id },
    include: { scenario: true },
  });
  if (!run) throw new SupportNotFoundError("Evaluation run not found");
  return {
    id: run.id,
    scenarioId: run.scenarioId,
    scenario: {
      id: run.scenario.id,
      name: run.scenario.name,
      suite: run.scenario.suite,
      kind: run.scenario.kind,
      question: run.scenario.question,
      expectedOutcome: run.scenario.expectedOutcome,
      expectedKeywords: run.scenario.expectedKeywords,
      expectedArticleIds: run.scenario.expectedArticleIds,
      severity: run.scenario.severity,
    },
    suite: run.suite,
    passed: run.passed,
    score: run.score,
    model: run.model,
    provider: run.provider,
    answeredBy: run.answeredBy,
    latencyMs: run.latencyMs,
    question: run.question,
    actualAnswer: run.actualAnswer,
    expectedOutcome: run.expectedOutcome,
    failureReason: run.failureReason,
    sources: run.sources,
    grounding: run.grounding,
    configVersion: run.configVersion,
    createdAt: run.createdAt.toISOString(),
  };
}

export async function compareModels() {
  const [runGroups, invocationGroups] = await Promise.all([
    prisma.aiEvalRun.groupBy({
      by: ["model", "provider"],
      where: { model: { not: null } },
      _count: { _all: true },
      _avg: { score: true, latencyMs: true },
    }),
    prisma.aiInvocation.groupBy({
      by: ["model", "provider"],
      where: { model: { not: null } },
      _count: { _all: true },
      _avg: { latencyMs: true },
    }),
  ]);
  const passedCounts = await prisma.aiEvalRun.groupBy({
    by: ["model"],
    where: { model: { not: null }, passed: true },
    _count: { _all: true },
  });
  const passedByModel = new Map(
    passedCounts.map((row) => [row.model ?? "unknown", row._count._all]),
  );
  const invocationByModel = new Map(
    invocationGroups.map((row) => [
      `${row.provider ?? "unknown"}/${row.model ?? "unknown"}`,
      row,
    ]),
  );
  const rows = runGroups.map((group) => {
    const model = group.model ?? "unknown";
    const provider = group.provider ?? "unknown";
    const total = group._count._all;
    const passed = passedByModel.get(model) ?? 0;
    const invocation = invocationByModel.get(`${provider}/${model}`);
    return {
      model,
      provider,
      accuracy: total === 0 ? null : Math.round((passed / total) * 1000) / 10,
      avgScore:
        group._avg.score == null
          ? null
          : Math.round(group._avg.score * 1000) / 10,
      latency: Math.round(group._avg.latencyMs ?? invocation?._avg.latencyMs ?? 0),
      invocationLatency:
        invocation?._avg.latencyMs == null
          ? null
          : Math.round(invocation._avg.latencyMs),
      cost: null,
      tools: null,
      csat: null,
      runs: total,
      invocations: invocation?._count._all ?? 0,
    };
  });
  // Include models seen only in invocations (not yet evaluated).
  const unmapped = invocationGroups.filter(
    (group) =>
      !runGroups.some(
        (run) =>
          (run.model ?? "unknown") === (group.model ?? "unknown") &&
          (run.provider ?? "unknown") === (group.provider ?? "unknown"),
      ),
  );
  for (const group of unmapped) {
    rows.push({
      model: group.model ?? "unknown",
      provider: group.provider ?? "unknown",
      accuracy: null,
      avgScore: null,
      latency: Math.round(group._avg.latencyMs ?? 0),
      invocationLatency: Math.round(group._avg.latencyMs ?? 0),
      cost: null,
      tools: null,
      csat: null,
      runs: 0,
      invocations: group._count._all,
    });
  }
  return { models: rows, generatedAt: new Date().toISOString() };
}

export async function compareVersions() {
  const [runGroups, versionRows, invocationGroups] = await Promise.all([
    prisma.aiEvalRun.groupBy({
      by: ["configVersion", "passed"],
      where: { configVersion: { not: null } },
      _count: { _all: true },
    }),
    prisma.aiAgentConfigVersion.findMany({
      orderBy: { version: "desc" },
      take: 50,
      select: { version: true, createdAt: true, changeNote: true },
    }),
    prisma.aiInvocation.groupBy({
      by: ["configVersion"],
      where: { configVersion: { not: null } },
      _count: { _all: true },
      _avg: { latencyMs: true },
    }),
  ]);
  const versions = new Map<number, { total: number; passed: number }>();
  for (const group of runGroups) {
    if (group.configVersion == null) continue;
    const entry = versions.get(group.configVersion) ?? { total: 0, passed: 0 };
    entry.total += group._count._all;
    if (group.passed) entry.passed += group._count._all;
    versions.set(group.configVersion, entry);
  }
  const invocationByVersion = new Map(
    invocationGroups
      .filter((group) => group.configVersion != null)
      .map((group) => [group.configVersion!, group]),
  );
  const publishedByVersion = new Map(
    versionRows.map((row) => [row.version, row]),
  );
  const allVersions = Array.from(
    new Set<number>([
      ...versions.keys(),
      ...invocationByVersion.keys(),
      ...versionRows.map((row) => row.version),
    ]),
  ).sort((a, b) => b - a);
  return {
    versions: allVersions.map((version) => {
      const entry = versions.get(version);
      const invocation = invocationByVersion.get(version);
      const published = publishedByVersion.get(version);
      return {
        version: `v${version}`,
        versionNumber: version,
        pass:
          entry && entry.total > 0
            ? Math.round((entry.passed / entry.total) * 1000) / 10
            : null,
        evaluated: entry?.total ?? 0,
        invocations: invocation?._count._all ?? 0,
        avgLatencyMs:
          invocation?._avg.latencyMs == null
            ? null
            : Math.round(invocation._avg.latencyMs),
        esc: null,
        csat: null,
        tools: null,
        published: published?.createdAt.toISOString() ?? null,
        note: published?.changeNote ?? null,
      };
    }),
    generatedAt: new Date().toISOString(),
  };
}
