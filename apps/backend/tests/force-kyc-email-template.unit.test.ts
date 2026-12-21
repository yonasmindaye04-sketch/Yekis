import { beforeEach, describe, expect, it } from "vitest";
import {
  sendKycRereviewEmail,
  sentEmailsLog,
} from "../src/lib/email/email.service.js";

describe("forced KYC re-review email template", () => {
  beforeEach(() => {
    sentEmailsLog.length = 0;
  });

  it("links to the canonical member verification route", async () => {
    await sendKycRereviewEmail({
      email: "member@example.test",
      recipientName: "Member Example",
    });

    expect(sentEmailsLog).toHaveLength(1);
    const message = sentEmailsLog[0]!;
    expect(message.html).toContain('href="#/app/verification"');
    expect(message.html).not.toContain('href="#/verification"');
    expect(message.text).toContain("Review verification: #/app/verification");
    expect(message.subject).toContain("Action required");
  });

  it("keeps HTML entities out of the plain-text recipient name", async () => {
    await sendKycRereviewEmail({
      email: "member@example.test",
      recipientName: "Member & Co <Operations>",
    });

    const message = sentEmailsLog[0]!;
    const entity = (suffix: string) => `${String.fromCharCode(38)}${suffix}`;
    expect(message.html).toContain(
      `Member ${entity("amp;")} Co ${entity("lt;")}Operations${entity("gt;")}`,
    );
    expect(message.text).toContain("Hello Member & Co <Operations>");
    expect(message.text).not.toContain(entity("amp;"));
    expect(message.text).not.toContain(entity("lt;"));
    expect(message.text).not.toContain(entity("gt;"));
  });
});
