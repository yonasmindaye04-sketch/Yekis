// === IMPORTS ===
import { buildWebAppUrl } from "./utils/deepLink.js";
import { escapeTelegramHtml } from "./broadcast.message.js";

/**
 * Pure helpers behind the publish pipeline: what a job brief looks like once it
 * is rendered for the Telegram channels, and which targets it is delivered to.
 *
 * Kept free of Prisma and grammY calls so the rules that decide WHERE a brief is
 * announced and WHAT the announcement says are unit-testable without a database
 * or a network — the same split as `broadcast.message.ts`.
 *
 * Scope: job briefs only. Gigs are deliberately not part of this pipeline; a
 * listing that needs an announcement in future gets its own formatter here, not
 * a second delivery path.
 */

// === TYPES ===
/** The fields an announcement needs; deliberately narrower than the Job row. */
export interface PublishableJob {
  /** Row id, used for the deep link and the queue job id only. */
  id: string;
  title: string;
  description: string;
  category: string;
  budgetMinMinor: number;
  budgetMaxMinor: number;
  /** ISO date (or Date) the work is due. */
  deadline?: Date | string | null;
}

export interface AnnouncementTargets {
  /** Configured channels the announcement may be posted to, in order. */
  channels: readonly string[];
  /** Configured discussion group that a brief is cross-posted to. */
  jobGroup: string | null;
}

export interface Announcement {
  /** Telegram HTML body. */
  text: string;
  /** Deep link into the member-facing app, when FRONTEND_URL is usable. */
  linkUrl: string | null;
  /** Label for the inline button, matching the app's actual URL shape. */
  linkLabel: string | null;
}

// === COPY ===
const CATEGORY_LABEL: Record<string, string> = {
  WEB_APP_DEVELOPMENT: "Web and app development",
  GRAPHIC_DESIGN: "Graphic design",
  DIGITAL_MARKETING: "Digital marketing",
  CONTENT_WRITING: "Content writing",
  TRANSLATION: "Translation",
  DATA_ENTRY: "Data entry",
  VIDEO_PRODUCTION: "Video production",
  ACCOUNTING_BOOKKEEPING: "Accounting & bookkeeping",
  LEGAL_RESEARCH: "Legal research",
  DATA_ANALYTICS: "Data analytics",
};

/** How much of the description a post shows before it is cut. */
export const ANNOUNCEMENT_PREVIEW_LENGTH = 320;

// === TARGETS ===
/**
 * The channels and group a new brief is announced in.
 *
 * Channels come from `PUBLISHING_ALLOWED_CHANNELS`, the allow-list the
 * broadcast center already uses, and only while `PUBLISHING_ENABLED` is on. The
 * dedicated job group (`PUBLISHING_JOB_CHAT_ID`) is accepted even when it is not
 * repeated in the allow-list: it is its own setting, not a free-form target,
 * and requiring operators to write the same id twice is how one of the two
 * silently ends up empty.
 */
export function resolveAnnouncementTargets(input: {
  enabled: boolean;
  allowedChannels: string | undefined;
  jobChatId?: string | undefined;
  parseChannels: (raw: string | undefined) => string[];
  isChannelTarget: (value: string) => boolean;
  findChannelTarget: (target: string, allowed: readonly string[]) => string | null;
}): AnnouncementTargets {
  if (!input.enabled) return { channels: [], jobGroup: null };

  const channels = input.parseChannels(input.allowedChannels);

  const rawGroup = (input.jobChatId ?? "").trim();
  let jobGroup: string | null = null;
  if (rawGroup && input.isChannelTarget(rawGroup)) {
    // Store the allow-listed spelling so the same channel written two ways does
    // not produce two targets and two duplicate posts.
    jobGroup = input.findChannelTarget(rawGroup, channels) ?? rawGroup;
  }

  return { channels, jobGroup };
}

/**
 * The chats one brief is announced in. An empty result means "post nothing".
 *
 * A job group that is also listed as a channel must not receive the same post
 * twice: usernames are case-insensitive on Telegram, so comparison is too.
 */
