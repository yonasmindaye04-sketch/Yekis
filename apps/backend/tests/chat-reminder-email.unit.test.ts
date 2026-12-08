// The only email chat sends. It has to be skimmable at a glance, must count
// what it could not list, and must never render a member's text as markup.
// Runs against the real template — no transport is configured in the unit
// environment, so the message is captured in sentEmailsLog.
import { describe, expect, it } from "vitest";
import {
  sendChatReminderEmail,
  sentEmailsLog,
} from "../src/lib/email/email.service.js";

const conversation = (
  senderName: string,
  preview = "Could you send the updated files today?",
) => ({
  senderName,
  subject: "Website redesign",
  preview,
  waitingFor: "about 45 minutes",
  url: "https://app.yekis.test/#/chat?conversationId=c1",
});

function lastEmail() {
  const email = sentEmailsLog[sentEmailsLog.length - 1];
  if (!email) throw new Error("no email captured");
  return email;
}

describe("Chat reminder email", () => {
  it("names the sender when one conversation is waiting", async () => {
    await sendChatReminderEmail({
      email: "bob@example.com",
      recipientName: "Bob",
      total: 1,
      conversations: [conversation("Alice Bekele")],
    });

    const email = lastEmail();
    expect(email.subject).toBe("Yekis: Alice Bekele is waiting for your reply");
    expect(email.html).toContain("Alice Bekele");
    expect(email.html).toContain("waiting about 45 minutes");
    expect(email.text).not.toContain("more conversation");
    expect(email.html).toContain(
      "Yekis does not email you for every message you receive",
    );
  });

  it("counts the conversations it could not list", async () => {
    await sendChatReminderEmail({
      email: "bob@example.com",
      total: 4,
      conversations: [
        conversation("Alice Bekele"),
        conversation("Dawit Tesfaye"),
        conversation("Hanna Girma"),
      ],
    });

    const email = lastEmail();
    expect(email.subject).toBe(
      "Yekis: 4 conversations are waiting for your reply",
    );
    expect(email.html).toContain("and 1 more conversation waiting");
    expect(email.text).toContain("and 1 more conversation waiting");
    expect(email.html).toContain(
      "https://app.yekis.test/#/chat?conversationId=c1",
    );
  });

  it("escapes message text instead of rendering it", async () => {
    await sendChatReminderEmail({
      email: "bob@example.com",
      total: 1,
      conversations: [
        conversation("<b>Mallory</b>", "<img src=x onerror=alert(1)> click here"),
      ],
    });

    const email = lastEmail();
    expect(email.html).not.toContain("<img src=x");
    expect(email.html).toContain("&lt;img src=x");
    expect(email.html).not.toContain("<b>Mallory</b>");
  });
});
