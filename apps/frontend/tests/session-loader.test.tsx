import fs from "node:fs";
import path from "node:path";
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it } from "vitest";
import { SessionLoader } from "../src/components/SessionLoader";
import { installMockDom } from "./helpers/domHarness";

const rootDir = path.resolve(__dirname, "..");
const componentSource = fs.readFileSync(
  path.join(rootDir, "src/components/SessionLoader.tsx"),
  "utf8",
);
const componentCode = componentSource.replace(/\/\*[\s\S]*?\*\//g, "");
const stylesheet = fs.readFileSync(
  path.join(rootDir, "src/components/SessionLoader.css"),
  "utf8",
);
const fullPlatformSource = fs.readFileSync(
  path.join(rootDir, "src/FullPlatformApp.tsx"),
  "utf8",
);

let activeRoot: Root | null = null;

afterEach(async () => {
  if (activeRoot) {
    await act(async () => {
      activeRoot!.unmount();
    });
    activeRoot = null;
  }
});

describe("Session restore loader", () => {
  it("renders the four-part Yekis mark with an indeterminate native progress indicator", async () => {
    const { container } = installMockDom();
    activeRoot = createRoot(container as unknown as Element);

    await act(async () => {
      activeRoot!.render(<SessionLoader />);
    });

    expect(container.querySelector("img")).toBeNull();
    expect(container.querySelectorAll(".session-loader__shape")).toHaveLength(4);
    expect(container.querySelector(".session-loader__guides")?.childNodes.length).toBeGreaterThan(
      0,
    );
    expect(container.querySelector(".session-loader__mark")?.getAttribute("aria-hidden")).toBe(
      "true",
    );
    expect(container.textContent).toContain("Restoring your session…");

    const progress = container.querySelector("progress");
    expect(progress).toBeTruthy();
    expect(progress?.hasAttribute("value")).toBe(false);
    expect(progress?.getAttribute("aria-label")).toBe("Restoring your session");
  });

  it("is a one-shot CSS reveal that never delays the real session check", () => {
    expect(fullPlatformSource).toMatch(/if \(!authReady\) \{\s*return <SessionLoader \/>;/);
    expect(componentCode).not.toMatch(/setTimeout|setInterval|requestAnimationFrame/);
    expect(componentCode).not.toMatch(/useEffect|authReady/);

    const markDuration = Number(
      stylesheet.match(/animation:\s*session-mark\s+([\d.]+)s/)?.[1],
    );
    const sheen = stylesheet.match(
      /animation:\s*session-sheen\s+([\d.]+)s[^;]*?\s([\d.]+)s\s+both/,
    );
    expect(markDuration).toBeGreaterThan(0);
    expect(markDuration).toBeLessThanOrEqual(1.2);
    expect(Number(sheen?.[1]) + Number(sheen?.[2])).toBeLessThanOrEqual(1.3);
    expect(stylesheet).not.toMatch(
      /animation:[^;]*session-(?:mark|sheen|draw|fill|stroke-out|guides)[^;]*infinite/,
    );
  });

  it("shows the completed mark and static progress when reduced motion is requested", () => {
    const motionStart = stylesheet.indexOf(
      "@media (prefers-reduced-motion: no-preference)",
    );
    expect(motionStart).toBeGreaterThan(0);

    const staticCss = stylesheet.slice(0, motionStart);
    expect(staticCss).not.toContain("animation:");
    expect(staticCss).toMatch(
      /\.session-loader__shape > \* \{[\s\S]*?fill-opacity: 1;[\s\S]*?stroke-opacity: 0;/,
    );
    expect(staticCss).toMatch(/\.session-loader__guides \{[\s\S]*?display: none;/);
    expect(staticCss).toMatch(
      /\.session-loader__progress-segment \{[\s\S]*?opacity: 0\.55;[\s\S]*?transform: translateX\(80%\);/,
    );
  });
});
