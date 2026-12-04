import { describe, expect, it } from "vitest";
import { listBroadcastPresets } from "../src/modules/bot/broadcast.presets.js";

describe("broadcast presets", () => {
  it("covers the announcements operators send most often", () => {
    const keys = listBroadcastPresets().map((preset) => preset.key);
    expect(keys).toEqual(expect.arrayContaining(["release", "terms", "privacy", "maintenance"]));
  });

  it("gives every preset a unique key and usable copy", () => {
    const presets = listBroadcastPresets();
    const keys = presets.map((preset) => preset.key);
    expect(new Set(keys).size).toBe(keys.length);
    for (const preset of presets) {
      expect(preset.name.trim()).not.toBe("");
      expect(preset.heading.trim()).not.toBe("");
      expect(preset.body.trim().length).toBeGreaterThan(40);
      expect(preset.emailSubject.trim()).not.toBe("");
      expect(preset.emailSubject.length).toBeLessThanOrEqual(160);
    }
  });

  it("points legal presets at the public hash routes", () => {
    const presets = listBroadcastPresets();
    const terms = presets.find((preset) => preset.key === "terms");
    expect(terms?.linkUrl).toContain("/#/terms");
    const privacy = presets.find((preset) => preset.key === "privacy");
    expect(privacy?.linkUrl).toContain("/#/privacy");
  });
});
