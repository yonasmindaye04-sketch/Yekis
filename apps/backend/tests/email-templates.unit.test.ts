// The shared shell and the three templates a member sees most often: the
// password reset, the account-movement alert and the chat reminder.
//
// These render against the real template module. No transport is configured in
// the unit environment, so every message is captured in sentEmailsLog. The
// assertions are about what the recipient can act on (a link, a token, a
// button, a warning) rather than about exact inline styles, which every email
// client rewrites differently.
import { describe, expect, it } from "vitest";
import {
  sendChatReminderEmail,
  sendEmailAddressChangedNoticeEmail,
  sendEmailVerificationCodeEmail,
  sendInvoiceReceiptEmail,
  sendPasswordResetEmail,
  sendPlatformMovementEmail,
  sentEmailsLog,
} from "../src/lib/email/email.service.js";
import { env } from "../src/config/env.js";

/**
 * The UTF-8 em dash decoded as Windows-1252. It reached production in a
 * notification body once; the template cannot repair a caller's string, so the
 * rendered message is checked instead of trusting the source encoding.
 */
const MOJIBAKE_EM_DASH = String.fromCharCode(0xe2, 0x20ac, 0x201d);
const EM_DASH = String.fromCharCode(0x2014);

function lastEmail() {
  const email = sentEmailsLog[sentEmailsLog.length - 1];
  if (!email) throw new Error("no email captured");
  return email;
}

describe("Transactional email templates", () => {
  it("renders a password reset with a button, a copyable link and a token", async () => {
    const email = "reset.test@example.com";
    const token = "8f14e45fceea167a5a36dedd4bea2543";

    await sendPasswordResetEmail({ email, name: "Dawit & Liya", token });

    const message = lastEmail();
    expect(message.to).toBe(email);
    expect(message.subject).toBe("Reset your Yekis password");
    expect(message.html).toContain("charset=utf-8");
    expect(message.html).toContain("Choose a new password");
    expect(message.html).toContain("Dawit &amp; Liya");
    expect(message.html).toContain("Account Security");
    expect(message.html).toContain(`${env.FRONTEND_URL}/yj-logo.png`);
    expect(message.html).toContain('alt="Yekis"');
    expect(message.html).toContain(token);
    expect(message.html).toContain("Security notice.");
    expect(message.html).toContain("expire in 1 hour");
    expect(message.html).not.toContain(MOJIBAKE_EM_DASH);
    expect(message.text).toContain("can be used once");
    expect(message.text).toContain(token);
    // The text alternative is not HTML: an escaped name would read `&amp;`.
    expect(message.text).toContain("Dawit & Liya");
    expect(message.text).not.toContain("Dawit &amp; Liya");
  });

  it("labels a money movement and escapes caller text and the destination", async () => {
    const message = `A gig order has been funded ${EM_DASH} you can begin work. <script>alert(1)</script>`;

    await sendPlatformMovementEmail({
      email: "gig@example.com",
      recipientName: "Dawit",
      title: "Gig Order Funded",
      message,
      eventType: "gig-order-funded",
      actionText: "View the order",
      actionUrl: 'https://app.test/#/gigs?tab=active&next="quoted"',
    });

    const email = lastEmail();
    expect(email.subject).toBe("Yekis: Gig Order Funded");
    expect(email.html).toContain("Account Activity");
    expect(email.html).toContain(
      `A gig order has been funded ${EM_DASH} you can begin work.`,
    );
    expect(email.html).not.toContain(MOJIBAKE_EM_DASH);
    expect(email.html).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
    expect(email.html).not.toContain("<script>alert(1)</script>");
    // The call-to-action destination is an attribute value, so both the query
    // separator and the quote must be entity-encoded.
    expect(email.html).toContain(
      "https://app.test/#/gigs?tab=active&amp;next=&quot;quoted&quot;",
    );
  });

  it("keeps the address-change notice in the security voice", async () => {
    await sendEmailAddressChangedNoticeEmail({
      email: "old.address@example.com",
      newEmail: "new+<tag>@example.com",
      name: "Dawit",
    });

    const email = lastEmail();
    expect(email.to).toBe("old.address@example.com");
    expect(email.html).toContain("Account Security");
    expect(email.html).toContain("new+&lt;tag&gt;@example.com");
    expect(email.html).not.toContain("<tag>");
    expect(email.html).toContain("If you did not make this change");
    expect(email.html).toContain("background-color: #FEF3F2");
  });

  it("shows the verification code once and warns against sharing it", async () => {
    await sendEmailVerificationCodeEmail({
      email: "verify@example.com",
      code: "482913",
    });

    const email = lastEmail();
    expect(email.subject).toContain("482913");
    expect(email.html).toContain("482913");
    expect(email.html).toContain("Expires in 10 minutes");
    expect(email.html).toContain("never ask for this code");
    expect(email.text).toContain("482913");
  });

  it("renders a receipt with the invoice, the amount and the release terms", async () => {
    await sendInvoiceReceiptEmail({
      email: "client.invoice@example.com",
      recipientName: "Hanan Client",
      invoiceNumber: "INV-2026-9901",
      milestoneTitle: "Landing Page UI Implementation",
      contractTitle: "Full Website Redesign",
      amountEtb: 15000,
      payerName: "Hanan Client",
      payeeName: "Yared Freelancer",
      paidAt: new Date("2026-12-10T09:30:00Z"),
    });

    const email = lastEmail();
    expect(email.subject).toContain("ETB 15,000.00");
    expect(email.html).toContain("INV-2026-9901");
    expect(email.html).toContain("Total held");
    expect(email.html).toContain("How this payment is held");
    // The receipt declares a white receipt block so its dark text stays
    // readable when a client renders the surrounding card in dark mode.
    expect(email.html).toContain("background-color: #FFFFFF");
  });

  it("batches chat into one reminder with a working destination", async () => {
    await sendChatReminderEmail({
      email: "chat@example.com",
      recipientName: "Dawit",
      total: 2,
      conversations: [
        {
          senderName: "Hanna Tesfaye",
          subject: "Website redesign",
          preview: "Could you send the updated files today?",
          waitingFor: "about 45 minutes",
          url: "https://app.test/#/chat?conversationId=c1",
        },
        {
          senderName: "Samuel Girma",
          subject: null,
          preview: "The second concept looks great.",
          waitingFor: "2 hours",
          url: "https://app.test/#/chat?conversationId=c2",
        },
      ],
    });

    const email = lastEmail();
    expect(email.subject).toBe("Yekis: 2 conversations are waiting for your reply");
    expect(email.html).toContain("Hanna Tesfaye");
    expect(email.html).toContain("Samuel Girma");
    expect(email.html).toContain("Open Messages");
    expect(email.html).toContain("Yekis does not email you for every message");
    expect(email.html).not.toContain(MOJIBAKE_EM_DASH);
    expect(email.text).toContain("Hanna Tesfaye");
    expect(email.text).toContain("https://app.test/#/chat?conversationId=c1");
  });
});
