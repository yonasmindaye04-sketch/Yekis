// === IMPORTS ===
import { createHmac, timingSafeEqual } from "node:crypto";
import { env } from "../../config/env.js";
import { isPublishableWebUrl } from "./utils/deepLink.js";

// === TYPES ===
export interface BroadcastEmailContent {
  heading: string | null;
  body: string;
  imageUrl?: string | null;
  linkUrl?: string | null;
  linkLabel?: string | null;
  emailSubject: string | null;
  name: string;
}

export interface RenderedBroadcastEmail {
  subject: string;
  html: string;
  text: string;
}

// === SUBJECT ===
/**
 * The stored subject, or the best line the draft already has.
 *
 * The composer collects a subject when email is selected, but a draft created
 * before email existed (or through the API) still has to produce a sensible
 * message. The heading is the member-facing line; the internal name is the
 * last resort, and only because a blank subject gets filtered as spam.
 */
export function broadcastEmailSubject(input: {
  emailSubject?: string | null;
  heading?: string | null;
  name: string;
}): string {
  const preferred = (input.emailSubject?.trim() || input.heading?.trim() || input.name.trim())
    .replace(/\s+/g, " ")
    .trim();
  return preferred.slice(0, 160) || "Yekis update";
}

// === UNSUBSCRIBE TOKEN ===
/**
 * A signed, stateless opt-out token.
 *
 * The recipient is not signed in when they click from their inbox, and storing
 * a one-time token for every email would be another table to clean up. The
 * token carries only the user id and an HMAC, so it can be verified without a
 * database read before the user is loaded.
 */
/** How long an unsubscribe link stays valid. A link is not a lifetime key. */
export const UNSUBSCRIBE_TOKEN_TTL_DAYS = 90;
const DAY_SECONDS = 86_400;
/** Clock-skew allowance when checking "issued in the future". */
const TOKEN_CLOCK_SKEW_SECONDS = 300;

function signUnsubscribeToken(
  scope: "broadcast" | "lifecycle",
  userId: string,
  now: Date,
): string {
  const issuedAt = Math.floor(now.getTime() / 1000).toString(36);
  const payload = `v2.${userId}.${issuedAt}`;
  const signature = createHmac("sha256", env.JWT_ACCESS_SECRET)
    .update(`email-${scope}-unsubscribe:${payload}`)
    .digest("base64url");
  return `${payload}.${signature}`;
}

function verifyUnsubscribeToken(
  scope: "broadcast" | "lifecycle",
  token: string,
  now: Date,
): string | null {
  const parts = token.trim().split(".");
  if (parts.length !== 4 || parts[0] !== "v2") return null;
  const [, userId, issuedRaw, supplied] = parts;
  if (!userId || !issuedRaw || !supplied) return null;

  const issuedSeconds = Number.parseInt(issuedRaw, 36);
  if (!Number.isFinite(issuedSeconds)) return null;
  const ageSeconds = now.getTime() / 1000 - issuedSeconds;
  // Expired, or stamped in the future: not honoured. A v1 token had no issue
  // time at all, so it cannot be honoured either.
  if (
    ageSeconds < -TOKEN_CLOCK_SKEW_SECONDS ||
    ageSeconds > UNSUBSCRIBE_TOKEN_TTL_DAYS * DAY_SECONDS
  ) {
    return null;
  }

  const expected = createHmac("sha256", env.JWT_ACCESS_SECRET)
    .update(`email-${scope}-unsubscribe:v2.${userId}.${issuedRaw}`)
    .digest("base64url");
  const a = Buffer.from(supplied);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
  return userId;
}

export function createBroadcastUnsubscribeToken(
  userId: string,
  now: Date = new Date(),
): string {
  return signUnsubscribeToken("broadcast", userId, now);
}

/** The user id inside a valid, unexpired token, or null otherwise. */
export function verifyBroadcastUnsubscribeToken(
  token: string,
  now: Date = new Date(),
): string | null {
  return verifyUnsubscribeToken("broadcast", token, now);
}

export function broadcastUnsubscribeUrl(userId: string): string {
  const token = createBroadcastUnsubscribeToken(userId);
  const base = env.FRONTEND_URL.replace(/\/+$/, "");
  return `${base}/#/unsubscribe?token=${encodeURIComponent(token)}`;
}

