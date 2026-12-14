import { describe, expect, it } from "vitest";
import {
  broadcastEmailSubject,
  broadcastUnsubscribeUrl,
  createBroadcastUnsubscribeToken,
  renderBroadcastEmail,
  verifyBroadcastUnsubscribeToken,
} from "../src/modules/bot/broadcast.email.js";

const content = {
  name: "December release",
  heading: "A new version of Yekis",
  body: "Escrow releases are faster.\n\nRead the notes before you start a contract.",
  imageUrl: null,
  linkUrl: null,
  linkLabel: null,
  emailSubject: "A new version of Yekis is ready",
};

describe("broadcastEmailSubject", () => {
  it("prefers the stored subject, then the heading, then the internal name", () => {
    expect(broadcastEmailSubject(content)).toBe("A new version of Yekis is ready");
    expect(broadcastEmailSubject({ ...content, emailSubject: "  " })).toBe(
      "A new version of Yekis",
    );
    expect(broadcastEmailSubject({ ...content, emailSubject: null, heading: null })).toBe(
      "December release",
    );
  });

  it("collapses newlines so a subject stays one header line", () => {
    expect(broadcastEmailSubject({ ...content, emailSubject: "Release\nBcc: someone@example.com" })).toBe(
      "Release Bcc: someone@example.com",
    );
  });

  it("never returns a blank subject and caps it at 160 characters", () => {
    expect(broadcastEmailSubject({ ...content, emailSubject: "", heading: " " , name: " " })).toBe(
      "Yekis update",
    );
    expect(broadcastEmailSubject({ ...content, emailSubject: "x".repeat(300) })).toHaveLength(160);
  });
});

describe("unsubscribe token", () => {
  it("round-trips the user id", () => {
    const token = createBroadcastUnsubscribeToken("user_123");
    expect(verifyBroadcastUnsubscribeToken(token)).toBe("user_123");
  });

  it("rejects a tampered payload or signature", () => {
    const token = createBroadcastUnsubscribeToken("user_123");
    const [, , signature] = token.split(".");
    expect(verifyBroadcastUnsubscribeToken(`v1.user_456.${signature}`)).toBeNull();
    expect(verifyBroadcastUnsubscribeToken(`${token}x`)).toBeNull();
    expect(verifyBroadcastUnsubscribeToken("not-a-token")).toBeNull();
  });

  it("builds a hash route the SPA can open signed out", () => {
    const url = broadcastUnsubscribeUrl("user_123");
    expect(url).toContain("/#/unsubscribe?token=");
    const token = decodeURIComponent(url.split("token=")[1] ?? "");
    expect(verifyBroadcastUnsubscribeToken(token)).toBe("user_123");
  });
});

describe("renderBroadcastEmail", () => {
  it("renders the heading, paragraphs and a plain-text alternative", () => {
    const rendered = renderBroadcastEmail(content);
    expect(rendered.subject).toBe("A new version of Yekis is ready");
    expect(rendered.html).toContain("A new version of Yekis");
    expect(rendered.html).toContain("Escrow releases are faster.");
    expect(rendered.text).toContain("Escrow releases are faster.");
    expect(rendered.text).toContain("A new version of Yekis");
  });

  it("uses the hosted PNG mark in the header", () => {
    const rendered = renderBroadcastEmail(content);
    expect(rendered.html).toContain("/yj-logo.png");
    expect(rendered.html).toContain('alt="Yekis"');
    expect(rendered.html).not.toContain(">YJ<");
  });

  it("escapes admin copy instead of accepting HTML", () => {
    const rendered = renderBroadcastEmail({
      ...content,
      heading: "<script>alert(1)</script>",
      body: "Use <b>this</b> & that",
    });
    expect(rendered.html).not.toContain("<script>");
    expect(rendered.html).toContain("&lt;script&gt;");
    expect(rendered.html).toContain("&amp; that");
  });

  it("includes the unsubscribe link only on real sends", () => {
    const real = renderBroadcastEmail(content, {
      unsubscribeUrl: "https://yekis.com/#/unsubscribe?token=t",
    });
    expect(real.html).toContain("Unsubscribe from broadcast emails");
    const test = renderBroadcastEmail(content, { test: true });
    expect(test.html).not.toContain("Unsubscribe from broadcast emails");
    expect(test.html).toContain("Test email.");
  });

  it("drops an image or button that is not a public https URL", () => {
    const rendered = renderBroadcastEmail({
      ...content,
      imageUrl: "javascript:alert(1)",
      linkUrl: "http://localhost/secret",
    });
    expect(rendered.html).not.toContain("javascript:");
    expect(rendered.html).not.toContain("http://localhost/secret");
  });
});
