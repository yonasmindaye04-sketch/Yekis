/* ────────────────────────────────────────────────────────────────────────
   SupportDesk.tsx — staff support inbox.

   Matches the Client & Freelancer ChatWorkspace split messenger architecture
   (unified card container, YekisAvatar rows, bottom-aligned timestamps,
   AutoResizeTextarea with IME-safe Enter submit, and mobile list/detail swap).
   Only type = "SUPPORT" tickets appear here; private DIRECT user-to-user
   chats are excluded on the server and in WebSocket/access guards.

   GET   /chat/admin/conversations
   GET   /chat/conversations/:id/messages
   POST  /chat/conversations/:id/messages · /chat/upload
   PATCH /chat/admin/conversations/:id/status
   ──────────────────────────────────────────────────────────────────────── */

import { useCallback, useEffect, useRef, useState } from "react";
import {
  ArrowLeft,
  CheckCheck,
  MessageSquare,
  Paperclip,
  RefreshCw,
  RotateCcw,
  Search,
  Send,
} from "lucide-react";
import { dts, opsApi, opsListApi } from "../opsApi";
import { api } from "../../../api/client";
import { realtimeSocket } from "../../../api/socket";
import { AutoResizeTextarea } from "../../../components/AutoResizeTextarea";
import { SecureAttachment } from "../../../components/SecureAttachment";
import { YekisAvatar } from "../../../components/YekisAvatar";
import { getAttachmentLabel, isImageAttachment } from "../../../components/attachmentMeta";
import { useListPage } from "../opsList";
import { useOpsUi } from "../opsUiContext";
import type { RawChatMessage, RawConversation } from "../opsBackend";
import {
  Card,
  Empty,
  ErrorBox,
  FilterSelect,
  Kv,
  LoadingBox,
  PageHead,
  Pager,
  Pill,
  useToast,
} from "../components/ui";

/**
 * SLA is computed server-side (see modules/sla/sla.service.ts) and attached to
 * each row. The console renders that state; it does not recompute it. An
 * ad-hoc browser-side clock disagreed with the server, could not be filtered
 * or reported on, and disappeared the moment the page was refreshed.
 */

