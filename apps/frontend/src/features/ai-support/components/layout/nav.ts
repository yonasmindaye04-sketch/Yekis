import {
  LayoutDashboard,
  MessagesSquare,
  UserRoundCheck,
  BarChart3,
  SlidersHorizontal,
  BookOpen,
  GitBranch,
  Brain,
  FlaskConical,
  ShieldCheck,
  ScrollText,
  Settings,
  MessageSquareText,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";

export type RouteId =
  | "overview"
  | "conversations"
  | "handoff"
  | "analytics"
  | "insights"
  | "config"
  | "knowledge"
  | "workflows"
  | "memory"
  | "testing"
  | "security"
  | "logs"
  | "settings";

export type NavItem = {
  id: RouteId;
  label: string;
  icon: LucideIcon;
  description: string;
};

export type NavGroup = {
  title: string;
  items: NavItem[];
};

export const navGroups: NavGroup[] = [
  {
    title: "Workspace",
    items: [
      {
        id: "overview",
        label: "Overview",
        icon: LayoutDashboard,
        description: "Operational overview of the AI support agent",
      },
      {
        id: "conversations",
        label: "Conversations",
        icon: MessagesSquare,
        description: "Review, assist and manage customer conversations",
      },
      {
        id: "handoff",
        label: "Human Handoff",
        icon: UserRoundCheck,
        description: "Escalated cases awaiting a human agent",
      },
      {
        id: "analytics",
        label: "Analytics",
        icon: BarChart3,
        description: "Performance, quality and containment reporting",
      },
    ],
  },
  {
    title: "Agent Management",
    items: [
      {
        id: "config",
        label: "Agent Configuration",
        icon: SlidersHorizontal,
        description: "Instructions, model, tools and behaviour settings",
      },
      {
        id: "insights",
        label: "Question Insights",
        icon: MessageSquareText,
        description: "What members ask, and what the corpus does not answer",
      },
      {
        id: "knowledge",
        label: "Knowledge Base",
        icon: BookOpen,
        description: "Documents, collections and retrieval readiness",
      },
      {
        id: "workflows",
        label: "Workflows & Tools",
        icon: GitBranch,
        description: "Build automations and manage tool access",
      },
      {
        id: "memory",
        label: "Memory & Context",
        icon: Brain,
        description: "Conversation sessions and persistent customer context",
      },
    ],
  },
  {
    title: "Quality & System",
    items: [
      {
        id: "testing",
        label: "Testing & Evaluation",
        icon: FlaskConical,
        description: "Test scenarios, suites and model comparisons",
      },
      {
        id: "security",
        label: "Security & Permissions",
        icon: ShieldCheck,
        description: "Roles, grants, approvals and security events",
      },
      {
        id: "logs",
        label: "Activity Logs",
        icon: ScrollText,
        description: "Audit trail of every agent and human action",
      },
      {
        id: "settings",
        label: "Settings",
        icon: Settings,
        description: "Workspace, integration and retention settings",
      },
    ],
  },
];

export const allNavItems: NavItem[] = navGroups.flatMap((g) => g.items);

export const routeMeta: Record<RouteId, { title: string; subtitle: string }> = {
  overview: {
    title: "Overview",
    subtitle: "Live operational health of your AI support agent",
  },
  conversations: {
    title: "Conversations",
    subtitle: "Supervise every customer conversation in real time",
  },
  handoff: {
    title: "Human Handoff",
    subtitle: "Escalated cases and human resolution queue",
  },
  analytics: {
    title: "Analytics",
    subtitle: "Quality, containment and performance reporting",
  },
  insights: {
    title: "Question Insights",
    subtitle: "What members ask YekisBot, and where the knowledge base falls short",
  },
  config: {
    title: "Agent Configuration",
    subtitle: "Define how the agent behaves, thinks and acts",
  },
  knowledge: {
    title: "Knowledge Base",
    subtitle: "Everything the agent knows, and whether it is searchable",
  },
  workflows: {
    title: "Workflows & Tools",
    subtitle: "Automate repeatable work and grant safe tool access",
  },
  memory: {
    title: "Memory & Context",
    subtitle: "Short-term sessions and long-term customer context",
  },
  testing: {
    title: "Testing & Evaluation",
    subtitle: "Prove quality before you publish",
  },
  security: {
    title: "Security & Permissions",
    subtitle: "Who can do what, and what has been touched",
  },
  logs: {
    title: "Activity Logs",
    subtitle: "A complete, searchable audit of agent and human activity",
  },
  settings: {
    title: "Settings",
    subtitle: "Workspace configuration and platform preferences",
  },
};
