import { describe, expect, it } from "vitest";
import {
  buildFullName,
  resolveUserDisplayName,
} from "../src/lib/userDisplayName.js";

describe("userDisplayName helpers", () => {
  it("combines firstName and lastName while trimming whitespace", () => {
    expect(buildFullName("  Eyuel ", " Wondimu ")).toBe("Eyuel Wondimu");
    expect(buildFullName("Eyuel", null)).toBe("Eyuel");
    expect(buildFullName(null, "Wondimu")).toBe("Wondimu");
    expect(buildFullName("   ", "")).toBeNull();
  });

  it("prefers filled firstName/lastName when displayName is null, blank, or Telegram Member", () => {
    expect(
      resolveUserDisplayName({
        displayName: null,
        firstName: "eyuel",
        lastName: "wondimu",
      }),
    ).toBe("eyuel wondimu");

    expect(
      resolveUserDisplayName({
        displayName: "   ",
        firstName: "Biruktawit",
        lastName: "Kefelegen",
      }),
    ).toBe("Biruktawit Kefelegen");

    expect(
      resolveUserDisplayName({
        displayName: "Telegram Member",
        firstName: "Abebe",
        lastName: "Bikila",
      }),
    ).toBe("Abebe Bikila");
  });

  it("preserves real custom displayName and falls back to kycFullName when provided", () => {
    expect(
      resolveUserDisplayName({
        displayName: "Hanna Tadesse",
        firstName: "",
        lastName: "",
        kycFullName: "Hanna T. Alemu",
      }),
    ).toBe("Hanna Tadesse");

    expect(
      resolveUserDisplayName({
        displayName: null,
        firstName: "",
        lastName: "",
        kycFullName: "Biruktawit Kefelegen",
      }),
    ).toBe("Biruktawit Kefelegen");

    expect(
      resolveUserDisplayName({
        displayName: "Telegram Member",
        firstName: "",
        lastName: "",
      }),
    ).toBe("Telegram Member");
  });
});
