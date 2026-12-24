import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const src = path.resolve(__dirname, "../src");
const read = (rel: string) => fs.readFileSync(path.join(src, rel), "utf8");

describe("platform responsiveness guards", () => {
  it("keeps narrow-phone guard rails for the profile nudge and bottom navigation", () => {
    const css = read("styles/shadcn-dashboard.css");

    expect(css).toMatch(
      /@media \(max-width: 640px\) \{[\s\S]*?\.sh-profile-setup-actions \{[\s\S]*?flex-shrink: 1;[\s\S]*?width: 100%;/,
    );
    expect(css).toMatch(
      /@media \(max-width: 360px\) \{[\s\S]*?\.sh-profile-setup-actions \{[\s\S]*?flex-direction: column;/,
    );
    expect(css).toMatch(
      /\.platform-mobile-nav button small \{[\s\S]*?font-size: clamp\(0\.56rem, 2\.7vw, 0\.7rem\);[\s\S]*?white-space: nowrap;[\s\S]*?text-overflow: ellipsis;/,
    );
    expect(css).toMatch(
      /@media \(max-width: 360px\) \{[\s\S]*?\.platform-shell\.sh-shell \.platform-mobile-nav \{/,
    );
    expect(css).toMatch(
      /\.platform-shell\.sh-shell \.platform-mobile-nav button small \{\s*font-size: 0\.6rem;/,
    );
  });

  it("scales Home attention actions from the card width and keeps their touch target", () => {
    const css = read("styles/shadcn-dashboard.css");

    expect(css).toMatch(
      /\.sh-attention-strip \{\s*margin-bottom: 16px;\s*container-name: attention-strip;\s*container-type: inline-size;\s*\}/,
    );
    expect(css).toMatch(
      /@container attention-strip \(max-width: 680px\) \{[\s\S]*?\.sh-attention-strip \.sh-row-action-btn,[\s\S]*?\.sh-attention-strip \.sh-btn\.sh-btn-compact \{[\s\S]*?--attention-action-height: clamp\(28px, 9\.5cqi, 40px\);[\s\S]*?height: auto;[\s\S]*?min-height: var\(--attention-action-height\);[\s\S]*?padding: 0 clamp\(9px, 3\.2cqi, 14px\);[\s\S]*?gap: clamp\(3px, 1\.2cqi, 5px\);[\s\S]*?font-size: clamp\(0\.72rem, 3\.2cqi, 0\.8rem\);/,
    );
    expect(css).toMatch(
      /@container attention-strip \(max-width: 680px\) \{[\s\S]*?\.sh-row-action-btn > svg \{[\s\S]*?width: clamp\(10px, 2\.8cqi, 12px\);[\s\S]*?height: clamp\(10px, 2\.8cqi, 12px\);/,
    );
    expect(css).toMatch(
      /@container attention-strip \(max-width: 680px\) \{[\s\S]*?\.sh-compact-row-right \{[\s\S]*?margin-left: auto;[\s\S]*?justify-content: flex-end;/,
    );
    expect(css).toMatch(
      /@media \(pointer: coarse\) \{\s*@container attention-strip \(max-width: 680px\) \{[\s\S]*?\.sh-attention-strip \.sh-row-action-btn::after,[\s\S]*?\.sh-attention-strip \.sh-btn\.sh-btn-compact::after \{[\s\S]*?content: "";[\s\S]*?inset-block: calc\(\(44px - var\(--attention-action-height\)\) \/ -2\);/,
    );
  });

  it("keeps wallet movements fluid and readable on small phones", () => {
    const css = read("index.css");

    expect(css).toMatch(/body \{\s*overflow-wrap: break-word;\s*\}/);
    expect(css).toMatch(/input,\s*select,\s*textarea \{\s*min-width: 0;\s*max-width: 100%;/);
    expect(css).toMatch(
      /@media \(max-width: 480px\) \{[\s\S]*?\.tx-movements-panel \{[\s\S]*?padding: 14px 12px;/,
    );
    expect(css).toMatch(
      /@media \(max-width: 480px\) \{[\s\S]*?\.tx-search-box \{[\s\S]*?min-width: 0;[\s\S]*?width: 100%;/,
    );
    expect(css).toMatch(
      /@media \(max-width: 360px\) \{\s*\.tx-kpi-grid \{\s*grid-template-columns: minmax\(0, 1fr\);/,
    );
  });

  it("keeps chat threads readable at 320px and composer inside safe areas", () => {
    const css = read("ChatWorkspace.css");

    expect(css).toMatch(
      /@media \(max-width: 380px\) \{[\s\S]*?\.thread-title-row \{[\s\S]*?flex-wrap: wrap;[\s\S]*?\.thread-name \{[\s\S]*?flex: 1 1 100%;/,
    );
    expect(css).toMatch(
      /\.chat-composer-section \{\s*padding-bottom: max\(12px, env\(safe-area-inset-bottom\)\);/,
    );
    expect(css).toMatch(
      /@media \(max-height: 520px\) and \(orientation: landscape\) \{[\s\S]*?\.chat-workspace \{/,
    );
  });

  it("keeps the mobile chat conversation clear of the suggestion dock and composer", () => {
    const css = read("ChatWorkspace.css");
    const chat = read("ChatWorkspace.tsx");
    const assistant = read("components/assistant/YekisBotAssistant.tsx");

    expect(css).toMatch(
      /\.chat-messages-container \{[\s\S]*?min-height: 0;[\s\S]*?overscroll-behavior: contain;/,
    );
    expect(css).toMatch(
      /@media \(max-width: 1024px\) \{[\s\S]*?\.platform-shell\.sh-shell\.sh-workspace-shell:has\(\.chat-page-container\) \{[\s\S]*?height: 100dvh;[\s\S]*?padding: 0 0 calc\(61px \+ env\(safe-area-inset-bottom, 0px\)\);[\s\S]*?\.platform-main \{[\s\S]*?flex: 1 1 0;[\s\S]*?\.sh-dashboard-wrap\.chat-page-container \{[\s\S]*?flex: 1 1 0;[\s\S]*?padding: 0;[\s\S]*?\.chat-page-container \.chat-workspace \{[\s\S]*?flex: 1 1 0;[\s\S]*?height: auto;[\s\S]*?min-height: 0;[\s\S]*?max-height: none;[\s\S]*?width: 100%;[\s\S]*?border: 0;[\s\S]*?border-radius: 0;[\s\S]*?box-shadow: none;/,
    );
    expect(css).toMatch(
      /@media \(max-width: 640px\) \{[\s\S]*?\.chat-copilot-btn \{[\s\S]*?width: 44px;[\s\S]*?height: 44px;[\s\S]*?\.chat-copilot-btn-label \{\s*display: none;/,
    );
    expect(css).toMatch(
      /@media \(max-width: 640px\) \{[\s\S]*?\.smart-replies-pills-strip \{[\s\S]*?flex: 1 1 100%;[\s\S]*?order: 3;[\s\S]*?flex-wrap: nowrap;[\s\S]*?overflow-x: auto;/,
    );
    expect(chat).toMatch(/aria-label=\{copy\.summarizeTitle\}/);
    expect(chat).not.toContain("click a YekisBot suggestion above to edit");
    expect(assistant).toMatch(/if \(currentView === "chat"\) return null;/);
  });

  it("keeps Ops bottom navigation readable on the narrowest phones without removing safe areas", () => {
    const css = read("styles/ops-console.css");

    expect(css).toMatch(
      /padding: 6px 8px max\(8px, env\(safe-area-inset-bottom\)\);/,
    );
    expect(css).toMatch(
      /@media \(max-width: 360px\) \{[\s\S]*?\.ops-root \.ops-bottom-nav-item span \{[\s\S]*?font-size: 10px;/,
    );
  });

  it("keeps the floating Ask Yekis launcher and panel above the mobile bottom navigation", () => {
    const css = read("components/assistant/yekisBotAssistant.css");

    expect(css).toMatch(
      /\.yekis-bot-panel \{[\s\S]*?max-height: min\(62dvh, calc\(100dvh - 150px\)\);/,
    );
    expect(css).toMatch(
      /@media \(max-width: 1024px\) \{[\s\S]*?\.yekis-bot-panel \{[\s\S]*?max-height: min\(62dvh, calc\(100dvh - 220px\)\);[\s\S]*?z-index: 100;/,
    );
    expect(css).toMatch(
      /@media \(max-width: 1024px\) \{[\s\S]*?\.yekis-bot-launcher \{[\s\S]*?bottom: calc\(80px \+ env\(safe-area-inset-bottom, 0px\)\);[\s\S]*?z-index: 100;/,
    );
    expect(css).toMatch(
      /@media \(max-width: 1024px\) \{[\s\S]*?\.yekis-bot-panel \{[\s\S]*?bottom: calc\(140px \+ env\(safe-area-inset-bottom, 0px\)\);[\s\S]*?z-index: 100;/,
    );
    // The old ≤480 rule pinned the button under the nav (bottom: 12px); it
    // must not come back after the shared ≤1024 override.
    expect(css).not.toMatch(
      /\.yekis-bot-launcher\s*\{\s*right: 12px;\s*bottom: 12px;/,
    );
  });
});
