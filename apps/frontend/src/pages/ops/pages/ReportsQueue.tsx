/* ────────────────────────────────────────────────────────────────────────
   ReportsQueue.tsx — profile abuse & trust review queue (queue + case).
   GET /staff/reports?reportId=… · PATCH /staff/reports/:id
   Renders the four queue KPIs, server-side filters, the queue table and the
   case workspace with evidence viewer, history, and decision bar.
   Hotkeys in a case: ↑↓ navigate · W/H hide · B ban · D dismiss · R focus note.
   ──────────────────────────────────────────────────────────────────────── */

import { useCallback, useEffect, useState } from "react";
import {
  Ban,
  Check,
  Clock3,
  ExternalLink,
  Eye,
  EyeOff,
  RefreshCw,
  Repeat2,
  ShieldCheck,
  TriangleAlert,
  Wallet,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { dt, fmt, opsApi, opsListApi } from "../opsApi";
import { useListPage } from "../opsList";
import type {
  ProfileReport,
  ProfileReportQueueStats,
  ReportResolution,
} from "../opsTypes";
import {
  Button,
  Empty,
  ErrorBox,
  FilterSelect,
  LoadingBox,
  OpsActionModal,
  OpsTable,
  Pager,
  isTyping,
  useHotkeys,
  useToast,
} from "../components/ui";
import { useOpsUi } from "../opsUiContext";

const REPORT_REASONS = [
  "FAKE_IDENTITY",
  "OFF_PLATFORM_CONTACT",
  "OFFENSIVE_CONTENT",
  "MISLEADING_SKILLS",
  "SPAM",
  "OTHER",
] as const;

const REASON_LABEL: Record<string, string> = {
  FAKE_IDENTITY: "Fake identity",
  OFF_PLATFORM_CONTACT: "Off-platform contact",
  OFFENSIVE_CONTENT: "Offensive content",
  MISLEADING_SKILLS: "Misleading skills",
  SPAM: "Spam",
  OTHER: "Other",
};

const REPORT_STATUS_OPTIONS = [
  "OPEN",
  "UNDER_REVIEW",
  "RESOLVED_NO_ACTION",
  "RESOLVED_PROFILE_HIDDEN",
  "RESOLVED_PROFILE_BANNED",
] as const;

const REPORT_STATUS_LABEL: Record<string, string> = {
  OPEN: "Open",
  UNDER_REVIEW: "Under review",
  RESOLVED_NO_ACTION: "Dismissed",
  RESOLVED_PROFILE_HIDDEN: "Profile hidden",
  RESOLVED_PROFILE_BANNED: "Banned & suspended",
};

const SEVERITY_LABEL: Record<string, string> = {
  CRITICAL: "Critical",
  HIGH: "High",
  MEDIUM: "Medium",
  LOW: "Low",
};

const ROLE_LABEL: Record<string, string> = {
  CLIENT: "Client",
  FREELANCER: "Freelancer",
  BOTH: "Client & freelancer",
};

const KYC_STATUS_LABEL: Record<string, string> = {
  VERIFIED: "Verified",
  UNDER_REVIEW: "Under review",
  PENDING: "Pending",
  REJECTED: "Rejected",
};

const ENFORCEMENT_TEMPLATES = [
  "Profile hidden from public search & featured carousel until bio/portfolio is remediated.",
  "Permanent account ban & profile takedown for severe fraud / escrow circumvention.",
  "Report dismissed: no policy violation substantiated after transcript and evidence review.",
];

const DEFAULT_NOTES_BY_ACTION: Record<ReportResolution, string> = {
  RESOLVED_NO_ACTION: ENFORCEMENT_TEMPLATES[2],
  RESOLVED_PROFILE_HIDDEN: ENFORCEMENT_TEMPLATES[0],
  RESOLVED_PROFILE_BANNED: ENFORCEMENT_TEMPLATES[1],
};

type ReportKpiTone = "warn" | "danger" | "violet" | "info";

interface ReportDelta {
  cls: string;
  label: string;
  title: string;
}

const reasonLabel = (reason: string) =>
  REASON_LABEL[reason] ?? humanize(reason);

const severityLabel = (severity: string) =>
  SEVERITY_LABEL[severity] ?? humanize(severity);

const roleLabel = (role: string) => ROLE_LABEL[role] ?? humanize(role);

const reportStatusLabel = (status: ProfileReport["status"]) =>
  REPORT_STATUS_LABEL[status] ?? humanize(status);

const reportStatusClass = (status: ProfileReport["status"]) =>
  status === "OPEN"
    ? "report-status-open"
    : status === "RESOLVED_PROFILE_HIDDEN"
      ? "report-status-hidden"
      : status === "RESOLVED_PROFILE_BANNED"
        ? "report-status-banned"
        : "report-status-dismissed";

function humanize(value: string): string {
  const words = value.replace(/_/g, " ").toLowerCase().trim();
  return words ? words.charAt(0).toUpperCase() + words.slice(1) : value;
}

function kycSummary(report: ProfileReport): string {
  const tier = report.reportedKycTier.replace(/^TIER_/, "Tier ");
  const status = KYC_STATUS_LABEL[report.reportedKycStatus] ?? humanize(report.reportedKycStatus);
  return `${tier} · ${status}`;
}

function deltaPresentation(
  change: number,
  increaseIsGood = false,
  money = false,
): ReportDelta {
  const magnitude = money
    ? fmt(Math.abs(change))
    : Math.abs(change).toLocaleString();
  const cls =
    change === 0
      ? "report-delta-neutral"
      : (change > 0) === increaseIsGood
        ? "report-delta-good"
        : "report-delta-bad";
  const label =
    change === 0 ? "0" : `${change > 0 ? "+" : "−"}${magnitude}`;
  const title =
    change === 0
      ? "No change from the previous 7 days"
      : `${magnitude} ${change > 0 ? "more" : "fewer"} than the previous 7 days`;
  return { cls, label, title };
}

function ReportKpiCard({
  label,
  tone,
  icon: Icon,
  value,
  delta,
  active,
  title,
  onClick,
}: {
  label: string;
  tone: ReportKpiTone;
  icon: LucideIcon;
  value: string | null;
  delta: ReportDelta | null;
  active: boolean;
  title: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      className={`report-kpi${active ? " is-active" : ""}`}
      onClick={onClick}
      aria-pressed={active}
      title={title}
    >
      <span className={`report-kpi-band report-kpi-band-${tone}`}>
        <Icon size={16} aria-hidden="true" />
        <span>{label}</span>
      </span>
      <span className="report-kpi-value">{value ?? "—"}</span>
      <span className="report-kpi-foot">
        <span>Since last week</span>
        {delta ? (
          <span className={`report-delta ${delta.cls}`} title={delta.title}>
            {delta.label}
          </span>
        ) : (
          <span className="report-delta report-delta-neutral" aria-hidden="true">
            —
          </span>
        )}
      </span>
    </button>
  );
}

export default function ReportsQueue({ focusId }: { focusId?: string }) {
  const ui = useOpsUi();
  const toast = useToast();

  const [status, setStatus] = useState("OPEN");
  const [reasonFilter, setReasonFilter] = useState("");
  const [severityFilter, setSeverityFilter] = useState("");
  const [repeatPreset, setRepeatPreset] = useState(false);
  const [escrowPreset, setEscrowPreset] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(focusId ?? null);
  const [focusedReport, setFocusedReport] = useState<ProfileReport | null>(null);
  const [focusLoading, setFocusLoading] = useState(false);
  const [focusError, setFocusError] = useState<string | null>(null);
  const [caseNonce, setCaseNonce] = useState(0);
  const [stats, setStats] = useState<ProfileReportQueueStats | null>(null);
  const [templateNote, setTemplateNote] = useState("");
  const [customNote, setCustomNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [busyFeatured, setBusyFeatured] = useState(false);
  const [confirmAction, setConfirmAction] = useState<ReportResolution | null>(null);

  const list = useListPage<ProfileReport>(
    (p) =>
      opsListApi.profileReports({
        ...p,
        status: status || "ALL",
        reason: reasonFilter || undefined,
        severity: severityFilter || undefined,
        repeat: repeatPreset || undefined,
        escrow: escrowPreset || undefined,
      }),
    25,
    [status, reasonFilter, severityFilter, repeatPreset, escrowPreset],
  );
  const { rows, total, page, pages, loading, error, search, setSearch, setPage, reload } =
    list;

  /* Keep the last server-computed KPI block through a refetch so the four
     cards do not flash to dashes while a filter change is in flight. */
  useEffect(() => {
    const next =
      (list.extra as { stats?: ProfileReportQueueStats | null } | null)?.stats ??
      null;
    if (next) setStats(next);
  }, [list.extra]);

  useEffect(() => {
    if (!focusId) return;
    setSelectedId(focusId);
    setFocusedReport(null);
    setFocusError(null);
    setTemplateNote("");
    setCustomNote("");
  }, [focusId]);

  /* A report opened by deep link (or filtered out of the current page) is
     fetched by id so the case workspace always has real report data. */
  useEffect(() => {
    if (!selectedId) {
      setFocusedReport(null);
      setFocusError(null);
      setFocusLoading(false);
      return;
    }
    if (rows.some((row) => row.id === selectedId)) {
      setFocusError(null);
      return;
    }
    let alive = true;
    setFocusLoading(true);
    opsApi.profileReport(selectedId)
      .then((report) => {
        if (!alive) return;
        if (report) {
          setFocusedReport(report);
          setFocusError(null);
        } else {
          setFocusedReport(null);
          setFocusError("This profile report could not be found.");
        }
      })
      .catch((e) => {
        if (alive) {
          setFocusError(
            e instanceof Error ? e.message : "Could not load this profile report",
          );
        }
      })
      .finally(() => {
        if (alive) setFocusLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [selectedId, rows, caseNonce]);

  const selectedFromRows = selectedId
    ? rows.find((row) => row.id === selectedId) ?? null
    : null;
  const sel =
    selectedFromRows ??
    (selectedId && focusedReport?.id === selectedId ? focusedReport : null);

  const openCase = useCallback((id: string) => {
    setSelectedId(id);
    setFocusedReport(null);
    setFocusError(null);
    setTemplateNote("");
    setCustomNote("");
    window.scrollTo({ top: 0 });
  }, []);

  const closeCase = useCallback(() => {
    setSelectedId(null);
    setFocusedReport(null);
    setFocusError(null);
    setTemplateNote("");
    setCustomNote("");
  }, []);

  const refreshFeatured = async () => {
    setBusyFeatured(true);
    try {
      await opsApi.refreshFeaturedCarousel();
      toast("Featured talent carousel recomputed and refreshed.");
    } catch (e) {
      toast(e instanceof Error ? e.message : "Carousel refresh failed");
    } finally {
      setBusyFeatured(false);
    }
  };

  const applyApproach = useCallback(
    async (action: ReportResolution, noteOverride?: string) => {
      if (!sel || busy) return;
      const finalNote =
        (noteOverride ?? "").trim() ||
        (templateNote === "custom"
          ? customNote.trim()
          : templateNote.trim() || DEFAULT_NOTES_BY_ACTION[action]);

      if (!finalNote || finalNote.length < 5) {
        toast(
          "Please select an enforcement template or enter at least 5 characters of staff notes.",
        );
        return;
      }

      setBusy(true);
      try {
        const result = await opsApi.resolveProfileReport(sel.id, action, finalNote);

        const actionSummary: Record<ReportResolution, string> = {
          RESOLVED_NO_ACTION: `Report dismissed for ${sel.reported}.`,
          RESOLVED_PROFILE_HIDDEN: `${sel.reported}'s profile hidden from public marketplace.`,
          RESOLVED_PROFILE_BANNED: result.accountSuspended
            ? `${sel.reported} permanently banned and account suspended.`
            : `${sel.reported} report marked banned.`,
        };

        toast(actionSummary[action]);
        setConfirmAction(null);
        setTemplateNote("");
        setCustomNote("");
        setFocusedReport(null);
        reload();
        setCaseNonce((n) => n + 1);
        ui.refreshBadges();
      } catch (e) {
        toast(e instanceof Error ? e.message : "Enforcement action failed");
      } finally {
        setBusy(false);
      }
    },
    [sel, busy, templateNote, customNote, reload, toast, ui],
  );

  useHotkeys(
    useCallback(
      (e: KeyboardEvent) => {
        if (
          ui.viewerOpen ||
          ui.paletteOpen ||
          confirmAction ||
          isTyping() ||
          !selectedId ||
          !sel ||
          !rows.length
        ) {
          return;
        }
        if (e.ctrlKey || e.metaKey || e.altKey) return;
        const key = e.key.toLowerCase();
        const idx = rows.findIndex((r) => r.id === selectedId);
        if (e.key === "ArrowDown" && idx < rows.length - 1) {
          e.preventDefault();
          const next = rows[idx < 0 ? 0 : idx + 1];
          if (next) {
            setSelectedId(next.id);
            setFocusedReport(null);
            setFocusError(null);
            setTemplateNote("");
            setCustomNote("");
          }
        }
        if (e.key === "ArrowUp" && idx > 0) {
          e.preventDefault();
          const next = rows[idx - 1];
          if (next) {
            setSelectedId(next.id);
            setFocusedReport(null);
            setFocusError(null);
            setTemplateNote("");
            setCustomNote("");
          }
        }
        if (key === "w" || key === "h") {
          e.preventDefault();
          setConfirmAction("RESOLVED_PROFILE_HIDDEN");
        }
        if (key === "b") {
          e.preventDefault();
          setConfirmAction("RESOLVED_PROFILE_BANNED");
        }
        if (key === "d") {
          e.preventDefault();
          setConfirmAction("RESOLVED_NO_ACTION");
        }
        if (key === "r") {
          e.preventDefault();
          document.getElementById("report-enforcement-note")?.focus();
        }
      },
      [
        rows,
        selectedId,
        sel,
        confirmAction,
        ui.viewerOpen,
        ui.paletteOpen,
      ],
    ),
  );

  if (!selectedId) {
    if (loading && rows.length === 0) return <LoadingBox />;
    if (error && rows.length === 0) return <ErrorBox error={error} reload={reload} />;
  }

  const awaitingActive =
    status === "OPEN" &&
    !reasonFilter &&
    !severityFilter &&
    !repeatPreset &&
    !escrowPreset;
  const criticalActive = status === "OPEN" && severityFilter === "CRITICAL,HIGH";
  const repeatActive = status === "OPEN" && repeatPreset;
  const escrowActive = status === "OPEN" && escrowPreset;

  const applyPreset = (
    preset: "awaiting" | "critical" | "repeat" | "escrow",
    active: boolean,
  ) => {
    if (active) {
      setStatus("OPEN");
      setReasonFilter("");
      setSeverityFilter("");
      setRepeatPreset(false);
      setEscrowPreset(false);
      return;
    }
    setStatus("OPEN");
    setReasonFilter("");
    setSeverityFilter(preset === "critical" ? "CRITICAL,HIGH" : "");
    setRepeatPreset(preset === "repeat");
    setEscrowPreset(preset === "escrow");
  };

  const resetFilters = () => {
    setStatus("OPEN");
    setReasonFilter("");
    setSeverityFilter("");
    setRepeatPreset(false);
    setEscrowPreset(false);
  };

  const kpiCards: Array<{
    key: keyof Omit<ProfileReportQueueStats, "computedAt">;
    label: string;
    tone: ReportKpiTone;
    icon: LucideIcon;
    active: boolean;
    title: string;
    onClick: () => void;
  }> = [
    {
      key: "awaitingModeration",
      label: "Awaiting moderation",
      tone: "warn",
      icon: Clock3,
      active: awaitingActive,
      title: "Show open reports awaiting moderation",
      onClick: () => applyPreset("awaiting", awaitingActive),
    },
    {
      key: "criticalHigh",
      label: "Critical / High",
      tone: "danger",
      icon: TriangleAlert,
      active: criticalActive,
      title: "Show open critical and high severity reports",
      onClick: () => applyPreset("critical", criticalActive),
    },
    {
      key: "repeatOffenders",
      label: "Repeat offenders",
      tone: "violet",
      icon: Repeat2,
      active: repeatActive,
      title: "Show open reports about repeat offenders",
      onClick: () => applyPreset("repeat", repeatActive),
    },
    {
      key: "escrowAtRisk",
      label: "Escrow at risk",
      tone: "info",
      icon: Wallet,
      active: escrowActive,
      title: "Show open reports with active escrow exposure",
      onClick: () => applyPreset("escrow", escrowActive),
    },
  ];

  const openEvidence = (i: number) => {
    if (!sel) return;
    ui.openViewer(
      sel.evidence.map((d) => ({
        ...d,
        name: `${sel.reported} (${sel.reportedUcid})`,
        doc: `${reasonLabel(sel.reason)} · ${sel.sourceContext}`,
        tin: `Reporter: ${sel.reporter} (${sel.reporterUcid})`,
      })),
      i,
    );
  };

  const canRefreshFeatured = Boolean(
    ui.account && ui.hasPermission("featured.manage"),
  );

  return (
    <div className="fade report-page">
      {selectedId ? (
        sel ? (
          <div className="report-case-page">
            <header className="report-case-head">
              <nav className="report-crumbs" aria-label="Breadcrumbs">
                <ol>
                  <li>
                    <a
                      href="#profile-reports"
                      onClick={(event) => {
                        event.preventDefault();
                        closeCase();
                      }}
                    >
                      Profile Reports
                    </a>
                  </li>
                  <li>
                    <a
                      href={`#report-${sel.id}`}
                      aria-current="page"
                      onClick={(event) => event.preventDefault()}
                    >
                      {reasonLabel(sel.reason)}
                    </a>
                  </li>
                </ol>
              </nav>

              <div className="report-case-title-row">
                <div className="report-case-heading">
                  <h1 className="report-case-title">{sel.reported}</h1>
                  <div className="report-case-labels">
                    <span
                      className={`report-sev report-sev-${sel.severity.toLowerCase()}`}
                    >
                      {severityLabel(sel.severity)}
                    </span>
                    <span
                      className={`report-status-line ${reportStatusClass(sel.status)}`}
                    >
                      {reportStatusLabel(sel.status)}
                    </span>
                  </div>
                </div>
                <div className="report-case-escrow">
                  <span className="report-case-amount">
                    {fmt(sel.escrowExposureMinor)}
                  </span>
                  <span className="report-escrow-sep" aria-hidden="true">·</span>
                  <span
                    className={
                      sel.escrowExposureMinor > 0
                        ? "report-escrow-on"
                        : "report-escrow-off"
                    }
                  >
                    {sel.escrowExposureMinor > 0 ? "Active escrow" : "No active escrow"}
                  </span>
                </div>
              </div>
            </header>

            <div className="report-case-grid">
              <div className="report-case-left">
                <section
                  className="report-reason"
                  aria-labelledby="report-reason-title"
                >
                  <div className="report-card-head">
                    <h2 id="report-reason-title" className="report-card-title">
                      Why this was reported
                    </h2>
                    <span
                      className={`report-reason-tag report-sev-${sel.severity.toLowerCase()}`}
                    >
                      {reasonLabel(sel.reason)}
                    </span>
                  </div>
                  <blockquote className="report-quote">
                    “{sel.flaggedExcerpt}”
                  </blockquote>
                  {sel.details && sel.details !== sel.flaggedExcerpt ? (
                    <p className="report-details">{sel.details}</p>
                  ) : null}
                  <p className="report-source">
                    <span className="report-source-label">Source</span>
                    {sel.sourceContext}
                  </p>
                </section>

                <section
                  className="report-card"
                  aria-labelledby="report-account-title"
                >
                  <div className="report-card-head">
                    <div>
                      <h2 id="report-account-title" className="report-card-title">
                        Reported account
                      </h2>
                      <p className="report-account-name">
                        {sel.reported}{" "}
                        <span className="mono">· {sel.reportedUcid}</span>
                      </p>
                    </div>
                    {ui.can("users") ? (
                      <button
                        type="button"
                        className="btn btn-tone-info btn-subtle report-inspect-btn"
                        onClick={() => ui.navigate("users", sel.reportedUserId)}
                        title="Inspect reported user in Users directory"
                      >
                        <ExternalLink size={12} /> Inspect
                      </button>
                    ) : null}
                  </div>
                  <dl className="report-rows">
                    <div className="report-row">
                      <dt>Email</dt>
                      <dd>{sel.reportedEmail}</dd>
                    </div>
                    <div className="report-row">
                      <dt>Role</dt>
                      <dd>{roleLabel(sel.reportedRole)}</dd>
                    </div>
                    <div className="report-row">
                      <dt>KYC</dt>
                      <dd>{kycSummary(sel)}</dd>
                    </div>
                    <div className="report-row">
                      <dt>History</dt>
                      <dd>
                        {sel.priorReportsCount} report
                        {sel.priorReportsCount === 1 ? "" : "s"} ·{" "}
                        {sel.priorWarningsCount} warning
                        {sel.priorWarningsCount === 1 ? "" : "s"}
                      </dd>
                    </div>
                  </dl>
                </section>
              </div>

              <div className="report-case-right">
                <section
                  className="report-card"
                  aria-labelledby="report-evidence-title"
                >
                  <h2 id="report-evidence-title" className="report-card-title">
                    Submitted evidence
                  </h2>
                  {sel.evidence.length ? (
                    <div className="report-evidence-tiles">
                      {sel.evidence.map((d, i) => (
                        <button
                          type="button"
                          className="report-evidence-tile"
                          key={d.id}
                          onClick={() => openEvidence(i)}
                        >
                          <Eye size={14} aria-hidden="true" />
                          <span>{humanize(d.t)}</span>
                        </button>
                      ))}
                    </div>
                  ) : (
                    <p className="report-empty-copy">
                      No evidence files were attached to this report.
                    </p>
                  )}
                </section>

                <section
                  className="report-reporter"
                  aria-labelledby="report-reporter-title"
                >
                  <h2 id="report-reporter-title" className="report-card-title">
                    Reporter
                  </h2>
                  <strong className="report-reporter-name">{sel.reporter}</strong>
                  <span className="report-reporter-meta">
                    {roleLabel(sel.reporterRole)} · {sel.reporterEmail}
                  </span>
                  <span className="report-reporter-date">
                    Reported on {dt(sel.created)}
                  </span>
                </section>

                <section
                  className="report-card"
                  aria-labelledby="report-history-title"
                >
                  <h2 id="report-history-title" className="report-card-title">
                    Moderation history
                  </h2>
                  {sel.history.length ? (
                    <ul className="report-history">
                      {sel.history.map((h, i) => (
                        <li className="report-history-row" key={`${h.at}-${i}`}>
                          <div className="report-history-top">
                            <span className="report-history-title">
                              {humanize(h.d)}
                            </span>
                            <time className="report-history-date" dateTime={h.at}>
                              {dt(h.at)}
                            </time>
                          </div>
                          <div className="report-history-meta">by {h.by}</div>
                          {h.reason ? (
                            <p className="report-history-note">{h.reason}</p>
                          ) : null}
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className="report-empty-copy">
                      No prior moderation actions recorded on this profile.
                    </p>
                  )}
                </section>
              </div>
            </div>

            <div className="report-decision" role="region" aria-label="Case decision">
              <div className="report-decision-copy">
                <strong>Decision</strong>
                <span>Choose a note template and enforcement action</span>
              </div>
              <div className="report-decision-note">
                <label className="report-note-label" htmlFor="report-enforcement-note">
                  Note template
                </label>
                <select
                  className="sel report-note-select"
                  id="report-enforcement-note"
                  aria-label="Enforcement note template"
                  value={templateNote}
                  onChange={(e) => setTemplateNote(e.target.value)}
                >
                  <option value="">
                    Default per action (press R to focus)
                  </option>
                  {ENFORCEMENT_TEMPLATES.map((v) => (
                    <option value={v} key={v}>
                      {v}
                    </option>
                  ))}
                  <option value="custom">Write custom staff note…</option>
                </select>
                {templateNote === "custom" ? (
                  <input
                    className="inp report-note-input"
                    placeholder="Type custom audit & enforcement note (min 5 characters)…"
                    value={customNote}
                    onChange={(e) => setCustomNote(e.target.value)}
                  />
                ) : null}
              </div>
              <div className="report-decision-actions">
                <Button
                  variant="outline"
                  size="sm"
                  disabled={busy}
                  title="Dismiss report with no penalty (Press D)"
                  onClick={() => setConfirmAction("RESOLVED_NO_ACTION")}
                >
                  <Check size={14} /> Dismiss
                </Button>
                <Button
                  variant="warning"
                  size="sm"
                  disabled={busy}
                  title="Hide profile & gigs until user remediates violation (Press H)"
                  onClick={() => setConfirmAction("RESOLVED_PROFILE_HIDDEN")}
                >
                  <EyeOff size={14} /> Hide profile
                </Button>
                <Button
                  variant="danger"
                  size="sm"
                  disabled={busy}
                  title="Permanently ban profile & suspend account (Press B)"
                  onClick={() => setConfirmAction("RESOLVED_PROFILE_BANNED")}
                >
                  <Ban size={14} /> Ban &amp; suspend
                </Button>
              </div>
              <div className="kbd-hint report-kbd-hint">
                <span className="kbd">↑</span> <span className="kbd">↓</span> navigate ·{" "}
                <span className="kbd">W</span>/<span className="kbd">H</span> hide ·{" "}
                <span className="kbd">B</span> ban &amp; suspend ·{" "}
                <span className="kbd">D</span> dismiss · <span className="kbd">R</span> focus note
              </div>
            </div>
          </div>
        ) : (
          <div className="report-case-page">
            <header className="report-case-head">
              <nav className="report-crumbs" aria-label="Breadcrumbs">
                <ol>
                  <li>
                    <a
                      href="#profile-reports"
                      onClick={(event) => {
                        event.preventDefault();
                        closeCase();
                      }}
                    >
                      Profile Reports
                    </a>
                  </li>
                </ol>
              </nav>
            </header>
            {focusError ? (
              <ErrorBox
                error={focusError}
                reload={() => setCaseNonce((n) => n + 1)}
              />
            ) : (
              <LoadingBox
                label={focusLoading ? "Loading report…" : "Loading…"}
              />
            )}
          </div>
        )
      ) : (
        <>
          <div className="report-head">
            <h1 className="page-title">Profile Reports</h1>
            {canRefreshFeatured ? (
              <Button
                variant="outline"
                size="sm"
                onClick={() => void refreshFeatured()}
                disabled={busyFeatured}
              >
                <RefreshCw size={14} /> Refresh Featured Carousel
              </Button>
            ) : null}
          </div>

          <div className="report-kpi-grid" role="group" aria-label="Profile report queue summary">
            {kpiCards.map((card) => {
              const stat = stats?.[card.key];
              let value: string | null = null;
              let delta: ReportDelta | null = null;
              if (stat) {
                if (card.key === "escrowAtRisk") {
                  const escrow = stat as ProfileReportQueueStats["escrowAtRisk"];
                  value = fmt(escrow.amountMinor);
                  delta = deltaPresentation(escrow.changeMinor, false, true);
                } else {
                  const count = stat as { count: number; change: number };
                  value = count.count.toLocaleString();
                  delta = deltaPresentation(count.change, false);
                }
              }
              return (
                <ReportKpiCard
                  key={card.key}
                  label={card.label}
                  tone={card.tone}
                  icon={card.icon}
                  value={value}
                  delta={delta}
                  active={card.active}
                  title={card.title}
                  onClick={card.onClick}
                />
              );
            })}
          </div>

          <div className="report-toolbar">
            <div className="report-search">
              <input
                aria-label="Search profile reports by name, email, UCID or excerpt"
                placeholder="Search name, email, UCID or excerpt"
                value={search}
                onChange={(event) => setSearch(event.target.value)}
              />
            </div>
            <div className="report-toolbar-selects">
              <FilterSelect
                value={reasonFilter}
                onChange={(v) => {
                  setReasonFilter(v);
                  setSeverityFilter("");
                  setRepeatPreset(false);
                  setEscrowPreset(false);
                }}
                options={REPORT_REASONS}
                allLabel="All violation types"
                label="Violation type"
                labels={REASON_LABEL}
              />
              <FilterSelect
                value={status}
                onChange={(v) => {
                  setStatus(v);
                  setSeverityFilter("");
                  setRepeatPreset(false);
                  setEscrowPreset(false);
                }}
                options={REPORT_STATUS_OPTIONS}
                allLabel="All statuses"
                label="Report status"
                labels={REPORT_STATUS_LABEL}
              />
              <button
                type="button"
                className="btn btn-ghost report-refresh"
                onClick={reload}
                aria-label="Refresh profile reports"
                title="Refresh profile reports"
              >
                <RefreshCw size={15} aria-hidden="true" />
              </button>
            </div>
          </div>

          {error ? <ErrorBox error={error} reload={reload} /> : null}

          <div className="report-queue">
            <OpsTable
              bare
              heads={["Reported user", "Violation", "Severity", "Reported", "Escrow", ""]}
              foot={
                <Pager
                  page={page}
                  pages={pages}
                  total={total}
                  onPage={setPage}
                  unit="reports"
                />
              }
            >
              {rows.length === 0 ? (
                <tr>
                  <td colSpan={6}>
                    <Empty
                      icon={ShieldCheck}
                      title="No profile reports found"
                      description="Clear the search or change the violation and status filters to inspect moderation reports."
                      action={
                        status !== "OPEN" ||
                        reasonFilter ||
                        severityFilter ||
                        repeatPreset ||
                        escrowPreset ? (
                          <button
                            type="button"
                            className="btn btn-outline btn-sm"
                            onClick={resetFilters}
                          >
                            Show open reports
                          </button>
                        ) : undefined
                      }
                    />
                  </td>
                </tr>
              ) : (
                rows.map((r) => (
                  <tr
                    key={r.id}
                    className="clickable"
                    onClick={() => openCase(r.id)}
                  >
                    <td>
                      <div className="report-user-name">{r.reported}</div>
                      <div className="report-user-sub">
                        {r.reportedEmail} ·{" "}
                        <span className="mono">{r.reportedUcid}</span>
                      </div>
                    </td>
                    <td className="report-violation-cell">
                      {reasonLabel(r.reason)}
                    </td>
                    <td>
                      <span
                        className={`report-sev report-sev-${r.severity.toLowerCase()}`}
                      >
                        {severityLabel(r.severity)}
                      </span>
                    </td>
                    <td className="report-reported-cell">{dt(r.created)}</td>
                    <td className="report-escrow-cell">
                      {r.escrowExposureMinor > 0 ? fmt(r.escrowExposureMinor) : "—"}
                    </td>
                    <td className="report-action-cell">
                      <button
                        type="button"
                        className="btn btn-tone-info btn-subtle report-review-btn"
                        onClick={(event) => {
                          event.stopPropagation();
                          openCase(r.id);
                        }}
                      >
                        Review
                      </button>
                    </td>
                  </tr>
                ))
              )}
            </OpsTable>
          </div>
        </>
      )}

      <OpsActionModal
        open={Boolean(confirmAction && sel)}
        title={
          confirmAction === "RESOLVED_PROFILE_BANNED"
            ? "Ban Profile & Suspend Account"
            : confirmAction === "RESOLVED_PROFILE_HIDDEN"
              ? "Hide User Profile"
              : "Dismiss Profile Report"
        }
        description={
          sel
            ? `${sel.reported} (${sel.reportedEmail}) · ${reasonLabel(sel.reason)}`
            : undefined
        }
        tone={
          confirmAction === "RESOLVED_PROFILE_BANNED"
            ? "danger"
            : confirmAction === "RESOLVED_PROFILE_HIDDEN"
              ? "warning"
              : "primary"
        }
        confirmLabel={
          confirmAction === "RESOLVED_PROFILE_BANNED"
            ? "Confirm Ban & Suspend"
            : confirmAction === "RESOLVED_PROFILE_HIDDEN"
              ? "Confirm Hide Profile"
              : "Confirm Dismiss"
        }
        busy={busy}
        fields={
          confirmAction
            ? [
                {
                  name: "notes",
                  label: "Staff Enforcement Note",
                  placeholder: "Document rationale for audit log (min 5 characters)…",
                  initialValue:
                    templateNote === "custom"
                      ? customNote
                      : templateNote || DEFAULT_NOTES_BY_ACTION[confirmAction],
                  multiline: true,
                  required: true,
                  minLength: 5,
                  maxLength: 500,
                },
              ]
            : []
        }
        onConfirm={async ({ values }) => {
          if (!confirmAction) return;
          await applyApproach(confirmAction, values.notes);
        }}
        onCancel={() => !busy && setConfirmAction(null)}
      />
    </div>
  );
}
