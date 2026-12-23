import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { usePressPopAction } from "../src/hooks/usePressPopAction";
import { installMockDom } from "./helpers/domHarness";

const originalWindow = globalThis.window;
const originalDocument = (globalThis as Record<string, unknown>).document;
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
});

function PressPopButton({ action }: { action: () => void }) {
  const { activeKey, triggerPressPop } = usePressPopAction();
  return (
    <button
      type="button"
      className={`press-pop-test${activeKey === "tap" ? " is-popping" : ""}`}
      onClick={() => triggerPressPop("tap", action)}
    >
      Tap
    </button>
  );
}

async function mount(action: () => void) {
  const { container } = installMockDom();
  activeRoot = createRoot(container as unknown as Element);
  await act(async () => {
    activeRoot!.render(<PressPopButton action={action} />);
  });
  return container.querySelector("button") as unknown as HTMLButtonElement;
}

async function wait(ms: number) {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, ms));
  });
}

describe("usePressPopAction", () => {
  it("keeps the pressed state for the 220ms beat, runs once, and ignores duplicate presses", async () => {
    const action = vi.fn();
    const button = await mount(action);

    await act(async () => {
      button.click();
    });
    expect(button.className).toContain("is-popping");
    expect(action).not.toHaveBeenCalled();

    await act(async () => {
      button.click();
    });
    await wait(240);

    expect(action).toHaveBeenCalledTimes(1);
    expect(button.className).not.toContain("is-popping");
  });

  it("runs the action on the next timer turn when reduced motion is requested", async () => {
    const action = vi.fn();
    const button = await mount(action);
    const originalMatchMedia = window.matchMedia;
    window.matchMedia = ((query: string) => ({
      matches: query.includes("reduce"),
      media: query,
      addEventListener: () => {},
      removeEventListener: () => {},
      addListener: () => {},
      removeListener: () => {},
      dispatchEvent: () => false,
    })) as typeof window.matchMedia;
    try {
      await act(async () => {
        button.click();
      });

      expect(action).toHaveBeenCalledTimes(1);
      expect(button.className).not.toContain("is-popping");
    } finally {
      window.matchMedia = originalMatchMedia;
    }
  });

  it("clears the pending action when the control unmounts", async () => {
    const action = vi.fn();
    const button = await mount(action);

    await act(async () => {
      button.click();
    });
    await act(async () => {
      activeRoot!.unmount();
      activeRoot = null;
    });
    await wait(240);

    expect(action).not.toHaveBeenCalled();
  });
});
