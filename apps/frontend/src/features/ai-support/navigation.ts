import {
  Activity,
  BarChart3,
  BookOpen,
  Bot,
  Database,
  GitBranch,
  LayoutDashboard,
  MessageSquare,
  Settings,
  ShieldCheck,
  TestTube2,
  UserCheck,
} from "lucide-react";

export interface NavItem {
  path: string;
  label: string;
  icon: typeof LayoutDashboard;
  capability?: string;
}

export const SUPPORT_NAV_ITEMS: NavItem[] = [
  { path: "overview", label: "Overview", icon: LayoutDashboard },
  { path: "conversations", label: "Conversations", icon: MessageSquare, capability: "conversations.view" },
  { path: "handoff", label: "Human Handoff", icon: UserCheck, capability: "escalations.view" },
  { path: "analytics", label: "Analytics", icon: BarChart3 },
  { path: "configuration", label: "Configuration", icon: Bot },
  { path: "knowledge", label: "Knowledge Base", icon: BookOpen },
  { path: "workflows", label: "Workflows", icon: GitBranch },
  { path: "memory", label: "Memory", icon: Database },
  { path: "evaluation", label: "Evaluation", icon: TestTube2 },
  { path: "security", label: "Security", icon: ShieldCheck },
  { path: "activity", label: "Activity Log", icon: Activity },
  { path: "settings", label: "Settings", icon: Settings },
];
