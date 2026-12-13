import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  PROFILE_NUDGE_THRESHOLD,
  isProfileNudgeComplete,
  normalizeProfileCompleteness,
} from "../src/lib/profileNudge";

describe("profile completeness nudge", () => {
  it("uses one named threshold", () => {
    expect(PROFILE_NUDGE_THRESHOLD).toBe(85);
  });

  it("treats an unknown score as unknown, not as a number", () => {
    expect(normalizeProfileCompleteness(null)).toBeNull();
    expect(normalizeProfileCompleteness(undefined)).toBeNull();
    expect(normalizeProfileCompleteness(Number.NaN)).toBeNull();
    expect(normalizeProfileCompleteness(Number.POSITIVE_INFINITY)).toBeNull();
    expect(normalizeProfileCompleteness(75.4)).toBe(75);
    expect(normalizeProfileCompleteness(100.6)).toBe(100);
    expect(normalizeProfileCompleteness(-1)).toBe(0);
  });

  it("only ends the reminder when an avatar exists and the score reaches the threshold", () => {
    expect(isProfileNudgeComplete("https://example.invalid/avatar.png", 85)).toBe(
      true,
    );
    expect(isProfileNudgeComplete("https://example.invalid/avatar.png", 84)).toBe(
      false,
    );
    expect(isProfileNudgeComplete("https://example.invalid/avatar.png", null)).toBe(
      false,
    );
    expect(isProfileNudgeComplete(null, 100)).toBe(false);
  });

  it("does not fall back to a fabricated 75% or a second hardcoded 85 in the banner", () => {
    const source = fs.readFileSync(
      path.resolve(__dirname, "../src/FullPlatformApp.tsx"),
      "utf8",
    );

    expect(source).not.toMatch(/profileCompleteness[^\n]*\?\?\s*75/);
    expect(source).not.toMatch(/profileCompleteness\s*>=\s*85/);
    expect(source).not.toMatch(/profileCompleteness\s*<\s*85/);
    expect(source).toContain("PROFILE_NUDGE_THRESHOLD");
  });
});
