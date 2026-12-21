import type {
  ActivityEvent,
  AgentConfiguration,
  Conversation,
  DailyMetric,
  KnowledgeDocument,
  SupportMessage,
  SupportServices,
  Workflow,
} from "./contracts";

const now = () => new Date().toISOString();

const id = () => crypto.randomUUID();

const clone = <T,>(value: T): T =>
  structuredClone(value);

export function createDemoServices(): Partial<SupportServices> {
  const conversations: Conversation[] = [
    {
      id: "demo-conversation-1",

      customer: {
        id: "demo-customer-1",
        name: "Hana Tesfaye",
        verified: true,
        previousCases: 3,
      },

      status: "escalated",
      priority: "high",
      assignedTo: null,

      createdAt: now(),
      updatedAt: now(),

      resolutionSource: null,
      resolvedAt: null,

      escalationReason:
        "Payment status requires human review.",

      caseSummary:
        "Customer reports a completed transfer that has not appeared in the recipient account.",

      taskStatus: "Awaiting human review",

      references: [
        {
          id: "demo-source-1",
          title: "Payment settlement policy",
          relevance: 0.94,
          page: 3,
        },
      ],

      toolExecutions: [
        {
          id: id(),
          name: "Transaction status lookup",
          status: "success",
          summary: "Demo transaction returned pending.",
          executedAt: now(),
        },
      ],

      messages: [
        {
          id: id(),
          role: "customer",
          body: "My transfer has not arrived yet.",
          createdAt: now(),
        },
        {
          id: id(),
          role: "assistant",
          body:
            "The transaction is still pending. I will refer this case to a support specialist.",
          createdAt: now(),
        },
      ],
    },

    {
      id: "demo-conversation-2",

      customer: {
        id: "demo-customer-2",
        name: "Daniel Bekele",
        verified: false,
        previousCases: 1,
      },

      status: "open",
      priority: "normal",
      assignedTo: null,

      createdAt: now(),
      updatedAt: now(),

      resolutionSource: null,
      resolvedAt: null,

      references: [],
      toolExecutions: [],

      messages: [
        {
          id: id(),
          role: "customer",
          body: "How do I update my account information?",
          createdAt: now(),
        },
        {
          id: id(),
          role: "assistant",
          body:
            "You can update your profile from account settings.",
          createdAt: now(),
        },
      ],
    },
  ];

  const documents: KnowledgeDocument[] = [];

  const activities: ActivityEvent[] = [];

  const workflows: Workflow[] = [
    {
      id: "demo-workflow-1",
      name: "Payment support",
      version: 1,
      published: false,

      nodes: [
        {
          id: "start",
          position: { x: 30, y: 100 },
          data: {
            label: "Customer request",
            kind: "start",
          },
          type: "input",
        },
        {
          id: "verify",
          position: { x: 280, y: 100 },
          data: {
            label: "Verify identity",
            kind: "tool",
          },
        },
        {
          id: "retrieve",
          position: { x: 530, y: 100 },
          data: {
            label: "Retrieve transaction",
            kind: "tool",
          },
        },
        {
          id: "condition",
          position: { x: 780, y: 100 },
          data: {
            label: "Check payment status",
            kind: "condition",
          },
        },
        {
          id: "resolve",
          position: { x: 1040, y: 20 },
          data: {
            label: "Resolve",
            kind: "response",
          },
          type: "output",
        },
        {
          id: "escalate",
          position: { x: 1040, y: 200 },
          data: {
            label: "Escalate",
            kind: "escalation",
          },
          type: "output",
        },
      ],

      edges: [
        {
          id: "e1",
          source: "start",
          target: "verify",
        },
        {
          id: "e2",
          source: "verify",
          target: "retrieve",
        },
        {
          id: "e3",
          source: "retrieve",
          target: "condition",
        },
        {
          id: "e4",
          source: "condition",
          target: "resolve",
          label: "Completed",
        },
        {
          id: "e5",
          source: "condition",
          target: "escalate",
          label: "Pending",
        },
      ],
    },
  ];

  let configuration: AgentConfiguration = {
    version: 1,
    name: "Yekis Support Agent",
    description: "Demonstration customer support agent",
    enabled: true,

    systemInstructions:
      "Provide accurate support using approved knowledge.",

    behaviorInstructions:
      "Confirm the customer's request before taking action.",

    tone: "Professional",
    policyConstraints:
      "Do not disclose sensitive customer information.",

    provider: "Demo",
    model: "Demo model",
    temperature: 0.3,
    maximumTokens: 1024,

    responseStyle: "Concise",
    fallbackBehavior: "Escalate to human support",

    confidenceThreshold: 0.8,
    maximumSteps: 5,
    retries: 2,

    memoryEnabled: true,
    retentionDays: 30,

    escalationThreshold: 0.6,
    escalationNotifications: true,
  };

  function findConversation(conversationId: string) {
    const conversation = conversations.find(
      (item) => item.id === conversationId,
    );

    if (!conversation) {
      throw new Error("Conversation not found.");
    }

    return conversation;
  }

  function record(type: string, description: string) {
    activities.unshift({
      id: id(),
      type,
      actor: "Demo operator",
      description,
      status: "success",
      createdAt: now(),
    });
  }

  return {
    async getDashboard(range) {
      const days = Number.parseInt(range, 10);

      const trends: DailyMetric[] = Array.from(
        { length: days },
        (_, index) => {
          const date = new Date();

          date.setDate(
            date.getDate() - days + index + 1,
          );

          return {
            date: date.toISOString().slice(0, 10),
            conversations: 80 + ((index * 19) % 65),
            aiResolved: 44 + ((index * 11) % 24),
            humanResolved: 12 + ((index * 3) % 12),
            escalated: 6 + ((index * 7) % 17),
          };
        },
      );

      return {
        totalConversations: trends.reduce(
          (sum, item) => sum + item.conversations,
          0,
        ),

        aiResolved: trends.reduce(
          (sum, item) => sum + item.aiResolved,
          0,
        ),

        humanResolved: trends.reduce(
          (sum, item) => sum + item.humanResolved,
          0,
        ),

        escalations: trends.reduce(
          (sum, item) => sum + item.escalated,
          0,
        ),

        averageResponseMs: 1250,
        satisfaction: 94.2,
        availability: 99.8,
        firstContactResolution: 76.5,
        toolSuccessRate: 98.1,
        retrievalPrecision: 91.4,

        trends,
      };
    },

    async listConversations() {
      return clone(conversations);
    },

    async sendMessage(conversationId, body, internal) {
      const conversation = findConversation(
        conversationId,
      );

      if (!body.trim()) {
        throw new Error("Message cannot be empty.");
      }

      if (conversation.status === "resolved") {
        throw new Error("Conversation is resolved.");
      }

      const message: SupportMessage = {
        id: id(),
        role: internal ? "internal" : "human",
        body: body.trim(),
        authorName: "Demo operator",
        createdAt: now(),
      };

      conversation.messages.push(message);
      conversation.updatedAt = now();

      record(
        "human_intervention",
        internal
          ? "Added an internal note."
          : "Sent a demonstration reply.",
      );

      return clone(message);
    },

    async listStaff() {
      return [
        {
          id: "demo-agent-1",
          name: "Demo operator",
        },
        {
          id: "demo-agent-2",
          name: "Support specialist",
        },
      ];
    },

    async assignConversation(conversationId, staffId) {
      const conversation = findConversation(
        conversationId,
      );

      conversation.assignedTo = staffId;

      record(
        "assignment",
        `Assigned ${conversationId} to ${staffId}.`,
      );
    },

    async resolveConversation(conversationId) {
      const conversation = findConversation(
        conversationId,
      );

      conversation.status = "resolved";
      conversation.resolutionSource = "human";
      conversation.resolvedAt = now();
      conversation.updatedAt = now();

      record(
        "resolution",
        `Resolved ${conversationId}.`,
      );
    },

    async getConfiguration() {
      return clone(configuration);
    },

    async saveConfiguration(next) {
      if (next.version !== configuration.version) {
        throw new Error(
          "Configuration has changed. Reload before saving.",
        );
      }

      configuration = {
        ...clone(next),
        version: next.version + 1,
      };

      record(
        "configuration",
        "Updated the demonstration configuration.",
      );

      return clone(configuration);
    },

    async listDocuments() {
      return clone(documents);
    },

    async uploadDocument(file, category) {
      const document: KnowledgeDocument = {
        id: id(),
        name: file.name,
        category,
        status: "uploaded",
        pages: null,
        chunks: null,
        extractionStatus: "Not processed in demo mode",
        embeddingStatus: "Unavailable",
        indexingStatus: "Unavailable",
        updatedAt: now(),
      };

      documents.unshift(document);

      record(
        "document",
        `Added demo document metadata: ${file.name}`,
      );

      return clone(document);
    },

    async deleteDocument(documentId) {
      const index = documents.findIndex(
        (item) => item.id === documentId,
      );

      if (index < 0) {
        throw new Error("Document not found.");
      }

      documents.splice(index, 1);

      record("document", "Removed demo document.");
    },

    async listWorkflows() {
      return clone(workflows);
    },

    async saveWorkflow(workflow) {
      const index = workflows.findIndex(
        (item) => item.id === workflow.id,
      );

      if (
        index >= 0 &&
        workflows[index].version !== workflow.version
      ) {
        throw new Error(
          "Workflow version conflict.",
        );
      }

      const saved: Workflow = {
        ...clone(workflow),
        version: workflow.version + 1,
        published: false,
      };

      if (index >= 0) {
        workflows[index] = saved;
      } else {
        workflows.push(saved);
      }

      record("workflow", `Saved ${saved.name}.`);

      return clone(saved);
    },

    async listActivity() {
      return clone(activities);
    },

    async listMemory() {
      return [];
    },

    async listScenarios() {
      return [];
    },

    async reprocessDocument(documentId) {
      const doc = documents.find((item) => item.id === documentId);
      if (!doc) throw new Error("Document not found.");
      doc.status = "indexed";
      doc.extractionStatus = "Simulated extraction complete";
      doc.embeddingStatus = "Unavailable in demo mode";
      doc.indexingStatus = "Metadata updated";
      doc.updatedAt = now();
      record("document", `Reprocessed demo document: ${doc.name}`);
    },

    async retrieveKnowledge(question) {
      const q = question.toLowerCase();
      if (q.includes("payment") || q.includes("transfer")) {
        return [
          {
            id: "demo-source-1",
            title: "Payment settlement policy",
            relevance: 0.94,
            page: 3,
          },
        ];
      }
      return [];
    },

    async publishWorkflow(workflowId) {
      const workflow = workflows.find((item) => item.id === workflowId);
      if (!workflow) throw new Error("Workflow not found.");
      workflow.published = true;
      record("workflow", `Published ${workflow.name} v${workflow.version}.`);
      return clone(workflow);
    },

    async clearMemory(memoryId) {
      record("memory", `Cleared memory record ${memoryId}.`);
    },

    async createScenario(scenario) {
      const created = { id: id(), ...clone(scenario) };
      record("evaluation", `Created evaluation scenario: ${created.name}`);
      return created;
    },

    async runEvaluation(scenarioId) {
      record("evaluation", `Executed demo evaluation for ${scenarioId}.`);
      return {
        id: id(),
        scenarioId,
        passed: true,
        response: "Demo evaluation passed against configured policy constraints.",
        createdAt: now(),
      };
    },
  };
}