export function announcementTargets(targets: AnnouncementTargets): string[] {
  const chats = [...targets.channels];
  if (targets.jobGroup) chats.push(targets.jobGroup);

  const seen = new Set<string>();
  const unique: string[] = [];
  for (const chat of chats) {
    const key = chat.startsWith("@") ? chat.toLowerCase() : chat;
    if (seen.has(key)) continue;
    seen.add(key);
    unique.push(chat);
  }
  return unique;
}

// === RENDERING ===
/**
 * Whole ETB, compactly.
 *
 * Budgets are stored in minor units (santim) and a channel reader only needs the
 * order of magnitude, so 450 000 becomes "4,500 ETB".
 */
export function formatEtb(minor: number): string {
  return `${Math.round(minor / 100).toLocaleString("en-US")} ETB`;
}

/** Budget as a range, a floor, or nothing when the brief has no budget. */
export function formatPriceRange(
  minMinor?: number | null,
  maxMinor?: number | null,
): string | null {
  if (minMinor == null || !Number.isFinite(minMinor)) return null;
  if (maxMinor != null && Number.isFinite(maxMinor) && maxMinor > minMinor) {
    return `${formatEtb(minMinor)} - ${formatEtb(maxMinor)}`;
  }
  return `${formatEtb(minMinor)}+`;
}

function formatDeadline(deadline?: Date | string | null): string | null {
  if (!deadline) return null;
  const date = deadline instanceof Date ? deadline : new Date(deadline);
  if (Number.isNaN(date.getTime())) return null;
  return date.toLocaleDateString("en-GB", {
    year: "numeric",
    month: "short",
    day: "numeric",
    timeZone: "Africa/Addis_Ababa",
  });
}

/**
 * Cuts a description to a preview on a word boundary.
 *
 * A hard slice leaves the reader with half a word; the Telegram limit is a
 * failure mode, not a typographic rule.
 */
export function previewDescription(
  description: string,
  limit = ANNOUNCEMENT_PREVIEW_LENGTH,
): string {
  const collapsed = description.replace(/\s+/g, " ").trim();
  if (collapsed.length <= limit) return collapsed;

  const cut = collapsed.slice(0, limit);
  const lastSpace = cut.lastIndexOf(" ");
  const base = lastSpace > limit * 0.6 ? cut.slice(0, lastSpace) : cut;
  return `${base.trimEnd()}...`;
}

/**
 * The link a channel reader can actually open.
 *
 * The pipeline fires from a client's post, but the post is read on a phone, so
 * it points at the workspace jobs view (`#/app/jobs`) the members use rather
 * than the Mini App route (`/jobs/:id`) the bot's own replies use, which the
 * browser SPA does not serve. Returns null when FRONTEND_URL is not a URL,
 * because a button with an unusable URL fails the WHOLE send in Telegram, not
 * just the button.
 */
export function announcementLink(): { url: string | null; label: string | null } {
  const url = buildWebAppUrl("/#/app/jobs");
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
      return { url: null, label: null };
    }
  } catch {
    return { url: null, label: null };
  }
  return { url, label: "View the brief" };
}

/**
 * Renders one job brief as a channel post.
 *
 * Always escaped: the post is sent with `parse_mode: "HTML"`, and a title
 * containing `<` or `&` would otherwise make Telegram reject the whole message
 * with "can't parse entities". The heading is the only bold element.
 */
export function formatJobAnnouncement(job: PublishableJob): Announcement {
  const link = announcementLink();
  const lines: string[] = [
    `<b>New brief: ${escapeTelegramHtml(job.title)}</b>`,
    escapeTelegramHtml(CATEGORY_LABEL[job.category] ?? job.category),
  ];

  const price = formatPriceRange(job.budgetMinMinor, job.budgetMaxMinor);
  if (price) lines.push(`Budget: ${escapeTelegramHtml(price)}`);

  const deadline = formatDeadline(job.deadline);
  if (deadline) lines.push(`Deadline: ${escapeTelegramHtml(deadline)}`);

  const preview = previewDescription(job.description);
  if (preview) lines.push("", escapeTelegramHtml(preview));

  return { text: lines.join("\n"), linkUrl: link.url, linkLabel: link.label };
}
