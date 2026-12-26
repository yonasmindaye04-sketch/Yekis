/* ────────────────────────────────────────────────────────────────────────
   SupportDesk.tsx — staff support desk: queue + case workspace.

   Queue screen: four tinted-band KPI cards (server-wide stats), search,
   assignment/status toolbar, and a queue table whose rows open a case.
   Case screen: breadcrumb, subject + status/waiting labels, Claim and
   Close/Reopen actions, a wide Conversation card beside Requester and
   "Still owed to the client" cards, and a sticky bottom composer.

   GET   /chat/admin/conversations                (queue + server-wide `stats`)
   GET   /chat/admin/conversations?conversationId= (single ticket for deep links)
   GET   /chat/conversations/:id/messages
   POST  /chat/conversations/:id/messages · /chat/upload
   PATCH /chat/admin/conversations/:id/status

   Only type = "SUPPORT" tickets appear here; private DIRECT user-to-user
   chats are excluded on the server and in WebSocket/access guards.
   ──────────────────────────────────────────────────────────────────────── */

import { useCallback, useEffect, useRef, useState } from "react";
import {
  ArrowLeft,
  Calendar,
  CheckCheck,
  Clock3,
  FileCheck2,
  MessageSquare,
  Paperclip,
  RefreshCw,
  RotateCcw,
  Search,
  Send,
  TriangleAlert,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { dts, opsApi, opsListApi } from "../opsApi";
import { api } from "../../../api/client";
import { realtimeSocket } from "../../../api/socket";
import { AutoResizeTextarea } from "../../../components/AutoResizeTextarea";
import { SecureAttachment } from "../../../components/SecureAttachment";
import { getAttachmentLabel, isImageAttachment } from "../../../components/attachmentMeta";
import { useListPage } from "../opsList";
import { useOpsUi } from "../opsUiContext";
import type { RawChatMessage, RawConversation, RawConversationStats } from "../opsBackend";
import {
  Button,
  Empty,
  ErrorBox,
  FilterSelect,
  LoadingBox,
  OpsTable,
  Pager,
  useToast,
} from "../components/ui";

const SUPPORT_STATUS_OPTIONS: readonly string[] = ["OPEN", "CLOSED"];
const SUPPORT_STATUS_LABELS: Record<string, string> = {
  OPEN: "Open",
  CLOSED: "Closed",
};
const SUPPORT_ASSIGNMENT_OPTIONS: readonly string[] = ["UNASSIGNED", "MINE"];
const SUPPORT_ASSIGNMENT_LABELS: Record<string, string> = {
  UNASSIGNED: "Unassigned",
  MINE: "Assigned to me",
};

interface SupportKpiCardProps {
  label: string;
  tone: "warn" | "danger" | "violet" | "success" | "info";
  icon: LucideIcon;
  value: string | null;
  deltaLabel: string | null;
  deltaTitle: string | null;
  active: boolean;
  title: string;
  onClick: () => void;
}

function SupportKpiCard({
  label,
  tone,
  icon: Icon,
  value,
  deltaLabel,
  deltaTitle,
  active,
  title,
  onClick,
}: SupportKpiCardProps) {
  return (
    <button
      type="button"
      className={`support-kpi${active ? " is-active" : ""}`}
      onClick={onClick}
      aria-pressed={active}
      title={title}
    >
      <span className={`support-kpi-band support-kpi-band-${tone}`}>
        <Icon size={16} aria-hidden="true" />
        <span>{label}</span>
      </span>
      <span className="support-kpi-value">{value ?? "—"}</span>
      <span className="support-kpi-foot">
        <span>Since last week</span>
        {deltaLabel ? (
          <span
            className={`support-delta ${deltaLabel.startsWith("+") ? "support-delta-bad" : "support-delta-neutral"}`}
            title={deltaTitle ?? ""}
          >
            {deltaLabel}
          </span>
        ) : (
          <span className="support-delta support-delta-neutral" title={deltaTitle ?? ""}>
            —
          </span>
        )}
      </span>
    </button>
  );
}

function deltaPresentation(change: number): { label: string | null; title: string | null } {
  if (change === 0) return { label: null, title: "No change from the previous 7 days" };
  const magnitude = Math.abs(change).toLocaleString();
  return {
    label: `${change > 0 ? "+" : "−"}${magnitude}`,
    title: `${magnitude} ${change > 0 ? "more" : "fewer"} than the previous 7 days`,
  };
}

function formatWaitDuration(minutes: number): string {
  if (minutes < 60) return "<1h";
  return `${Math.floor(minutes / 60).toLocaleString()}h`;
}

function formatBubbleTimestamp(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleString("en-GB", {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
}

function formatWaitingSince(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  const sameYear = date.getFullYear() === new Date().getFullYear();
  return date.toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    ...(sameYear ? {} : { year: "numeric" }),
  });
}

function formatQueueDate(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}

export default function SupportDesk({ focusId }: { focusId?: string }) {
  const ui = useOpsUi();
  const toast = useToast();

  const [scope, setScope] = useState<"" | "OPEN" | "CLOSED">("OPEN");
  const [assignment, setAssignment] = useState<"" | "UNASSIGNED" | "MINE">("");
  const [sort, setSort] = useState<"newest" | "oldest" | "waiting">("newest");
  const [selectedId, setSelectedId] = useState<string | null>(focusId ?? null);
  const [focusedConversation, setFocusedConversation] = useState<RawConversation | null>(null);
  const [stats, setStats] = useState<RawConversationStats | null>(null);
  const [focusError, setFocusError] = useState<string | null>(null);
  const [focusLoading, setFocusLoading] = useState(false);
  const [caseNonce, setCaseNonce] = useState(0);

  const list = useListPage<RawConversation>(
    (p) =>
      opsListApi.conversations({
        ...p,
        status: scope || "ALL",
        assignment: assignment || undefined,
        sort,
      }),
    25,
    [scope, assignment, sort],
  );
  const {
    rows, total, page, pages, loading, error, search, setSearch, setPage, reload, extra,
  } = list;

  /* Keep the last server-computed KPI block through a refetch so the four
     cards do not flash to dashes while a filter change is in flight. */
  useEffect(() => {
    const next = (extra as { stats?: RawConversationStats | null } | null)?.stats ?? null;
    if (next) setStats(next);
  }, [extra]);

  /* ── Messages & realtime ───────────────────────────────────────────── */
  const [messages, setMessages] = useState<RawChatMessage[]>([]);
  const [socketLive, setSocketLive] = useState(realtimeSocket.isConnected);
  const [msgLoading, setMsgLoading] = useState(false);
  const [msgError, setMsgError] = useState<string | null>(null);
  const [reply, setReply] = useState("");
  const [internal, setInternal] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const endRef = useRef<HTMLDivElement>(null);
  const composerFormRef = useRef<HTMLFormElement>(null);
  const latestThreadRef = useRef<string | null>(null);

  const loadMessages = useCallback(async (id: string, silent = false) => {
    latestThreadRef.current = id;
    if (!silent) setMsgLoading(true);
    setMsgError(null);
    try {
      const next = await opsApi.chatMessages(id);
      if (latestThreadRef.current === id) setMessages(next);
    } catch (e) {
      if (!silent && latestThreadRef.current === id) {
        const message = e instanceof Error ? e.message : "Could not load the thread";
        setMsgError(message);
        toast(message);
      }
    } finally {
      if (!silent && latestThreadRef.current === id) setMsgLoading(false);
    }
  }, [toast]);

  const refreshFocusedConversation = useCallback(async (id: string) => {
    try {
      const conv = await opsApi.conversation(id);
      if (conv && latestThreadRef.current === id) {
        setFocusedConversation(conv);
        setFocusError(null);
      }
    } catch {
      // Keep the previously loaded ticket header visible on background refresh failures.
    }
  }, []);

  const closeCase = useCallback(() => {
    latestThreadRef.current = null;
    setSelectedId(null);
    setFocusedConversation(null);
    setFocusError(null);
    setFocusLoading(false);
    setMessages([]);
    setMsgLoading(false);
    setMsgError(null);
    setReply("");
    setInternal(false);
    setFile(null);
  }, []);

  const open = useCallback(
    (c: RawConversation) => {
      setSelectedId(c.id);
      setFocusedConversation(c);
      setCaseNonce((n) => n + 1);
      setReply("");
      setInternal(false);
      setFile(null);
      setFocusError(null);
      void loadMessages(c.id, false);
    },
    [loadMessages],
  );

  useEffect(() => {
    if (!focusId) return;
    setSelectedId(focusId);
    setFocusedConversation(null);
    setFocusError(null);
    setFocusLoading(false);
    setReply("");
    setInternal(false);
    setFile(null);
    setCaseNonce((n) => n + 1);
    void loadMessages(focusId, false);
  }, [focusId, loadMessages]);

  /* A ticket opened by deep link (or filtered out of the current page) is
     fetched by id and stored in state so the case workspace never stalls on
     "Loading…". */
  useEffect(() => {
    if (!selectedId) {
      setFocusError(null);
      setFocusLoading(false);
      return;
    }
    const rowMatch = rows.find((row) => row.id === selectedId);
    if (rowMatch) {
      setFocusedConversation(rowMatch);
      setFocusError(null);
      setFocusLoading(false);
      return;
    }
    let alive = true;
    setFocusLoading(true);
    opsApi.conversation(selectedId)
      .then((conv) => {
        if (!alive) return;
        if (conv) {
          setFocusedConversation(conv);
          setFocusError(null);
        } else {
          setFocusedConversation(null);
          setFocusError("This support ticket could not be found.");
        }
      })
      .catch((e) => {
        if (alive) {
          setFocusError(e instanceof Error ? e.message : "Could not load this ticket");
        }
      })
      .finally(() => {
        if (alive) setFocusLoading(false);
      });
    return () => { alive = false; };
  }, [selectedId, rows, caseNonce]);

  const active =
    rows.find((row) => row.id === selectedId) ??
    (focusedConversation?.id === selectedId ? focusedConversation : null);

  useEffect(() => {
    endRef.current?.scrollIntoView({ block: "end" });
  }, [messages.length]);

  /* Keep the queue and the open thread live while staff are working. */
  useEffect(() => {
    realtimeSocket.connect();
    const offStatus = realtimeSocket.onStatusChange(setSocketLive);
    const offPrivate = realtimeSocket.on<RawChatMessage & { conversationId: string }>(
      "chat:new_message",
      (message) => {
        reload();
        if (message.conversationId === selectedId) {
          void loadMessages(selectedId, true);
          void refreshFocusedConversation(selectedId);
        }
      },
    );
    const offNewConversation = realtimeSocket.on("chat:new_conversation", () => reload());
    return () => { offPrivate(); offStatus(); offNewConversation(); };
  }, [reload, selectedId, loadMessages, refreshFocusedConversation]);

  /* Socket-first, polling as a fallback. */
  useEffect(() => {
    if (socketLive) return;
    const timer = window.setInterval(() => {
      if (document.visibilityState !== "visible") return;
      reload();
      if (selectedId) {
        void loadMessages(selectedId, true);
        void refreshFocusedConversation(selectedId);
      }
    }, 15_000);
    return () => window.clearInterval(timer);
  }, [socketLive, selectedId, reload, loadMessages, refreshFocusedConversation]);

  useEffect(() => {
    if (!selectedId) return;
    const channel = `conversation:${selectedId}`;
    realtimeSocket.subscribe(channel);
    const offThread = realtimeSocket.on<RawChatMessage>("chat:message", (message) => {
      if (message.conversationId !== selectedId) return;
      setMessages((current) =>
        current.some((entry) => entry.id === message.id)
          ? current
          : [...current, message],
      );
      void refreshFocusedConversation(selectedId);
    });
    return () => {
      realtimeSocket.unsubscribe(channel);
      offThread();
    };
  }, [selectedId, refreshFocusedConversation]);

  const send = async () => {
    if (!selectedId || (!reply.trim() && !file) || busy) return;
    setBusy(true);
    try {
      let attachmentUrl: string | undefined;
      if (file) {
        const up = await opsApi.uploadChatAttachment(file);
        attachmentUrl = up.url;
      }
      const body = reply.trim() || `[attachment] ${file?.name ?? "file"}`;
      if (internal) await opsApi.sendInternalChatMessage(selectedId, body, attachmentUrl);
      else await opsApi.sendChatMessage(selectedId, body, attachmentUrl);
      setReply("");
      setInternal(false);
      setFile(null);
      await loadMessages(selectedId, true);
      void refreshFocusedConversation(selectedId);
      reload();
      ui.refreshBadges();
    } catch (e) {
      toast(e instanceof Error ? e.message : "Could not send reply");
    } finally {
      setBusy(false);
    }
  };

  const setStatus = async (status: "OPEN" | "CLOSED") => {
    if (!selectedId || busy) return;
    setBusy(true);
    try {
      await opsApi.setConversationStatus(selectedId, status);
      toast(status === "CLOSED" ? "Conversation closed." : "Conversation reopened.");
      closeCase();
      reload();
      ui.refreshBadges();
    } catch (e) {
      toast(e instanceof Error ? e.message : "Could not change status");
    } finally {
      setBusy(false);
    }
  };

  const claim = async () => {
    if (!selectedId || busy) return;
    setBusy(true);
    try {
      await opsApi.claimConversation(selectedId);
      toast("Conversation claimed.");
      await refreshFocusedConversation(selectedId);
      reload();
      ui.refreshBadges();
    } catch (e) {
      toast(e instanceof Error ? e.message : "Could not claim conversation");
    } finally {
      setBusy(false);
    }
  };

  const waitingForClient = active?.waiting?.awaitingReply && active?.status === "OPEN";
  const waitingSince = active?.waiting?.since ?? null;
  const waitingHours = active?.waiting ? Math.max(0, Math.floor(active.waiting.minutes / 60)) : 0;
  const waitingSinceShort = waitingSince ? formatWaitingSince(waitingSince) : "";

  /* ── Queue screen ─────────────────────────────────────────────────── */
  if (!selectedId) {
    if (loading && rows.length === 0) return <LoadingBox />;
    if (error && rows.length === 0) return <ErrorBox error={error} reload={reload} />;

    const openTickets = stats?.openTickets.count ?? (scope === "OPEN" ? total : 0);
    const waitingOver24h = stats?.waitingOver24h.count ?? 0;
    const longestWait = stats?.longestWait.hours ?? 0;
    const unassigned = stats?.unassigned.count ?? rows.filter((c) => !c.assignedStaff).length;

    const openDelta = deltaPresentation(stats?.openTickets.change ?? 0);
    const waitingDelta = deltaPresentation(stats?.waitingOver24h.change ?? 0);
    const longestDelta = deltaPresentation(stats?.longestWait.change ?? 0);
    const unassignedDelta = deltaPresentation(stats?.unassigned.change ?? 0);

    const kpiCards: SupportKpiCardProps[] = [
      {
        label: "Open tickets",
        tone: "warn",
        icon: Clock3,
        value: openTickets.toLocaleString(),
        deltaLabel: openDelta.label,
        deltaTitle: openDelta.title,
        active: scope === "OPEN" && assignment === "" && sort === "newest",
        title: "Show open support tickets",
        onClick: () => { setScope("OPEN"); setAssignment(""); setSort("newest"); },
      },
      {
        label: "Waiting over 24h",
        tone: "danger",
        icon: TriangleAlert,
        value: waitingOver24h.toLocaleString(),
        deltaLabel: waitingDelta.label,
        deltaTitle: waitingDelta.title,
        active: scope === "OPEN" && sort === "waiting",
        title: "Sort open tickets by longest wait",
        onClick: () => { setScope("OPEN"); setAssignment(""); setSort("waiting"); },
      },
      {
        label: "Longest wait",
        tone: "violet",
        icon: Calendar,
        value: `${longestWait.toLocaleString()}h`,
        deltaLabel: longestDelta.label,
        deltaTitle: longestDelta.title,
        active: false,
        title: "Show longest waiting open ticket first",
        onClick: () => { setScope("OPEN"); setAssignment(""); setSort("waiting"); },
      },
      {
        label: "Unassigned",
        tone: "success",
        icon: FileCheck2,
        value: unassigned.toLocaleString(),
        deltaLabel: unassignedDelta.label,
        deltaTitle: unassignedDelta.title,
        active: assignment === "UNASSIGNED",
        title: "Filter to unassigned tickets",
        onClick: () => { setScope("OPEN"); setAssignment(assignment === "UNASSIGNED" ? "" : "UNASSIGNED"); },
      },
    ];

    return (
      <div className="fade support-page">
        <div className="support-head">
          <h1 className="page-title">Support Desk</h1>
        </div>

        <div className="support-kpi-grid" role="group" aria-label="Support queue summary">
          {kpiCards.map((card) => (
            <SupportKpiCard key={card.label} {...card} />
          ))}
        </div>

        <div className="support-toolbar">
          <div className="support-search">
            <Search size={15} aria-hidden="true" />
            <input
              aria-label="Search support tickets"
              placeholder="Search subject or requester email…"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>
          <div className="support-toolbar-selects">
            <FilterSelect
              value={assignment}
              onChange={(v) => setAssignment(v as "" | "UNASSIGNED" | "MINE")}
              options={SUPPORT_ASSIGNMENT_OPTIONS}
              labels={SUPPORT_ASSIGNMENT_LABELS}
              allLabel="All assignments"
              label="Ticket assignment"
            />
            <FilterSelect
              value={scope}
              onChange={(v) => setScope(v as "" | "OPEN" | "CLOSED")}
              options={SUPPORT_STATUS_OPTIONS}
              labels={SUPPORT_STATUS_LABELS}
              allLabel="All statuses"
              label="Ticket status"
            />
            <button
              type="button"
              className="btn btn-ghost support-refresh"
              onClick={reload}
              aria-label="Refresh support tickets"
              title="Refresh support tickets"
            >
              <RefreshCw size={15} aria-hidden="true" />
            </button>
          </div>
        </div>

        {error ? <ErrorBox error={error} reload={reload} /> : null}

        <div className="support-queue">
          <OpsTable
            bare
            heads={["Subject", "Requester", "Status", "Date", "Waiting", ""]}
            foot={
              <Pager page={page} pages={pages} total={total} onPage={setPage} unit="tickets" />
            }
          >
            {rows.length === 0 ? (
              <tr>
                <td colSpan={6}>
                  <Empty
                    icon={MessageSquare}
                    title="No support tickets found"
                    description="Clear the search or change the status, assignment, and sort filters."
                    action={
                      scope !== "OPEN" || assignment !== "" || sort !== "newest" ? (
                        <button
                          type="button"
                          className="btn btn-outline btn-sm"
                          onClick={() => { setScope("OPEN"); setAssignment(""); setSort("newest"); }}
                        >
                          Show open tickets
                        </button>
                      ) : undefined
                    }
                  />
                </td>
              </tr>
            ) : (
              rows.map((c) => {
                const waiting = c.waiting;
                const isWaiting = Boolean(waiting?.awaitingReply && c.status === "OPEN");
                const statusLabel = SUPPORT_STATUS_LABELS[c.status] ?? c.status;
                const waitText = isWaiting && waiting
                  ? formatWaitDuration(waiting.minutes)
                  : "—";
                const waitTitle = isWaiting && waiting?.since
                  ? `Waiting since ${dts(waiting.since)}`
                  : undefined;
                const requesterName =
                  c.creator.displayName && c.creator.displayName !== c.creator.email
                    ? c.creator.displayName
                    : null;
                return (
                  <tr key={c.id} className="clickable" onClick={() => open(c)}>
                    <td className="support-queue-subject-cell">
                      <div className="support-queue-subject" title={c.subject}>
                        {c.subject}
                      </div>
                    </td>
                    <td className="support-queue-requester">
                      <div
                        className="support-queue-email"
                        title={requesterName ? `${requesterName} — ${c.creator.email}` : c.creator.email}
                      >
                        {c.creator.email}
                      </div>
                    </td>
                    <td>
                      <span className={`support-status support-status-${c.status.toLowerCase()}`}>
                        {statusLabel}
                      </span>
                    </td>
                    <td className="support-queue-date" title={dts(c.updatedAt)}>
                      {formatQueueDate(c.updatedAt)}
                    </td>
                    <td className="support-queue-waiting" title={waitTitle}>
                      <span className={isWaiting ? "support-waiting support-waiting-active" : "support-waiting"}>
                        {waitText}
                      </span>
                    </td>
                    <td className="support-queue-action">
                      <button
                        type="button"
                        className="btn btn-tone-info btn-subtle support-review-btn"
                        onClick={(event) => { event.stopPropagation(); open(c); }}
                      >
                        Review
                      </button>
                    </td>
                  </tr>
                );
              })
            )}
          </OpsTable>
        </div>
      </div>
    );
  }

  /* ── Case screen ──────────────────────────────────────────────────── */
  if (!active) {
    return (
      <div className="support-page support-case-page">
        <header className="support-case-head">
          <nav className="support-crumbs" aria-label="Breadcrumbs">
            <ol>
              <li>
                <a
                  href="#support"
                  className="support-back-link"
                  onClick={(event) => {
                    event.preventDefault();
                    closeCase();
                  }}
                >
                  <ArrowLeft size={14} aria-hidden="true" />
                  Back to Support Desk
                </a>
              </li>
            </ol>
          </nav>
        </header>
        {focusError ? (
          <ErrorBox error={focusError} reload={() => setCaseNonce((n) => n + 1)} />
        ) : (
          <LoadingBox label={focusLoading ? "Loading ticket…" : "Loading…"} />
        )}
      </div>
    );
  }

  const isClosed = active.status === "CLOSED";

  return (
    <div className="support-page support-case-page">
      <header className="support-case-head">
        <nav className="support-crumbs" aria-label="Breadcrumbs">
          <ol>
            <li>
              <a
                href="#support"
                className="support-back-link"
                onClick={(event) => {
                  event.preventDefault();
                  closeCase();
                }}
              >
                <ArrowLeft size={14} aria-hidden="true" />
                Back to Support Desk
              </a>
            </li>
            <li>
              <a
                href={`#ticket-${active.id}`}
                aria-current="page"
                onClick={(event) => event.preventDefault()}
              >
                {active.creator.email}
              </a>
            </li>
          </ol>
        </nav>

        <div className="support-case-title-row">
          <div className="support-case-heading">
            <h1 className="support-case-title">{active.subject}</h1>
            <div className="support-case-labels">
              <span className={`support-status support-status-${isClosed ? "closed" : "open"}`}>
                {isClosed ? "Closed" : "Open"}
              </span>
              {waitingForClient ? (
                <span className="support-waiting-chip">
                  Client awaiting reply since {waitingSinceShort}
                </span>
              ) : null}
            </div>
          </div>
          <div className="support-case-actions">
            {!active.assignedStaff ? (
              <Button variant="outline" size="sm" disabled={busy} onClick={() => void claim()}>
                Claim
              </Button>
            ) : null}
            <Button
              variant={isClosed ? "warning" : "outline"}
              size="sm"
              className={isClosed ? undefined : "support-close-btn"}
              disabled={busy}
              onClick={() => void setStatus(isClosed ? "OPEN" : "CLOSED")}
            >
              {isClosed ? (
                <>
                  <RotateCcw size={13} aria-hidden="true" /> Reopen
                </>
              ) : (
                "Close ticket"
              )}
            </Button>
          </div>
        </div>
      </header>

      <div className="support-case-grid">
        <div className="support-case-left">
          <section className="support-card support-conversation" aria-labelledby="support-conversation-title">
            <h2 id="support-conversation-title" className="support-card-title">
              Conversation
            </h2>
            <div className="support-messages-container">
              {msgError ? (
                <ErrorBox
                  error={msgError}
                  reload={() => { if (selectedId) void loadMessages(selectedId, false); }}
                />
              ) : msgLoading ? (
                <div className="support-empty-thread" role="status">
                  <p>Loading thread…</p>
                </div>
              ) : messages.length === 0 ? (
                <Empty
                  icon={MessageSquare}
                  title="No messages yet"
                  description="Send a reply below to start helping this requester."
                />
              ) : (
                messages.map((m) => {
                  const fromStaff = Boolean(m.sender.staffRole);
                  const isInternal = m.origin === "STAFF_INTERNAL";
                  const rowClass = isInternal ? "mine internal" : fromStaff ? "mine" : "theirs";
                  const senderLabel = isInternal
                    ? "Internal Note · Staff"
                    : fromStaff
                      ? (m.sender.displayName || "Support")
                      : (m.sender.displayName || m.sender.email);
                  return (
                    <div className={`support-bubble-row ${rowClass}`} key={m.id}>
                      <div className="support-bubble">
                        <div className="support-bubble-head">
                          <span className="support-bubble-sender">{senderLabel}</span>
                          <span className="support-bubble-time">
                            · {formatBubbleTimestamp(m.createdAt)}
                          </span>
                          {fromStaff && !isInternal ? <CheckCheck size={13} aria-hidden="true" /> : null}
                        </div>
                        <p className="support-bubble-body">{m.body}</p>
                        {m.attachmentUrl ? (
                          <SecureAttachment
                            url={m.attachmentUrl}
                            token={api.getToken()}
                            label={getAttachmentLabel(m.attachmentUrl)}
                            isImage={isImageAttachment(m.attachmentUrl)}
                          />
                        ) : null}
                      </div>
                    </div>
                  );
                })
              )}
              <div ref={endRef} />
            </div>
          </section>
        </div>

        <div className="support-case-right">
          <section className="support-card support-requester" aria-labelledby="support-requester-title">
            <h2 id="support-requester-title" className="support-card-title">Requester</h2>
            <dl className="support-rows">
              <div className="support-row">
                <dt>Name</dt>
                <dd>{active.creator.displayName || active.creator.email}</dd>
              </div>
              <div className="support-row">
                <dt>Email</dt>
                <dd>{active.creator.email}</dd>
              </div>
              <div className="support-row">
                <dt>Assigned to</dt>
                <dd>
                  {active.assignedStaff ? active.assignedStaff.name : "Unassigned"}
                </dd>
              </div>
            </dl>
          </section>

          {waitingForClient ? (
            <section className="support-still-owed" aria-labelledby="support-still-owed-title">
              <h2 id="support-still-owed-title" className="support-card-title">
                Still owed to the client
              </h2>
              <p className="support-still-owed-copy">
                The client is waiting on a reply. Last heard from them{" "}
                <time dateTime={waitingSince!}>{waitingSinceShort}</time>{" "}
                ({waitingHours}h ago).
              </p>
            </section>
          ) : null}
        </div>
      </div>

      <form
        ref={composerFormRef}
        className="support-composer-sticky"
        onSubmit={(e) => {
          e.preventDefault();
          void send();
        }}
      >
        <div className="support-composer-row">
          <div className="support-composer-box">
            <label htmlFor="support-reply-input" className="sr-only">
              {internal ? "Internal staff note" : "Reply to requester"}
            </label>
            <AutoResizeTextarea
              id="support-reply-input"
              placeholder={
                internal
                  ? "Write an internal staff-only note…"
                  : "Type a reply…"
              }
              value={reply}
              onChange={(e) => setReply(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey) {
                  e.preventDefault();
                  // Guard against IME composition confirmation Enter (Safari/WebKit keyCode 229 fallback).
                  if (e.nativeEvent.isComposing || e.keyCode === 229) return;
                  composerFormRef.current?.requestSubmit();
                }
              }}
              minHeight={44}
            />
            <label
              className="support-composer-icon-btn"
              title="Attach file"
              aria-label="Attach file"
            >
              <Paperclip size={17} aria-hidden="true" />
              <input
                type="file"
                hidden
                onChange={(e) => {
                  setFile(e.target.files?.[0] ?? null);
                  e.target.value = "";
                }}
              />
            </label>
          </div>
          <div className="support-composer-controls">
            <label className="support-internal-toggle">
              <input
                type="checkbox"
                checked={internal}
                onChange={(e) => setInternal(e.target.checked)}
              />
              <span>Internal note (staff only)</span>
            </label>
            <button
              type="submit"
              className="support-composer-send-btn"
              disabled={(!reply.trim() && !file) || busy}
            >
              <Send size={15} aria-hidden="true" />
              <span>{internal ? "Save note" : "Send reply"}</span>
            </button>
          </div>
        </div>
        {file ? (
          <div className="support-composer-meta">
            <div className="support-file-pill">
              <Paperclip size={12} aria-hidden="true" />
              <span>{file.name}</span>
              <button
                type="button"
                onClick={() => setFile(null)}
                aria-label="Remove attachment"
              >
                ×
              </button>
            </div>
          </div>
        ) : null}
      </form>
    </div>
  );
}
