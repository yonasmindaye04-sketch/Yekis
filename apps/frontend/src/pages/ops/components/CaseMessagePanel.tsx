/* ────────────────────────────────────────────────────────────────────────
   CaseMessagePanel.tsx — officer-to-member conversation inside a case.

   A compliance, dispute or KYC decision sometimes depends on the member
   confirming a detail first (the flagged phone, the payout account, a receipt).
   This panel keeps that exchange on the case instead of making the officer
   leave for the Support Desk, lose the file, and come back.

   GET  /chat/admin/users/:userId/thread
   POST /chat/admin/conversations/message-user
   ──────────────────────────────────────────────────────────────────────── */

import { useCallback, useEffect, useRef, useState } from "react";
import { ArrowUpRight, MessageSquare, Send } from "lucide-react";
import { dts, opsApi } from "../opsApi";
import type { RawChatMessage } from "../opsBackend";
import { realtimeSocket } from "../../../api/socket";
import { AutoResizeTextarea } from "../../../components/AutoResizeTextarea";
import { useToast } from "./ui";

interface CaseThreadSummary {
  id: string;
  subject: string;
  status: string;
  updatedAt: string;
  assignedStaff: { id: string; name: string } | null;
}

export interface CaseMessagePanelProps {
  userId: string;
  email: string;
  /** The case that prompted the conversation, recorded in the audit event. */
  caseRef?: string;
  /** New support threads get this subject; existing threads keep their own. */
  subject: string;
  /** Context-aware first draft so the officer is not writing from a blank page. */
  draft: string;
  onOpenSupportDesk?: (conversationId: string) => void;
  onSent?: () => void;
}

export function CaseMessagePanel({
  userId,
  email,
  caseRef,
  subject,
  draft,
  onOpenSupportDesk,
  onSent,
}: CaseMessagePanelProps) {
  const toast = useToast();
  const [thread, setThread] = useState<CaseThreadSummary | null>(null);
  const [messages, setMessages] = useState<RawChatMessage[]>([]);
  const [body, setBody] = useState(draft);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const endRef = useRef<HTMLDivElement>(null);
  const formRef = useRef<HTMLFormElement>(null);

  const refresh = useCallback(async () => {
    const data = await opsApi.userSupportThread(userId);
    setThread(data.conversation);
    setMessages(data.messages);
  }, [userId]);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setLoadError(null);
    refresh()
      .catch((e) => {
        if (active) setLoadError(e instanceof Error ? e.message : "Could not load the conversation");
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [refresh]);

  useEffect(() => {
    if (!thread) return;
    realtimeSocket.connect();
    const channel = `conversation:${thread.id}`;
    realtimeSocket.subscribe(channel);
    const off = realtimeSocket.on<RawChatMessage>("chat:message", (message) => {
      if (message.conversationId !== thread.id) return;
      setMessages((current) =>
        current.some((entry) => entry.id === message.id) ? current : [...current, message],
      );
    });
    return () => {
      off();
      realtimeSocket.unsubscribe(channel);
    };
  }, [thread]);

  useEffect(() => {
    endRef.current?.scrollIntoView({ block: "nearest" });
  }, [messages.length, thread?.id]);

  const send = async () => {
    const text = body.trim();
    if (!text || busy) return;
    setBusy(true);
    setError(null);
    try {
      // One call for the first message and every follow-up: the route reopens
      // the thread, makes the officer a participant (so a ticket owned by
      // another staff member still accepts the reply) and sends through
      // `sendMessage`, which owns delivery, notification and the SLA stamp.
      await opsApi.messageMember({
        userId,
        subject: thread?.subject ?? subject,
        body: text,
        flagId: caseRef,
      });
      setBody("");
      await refresh();
      toast(thread ? "Message sent." : "Conversation started. The member can reply here.");
      onSent?.();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not send the message");
    } finally {
      setBusy(false);
    }
  };

  const retryLoad = () => {
    setLoading(true);
    setLoadError(null);
    refresh()
      .catch((e) => {
        setLoadError(e instanceof Error ? e.message : "Could not load the conversation");
      })
      .finally(() => setLoading(false));
  };

  return (
    <section className="case-message" aria-labelledby={`case-message-title-${userId}`}>
      <div className="case-message-head">
        <MessageSquare size={15} aria-hidden="true" />
        <div className="case-message-head-text">
          <h3 id={`case-message-title-${userId}`}>Message user</h3>
          <p>{email}</p>
        </div>
        {thread ? <span className={`pill ${thread.status === "OPEN" ? "p-amber" : "p-gray"}`}>{thread.status}</span> : null}
      </div>

      {loadError ? (
        <div className="case-message-error" role="alert">
          <p>{loadError}</p>
          <button type="button" className="btn btn-outline btn-sm" onClick={retryLoad}>
            Retry
          </button>
        </div>
      ) : loading ? (
        <p className="case-message-state" role="status">Loading conversation…</p>
      ) : messages.length > 0 ? (
        <div className="case-thread" role="log" aria-live="polite" aria-label="Conversation with the member">
          {messages.map((message) => {
            const fromStaff = Boolean(message.sender.staffRole);
            const internal = message.origin === "STAFF_INTERNAL";
            return (
              <div
                key={message.id}
                className={`case-bubble ${internal ? "internal" : fromStaff ? "staff" : "member"}`}
              >
                <div className="case-bubble-meta">
                  <strong>
                    {internal
                      ? "Internal note"
                      : fromStaff
                        ? "Compliance"
                        : (message.sender.displayName ?? message.sender.email)}
                  </strong>
                  <span>{dts(message.createdAt)}</span>
                </div>
                <p>{message.body}</p>
              </div>
            );
          })}
          <div ref={endRef} />
        </div>
      ) : (
        <p className="case-message-state">
          No messages yet. Send the first one and the member will see it in Support.
        </p>
      )}

      {error ? (
        <p className="case-message-error" role="alert">{error}</p>
      ) : null}

      <form
        ref={formRef}
        className="case-message-form"
        onSubmit={(event) => {
          event.preventDefault();
          void send();
        }}
      >
        <label htmlFor={`case-message-${userId}`} className="sr-only">
          Message {email}
        </label>
        <AutoResizeTextarea
          id={`case-message-${userId}`}
          value={body}
          minHeight={72}
          maxLength={5000}
          placeholder="Ask the member to confirm the detail you need, or explain what happens next…"
          onChange={(event) => setBody(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter" && !event.shiftKey) {
              event.preventDefault();
              // IME-confirming Enter must not submit a half-composed message.
              if (event.nativeEvent.isComposing || event.keyCode === 229) return;
              formRef.current?.requestSubmit();
            }
          }}
        />
        <div className="case-message-actions">
          {thread && onOpenSupportDesk ? (
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={() => onOpenSupportDesk(thread.id)}
            >
              <ArrowUpRight size={13} /> Open in Support Desk
            </button>
          ) : null}
          <button
            type="submit"
            className="btn btn-primary btn-sm"
            disabled={!body.trim() || busy || loading || Boolean(loadError)}
          >
            <Send size={13} /> {busy ? "Sending…" : thread ? "Send message" : "Start conversation"}
          </button>
        </div>
      </form>
    </section>
  );
}
