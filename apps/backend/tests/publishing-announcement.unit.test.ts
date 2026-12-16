import { describe, expect, it } from "vitest";
import {
  ANNOUNCEMENT_PREVIEW_LENGTH,
  announcementTargets,
  formatEtb,
  formatJobAnnouncement,
  formatPriceRange,
  previewDescription,
  resolveAnnouncementTargets,
  type AnnouncementTargets,
} from "../src/modules/bot/publishing.announcement.js";
import {
  findChannelTarget,
  isChannelTarget,
  parseChannelTargets,
} from "../src/modules/bot/broadcast.message.js";

/**
 * The publish pipeline's decisions, without a database, a queue or Telegram:
 * where a posted brief is announced and what the post says. The pipeline covers
 * job briefs only; gigs are not announced.
 */
const parse = (raw: string | undefined) => parseChannelTargets(raw);

function targets(input: {
  enabled?: boolean;
  allowedChannels?: string;
  jobChatId?: string;
}): AnnouncementTargets {
  return resolveAnnouncementTargets({
    enabled: input.enabled ?? true,
    allowedChannels: input.allowedChannels,
    jobChatId: input.jobChatId,
    parseChannels: parse,
    isChannelTarget,
    findChannelTarget,
  });
}

describe("resolveAnnouncementTargets", () => {
  it("posts nowhere while the pipeline is switched off", () => {
    expect(
      targets({ enabled: false, allowedChannels: "@yekis_channel", jobChatId: "@yekis_jobs" }),
    ).toEqual({ channels: [], jobGroup: null });
  });

  it("drops a typo instead of posting into it", () => {
    const resolved = targets({ allowedChannels: "yekis_channel, , @yekis_channel, -1001234567890" });
    expect(resolved.channels).toEqual(["@yekis_channel", "-1001234567890"]);
  });

  it("keeps one entry per channel when the same channel is written in two cases", () => {
    expect(targets({ allowedChannels: "@Yekis_Channel,@yekis_channel" }).channels).toEqual([
      "@Yekis_Channel",
    ]);
  });

  it("ignores an unusable job group id", () => {
    expect(targets({ allowedChannels: "@yekis_channel", jobChatId: "not a chat" }).jobGroup).toBeNull();
  });

  it("accepts a job group that is not repeated in the channel allow-list", () => {
    // The group is its own setting; making operators write the id twice is how
    // one of the two silently ends up empty.
    expect(targets({ allowedChannels: "@yekis_channel", jobChatId: "@yekis_jobs" }).jobGroup).toBe(
      "@yekis_jobs",
    );
  });

  it("normalises the job group to the allow-listed spelling", () => {
    const resolved = targets({ allowedChannels: "@Yekis_Jobs", jobChatId: "@yekis_jobs" });
    expect(resolved.jobGroup).toBe("@Yekis_Jobs");
  });
});

describe("announcementTargets", () => {
  it("posts to the channels and the discussion group", () => {
    expect(
      announcementTargets({ channels: ["@yekis_channel"], jobGroup: "@yekis_jobs" }),
    ).toEqual(["@yekis_channel", "@yekis_jobs"]);
  });

  it("never posts the same brief twice when the group is also a channel", () => {
    expect(
      announcementTargets({ channels: ["@yekis_channel", "@Yekis_Jobs"], jobGroup: "@yekis_jobs" }),
    ).toEqual(["@yekis_channel", "@Yekis_Jobs"]);
  });

  it("returns nothing when no target is configured", () => {
    expect(announcementTargets({ channels: [], jobGroup: null })).toEqual([]);
  });
});

describe("formatEtb / formatPriceRange", () => {
  it("prints minor units as whole ETB", () => {
    expect(formatEtb(450_000)).toBe("4,500 ETB");
  });

  it("prints a range when there is one", () => {
    expect(formatPriceRange(300_000, 600_000)).toBe("3,000 ETB - 6,000 ETB");
  });

  it("prints a floor when the brief advertises one number", () => {
    expect(formatPriceRange(120_000, null)).toBe("1,200 ETB+");
    expect(formatPriceRange(120_000, 120_000)).toBe("1,200 ETB+");
  });

  it("prints nothing when the brief has no budget", () => {
    expect(formatPriceRange(null, null)).toBeNull();
    expect(formatPriceRange(undefined, 100)).toBeNull();
  });
});

describe("previewDescription", () => {
  it("collapses whitespace and keeps short copy whole", () => {
    expect(previewDescription("  A   short\nbrief  ")).toBe("A short brief");
  });

  it("cuts on a word boundary rather than mid-word", () => {
    const words = Array.from({ length: 200 }, (_, i) => `word${i}`).join(" ");
    const preview = previewDescription(words, 40);
    expect(preview.length).toBeLessThanOrEqual(43);
    expect(preview.endsWith("...")).toBe(true);
    expect(preview).not.toMatch(/wor\.\.\.$/);
  });

  it("is capped at the default budget", () => {
    const preview = previewDescription("x".repeat(ANNOUNCEMENT_PREVIEW_LENGTH * 2));
    expect(preview.length).toBeLessThanOrEqual(ANNOUNCEMENT_PREVIEW_LENGTH + 3);
  });
});

describe("formatJobAnnouncement", () => {
  const job = {
    id: "job-1",
    title: "Build a <landing> page & wire the forms",
    description: "Six sections, responsive, with a working contact form.",
    category: "WEB_APP_DEVELOPMENT",
    budgetMinMinor: 300_000,
    budgetMaxMinor: 600_000,
    deadline: new Date("2026-12-01T00:00:00.000Z"),
  };

  it("escapes the title so Telegram can parse the message", () => {
    const { text } = formatJobAnnouncement(job);
    expect(text).toContain(
      "<b>New brief: Build a &lt;landing&gt; page &amp; wire the forms</b>",
    );
    expect(text).not.toContain("<landing>");
  });

  it("prints the category, budget, deadline and preview", () => {
    const { text } = formatJobAnnouncement(job);
    expect(text).toContain("Web and app development");
    expect(text).toContain("Budget: 3,000 ETB - 6,000 ETB");
    // Rendered in Africa/Addis_Ababa: 2026-12-01T00:00Z is 03:00 on the 1st.
    expect(text).toContain("Deadline: 1 Dec 2026");
    expect(text).toContain("Six sections, responsive, with a working contact form.");
  });

  it("links to the workspace jobs view, not the Mini App route", () => {
    const { linkUrl, linkLabel } = formatJobAnnouncement(job);
    expect(linkUrl).toMatch(/#\/app\/jobs$/);
    expect(linkLabel).toBe("View the brief");
  });

  it("omits lines a brief cannot fill", () => {
    const { text } = formatJobAnnouncement({ ...job, description: "", deadline: null });
    expect(text).not.toContain("Deadline:");
    // heading, category, budget — and no trailing blank preview line.
    expect(text.split("\n")).toHaveLength(3);
  });

  it("falls back to the raw category code rather than dropping the line", () => {
    const { text } = formatJobAnnouncement({ ...job, category: "SOMETHING_NEW" });
    expect(text).toContain("SOMETHING_NEW");
  });
});
