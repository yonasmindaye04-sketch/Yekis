import type { ReactNode } from "react";

export const TEMPLATES = [
  "classic",
  "showcase",
  "minimal",
  "studio",
  "professional",
] as const;

export const ACCENTS = [
  { id: "green", name: "Yekis Green", color: "#22c55e" },
  { id: "blue", name: "Ocean", color: "#3b82f6" },
  { id: "indigo", name: "Indigo", color: "#6366f1" },
  { id: "violet", name: "Violet", color: "#8b5cf6" },
  { id: "rose", name: "Rose", color: "#f43f5e" },
  { id: "amber", name: "Amber", color: "#d97706" },
  { id: "teal", name: "Teal", color: "#0d9488" },
  { id: "terracotta", name: "Terracotta", color: "#c65d35" },
  { id: "slate", name: "Slate", color: "#64748b" },
  { id: "mono", name: "Monochrome", color: "#909090" },
] as const;

export const COVERS = [
  "none",
  "aurora",
  "mesh",
  "horizon",
  "architecture",
  "solid",
] as const;

export const PORTFOLIO_PLACEHOLDER = "P";

export const SECTION_IDS = [
  "about",
  "featured",
  "portfolio",
  "skills",
  "services",
  "experience",
  "education",
  "certifications",
  "languages",
  "reviews",
] as const;

export const CONTENT_IDS = [
  "about",
  "services",
  "experience",
  "education",
  "certifications",
  "languages",
] as const;

export type Template = (typeof TEMPLATES)[number];
export type Accent = (typeof ACCENTS)[number]["id"];
export type Cover = (typeof COVERS)[number] | "custom";
export type SectionId = (typeof SECTION_IDS)[number];
export type ContentSection = (typeof CONTENT_IDS)[number];

export const SECTION_ORDER: readonly SectionId[] = SECTION_IDS;

export const TEMPLATE_FIRST: Record<Template, SectionId[]> = {
  classic: ["about", "featured", "portfolio", "skills"],
  showcase: ["featured", "portfolio", "about", "skills"],
  minimal: ["about", "portfolio", "skills"],
  studio: ["featured", "portfolio", "services", "about"],
  professional: ["about", "experience", "education", "skills"],
};

export interface StudioMedia {
  id: string;
  url: string;
  alt: string;
  file?: File;
}

export interface StudioProject {
  id: string;
  title: string;
  summary: string;
  description: string;
  category: string;
  role: string;
  tools: string;
  challenge: string;
  solution: string;
  outcome: string;
  featured: boolean;
  cover?: StudioMedia;
  gallery: StudioMedia[];
}

export interface StudioProfile {
  id: string;
  displayName: string;
  avatarUrl?: string | null;
  primarySkill?: string;
  verified: boolean;
  verificationLabel?: string;
  available: boolean;
  skills: Array<{
    id: string;
    name: string;
    primary?: boolean;
  }>;
  stats?: {
    rating: number | null;
    reviewCount: number;
    jobsCompleted: number;
    earnedRange: string;
    memberSince: string;
  };
}

export interface StudioDraft {
  version: 1;
  template: Template;
  accent: Accent;
  density: "compact" | "balanced" | "spacious";
  typography: "modern" | "editorial" | "technical";
  avatarShape: "circle" | "rounded";
  mediaShape: "sharp" | "soft" | "rounded";
  portfolioLayout: "grid" | "list" | "featured";
  headline: string;
  cover: {
    preset: Cover;
    height: "small" | "medium" | "large";
    position: number;
    media?: StudioMedia;
  };
  content: Record<ContentSection, string>;
  sections: Array<{
    id: SectionId;
    visible: boolean;
  }>;
  projects: StudioProject[];
}

export interface StudioPersistence {
  saveDraft: (
    draft: StudioDraft,
    revision: number | null,
  ) => Promise<{
    draft: StudioDraft;
    revision: number;
  }>;
  publish: (
    revision: number,
    note?: string,
  ) => Promise<{
    draft: StudioDraft;
    revision: number;
  }>;
  uploadImage?: (file: File) => Promise<StudioMedia>;
  /** Restores a previously published snapshot into the working draft. */
  loadRevisions?: () => Promise<StudioRevision[]>;
  restoreRevision?: (
    revisionId: string,
    revision: number | null,
  ) => Promise<{ draft: StudioDraft; revision: number }>;
  savedRevision?: StudioDraft;
}

export interface StudioRevision {
  id: string;
  revision: number;
  note: string | null;
  publishedAt: string;
  draft: StudioDraft;
}

export interface ProfileStudioProps {
  profile: StudioProfile;
  initialDraft: StudioDraft;
  initialRevision?: number | null;
  reviews?: ReactNode;
  actions?: ReactNode;
  persistence?: StudioPersistence;
  onBack?: () => void;
  onPublished?: (draft: StudioDraft) => void;
}
