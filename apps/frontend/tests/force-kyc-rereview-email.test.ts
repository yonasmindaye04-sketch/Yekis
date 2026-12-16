import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { forceKycRereviewEmailOutcomeMessage } from "../src/pages/ops/pages/Users";

describe("force KYC re-review staff outcome message", () => {
  it("reports transport acceptance without claiming inbox receipt", () => {
    const message = forceKycRereviewEmailOutcomeMessage({
      attempted: true,
      delivered: true,
      error: null,
    });

    expect(message).toContain("transport accepted");
    expect(message).toContain("inbox receipt is not confirmed");
    expect(message).not.toContain("failed");
  });

  it("reports an attempted transport failure with its error", () => {
    const message = forceKycRereviewEmailOutcomeMessage({
      attempted: true,
      delivered: false,
      error: "SMTP unavailable.",
    });

    expect(message).toContain("attempted but failed");
    expect(message).toContain("SMTP unavailable.");
    expect(message).not.toContain("not attempted");
  });

  it("reports that email was not attempted and includes the reason", () => {
    const message = forceKycRereviewEmailOutcomeMessage({
      attempted: false,
      delivered: false,
      error: "The member's email address is not verified.",
    });

    expect(message).toContain("not attempted");
    expect(message).toContain("email address is not verified");
    expect(message).not.toContain("attempted but failed");
  });

  it("uses the outcome helper for both the toast and persistent profile notice", () => {
    const source = fs.readFileSync(
      path.resolve(__dirname, "../src/pages/ops/pages/Users.tsx"),
      "utf8",
    );

    expect(source).toContain("forceKycRereviewEmailOutcomeMessage(r.email)");
    expect(source).toContain("setUserActionNotice(notice)");
    expect(source).toContain("toast(notice)");
  });
});
