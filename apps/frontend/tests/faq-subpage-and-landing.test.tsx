import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { FAQPage } from "../src/FAQPage";
import { LandingPageV2 } from "../src/LandingPageV2";
import { LanguageProvider } from "../src/i18n";
import { findByText, installMockDom } from "./helpers/domHarness";

const originalWindow = globalThis.window;
const originalDocument = (globalThis as Record<string, unknown>).document;
const originalResizeObserver = (globalThis as Record<string, unknown>).ResizeObserver;
const originalIntersectionObserver = (globalThis as Record<string, unknown>).IntersectionObserver;

let activeRoot: Root | null = null;

afterEach(async () => {
  if (activeRoot) {
    await act(async () => {
      activeRoot!.unmount();
    });
    activeRoot = null;
  }
  vi.restoreAllMocks();
  if (originalWindow === undefined) {
    // @ts-expect-error restore node global
    delete globalThis.window;
  } else {
    globalThis.window = originalWindow;
  }
  if (originalDocument === undefined) {
    delete (globalThis as Record<string, unknown>).document;
  } else {
    (globalThis as Record<string, unknown>).document = originalDocument;
  }
  if (originalResizeObserver === undefined) {
    delete (globalThis as Record<string, unknown>).ResizeObserver;
  } else {
    (globalThis as Record<string, unknown>).ResizeObserver = originalResizeObserver;
  }
  if (originalIntersectionObserver === undefined) {
    delete (globalThis as Record<string, unknown>).IntersectionObserver;
  } else {
    (globalThis as Record<string, unknown>).IntersectionObserver = originalIntersectionObserver;
  }
});

