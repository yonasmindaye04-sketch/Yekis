import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * The publish pipeline's contract, without a database, Redis or Telegram:
 *
 *  - the kill switch really stops posts (and enqueues nothing);
 *  - a brief that is no longer OPEN is never announced;
 *  - a bot that is not running is reported as skipped, not as a crash;
 *  - the queue add is deterministic so a retry cannot double-post;
 *  - gig moderation does not announce anything (the pipeline is jobs-only).
 */
const mocks = vi.hoisted(() => ({
  env: {
    PUBLISH_CHANNEL_ANNOUNCEMENTS: true,
    PUBLISHING_ALLOWED_CHANNELS: "@yekis_channel",
    PUBLISHING_JOB_CHAT_ID: "@yekis_jobs",
    FRONTEND_URL: "https://app.yekis.test",
  },
  prisma: {
    job: { findUnique: vi.fn() },
    gig: { findUnique: vi.fn() },
  },
  queueAdd: vi.fn(),
  getBot: vi.fn(),
  sendMessage: vi.fn(),
}));

vi.mock("../src/config/env.js", () => ({ env: mocks.env }));
vi.mock("../src/lib/prisma.js", () => ({ prisma: mocks.prisma }));
vi.mock("../src/lib/logger.js", () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));
vi.mock("../src/queue/queues.js", () => ({
  publishingQueue: { add: mocks.queueAdd },
}));
vi.mock("../src/modules/bot/bot.service.js", () => ({ getBot: mocks.getBot }));

const { announcePublishedJob, enqueueJobAnnouncement, hasAnnouncementTarget } = await import(
  "../src/modules/publishing/publishing.service.js"
);

const openBrief = {
  id: "job-1",
  title: "Landing page",
  description: "One responsive page.",
  category: "WEB_APP_DEVELOPMENT",
  status: "OPEN",
  budgetMinMinor: 100_000,
  budgetMaxMinor: 200_000,
  deadline: new Date("2026-12-01T00:00:00.000Z"),
};

beforeEach(() => {
  vi.clearAllMocks();
  mocks.env.PUBLISH_CHANNEL_ANNOUNCEMENTS = true;
  mocks.env.PUBLISHING_ALLOWED_CHANNELS = "@yekis_channel";
  mocks.env.PUBLISHING_JOB_CHAT_ID = "@yekis_jobs";
  mocks.queueAdd.mockResolvedValue({ id: "job-1" });
  mocks.sendMessage.mockResolvedValue({ message_id: 42 });
  mocks.getBot.mockReturnValue({ api: { sendMessage: mocks.sendMessage } });
});

afterEach(() => {
  vi.useRealTimers();
});

describe("hasAnnouncementTarget", () => {
  it("is false while the pipeline is off", () => {
    mocks.env.PUBLISH_CHANNEL_ANNOUNCEMENTS = false;
    expect(hasAnnouncementTarget()).toBe(false);
  });

  it("is false when nothing is configured", () => {
    mocks.env.PUBLISHING_ALLOWED_CHANNELS = "";
    mocks.env.PUBLISHING_JOB_CHAT_ID = "";
    expect(hasAnnouncementTarget()).toBe(false);
  });

  it("is true when only the discussion group is configured", () => {
    mocks.env.PUBLISHING_ALLOWED_CHANNELS = "";
    expect(hasAnnouncementTarget()).toBe(true);
  });
});

describe("enqueueJobAnnouncement", () => {
  it("adds one deterministic job when a target exists", async () => {
    await expect(enqueueJobAnnouncement("job-1")).resolves.toBe(true);
    expect(mocks.queueAdd).toHaveBeenCalledTimes(1);
    const [name, data, opts] = mocks.queueAdd.mock.calls[0];
    expect(name).toBe("job-published");
    expect(data).toEqual({ jobId: "job-1" });
    // Same id on a retry or double submit -> BullMQ keeps one job.
    expect(opts.jobId).toBe("publish-job-job-1");
  });

  it("queues nothing while the pipeline is off", async () => {
    mocks.env.PUBLISH_CHANNEL_ANNOUNCEMENTS = false;
    await expect(enqueueJobAnnouncement("job-1")).resolves.toBe(false);
    expect(mocks.queueAdd).not.toHaveBeenCalled();
  });

  it("swallows a queue outage so posting a brief still succeeds", async () => {
    mocks.queueAdd.mockRejectedValue(new Error("redis down"));
    await expect(enqueueJobAnnouncement("job-1")).resolves.toBe(false);
  });
});