// === LIFECYCLE UNSUBSCRIBE TOKEN ========================================
//
// A SECOND, SEPARATE TOKEN
//
// The broadcast token and the lifecycle token are signed over different
// messages, so one cannot be replayed as the other. A broadcast opt-out
// removes the member from product announcements; a lifecycle opt-out pauses
// the behavioural reminders. They are different decisions and the member
// makes them in different places, so the tokens are different too.
//
// The lifecycle token only ever sets `NotificationPreference.lifecycleMutedAt`.
// It cannot touch the broadcast opt-out, the marketing consent or anything
// else on the account.
// ==========================================================================

export function createLifecycleUnsubscribeToken(
  userId: string,
  now: Date = new Date(),
): string {
  return signUnsubscribeToken("lifecycle", userId, now);
}

/** The user id inside a valid, unexpired lifecycle token, or null otherwise. */
export function verifyLifecycleUnsubscribeToken(
  token: string,
  now: Date = new Date(),
): string | null {
  return verifyUnsubscribeToken("lifecycle", token, now);
}

/**
 * The link at the bottom of a lifecycle email.
 *
 * `scope=lifecycle` tells the public unsubscribe page which decision is
 * being made, so the page can say the right thing and the API can verify the
 * right token.
 */
export function lifecycleUnsubscribeUrl(userId: string): string {
  const token = createLifecycleUnsubscribeToken(userId);
  const base = env.FRONTEND_URL.replace(/\/+$/, "");
  return `${base}/#/unsubscribe?scope=lifecycle&token=${encodeURIComponent(token)}`;
}

/**
 * The API URL carried by List-Unsubscribe.
 *
 * RFC 8058 one-click POSTs go to the API, not to the web app's unsubscribe
 * page: the route accepts the token in the query string and a form body of
 * `List-Unsubscribe=One-Click`. In production API_PUBLIC_URL is required and
 * is the service origin; the frontend origin is only a local-dev fallback.
 */
export function lifecycleUnsubscribeApiUrl(userId: string): string {
  const token = createLifecycleUnsubscribeToken(userId);
  const base = (env.API_PUBLIC_URL || env.FRONTEND_URL).replace(/\/+$/, "");
  return `${base}/api/v1/email/unsubscribe?scope=lifecycle&token=${encodeURIComponent(token)}`;
}

// === RENDERING ===
function escapeHtml(value: string): string {
  return String(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
}

function paragraphs(body: string): string {
  return body
    .replace(/\r\n/g, "\n")
    .split(/\n{2,}/)
    .map((paragraph) => paragraph.trim())
    .filter(Boolean)
    .map(
      (paragraph) =>
        `<p style="margin: 0 0 16px; font-size: 15px; line-height: 1.65; color: #334155;">${escapeHtml(
          paragraph,
        ).replace(/\n/g, "<br />")}</p>`,
    )
    .join("");
}

function plainParagraphs(body: string): string {
  return body.replace(/\r\n/g, "\n").trim();
}

/**
 * The member-facing email.
 *
 * Deliberately its own shell rather than the transactional template: that
 * template is designed for a developer-facing verification code and carries a
 * testing footer that would be wrong on a platform announcement. This one is a
 * single-column, 580px, inline-styled message that survives Outlook and dark
 * mode previews without depending on the app stylesheet.
 */
export function renderBroadcastEmail(
  content: BroadcastEmailContent,
  options: { unsubscribeUrl?: string | null; test?: boolean } = {},
): RenderedBroadcastEmail {
  const subject = broadcastEmailSubject(content);
  const heading = content.heading?.trim() || subject;
  const image =
    content.imageUrl && isPublishableWebUrl(content.imageUrl) ? content.imageUrl : null;
  const link = content.linkUrl && isPublishableWebUrl(content.linkUrl) ? content.linkUrl : null;
  const label = content.linkLabel?.trim() || "Open";
  const preheader = plainParagraphs(content.body).replace(/\s+/g, " ").slice(0, 140);
  const test = options.test === true;
  const unsubscribeUrl = test ? null : options.unsubscribeUrl ?? null;
  const currentYear = new Date().getFullYear();

  const imageBlock = image
    ? `<tr><td style="padding: 0 30px;"><img src="${escapeHtml(image)}" alt="" width="520" style="display: block; width: 100%; max-width: 520px; height: auto; border-radius: 10px; margin: 0 0 24px;" /></td></tr>`
    : "";

  const buttonBlock = link
    ? `<tr><td style="padding: 4px 30px 28px;"><table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr><td style="background-color: #14573a; border-radius: 8px;"><a href="${escapeHtml(
        link,
      )}" style="display: inline-block; padding: 13px 22px; font-size: 14px; font-weight: 700; color: #ffffff; text-decoration: none;">${escapeHtml(
        label,
      )}</a></td></tr></table></td></tr>`
    : "";

  const testBlock = test
    ? `<tr><td style="padding: 0 30px 18px;"><div style="border: 1px solid #f5c76b; background: #fffbeb; border-radius: 8px; padding: 12px 14px; font-size: 13px; line-height: 1.5; color: #7c4a03;"><strong>Test email.</strong> This preview was sent only to you, not to the audience.</div></td></tr>`
    : "";

  const footer = test
    ? `<p style="margin: 0; font-size: 12px; line-height: 1.6; color: #64748b;">This test was requested from the Yekis Broadcast Center.</p>`
    : `<p style="margin: 0 0 6px; font-size: 12px; line-height: 1.6; color: #64748b;">You are receiving this email because you have a Yekis account.</p>${
        unsubscribeUrl
          ? `<p style="margin: 0; font-size: 12px; line-height: 1.6; color: #64748b;"><a href="${escapeHtml(
              unsubscribeUrl,
            )}" style="color: #14573a; font-weight: 600;">Unsubscribe from broadcast emails</a></p>`
          : ""
      }`;

  const html = `<!DOCTYPE html>