describe("LandingPageV2 & FAQPage", () => {
  it("removes the inline FAQ section from LandingPageV2 while keeping FAQ in footer navigation", () => {
    const html = renderToStaticMarkup(
      <LanguageProvider>
        <LandingPageV2 onStart={() => {}} onNavigate={() => {}} />
      </LanguageProvider>,
    );

    expect(html).not.toContain('id="faq"');
    expect(html).not.toContain("v2-faq");
    expect(html).not.toContain("stk-wrap");
    expect(html).toContain(">FAQ<");
  });

  it("places the Make ideas visible banner directly under the Hero section", () => {
    const html = renderToStaticMarkup(
      <LanguageProvider>
        <LandingPageV2 onStart={() => {}} onNavigate={() => {}} />
      </LanguageProvider>,
    );

    const heroPos = html.indexOf('id="top"');
    const feesBannerPos = html.indexOf('id="fees"');
    const makeIdeasPos = html.indexOf("Make ideas visible.");
    const escrowPos = html.indexOf('id="how-it-works"');

    expect(heroPos).toBeGreaterThan(-1);
    expect(feesBannerPos).toBeGreaterThan(heroPos);
    expect(makeIdeasPos).toBeGreaterThan(feesBannerPos);
    expect(escrowPos).toBeGreaterThan(makeIdeasPos);
    expect(html).not.toContain("yk-hw-sound-btn");
  });

  it("renders all 6 skewed minimal category cards above a compact Let's Build section", async () => {
    const { doc, container } = installMockDom();
    const origCreateElement = doc.createElement.bind(doc);
    doc.createElement = (tagName: string) => {
      const el = origCreateElement(tagName);
      if (tagName.toLowerCase() === "div") {
        Object.defineProperty(el, "innerHTML", {
          configurable: true,
          get: () => el.textContent,
          set: (val: string) => {
            if (typeof val === "string" && val.startsWith("<script")) {
              el.textContent = "";
              el.appendChild(origCreateElement("script"));
            } else {
              el.textContent = val;
            }
          },
        });
      }
      return el;
    };
    const mockWin = globalThis.window as unknown as Record<string, unknown>;
    mockWin.setTimeout = globalThis.setTimeout.bind(globalThis);
    mockWin.clearTimeout = globalThis.clearTimeout.bind(globalThis);
    mockWin.scrollY = 0;
    mockWin.innerHeight = 900;
    mockWin.innerWidth = 1280;
    class NoopObserver {
      observe() {}
      unobserve() {}
      disconnect() {}
      takeRecords() {
        return [];
      }
    }
    (globalThis as Record<string, unknown>).ResizeObserver = NoopObserver;
    (globalThis as Record<string, unknown>).IntersectionObserver = NoopObserver;
    mockWin.ResizeObserver = NoopObserver;
    mockWin.IntersectionObserver = NoopObserver;
    const onStart = vi.fn();

    activeRoot = createRoot(container as unknown as Element);
    await act(async () => {
      activeRoot!.render(
        <LanguageProvider>
          <LandingPageV2 onStart={onStart} onNavigate={() => {}} />
        </LanguageProvider>,
      );
    });

    const cards = container.querySelectorAll(".stk-card");
    expect(cards.length).toBe(6);
    expect(cards.map((c) => c.getAttribute("data-category"))).toEqual([
      "engineering",
      "design",
      "marketing",
      "content",
      "language",
      "data",
    ]);
    expect(cards.map((c) => c.getAttribute("data-slot"))).toEqual(["1", "2", "3", "4", "5", "6"]);

    // Every card renders the minimal skewed glass structure as semantic <article> with native <button>
    for (const card of cards) {
      expect(card.tagName).toBe("ARTICLE");
      expect(card.getAttribute("role")).toBeNull();
      expect(card.querySelector(".stk-summary")).toBeNull();
      expect(card.querySelector(".stk-budget")).toBeNull();
      expect(card.querySelector(".stk-media")).toBeNull();
      expect(card.querySelectorAll("li").length).toBe(0);
      expect(card.querySelector(".stk-kicker")?.textContent?.trim().length).toBeGreaterThan(0);
      expect(card.querySelector(".stk-desc")?.textContent?.trim().length).toBeGreaterThan(0);
      const triggerBtn = card.querySelector(".stk-card-trigger");
      expect(triggerBtn).not.toBeNull();
      expect(triggerBtn!.tagName).toBe("BUTTON");
    }

    // Only one <h1> on the landing page (Let's Build outro uses <h2>)
    expect(container.querySelectorAll("h1").length).toBe(1);
    const outroTitle = container.querySelector(".stk-outro-title");
    expect(outroTitle).not.toBeNull();
    expect(outroTitle!.tagName).toBe("H2");

    // Clicking a card CTA trigger starts registration
    const firstTrigger = cards[0].querySelector("button");
    expect(firstTrigger).not.toBeNull();
    await act(async () => {
      firstTrigger!.click();
    });
    expect(onStart).toHaveBeenCalledWith("register");
  });

  it("renders FAQPage with search, category filters, native details/summary (no headings inside summary), and valid case-studies navigation", async () => {
    const { container } = installMockDom();
    const onNavigate = vi.fn();

    activeRoot = createRoot(container as unknown as Element);
    await act(async () => {
      activeRoot!.render(
        <LanguageProvider>
          <FAQPage onNavigate={onNavigate} onStart={() => {}} />
        </LanguageProvider>,
      );
    });

    const detailsList = container.querySelectorAll("details");
    expect(detailsList.length).toBe(12);

    // Accessibility check: never place headings inside <summary>
    for (const details of detailsList) {
      const summary = details.querySelector("summary");
      expect(summary).not.toBeNull();
      for (const tag of ["h1", "h2", "h3", "h4", "h5", "h6"]) {
        expect(summary!.querySelector(tag)).toBeNull();
      }
    }

    // Expand all -> Collapse all keeps aria-expanded synchronized
    const toggleAllBtn = findByText(container, "button", "Expand all answers");
    expect(toggleAllBtn).toBeDefined();
    expect(toggleAllBtn!.getAttribute("aria-expanded")).toBe("false");

    await act(async () => {
      toggleAllBtn!.click();
    });
    expect(toggleAllBtn!.getAttribute("aria-expanded")).toBe("true");
    expect(toggleAllBtn!.textContent).toContain("Collapse all answers");

    // Clicking "Read verified escrow case studies" navigates to "case-studies" (not "casestudies")
    const dossiersBtn = findByText(
      container,
      "button",
      "Read verified escrow case studies",
    );
    expect(dossiersBtn).toBeDefined();
    await act(async () => {
      dossiersBtn!.click();
    });
    expect(onNavigate).toHaveBeenCalledWith("case-studies");
  });

  it("offers cross-category recovery when filtering by category with a search query that matches another topic", async () => {
    const { container } = installMockDom();

    activeRoot = createRoot(container as unknown as Element);
    await act(async () => {
      activeRoot!.render(
        <LanguageProvider>
          <FAQPage onNavigate={() => {}} onStart={() => {}} />
        </LanguageProvider>,
      );
    });

    const disputesFilter = findByText(container, "button", "Disputes (1)");
    expect(disputesFilter).toBeDefined();
    expect(disputesFilter!.getAttribute("aria-pressed")).toBe("false");

    await act(async () => {
      disputesFilter!.click();
    });
    expect(disputesFilter!.getAttribute("aria-pressed")).toBe("true");
    expect(container.querySelectorAll("details").length).toBe(1);

    const searchInput = container.querySelector("input");
    expect(searchInput).not.toBeNull();

    await act(async () => {
      const reactPropsKey = Object.keys(searchInput!).find((k) =>
        k.startsWith("__reactProps$"),
      );
      const reactProps = reactPropsKey
        ? ((searchInput as unknown as Record<string, unknown>)[reactPropsKey] as {
            onChange?: (e: { target: { value: string } }) => void;
          })
        : undefined;
      searchInput!.value = "Telebirr";
      reactProps?.onChange?.({ target: { value: "Telebirr" } });
    });

    // Empty state should offer cross-category recovery
    expect(container.querySelectorAll("details").length).toBe(0);
    const recoverBtn = findByText(container, "button", "across all topics");
    expect(recoverBtn).toBeDefined();

    await act(async () => {
      recoverBtn!.click();
    });
    expect(container.querySelectorAll("details").length).toBeGreaterThan(0);
  });
});
