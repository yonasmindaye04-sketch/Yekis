import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { CheckCircle2, Send, UserPlus } from "lucide-react";
import { isAIResolved, type Conversation } from "../api/contracts";
import { requireService } from "../api/production";
import {
  EmptyState,
  ErrorState,
  LoadingState,
  PageHeader,
  StatusBadge,
} from "../components/Shared";
import { useConversations, useSupport, useSupportQuery } from "../SupportProvider";

function statusTone(status: Conversation["status"]) {
  if (status === "resolved") return "success";
  if (status === "escalated") return "danger";
  if (status === "waiting") return "warning";
  return "info";
}

export function ConversationsPage({ escalatedOnly = false }: { escalatedOnly?: boolean }) {
  const host = useSupport();
  const queryClient = useQueryClient();
  const conversationsQuery = useConversations();
  const staffQuery = useSupportQuery(
    ["staff"],
    () => requireService(host.services, "listStaff")(),
    Boolean(host.services.listStaff),
  );

  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [reply, setReply] = useState("");
  const [internal, setInternal] = useState(false);

  const allItems = conversationsQuery.data ?? [];
  const items = escalatedOnly
    ? allItems.filter((c) => c.status === "escalated")
    : allItems;

  const selected =
    items.find((c) => c.id === selectedId) ?? items[0] ?? null;

  const invalidate = () =>
    queryClient.invalidateQueries({
      queryKey: ["ai-support", host.mode, host.user.id, "conversations"],
    });

  const sendMutation = useMutation({
    mutationFn: () =>
      requireService(host.services, "sendMessage")(
        selected!.id,
        reply,
        internal,
      ),
    onSuccess: () => {
      setReply("");
      void invalidate();
    },
  });

  const resolveMutation = useMutation({
    mutationFn: () =>
      requireService(host.services, "resolveConversation")(selected!.id),
    onSuccess: () => void invalidate(),
  });

  const assignMutation = useMutation({
    mutationFn: (staffId: string) =>
      requireService(host.services, "assignConversation")(selected!.id, staffId),
    onSuccess: () => void invalidate(),
  });

  return (
    <div className="space-y-6">
      <PageHeader
        title={escalatedOnly ? "Human Handoff Queue" : "Conversations"}
        description={
          escalatedOnly
            ? "Escalated cases awaiting human specialist review and resolution."
            : "Inspect AI threads, send customer replies or internal notes, assign staff, and resolve cases."
        }
      />

      {conversationsQuery.isLoading && <LoadingState label="Loading conversations..." />}
      {conversationsQuery.isError && (
        <ErrorState
          message={
            conversationsQuery.error instanceof Error
              ? conversationsQuery.error.message
              : "Failed to load conversations."
          }
          onRetry={() => void conversationsQuery.refetch()}
        />
      )}

      {!conversationsQuery.isLoading && items.length === 0 && (
        <EmptyState
          title={escalatedOnly ? "No escalated cases" : "No conversations found"}
          description="Incoming support threads will appear here automatically."
        />
      )}

      {selected && (
        <div className="grid gap-4 lg:grid-cols-[320px_minmax(0,1fr)]">
          {/* Conversation list */}
          <div className="ai-card divide-y overflow-hidden" style={{ borderColor: "var(--ai-border)" }}>
            {items.map((conv) => {
              const active = conv.id === selected.id;
              return (
                <button
                  key={conv.id}
                  type="button"
                  onClick={() => setSelectedId(conv.id)}
                  className="w-full p-4 text-left transition"
                  style={{
                    background: active ? "var(--ai-primary-soft)" : "transparent",
                  }}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-medium">{conv.customer.name}</span>
                    <StatusBadge label={conv.status} tone={statusTone(conv.status)} />
                  </div>
                  <p className="ai-muted mt-1 line-clamp-2 text-xs">
                    {conv.messages[conv.messages.length - 1]?.body ?? "No messages yet"}
                  </p>
                </button>
              );
            })}
          </div>

          {/* Active thread */}
          <div className="ai-card flex flex-col">
            <div
              className="flex flex-wrap items-center justify-between gap-3 border-b p-4"
              style={{ borderColor: "var(--ai-border)" }}
            >
              <div>
                <div className="flex items-center gap-2">
                  <h2 className="text-base font-semibold">{selected.customer.name}</h2>
                  <StatusBadge label={selected.priority} tone={selected.priority === "high" || selected.priority === "urgent" ? "warning" : "neutral"} />
                  {isAIResolved(selected) && <StatusBadge label="AI Resolved" tone="success" />}
                </div>
                {selected.escalationReason && (
                  <p className="ai-muted mt-1 text-xs">{selected.escalationReason}</p>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {staffQuery.data && staffQuery.data.length > 0 && (
                  <label className="flex items-center gap-2 text-xs">
                    <UserPlus className="ai-muted h-4 w-4" />
                    <select
                      className="ai-control py-1 text-xs"
                      value={selected.assignedTo ?? ""}
                      onChange={(e) => {
                        if (e.target.value) assignMutation.mutate(e.target.value);
                      }}
                    >
                      <option value="">Unassigned</option>
                      {staffQuery.data.map((member) => (
                        <option key={member.id} value={member.id}>
                          {member.name}
                        </option>
                      ))}
                    </select>
                  </label>
                )}

                <button
                  type="button"
                  disabled={selected.status === "resolved" || resolveMutation.isPending}
                  onClick={() => resolveMutation.mutate()}
                  className="ai-control"
                >
                  <CheckCircle2 className="h-4 w-4" />
                  {selected.status === "resolved" ? "Resolved" : "Mark Resolved"}
                </button>
              </div>
            </div>

            <div className="flex-1 space-y-3 p-4">
              {selected.messages.map((msg) => (
                <div
                  key={msg.id}
                  className="rounded-lg border p-3 text-sm"
                  style={{
                    borderColor: "var(--ai-border)",
                    background:
                      msg.role === "internal"
                        ? "var(--ai-raised)"
                        : msg.role === "customer"
                          ? "var(--ai-surface)"
                          : "var(--ai-primary-soft)",
                  }}
                >
                  <div className="mb-1 flex items-center justify-between text-xs">
                    <span className="font-semibold capitalize">{msg.authorName ?? msg.role}</span>
                    <span className="ai-muted">{new Date(msg.createdAt).toLocaleTimeString()}</span>
                  </div>
                  <p>{msg.body}</p>
                </div>
              ))}
            </div>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (!reply.trim() || selected.status === "resolved") return;
                sendMutation.mutate();
              }}
              className="space-y-2 border-t p-4"
              style={{ borderColor: "var(--ai-border)" }}
            >
              <textarea
                rows={3}
                value={reply}
                onChange={(e) => setReply(e.target.value)}
                disabled={selected.status === "resolved"}
                placeholder={
                  selected.status === "resolved"
                    ? "This conversation is resolved."
                    : internal
                      ? "Write an internal note for support staff..."
                      : "Write a reply to the customer..."
                }
                className="ai-control w-full resize-none"
              />
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label className="ai-muted flex items-center gap-2 text-xs">
                  <input
                    type="checkbox"
                    checked={internal}
                    onChange={(e) => setInternal(e.target.checked)}
                  />
                  Internal note (hidden from customer)
                </label>
                <button
                  type="submit"
                  disabled={!reply.trim() || selected.status === "resolved" || sendMutation.isPending}
                  className="ai-button"
                >
                  <Send className="h-4 w-4" />
                  {sendMutation.isPending ? "Sending..." : internal ? "Add Note" : "Send Reply"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