<html lang="en" xmlns="http://www.w3.org/1999/xhtml">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <meta name="color-scheme" content="light dark" />
    <meta name="supported-color-schemes" content="light dark" />
    <title>${escapeHtml(subject)}</title>
  </head>
  <body style="margin: 0; padding: 0; background-color: #f1f5f9; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif;">
    <div style="display: none; font-size: 1px; color: #f1f5f9; line-height: 1px; max-height: 0; max-width: 0; opacity: 0; overflow: hidden;">${escapeHtml(
      preheader,
    )}</div>
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background-color: #f1f5f9;">
      <tr>
        <td align="center" style="padding: 28px 12px;">
          <table role="presentation" width="580" cellpadding="0" cellspacing="0" border="0" style="width: 100%; max-width: 580px; background-color: #ffffff; border: 1px solid #e2e8f0; border-radius: 14px; overflow: hidden;">
            <tr>
              <td style="background-color: #0b1116; padding: 24px 30px;">
                <table role="presentation" cellpadding="0" cellspacing="0" border="0">
                  <tr>
                    <td style="width: 38px; height: 38px; background-color: #14573a; border-radius: 8px; text-align: center; vertical-align: middle; color: #ffffff; font-size: 19px; font-weight: 900; letter-spacing: -0.5px;">YJ</td>
                    <td style="padding-left: 12px; vertical-align: middle;">
                      <div style="font-size: 19px; font-weight: 800; letter-spacing: -0.02em; color: #ffffff; line-height: 1;">YEKIS</div>
                      <div style="font-size: 11px; font-weight: 600; letter-spacing: 0.05em; color: #94a3b8; text-transform: uppercase; margin-top: 3px;">Product update</div>
                    </td>
                  </tr>
                </table>
              </td>
            </tr>
            ${testBlock}
            <tr>
              <td style="padding: 30px 30px 0;">
                <h1 style="margin: 0 0 18px; font-size: 24px; line-height: 1.25; letter-spacing: -0.02em; color: #0f172a;">${escapeHtml(
                  heading,
                )}</h1>
              </td>
            </tr>
            ${imageBlock}
            <tr>
              <td style="padding: 0 30px;">${paragraphs(content.body)}</td>
            </tr>
            ${buttonBlock}
            <tr>
              <td style="padding: 22px 30px; border-top: 1px solid #e2e8f0; background-color: #f8fafc;">
                ${footer}
                <p style="margin: 10px 0 0; font-size: 12px; line-height: 1.6; color: #94a3b8;">&copy; ${currentYear} Yekis. Ethiopian freelance &amp; escrow.</p>
              </td>
            </tr>
          </table>
        </td>
      </tr>
    </table>
  </body>
</html>`;

  const textParts = [
    heading,
    "",
    plainParagraphs(content.body),
    link ? `\n${label}: ${link}` : "",
    test
      ? "\nThis test was requested from the Yekis Broadcast Center."
      : `\nYou are receiving this email because you have a Yekis account.${
          unsubscribeUrl ? `\nUnsubscribe from broadcast emails: ${unsubscribeUrl}` : ""
        }`,
  ].filter(Boolean);

  return { subject, html, text: textParts.join("\n") };
}