export default function SupportDesk({ focusId }: { focusId?: string }) {
  const ui = useOpsUi();
  const toast = useToast();
  const [scope, setScope] = useState("OPEN");
  const [assignment, setAssignment] = useState("");
  const [sort, setSort] = useState("newest");
  const [selected, setSelected] = useState<string | null>(null);
  const [mobileShowThread, setMobileShowThread] = useState(false);

  const list = useListPage<RawConversation>(
    (p) => opsListApi.conversations({ ...p, status: scope || "ALL", assignment, sort }),
    25,
    [scope, assignment, sort],
  );
  const {
    rows, total, page, pages, loading, error, search, setSearch, setPage, reload,
  } = list;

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

  const active = rows.find((c) => c.id === selected) ?? null;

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

  const open = useCallback(
    (c: RawConversation) => {
      setSelected(c.id);
      setMobileShowThread(true);
      setReply("");
      setFile(null);
      void loadMessages(c.id, false);
    },
    [loadMessages],
  );

  useEffect(() => {
    if (!focusId) return;
    setSelected(focusId);
    setMobileShowThread(true);
    void loadMessages(focusId, false);
  }, [focusId, loadMessages]);

  useEffect(() => {
    endRef.current?.scrollIntoView({ block: "end" });
  }, [messages.length]);

  // Keep the queue and the open thread live while staff are working. The
  // private user event catches newly assigned/unread cases; the conversation
  // channel catches messages after a staff member claims a case.
  useEffect(() => {
    realtimeSocket.connect();
    const offStatus = realtimeSocket.onStatusChange(setSocketLive);
    const offPrivate = realtimeSocket.on<RawChatMessage & { conversationId: string }>(
      "chat:new_message",
      (message) => {
        reload();
        if (message.conversationId === selected) void loadMessages(selected, true);
      },
    );
    const offNewConversation = realtimeSocket.on("chat:new_conversation", () => reload());
    return () => { offPrivate(); offStatus(); offNewConversation(); };
  }, [reload, selected, loadMessages]);

  // Socket-first, polling as a fallback. The background refresh is silent: rows
  // and the open thread stay on screen while the request is in flight, so the
  // desk no longer blanks into a loading box every few seconds.
  useEffect(() => {
    if (socketLive) return;
    const timer = window.setInterval(() => {
      if (document.visibilityState !== "visible") return;
      reload();
      if (selected) void loadMessages(selected, true);
    }, 15_000);
    return () => window.clearInterval(timer);
  }, [socketLive, selected, reload, loadMessages]);

  useEffect(() => {
    if (!selected) return;
    const channel = `conversation:${selected}`;
    realtimeSocket.subscribe(channel);
    const offThread = realtimeSocket.on<RawChatMessage>("chat:message", (message) => {
      if (message.conversationId !== selected) return;
      setMessages((current) =>
        current.some((entry) => entry.id === message.id)
          ? current
          : [...current, message],
      );
    });
    return () => {
      realtimeSocket.unsubscribe(channel);
      offThread();
    };
  }, [selected]);

  const send = async () => {
    if (!selected || (!reply.trim() && !file) || busy) return;
    setBusy(true);
    try {
      let attachmentUrl: string | undefined;
      if (file) {
        const up = await opsApi.uploadChatAttachment(file);
        attachmentUrl = up.url;
      }
      const body = reply.trim() || `[attachment] ${file?.name ?? "file"}`;
      if (internal) await opsApi.sendInternalChatMessage(selected, body, attachmentUrl);
      else await opsApi.sendChatMessage(selected, body, attachmentUrl);
      setReply("");
      setInternal(false);
      setFile(null);
      await loadMessages(selected, true);
      reload();
      ui.refreshBadges();
    } catch (e) {
      toast(e instanceof Error ? e.message : "Could not send reply");
    } finally {
      setBusy(false);
    }
  };

  const setStatus = async (status: "OPEN" | "CLOSED") => {
    if (!selected || busy) return;
    setBusy(true);
    try {
      await opsApi.setConversationStatus(selected, status);
      toast(status === "CLOSED" ? "Conversation closed." : "Conversation reopened.");
      setSelected(null);
      setMobileShowThread(false);
      setMessages([]);
      reload();
      ui.refreshBadges();
    } catch (e) {
      toast(e instanceof Error ? e.message : "Could not change status");
    } finally {
      setBusy(false);
    }
  };

  const claim = async () => {
    if (!selected || busy) return;
    setBusy(true);
    try {
      await opsApi.claimConversation(selected);
      toast("Conversation claimed.");
      reload();
      ui.refreshBadges();
    } catch (e) {
      toast(e instanceof Error ? e.message : "Could not claim conversation");
    } finally {
      setBusy(false);
    }
  };

  if (loading && rows.length === 0) return <LoadingBox />;
  if (error && rows.length === 0) return <ErrorBox error={error} reload={reload} />;

  // The SLA state comes from the server, so this count is the same number the
  // reporting endpoint reports rather than a second, browser-side opinion.
  const breached = rows.filter((c) => c.status === "OPEN" && c.sla?.breached).length;

  return (
    <div className="fade">
      <PageHead
        title="Support Desk"
        sub="Support tickets from guests and members"
        right={
          <button type="button" className="btn btn-ghost rounded-lg" onClick={reload}>
            <RefreshCw size={14} /> Refresh
          </button>
        }
      />

      <div className="grid g4" style={{ marginBottom: 12 }}>
        <Kv
          k="Matching tickets"
          v={total.toLocaleString()}
          active={scope === "" && assignment === ""}
          title="Show all support tickets"
          onClick={() => {
            setScope("");
            setAssignment("");
            setSort("newest");
          }}
        />
        <Kv
          k="On this page"
          v={String(rows.length)}
          active={scope === "OPEN" && assignment === "" && sort !== "waiting"}
          title="Show open tickets on this page"
          onClick={() => {
            setScope("OPEN");
            setAssignment("");
            setSort("newest");
          }}
        />
        <Kv
          k="Unassigned"
          v={String(rows.filter((c) => !c.assignedStaff).length)}
          active={assignment === "UNASSIGNED"}
          title="Filter to unassigned tickets"
          onClick={() =>
            setAssignment((a) => (a === "UNASSIGNED" ? "" : "UNASSIGNED"))
          }
        />
        <Kv
          k="Waiting > 24h"
          v={String(breached)}
          warn={breached > 0}
          active={sort === "waiting"}
          title="Sort by longest-waiting open tickets"
          onClick={() => {
            setScope("OPEN");
            setSort((s) => (s === "waiting" ? "newest" : "waiting"));
          }}
        />
      </div>

      <div className="filters">
        <div className="f-search">
          <Search size={15} />
          <input
            aria-label="Search support tickets"
            placeholder="Search subject or requester email…"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>
        <FilterSelect
          value={scope}
          onChange={setScope}
          options={["OPEN", "CLOSED"]}
          allLabel="All statuses"
          label="Ticket status"
        />
        <FilterSelect
          value={assignment}
          onChange={setAssignment}
          options={["UNASSIGNED", "MINE"]}
          allLabel="All assignments"
          label="Ticket assignment"
        />
        <FilterSelect
          value={sort}
          onChange={setSort}
          options={["newest", "oldest", "waiting"]}
          allLabel="Sort by"
          label="Ticket sort"
        />
      </div>

      <Card className="support-workspace">
        <aside
          className={`support-sidebar ${
            mobileShowThread && active ? "support-sidebar-hidden-mobile" : ""
          }`}
        >
          <div className="support-sidebar-head">
            <h2>Support Queue</h2>
            <span className="support-sidebar-sub">
              {total.toLocaleString()} {total === 1 ? "ticket" : "tickets"}
            </span>
          </div>

          <div className="support-thread-list">
            {rows.length === 0 ? (
              <div style={{ padding: "36px 16px", textAlign: "center" }}>
                <Empty
                  icon={MessageSquare}
                  title="No support tickets found"
                  description="Clear the search or change the status, assignment, and sort filters."
                />
              </div>
            ) : (
              rows.map((c) => {
                const last = c.messages[0];
                const isSelected = selected === c.id;
                return (
                  <button
                    key={c.id}
                    type="button"
                    className={`support-thread-item ${isSelected ? "active" : ""}`}
                    onClick={() => open(c)}
                  >
                    <YekisAvatar
                      userId={c.creator.id}
                      email={c.creator.email}
                      displayName={c.creator.email}
                      size={40}
                      animate="hover"
                      className="support-thread-avatar"
                    />

                    <div className="support-thread-content">
                      <div className="support-thread-top">
                        <strong className="support-thread-subject">{c.subject}</strong>
                        <span className="support-thread-time">{dts(c.updatedAt)}</span>
                      </div>

                      <div className="support-thread-meta">
                        <span className="support-thread-email">{c.creator.email}</span>
                        <Pill s={c.status} />
                      </div>

                      {last ? (
                        <p className="support-thread-snippet">{last.body}</p>
                      ) : null}

                      {c.status === "OPEN" && c.sla?.breached ? (
                        <div className="support-thread-sla">
                          <span className="sla breach">
                            {c.sla.firstResponse.breached
                              ? `no first reply for ${Math.floor(Math.abs(c.sla.firstResponse.remainingMinutes) / 60)}h`
                              : `unresolved for ${Math.floor(Math.abs(c.sla.resolution.remainingMinutes) / 60)}h`}
                          </span>
                        </div>
                      ) : c.status === "OPEN" &&
                        c.sla &&
                        c.sla.firstResponse.remainingMinutes <= 120 ? (
                        <div className="support-thread-sla">
                          <span className="sla warn">
                            reply due in{" "}
                            {Math.max(0, Math.floor(c.sla.firstResponse.remainingMinutes / 60))}h
                          </span>
                        </div>
                      ) : null}
                    </div>
                  </button>
                );
              })
            )}
          </div>

          <div className="support-sidebar-foot">
            <Pager page={page} pages={pages} total={total} onPage={setPage} unit="tickets" />
          </div>
        </aside>

        <section
          className={`support-window ${
            !mobileShowThread || !active ? "support-window-hidden-mobile" : ""
          }`}
        >
          {active ? (
            <>
              <header className="support-window-header">
                <button
                  type="button"
                  className="support-mobile-back"
                  onClick={() => setMobileShowThread(false)}
                  aria-label="Back to support queue"
                  title="Back to support queue"
                >
                  <ArrowLeft size={18} />
                </button>

                <YekisAvatar
                  userId={active.creator.id}
                  email={active.creator.email}
                  displayName={active.creator.email}
                  size={38}
                  animate="hover"
                  className="support-thread-avatar"
                />

                <div className="support-header-meta">
                  <h3>{active.subject}</h3>
                  <div className="support-header-sub">
                    <span>{active.creator.email}</span>
                    <span>·</span>
                    <span>
                      {active.assignedStaff
                        ? `Assigned to ${active.assignedStaff.name}`
                        : "Unassigned"}
                    </span>
                    <Pill s={active.status} />
                  </div>
                </div>

                <div className="support-header-actions">
                  {!active.assignedStaff ? (
                    <button
                      type="button"
                      className="btn btn-tone-info btn-sm rounded-lg"
                      disabled={busy}
                      onClick={() => void claim()}
                    >
                      Claim
                    </button>
                  ) : null}
                  {active.status === "OPEN" ? (
                    <button
                      type="button"
                      className="btn btn-tone-success btn-sm rounded-lg"
                      disabled={busy}
                      onClick={() => void setStatus("CLOSED")}
                    >
                      <CheckCheck size={13} /> Close
                    </button>
                  ) : (
                    <button
                      type="button"
                      className="btn btn-tone-warning btn-sm rounded-lg"
                      disabled={busy}
                      onClick={() => void setStatus("OPEN")}
                    >
                      <RotateCcw size={13} /> Reopen
                    </button>
                  )}
                </div>
              </header>

              <div className="support-messages-container">
                {msgError ? (
                  <ErrorBox
                    error={msgError}
                    reload={() => {
                      if (selected) void loadMessages(selected, false);
                    }}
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
                    const rowClass = isInternal
                      ? "mine internal"
                      : fromStaff
                        ? "mine"
                        : "theirs";
                    return (
                      <div className={`support-bubble-row ${rowClass}`} key={m.id}>
                        <div className="support-bubble">
                          {isInternal || !fromStaff ? (
                            <span className="support-bubble-sender">
                              {isInternal
                                ? "Internal Note · Staff"
                                : (m.sender.displayName ?? m.sender.email)}
                            </span>
                          ) : null}
                          <p className="support-bubble-body">{m.body}</p>
                          {m.attachmentUrl ? (
                            <SecureAttachment
                              url={m.attachmentUrl}
                              token={api.getToken()}
                              label={getAttachmentLabel(m.attachmentUrl)}
                              isImage={isImageAttachment(m.attachmentUrl)}
                            />
                          ) : null}
                          <div className="support-bubble-meta">
                            <span className="support-bubble-time">{dts(m.createdAt)}</span>
                            {fromStaff && !isInternal ? <CheckCheck size={13} /> : null}
                          </div>
                        </div>
                      </div>
                    );
                  })
                )}
                <div ref={endRef} />
              </div>

              <form
                ref={composerFormRef}
                className="support-composer-section"
                onSubmit={(e) => {
                  e.preventDefault();
                  void send();
                }}
              >
                <label htmlFor="support-reply-input" className="sr-only">
                  {internal ? "Internal staff note" : "Reply to requester"}
                </label>
                <div className="support-composer-box">
                  <AutoResizeTextarea
                    id="support-reply-input"
                    placeholder={
                      internal
                        ? "Write an internal staff-only note… (Enter to send)"
                        : "Type a reply… (Enter to send)"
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
                    minHeight={24}
                  />
                  <div className="support-composer-actions">
                    <label
                      className="support-composer-icon-btn"
                      title="Attach file"
                      aria-label="Attach file"
                    >
                      <Paperclip size={17} />
                      <input
                        type="file"
                        hidden
                        onChange={(e) => {
                          setFile(e.target.files?.[0] ?? null);
                          e.target.value = "";
                        }}
                      />
                    </label>
                    <button
                      type="submit"
                      className="support-composer-send-btn"
                      disabled={(!reply.trim() && !file) || busy}
                      title="Send message"
                      aria-label="Send message"
                    >
                      <Send size={15} />
                    </button>
                  </div>
                </div>
                <div className="chat-composer-meta">
                  <label className="chat-internal-toggle">
                    <input
                      type="checkbox"
                      checked={internal}
                      onChange={(e) => setInternal(e.target.checked)}
                    />
                    <span>Internal note (staff only)</span>
                  </label>
                  {file ? (
                    <div className="chat-file-pill">
                      <Paperclip size={12} />
                      <span>{file.name}</span>
                      <button
                        type="button"
                        onClick={() => setFile(null)}
                        aria-label="Remove attachment"
                      >
                        ×
                      </button>
                    </div>
                  ) : null}
                </div>
              </form>
            </>
          ) : (
            <Empty
              icon={MessageSquare}
              title="Select a support ticket"
              description="Choose a conversation from the queue to inspect requester details, reply, or record an internal staff note."
            />
          )}
        </section>
      </Card>
    </div>
  );
}
