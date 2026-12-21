import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  ProfileRenderer,
  ProfileStudio,
  createStudioDraft,
} from "../src/profile/ProfileStudio";
import type { StudioDraft, StudioProfile } from "../src/profile/studioTypes";
import { ProfileStudioPage } from "../src/profile/ProfileStudioPage";
import { api } from "../src/api/client";
import { LanguageProvider } from "../src/i18n";
import { ThemeProvider } from "../src/theme/ThemeContext";
import { installMockDom } from "./helpers/domHarness";

async function flush() {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

const profile: StudioProfile = {
  id: "member-1",
  displayName: "Mahi Studio",
  avatarUrl: null,
  primarySkill: "Web Development",
  verified: true,
  verificationLabel: "Tier 1 verified",
  available: true,
  skills: [{ id: "skill-1", name: "Web Development", primary: true }],
  stats: {
    rating: 4.8,
    reviewCount: 2,
    jobsCompleted: 7,
    earnedRange: "50K+ ETB",
    memberSince: "2025-01-01T00:00:00.000Z",
  },
};

const draft: StudioDraft = {
  ...createStudioDraft(),
  template: "showcase",
  accent: "teal",
  headline: "I build fast storefronts for Ethiopian brands",
  about: "Seven years of React and TypeScript delivery.",
  projects: [
    {
      id: "project-1",
      title: "Coffee Export Storefront",
      summary: "A bilingual storefront with offline invoices and rider dispatch.",
      category: "Web Development",
      role: "Lead engineer",
      outcome: "42% faster checkout",
      url: "https://example.com/work/coffee",
      featured: true,
      cover: {
        id: "media-1",
        url: "/api/v1/users/studio/media/media-1",
        alt: "Storefront home page",
      },
      gallery: [],
    },
  ],
};

describe("ProfileRenderer", () => {
  let root: Root | null = null;

  afterEach(async () => {
    if (root) {
      await act(async () => {
        root?.unmount();
      });
      root = null;
    }
  });

  it("renders the published snapshot, keeps reviews visible and keeps platform actions outside the layout", async () => {
    const { container } = installMockDom();
    root = createRoot(container as unknown as Element);
    await act(async () => {
      root!.render(
        <LanguageProvider>
          <ThemeProvider>
            <ProfileRenderer
              profile={profile}
              draft={draft}
              reviews={<p>Review from a verified client</p>}
              actions={<button type="button">Report profile</button>}
            />
          </ThemeProvider>
        </LanguageProvider>,
      );
    });
    await flush();

    const text = container.textContent ?? "";
    expect(text).toContain("Mahi Studio");
    expect(text).toContain("Coffee Export Storefront");
    expect(text).toContain("Review from a verified client");
    expect(text).toContain("Report profile");
    expect(container.querySelector(".ys-project-image")?.querySelector("img")).toBeTruthy();
  });
});

describe("ProfileStudioPage integration", () => {
  let root: Root | null = null;

  beforeEach(() => {
    vi.restoreAllMocks();
  });

  afterEach(async () => {
    if (root) {
      await act(async () => {
        root?.unmount();
      });
      root = null;
    }
  });

  it("loads the workspace, saves a draft through the API adapter and publishes an explicit revision", async () => {
    const { container } = installMockDom();
    const win = globalThis.window as unknown as {
      setTimeout: typeof setTimeout;
      clearTimeout: typeof clearTimeout;
    };
    win.setTimeout = globalThis.setTimeout;
    win.clearTimeout = globalThis.clearTimeout;
    vi.spyOn(api, "getSelfProfile").mockResolvedValue({
      id: "member-1",
      displayName: "Mahi Studio",
      avatarUrl: null,
      primarySkillId: "skill-1",
      skills: [{ id: "skill-1", nameEn: "Web Development" }],
      isAvailableForWork: true,
      kyc: { status: "VERIFIED", tier: "TIER_1" },
      stats: {
        rating: { average: 4.8, count: 2 },
        jobsCompleted: 7,
        earnedRange: "50K+ ETB",
        memberSince: "2025-01-01T00:00:00.000Z",
      },
    } as never);
    vi.spyOn(api, "getProfileStudio").mockResolvedValue({
      draft,
      revision: 2,
      publishedRevision: null,
      publishedAt: null,
      profileVisibility: "PUBLIC",
      moderationHidden: false,
      moderationHiddenReason: null,
      media: [],
    } as never);
    vi.spyOn(api, "getReviews").mockResolvedValue({ items: [] } as never);
    const saveDraft = vi.spyOn(api, "saveProfileStudioDraft").mockResolvedValue({
      draft: { ...draft, headline: "Autosaved headline" },
      revision: 3,
    } as never);
    const publish = vi.spyOn(api, "publishProfileStudio").mockResolvedValue({
      draft: { ...draft, headline: "Autosaved headline" },
      revision: 3,
      publishedRevision: 1,
      publishedAt: "2026-12-20T10:00:00.000Z",
    } as never);

    root = createRoot(container as unknown as Element);
    await act(async () => {
      root!.render(
        <LanguageProvider>
          <ThemeProvider>
            <ProfileStudioPage onBack={() => undefined} />
          </ThemeProvider>
        </LanguageProvider>,
      );
    });
    await flush();

    expect(container.textContent).toContain("Profile Studio");
    expect(container.querySelector(".ys-workspace")).toBeTruthy();

    const templateButton = Array.from(container.querySelectorAll("button")).find(
      (button) => (button.textContent ?? "").trim() === "Minimal",
    );
    expect(templateButton).toBeTruthy();
    await act(async () => {
      templateButton?.click();
    });
    await flush();

    const draftButton = Array.from(container.querySelectorAll("button")).find((button) =>
      (button.textContent ?? "").includes("Save draft"),
    );
    expect(draftButton).toBeTruthy();
    await act(async () => {
      draftButton?.click();
    });
    await flush();
    expect(saveDraft).toHaveBeenCalled();

    const publishButton = Array.from(container.querySelectorAll("button")).find((button) =>
      (button.textContent ?? "").includes("Publish"),
    );
    expect(publishButton).toBeTruthy();
    await act(async () => {
      publishButton?.click();
    });
    await flush();

    const dialog = container.querySelector(".ys-confirm-dialog") as HTMLDialogElement | null;
    expect(dialog?.open).toBe(true);
    const confirm = Array.from(dialog?.querySelectorAll("button") ?? []).find((button) =>
      (button.textContent ?? "").includes("Publish"),
    );
    expect(confirm).toBeTruthy();
    await act(async () => {
      confirm?.click();
    });
    await flush();
    expect(publish).toHaveBeenCalledWith(3, "");
  });

  it("renders the moderation hold notice from the workspace payload", async () => {
    const { container } = installMockDom();
    const win = globalThis.window as unknown as {
      setTimeout: typeof setTimeout;
      clearTimeout: typeof clearTimeout;
    };
    win.setTimeout = globalThis.setTimeout;
    win.clearTimeout = globalThis.clearTimeout;
    vi.spyOn(api, "getSelfProfile").mockResolvedValue({
      id: "member-1",
      displayName: "Mahi Studio",
      avatarUrl: null,
      primarySkillId: "skill-1",
      skills: [{ id: "skill-1", nameEn: "Web Development" }],
      isAvailableForWork: true,
      kyc: { status: "VERIFIED", tier: "TIER_1" },
      stats: {
        rating: { average: 4.8, count: 2 },
        jobsCompleted: 7,
        earnedRange: "50K+ ETB",
        memberSince: "2025-01-01T00:00:00.000Z",
      },
    } as never);
    vi.spyOn(api, "getProfileStudio").mockResolvedValue({
      draft,
      revision: 2,
      publishedRevision: null,
      publishedAt: null,
      profileVisibility: "PUBLIC",
      moderationHidden: true,
      moderationHiddenReason: "Reviewed by staff",
      media: [],
    } as never);
    vi.spyOn(api, "getReviews").mockResolvedValue({ items: [] } as never);

    root = createRoot(container as unknown as Element);
    await act(async () => {
      root!.render(
        <LanguageProvider>
          <ThemeProvider>
            <ProfileStudioPage onBack={() => undefined} />
          </ThemeProvider>
        </LanguageProvider>,
      );
    });
    await flush();

    expect(container.textContent).toContain("Reviewed by staff");
  });
});

describe("ProfileStudio", () => {
  let root: Root | null = null;

  beforeEach(() => {
    vi.restoreAllMocks();
  });

  afterEach(async () => {
    if (root) {
      await act(async () => {
        root?.unmount();
      });
      root = null;
    }
  });

  it("autosaves edited drafts, reports the saved time and keeps publishing explicit", async () => {
    const { container } = installMockDom();
    const win = globalThis.window as unknown as {
      setTimeout: typeof setTimeout;
      clearTimeout: typeof clearTimeout;
    };
    win.setTimeout = globalThis.setTimeout;
    win.clearTimeout = globalThis.clearTimeout;
    const persistence = {
      saveDraft: vi.fn(async (nextDraft: StudioDraft) => ({
        draft: nextDraft,
        revision: 4,
      })),
      publish: vi.fn(),
      uploadImage: vi.fn(),
    };
    root = createRoot(container as unknown as Element);
    await act(async () => {
      root!.render(
        <LanguageProvider>
          <ThemeProvider>
            <ProfileStudio
              profile={profile}
              initialDraft={draft}
              initialRevision={3}
              persistence={persistence}
            />
          </ThemeProvider>
        </LanguageProvider>,
      );
    });
    await flush();

    const minimalButton = Array.from(container.querySelectorAll("button")).find(
      (button) => (button.textContent ?? "").trim() === "Minimal",
    );
    expect(minimalButton).toBeTruthy();
    await act(async () => {
      minimalButton?.click();
    });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 1100));
    });
    await flush();

    expect(persistence.saveDraft).toHaveBeenCalledTimes(1);
    expect(persistence.publish).not.toHaveBeenCalled();
    expect(container.textContent).toContain("Draft saved at");
  });
});
