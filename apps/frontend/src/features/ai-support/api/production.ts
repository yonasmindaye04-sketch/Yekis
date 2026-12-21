import type {
  ChatMessage,
  StaffConversation,
} from "../../../api/client";
import { api } from "../../../api/client";
import type {
  Conversation,
  SupportMessage,
  SupportServices,
} from "./contracts";

export class SupportUnavailableError extends Error {
  constructor(feature: string) {
    super(
      `${feature} is not connected to the Yekis backend.`,
    );

    this.name = "SupportUnavailableError";
  }
}

export function createProductionServices(
  bindings: Partial<SupportServices>,
): Partial<SupportServices> {
  return Object.freeze({
    ...bindings,
  });
}

export function requireService<
  K extends keyof SupportServices,
>(
  services: Partial<SupportServices>,
  key: K,
): SupportServices[K] {
  const service = services[key];

  if (!service) {
    throw new SupportUnavailableError(String(key));
  }

  return service;
}

/* �"?�"? Production bindings over real Yekis chat/staff endpoints.

   Only the routes that actually exist on the backend are bound. Every other
   SupportServices method stays unbound so pages that call it surface an honest
   `SupportUnavailableError` instead of a demo illusion. Unsupported pages are
   deliberately demo-less in production.

   Endpoints (see modules/chat/chat.routes.ts and modules/admin/*):
     GET    /api/v1/chat/admin/conversations            -> listStaffConversations
     GET    /api/v1/chat/conversations/:id/messages     -> listMessages
     POST   /api/v1/chat/conversations/:id/messages     -> sendMessage (internal)
     PATCH  /api/v1/chat/admin/conversations/:id/status -> setConversationStatus
     POST   /api/v1/chat/admin/conversations/:id/claim  -> claimConversation
     GET    /api/v1/admin/staff                         -> getStaffUsers
     POST   /api/v1/ai/ask                              -> askAssistant (optional)
     GET    /api/v1/ai/status                           -> getAssistantStatus (optional)
 */

/** Resolve who created the thread (the customer the support page shows). */
function customerOf(c: StaffConversation) {
  return {
    id: c.creator.id,
    name: c.creator.email,
    verified: true,
    previousCases: 0,
  } as const;
}

/** Resolve the assigned human owner, if any. */
function assignedToOf(c: StaffConversation): string | null {
  return c.assignedStaff?.name ?? null;
}

/** Pick a readable status from the backend's OPEN/CLOSED enum. */
function conversationStatusOf(c: StaffConversation): Conversation["status"] {
  return c.status === "CLOSED" ? "resolved" : "open";
}

function mapConversation(c: StaffConversation): Conversation {
  return {
    id: c.id,
    customer: customerOf(c),
    status: conversationStatusOf(c),
    priority: "normal",
    updatedAt: c.updatedAt,
    createdAt: c.createdAt,
    assignedTo: assignedToOf(c),
    resolutionSource: null,
    resolvedAt: null,
    messages: c.messages.map((m) => ({
      id: `${c.id}-${m.createdAt}`,
      role: "customer" as const,
      body: m.body,
      createdAt: m.createdAt,
      authorName: c.creator.email,
    })),
    references: [],
    toolExecutions: [],
    caseSummary: c.subject ?? undefined,
    taskStatus: c.status === "CLOSED" ? "Resolved" : "Awaiting reply",
    escalationReason: undefined,
  };
}

/** One real-time chat message as the backend returns it. */
function mapMessage(m: ChatMessage): SupportMessage {
  const author =
    m.sender.displayName ?? m.sender.email ?? "Unknown";
  let role: import("./contracts").MessageRole = "internal";
  if (m.sender.staffRole && m.sender.staffRole !== "null") role = "human";
  else if (m.sender.role === "FREELANCER" || m.sender.role === "CLIENT") role = "customer";
  else if (m.sender.role && m.sender.staffRole === null) role = "customer";
  return {
    id: m.id,
    role,
    body: m.body,
    createdAt: m.createdAt,
    authorName: author,
  };
}

/** Bind every real backend endpoint the SupportCenter can actually reach. */
export function bindProductionSupport(): Partial<SupportServices> {
  const listConversations = async (): Promise<Conversation[]> => {
    const page = await api.getStaffConversations({
      pageSize: 100,
    });
    return page.items.map((c) => mapConversation(c));
  };

  const sendChatMessage = async (
    conversationId: string,
    body: string,
    internal: boolean,
  ): Promise<SupportMessage> => {
    const sent = await api.sendChatMessage(
      conversationId,
      body,
      undefined,
      internal,
    );
    return mapMessage(sent);
  };

  const setConversationStatus = async (
    conversationId: string,
    status: "open" | "waiting" | "escalated" | "resolved",
  ): Promise<void> => {
    await api.setConversationStatus(
      conversationId,
      status === "resolved" ? "CLOSED" : "OPEN",
    );
  };

  const claimConversation = async (conversationId: string): Promise<void> => {
    await api.claimConversation(conversationId);
  };

  const listStaff = async (): Promise<{ id: string; name: string }[]> => {
    const page = await api.getStaffUsers({ limit: 200 });
    return page.items.map((s) => ({
      id: s.id,
      name: s.displayName ?? s.email,
    }));
  };

  return createProductionServices({
    listConversations,
    sendMessage: sendChatMessage,
    assignConversation: claimConversation,
    resolveConversation: async (conversationId: string) => {
      await setConversationStatus(conversationId, "resolved");
    },
    listStaff,
  });
}

/* �"?�"? Note on deliberately unbound methods.

   The following SupportServices methods have no real backend equivalent and
   are NOT bound in production: getDashboard, getConfiguration/saveConfiguration,
   listDocuments/uploadDocument/deleteDocument/reprocessDocument,
   retrieveKnowledge, listWorkflows/saveWorkflow/publishWorkflow,
   listMemory/clearMemory, listScenarios/createScenario/runEvaluation,
   listActivity. Pages that call them receive SupportUnavailableError so the
   UI shows an honest unavailable/error state instead of demo data dressed as
   production.
 */
