import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FeaturedCarousel } from "../src/FeaturedCarousel";
import { ProfilePage } from "../src/ProfilePage";
import { api } from "../src/api/client";
import { LanguageProvider } from "../src/i18n";
import { installMockDom } from "./helpers/domHarness";

async function flush() {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
    await new Promise((r) => setTimeout(r, 0));
  });
}

describe("FeaturedCarousel & ProfilePage review/stats visibility", () => {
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

  it("FeaturedCarousel shows ratings without forcing 'New' when rated, and loads live reviews on modal open", async () => {
    const { container } = installMockDom();
    vi.spyOn(api, "getSavedTalents").mockResolvedValue({ talentIds: [] });
    vi.spyOn(api, "getFeaturedTalent").mockResolvedValue([
      {
        id: "fl-asefa",
        displayName: "Asefa Mezgebu",
        avatarUrl: null,
        primarySkill: { id: "sk-web", nameEn: "Web Development" },
        skills: ["Web Development"],
        ratingAverage: 4.0,
        ratingCount: 1,
        totalJobsCompleted: 1,
        reviews: [],
      },
    ]);
    vi.spyOn(api, "getPublicProfile").mockResolvedValue({
      id: "fl-asefa",
      displayName: "Asefa Mezgebu",
      stats: {
        jobsCompleted: 2,
        rating: { average: 4.0, count: 1 },
        earnedRange: "50K+ ETB",
        memberSince: "2026-01-01T00:00:00.000Z",
      },
    });
    vi.spyOn(api, "getReviews").mockResolvedValue([
      {
        id: "rev-1",
        rating: 4,
        comment: "The work was good, we liked it",
        authorName: "Logistics Client",
        createdAt: "2026-12-12T05:00:00.000Z",
      },
    ]);

    root = createRoot(container as unknown as Element);
    await act(async () => {
      root!.render(
        <LanguageProvider>
          <FeaturedCarousel />
        </LanguageProvider>,
      );
    });
    await flush();

    const text = container.textContent;
    expect(text).toContain("Asefa Mezgebu");
    expect(text).toContain("4.0 (1)");
    expect(text).toContain("1 jobs delivered");
    expect(text).not.toContain("No reviews yet");

    // Click the card to open the native <dialog> quick-view modal
    const card = container.querySelectorAll("article")[0];
    expect(card).toBeDefined();
    await act(async () => {
      card.click();
    });
    await flush();

    const modalText = container.textContent;
    expect(modalText).toContain("Logistics Client");
    expect(modalText).toContain("The work was good, we liked it");
    expect(modalText).toContain("2");
  });

  it("ProfilePage renders authorName from the reviews API and completed jobs count", async () => {
    const { container } = installMockDom();
    vi.spyOn(api, "getPublicProfile").mockResolvedValue({
      id: "fl-asefa",
      displayName: "Asefa Mezgebu",
      skills: [{ id: "sk-web", nameEn: "Web Development" }],
      portfolio: [],
      stats: {
        jobsCompleted: 1,
        rating: { average: 4.0, count: 1 },
        earnedRange: "50K+ ETB",
        memberSince: "2026-01-01T00:00:00.000Z",
      },
      isOwnProfile: false,
      canViewFullProfile: true,
    });
    vi.spyOn(api, "getReviews").mockResolvedValue([
      {
        id: "rev-1",
        rating: 4,
        comment: "The work was good, we liked it",
        authorName: "Logistics Client",
        createdAt: "2026-12-12T05:00:00.000Z",
      },
    ]);

    root = createRoot(container as unknown as Element);
    await act(async () => {
      root!.render(
        <LanguageProvider>
          <ProfilePage userId="fl-asefa" />
        </LanguageProvider>,
      );
    });
    await flush();

    const text = container.textContent;
    expect(text).toContain("Asefa Mezgebu");
    expect(text).toContain("4.0");
    expect(text).toContain("(1)");
    expect(text).toContain("Logistics Client");
    expect(text).toContain("The work was good, we liked it");
  });
});