describe("announcePublishedJob", () => {
  it("posts a brief to the channels and the discussion group", async () => {
    mocks.prisma.job.findUnique.mockResolvedValue(openBrief);

    const result = await announcePublishedJob("job-1");

    expect(result).toEqual({ posted: 2, failed: 0, skipped: 0 });
    expect(mocks.sendMessage.mock.calls.map((call) => call[0])).toEqual([
      "@yekis_channel",
      "@yekis_jobs",
    ]);
    const [, text, options] = mocks.sendMessage.mock.calls[0];
    expect(text).toContain("<b>New brief: Landing page</b>");
    expect(text).toContain("Budget: 1,000 ETB - 2,000 ETB");
    expect(options.parse_mode).toBe("HTML");
    expect(options.reply_markup.inline_keyboard[0][0]).toEqual({
      text: "View the brief",
      url: "https://app.yekis.test/#/app/jobs",
    });
  });

  it("posts nothing while the pipeline is off, even for an open brief", async () => {
    mocks.env.PUBLISH_CHANNEL_ANNOUNCEMENTS = false;
    await expect(announcePublishedJob("job-1")).resolves.toEqual({
      posted: 0,
      failed: 0,
      skipped: 0,
    });
    expect(mocks.prisma.job.findUnique).not.toHaveBeenCalled();
    expect(mocks.sendMessage).not.toHaveBeenCalled();
  });

  it("refuses to announce a brief that is no longer OPEN", async () => {
    mocks.prisma.job.findUnique.mockResolvedValue({ ...openBrief, status: "IN_PROGRESS" });
    await expect(announcePublishedJob("job-1")).resolves.toEqual({
      posted: 0,
      failed: 0,
      skipped: 0,
    });
    expect(mocks.sendMessage).not.toHaveBeenCalled();
  });

  it("refuses to announce a brief that no longer exists", async () => {
    mocks.prisma.job.findUnique.mockResolvedValue(null);
    await expect(announcePublishedJob("job-1")).resolves.toEqual({
      posted: 0,
      failed: 0,
      skipped: 0,
    });
  });

  it("reports a stopped bot as skipped rather than throwing", async () => {
    mocks.getBot.mockReturnValue(null);
    mocks.prisma.job.findUnique.mockResolvedValue(openBrief);

    await expect(announcePublishedJob("job-1")).resolves.toEqual({
      posted: 0,
      failed: 0,
      skipped: 2,
    });
  });

  it("counts a refused post as failed and keeps going to the next target", async () => {
    mocks.prisma.job.findUnique.mockResolvedValue(openBrief);
    mocks.sendMessage
      .mockRejectedValueOnce(Object.assign(new Error("Bad Request: chat not found"), { error_code: 400 }))
      .mockResolvedValueOnce({ message_id: 7 });

    await expect(announcePublishedJob("job-1")).resolves.toEqual({
      posted: 1,
      failed: 1,
      skipped: 0,
    });
  });

  it("retries once after a 429 and still counts the post as sent", async () => {
    vi.useFakeTimers();
    mocks.prisma.job.findUnique.mockResolvedValue(openBrief);
    // One target, to keep this focused on the retry.
    mocks.env.PUBLISHING_JOB_CHAT_ID = "";
    mocks.sendMessage
      .mockRejectedValueOnce(
        Object.assign(new Error("Too Many Requests"), {
          error_code: 429,
          parameters: { retry_after: 1 },
        }),
      )
      .mockResolvedValueOnce({ message_id: 9 });

    const pending = announcePublishedJob("job-1");
    await vi.advanceTimersByTimeAsync(1_000);
    await expect(pending).resolves.toEqual({ posted: 1, failed: 0, skipped: 0 });
    expect(mocks.sendMessage).toHaveBeenCalledTimes(2);
  });
});

describe("scope", () => {
  it("gig moderation does not enqueue an announcement", () => {
    // The pipeline is jobs-only. A gig approval that starts posting in the
    // channels would be a behaviour change nobody asked for, so the coupling is
    // asserted at the source, where a future import would show up.
    // fileURLToPath, not `.pathname`: on Windows the latter yields "C:\C:\…".
    const source = readFileSync(
      join(fileURLToPath(new URL(".", import.meta.url)), "..", "src", "modules", "gigs", "gig.service.ts"),
      "utf8",
    );
    expect(source).not.toContain("publishing/publishing.service");
    expect(source).not.toContain("enqueueJobAnnouncement");
  });
});
