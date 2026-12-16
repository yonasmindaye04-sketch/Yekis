// === IMPORTS ===
import nodemailer from "nodemailer";
import { env } from "../../config/env.js";
import { logger } from "../logger.js";
import { emailLogoUrl } from "./emailBrand.js";

// === TYPES ===
export interface EmailPayload {
  to: string;
  subject: string;
  html: string;
  text?: string;
  from?: string;
}

export interface PasswordResetEmailOptions {
  email: string;
  name?: string;
  token: string;
  resetUrl?: string;
}

export interface InvoiceEmailOptions {
  email: string;
  recipientName?: string;
  invoiceNumber: string;
  milestoneTitle: string;
  contractTitle?: string;
  amountEtb: number;
  payerName: string;
  payeeName: string;
  status?: string;
  paidAt?: Date;
}

export interface PlatformMovementEmailOptions {
  email: string;
  recipientName?: string;
  title: string;
  message: string;
  eventType: string;
  actionText?: string;
  actionUrl?: string;
}

export interface KycRereviewEmailOptions {
  email: string;
  recipientName?: string;
}

export interface ChatReminderEmailOptions {
  email: string;
  recipientName?: string;
  /** The unanswered conversations, most recent first. Capped by the caller. */
  conversations: Array<{
    senderName: string;
    subject?: string | null;
    preview: string;
    waitingFor: string;
    url: string;
  }>;
  /** How many conversations are still waiting in total (the list may be shorter). */
  total: number;
}

export interface EmailVerificationCodeOptions {
  email: string;
  code: string;
  /** What the code is for, shown to the recipient. */
  purposeLabel?: string;
}

// In-memory test store for automated testing assertions
export const sentEmailsLog: EmailPayload[] = [];

// Helper to escape HTML characters
function escapeHtml(str: string): string {
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
}

/**
 * Real SMTP transport (nodemailer). Created lazily on first send so missing
 * credentials in dev never crash boot. `verify()` is available for a startup
 * connectivity check if wanted.
 */
let smtpTransport: nodemailer.Transporter | null = null;

/** Whether the SMTP credentials are complete. Asked without side effects. */
function hasSmtpCredentials(): boolean {
  return Boolean(env.SMTP_HOST && env.SMTP_USER && env.SMTP_PASS);
}

function getTransport(): nodemailer.Transporter | null {
  if (!hasSmtpCredentials()) return null;
  if (!smtpTransport) {
    smtpTransport = nodemailer.createTransport({
      host: env.SMTP_HOST,
      port: env.SMTP_PORT,
      secure: env.SMTP_SECURE || env.SMTP_PORT === 465,
      auth: { user: env.SMTP_USER, pass: env.SMTP_PASS },
    });
  }
  return smtpTransport;
}

/**
 * Which transport carries the mail.
 *
 *   "smtp"  - the SMTP host, and nothing else
 *   "brevo" - the Brevo HTTPS API, and nothing else
 *   "auto"  - SMTP when it is configured, otherwise the Brevo API
 *
 * An explicit preference never silently falls back to the other transport. If
 * the host says "brevo" and there is no API key, the answer is "no transport",
 * so the caller learns that the message was not delivered instead of assuming
 * that some other transport quietly carried it.
 */
export type EmailTransportKind = "smtp" | "brevo" | "none";

export function resolveEmailTransport(): EmailTransportKind {
  const preference = env.EMAIL_TRANSPORT;
  if (preference === "smtp") return hasSmtpCredentials() ? "smtp" : "none";
  if (preference === "brevo") return env.BREVO_API_KEY ? "brevo" : "none";
  if (hasSmtpCredentials()) return "smtp";
  if (env.BREVO_API_KEY) return "brevo";
  return "none";
}

/**
 * Whether the platform has a transport that can actually deliver a message.
 *
 * This is the question the capability endpoint asks, and the question the
 * onboarding code path asks before it mints a code nobody can receive. The
 * answer is the CONFIGURATION, never the environment name.
 */
export function isEmailTransportConfigured(): boolean {
  return resolveEmailTransport() !== "none";
}

/**
 * The Brevo HTTPS API endpoint.
 *
 * The API - not SMTP - because the hosted app already talks to the internet
 * over HTTPS for everything else, and a container may not have an outbound
 * SMTP port open at all. Brevo's free plan covers the whole platform today.
 */
const BREVO_API_URL = "https://api.brevo.com/v3/smtp/email";

/**
 * Splits "Yekis <emushu70@gmail.com>" into the name and the address the
 * Brevo API expects. A bare address is used as the address, with the default
 * sender name.
 */
function parseSender(from: string): { name: string; email: string } {
  const match = /^\s*(.*?)\s*<([^>]+)>\s*$/.exec(from);
  if (match) {
    // The regex guarantees both groups, but `noUncheckedIndexedAccess` makes
    // the index access `string | undefined`, so the optionality is handled
    // here rather than asserted away.
    return {
      name: match[1]?.trim() || "Yekis",
      email: (match[2] ?? "").trim(),
    };
  }
  return { name: "Yekis", email: from.trim() };
}

/**
 * Sends one message through the Brevo HTTPS API.
 *
 * The field names are Brevo's, not a generic mail API's: `htmlContent` and
 * `textContent`, not `html` and `text`. Sending `html`/`text` is accepted
 * only in Brevo's older v2 endpoint and is rejected here with
 * `missing_parameter` - which is why the shape is asserted in the test.
 */
async function sendViaBrevo(params: {
  to: string;
  subject: string;
  html: string;
  text: string;
  from: string;
}): Promise<{ success: boolean; messageId?: string }> {
  const apiKey = env.BREVO_API_KEY;
  if (!apiKey) return { success: false };

  try {
    const response = await fetch(BREVO_API_URL, {
      method: "POST",
      headers: {
        "api-key": apiKey,
        "content-type": "application/json",
        accept: "application/json",
      },
      body: JSON.stringify({
        sender: parseSender(params.from),
        to: [{ email: params.to }],
        subject: params.subject,
        htmlContent: params.html,
        textContent: params.text,
      }),
    });

    if (!response.ok) {
      // The body carries the reason (an unverified sender, a breached quota, a
      // malformed payload). It is truncated, and it never contains the API key.
      const detail = await response.text().catch(() => "");
      logger.error(
        {
          status: response.status,
          to: params.to,
          subject: params.subject,
          detail: detail.slice(0, 300),
        },
        "Failed to send email via the Brevo API",
      );
      return { success: false };
    }

    const body = (await response.json().catch(() => ({}))) as {
      messageId?: unknown;
    };
    const messageId =
      typeof body.messageId === "string" ? body.messageId : undefined;
    logger.info(
      { to: params.to, subject: params.subject, messageId, transport: "brevo" },
      "Email delivered via the Brevo API",
    );
    return { success: true, messageId };
  } catch (err) {
    logger.error(
      { err, to: params.to, subject: params.subject },
      "Failed to send email via the Brevo API",
    );
    return { success: false };
  }
}

/**
 * Base email dispatch function
 * Sends via SMTP when configured; otherwise logs to console & test memory
 * so local dev still shows what WOULD have been delivered.
 */
export async function sendEmail(
  payload: EmailPayload,
): Promise<{ success: boolean; messageId?: string }> {
  const from = payload.from || env.EMAIL_FROM;
  const to = payload.to;
  const subject = payload.subject;
  const text =
    payload.text ||
    payload.html
      .replace(/<[^>]+>/g, " ")
      .replace(/\s+/g, " ")
      .trim();

  sentEmailsLog.push({ ...payload, from });

  const transport = resolveEmailTransport();

  if (transport === "brevo") {
    return sendViaBrevo({ to, subject, html: payload.html, text, from });
  }

  if (transport === "smtp") {
    const smtp = getTransport();
    if (!smtp) return { success: false };
    try {
      const info = await smtp.sendMail({
        from,
        to,
        subject,
        html: payload.html,
        text,
      });
      logger.info(
        { to, subject, messageId: info.messageId },
        "Email delivered via SMTP",
      );
      return { success: true, messageId: info.messageId };
    } catch (err) {
      logger.error({ err, to, subject }, "Failed to send email via SMTP");
      return { success: false };
    }
  }

  // Development / fallback logging.
  //
  // The body is printed ONLY on a developer machine. This used to be an
  // unconditional console.log, and the password-reset email's body contains the
  // reset URL — a live bearer credential that sets the account password for
  // anyone who holds it, valid for an hour. Two problems with printing it
  // anywhere else:
  //
  //   - console.log bypasses the pino redaction in lib/logger.ts entirely. That
  //     logger scrubs `token` keys and every string argument; none of it runs
  //     here, so a misconfigured staging box writes real reset tokens to
  //     whatever collects stdout.
  //   - it reported success for a message that was never sent, so
  //     requestPasswordReset believed the user had a mail. It had not.
  //
  // Development only is the correct blast radius: a local developer needs to
  // read the token out of their own terminal to test the flow, and that token
  // is theirs.
  const isDevelopment = env.NODE_ENV === "development";

  if (isDevelopment) {
    logger.warn(
      { to, subject },
      "No mail transport configured - email NOT delivered, printed to console for local development only.",
    );
    // eslint-disable-next-line no-console
    console.log(
      `\n================== [DEV - NOT SENT] EMAIL ==================`,
    );
    // eslint-disable-next-line no-console
    console.log(`To: ${to}`);
    // eslint-disable-next-line no-console
    console.log(`Subject: ${subject}`);
    // eslint-disable-next-line no-console
    console.log(`Body:\n${text}`);
    // eslint-disable-next-line no-console
    console.log(`============================================================\n`);

    return { success: true, messageId: `mock-${Date.now()}` };
  }

  // Not development and not configured: this is a misconfiguration, not a dev
  // affordance. Report failure so the caller can invalidate the undelivered
  // token instead of leaving a valid credential nobody can receive.
  logger.error(
    { to, subject },
    "No mail transport is configured and this is not a development environment - email NOT delivered.",
  );
  return { success: false };
}

/**
 * Shared visual tokens for every transactional email.
 *
 * Literal hex values, not CSS custom properties: no email client resolves
 * `var()` reliably and Gmail drops parts of <style> blocks, so every colour is
 * also inlined at the point of use. The dark-mode block at the bottom of the
 * shell is a progressive enhancement; the inline values are the baseline.
 */
const EMAIL = {
  ink: "#0B1220",
  body: "#334155",
  muted: "#5B6B80",
  faint: "#64748B",
  line: "#E2E8F0",
  page: "#EEF2F6",
  surface: "#F6F8FA",
  brand: "#0B5B3B",
  brandInk: "#14532D",
  brandWash: "#ECFDF3",
  danger: "#B42318",
  dangerInk: "#7A271A",
  dangerWash: "#FEF3F2",
} as const;

/**
 * A table-backed call-to-action.
 *
 * The background sits on the <td>, not only the <a>: Outlook's Word engine
 * ignores padding on inline links, so the anchor alone collapses into an
 * unreadable green sliver. With the colour on the cell and generous padding on
 * the link, every client shows a button and the rounded corner is decoration
 * that clients without border-radius can drop without losing the control.
 */
function emailButton(label: string, url: string): string {
  const safeUrl = escapeHtml(url);
  const safeLabel = escapeHtml(label);
  return `
    <table role="presentation" cellpadding="0" cellspacing="0" border="0" align="center" style="margin: 28px auto 12px;">
      <tr>
        <td align="center" bgcolor="${EMAIL.brand}" style="border-radius: 10px; mso-padding-alt: 13px 28px;">
          <a href="${safeUrl}" target="_blank" rel="noopener" style="display: inline-block; padding: 13px 28px; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; font-size: 15px; font-weight: 700; line-height: 20px; color: #FFFFFF; text-decoration: none; border-radius: 10px;">${safeLabel}</a>
        </td>
      </tr>
    </table>`;
}

/**
 * A left-accented notice. `innerHtml` is built by the caller and must already
 * be escaped; the accent bar and text colour are chosen so the notice still
 * reads as a notice when a client strips the background.
 */
function emailCallout(
  innerHtml: string,
  tone: "success" | "danger" = "success",
): string {
  const palette =
    tone === "danger"
      ? { bg: EMAIL.dangerWash, border: EMAIL.danger, text: EMAIL.dangerInk }
      : { bg: EMAIL.brandWash, border: EMAIL.brand, text: EMAIL.brandInk };
  return `
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin: 24px 0 0;">
      <tr>
        <td style="background-color: ${palette.bg}; border-left: 4px solid ${palette.border}; border-radius: 6px; padding: 14px 16px; font-size: 13px; line-height: 1.65; color: ${palette.text};">
          ${innerHtml}
        </td>
      </tr>
    </table>`;
}

/** Small uppercase label used above a value or a secondary action. */
function emailSectionLabel(text: string): string {
  return `<p class="email-muted" style="margin: 26px 0 8px; font-size: 11px; font-weight: 700; letter-spacing: 0.08em; text-transform: uppercase; color: ${EMAIL.muted};">${escapeHtml(text)}</p>`;
}

/**
 * A copy-friendly value (token, reset link, code). `word-break: break-all` is
 * what stops a long reset URL from widening the 600px card on a phone.
 */
function emailValueBox(value: string, variant: "code" | "url" = "url"): string {
  const isCode = variant === "code";
  return `<div class="email-surface" style="background-color: ${EMAIL.surface}; border: 1px solid ${EMAIL.line}; border-radius: 8px; padding: ${isCode ? "14px 16px" : "12px 14px"}; font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, 'Courier New', monospace; font-size: ${isCode ? "14px" : "12px"}; font-weight: ${isCode ? "700" : "500"}; letter-spacing: ${isCode ? "0.06em" : "0"}; line-height: 1.6; color: ${EMAIL.ink}; word-break: break-all;">${escapeHtml(value)}</div>`;
}

/**
 * Unified Corporate Email Shell for Transactional Notifications
 */
interface CorporateEmailShellOptions {
  title: string;
  preheader: string;
  categoryBadge: string;
  bodyContent: string;
}

function wrapCorporateEmail({
  title,
  preheader,
  categoryBadge,
  bodyContent,
}: CorporateEmailShellOptions): string {
  const currentYear = new Date().getFullYear();
  // The label is only honest where it is true. Production mail must not tell a
  // member their account notice came from a testing environment.
  const environmentNote =
    env.NODE_ENV === "production"
      ? ""
      : `<br />Testing &amp; Verification Environment`;
  return `<!DOCTYPE html PUBLIC "-//W3C//DTD XHTML 1.0 Transitional//EN" "http://www.w3.org/TR/xhtml1/DTD/xhtml1-transitional.dtd">
<html xmlns="http://www.w3.org/1999/xhtml" lang="en">
  <head>
    <meta http-equiv="Content-Type" content="text/html; charset=utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <meta name="color-scheme" content="light dark" />
    <meta name="supported-color-schemes" content="light dark" />
    <title>${escapeHtml(title)}</title>
    <!--[if mso]>
    <style type="text/css">
      body, table, td { font-family: Arial, Helvetica, sans-serif !important; }
    </style>
    <![endif]-->
    <style type="text/css">
      body { margin: 0; padding: 0; -webkit-text-size-adjust: 100%; -ms-text-size-adjust: 100%; background-color: ${EMAIL.page}; }
      table { border-collapse: collapse; mso-table-lspace: 0pt; mso-table-rspace: 0pt; }
      img { border: 0; height: auto; line-height: 100%; outline: none; text-decoration: none; -ms-interpolation-mode: bicubic; }
      a { color: ${EMAIL.brand}; }
      @media only screen and (max-width: 620px) {
        .email-container { width: 100% !important; max-width: 100% !important; margin: 0 !important; border-radius: 0 !important; border-left: 0 !important; border-right: 0 !important; }
        .email-body { padding: 26px 20px 24px !important; }
        .email-header { padding: 18px 20px !important; }
        .email-footer { padding: 20px 20px !important; }
        .email-title { font-size: 22px !important; }
        .email-tagline { display: none !important; }
        .email-badge { font-size: 9px !important; letter-spacing: 0.05em !important; padding: 5px 8px !important; }
      }
      @media (prefers-color-scheme: dark) {
        .email-page { background-color: #070B10 !important; }
        .email-card { background-color: #0F1620 !important; border-color: #243040 !important; }
        .email-body-cell { background-color: #0F1620 !important; }
        .email-title { color: #F8FAFC !important; }
        .email-text { color: #CBD5E1 !important; }
        .email-muted { color: #94A3B8 !important; }
        .email-surface { background-color: #131C27 !important; border-color: #263447 !important; color: #E2E8F0 !important; }
        .email-footer { background-color: #0B1118 !important; border-color: #22303F !important; }
        .email-footer-text { color: #94A3B8 !important; }
        .email-footer-faint { color: #64748B !important; }
      }
      [data-ogsc] .email-page { background-color: #070B10 !important; }
      [data-ogsc] .email-card { background-color: #0F1620 !important; border-color: #243040 !important; }
      [data-ogsc] .email-body-cell { background-color: #0F1620 !important; }
      [data-ogsc] .email-title { color: #F8FAFC !important; }
      [data-ogsc] .email-text { color: #CBD5E1 !important; }
      [data-ogsc] .email-muted { color: #94A3B8 !important; }
      [data-ogsc] .email-surface { background-color: #131C27 !important; border-color: #263447 !important; color: #E2E8F0 !important; }
      [data-ogsc] .email-footer { background-color: #0B1118 !important; border-color: #22303F !important; }
      [data-ogsc] .email-footer-text { color: #94A3B8 !important; }
      [data-ogsc] .email-footer-faint { color: #64748B !important; }
    </style>
  </head>
  <body class="email-page" style="margin: 0; padding: 28px 12px; background-color: ${EMAIL.page}; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; color: ${EMAIL.ink};">
    <div style="display:none;font-size:1px;color:#ffffff;line-height:1px;max-height:0px;max-width:0px;opacity:0;overflow:hidden;mso-hide:all;">
      ${escapeHtml(preheader)}&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;&nbsp;&#847;&zwnj;
    </div>
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
      <tr>
        <td align="center">
          <table role="presentation" class="email-container email-card" width="600" cellpadding="0" cellspacing="0" border="0" style="max-width: 600px; width: 100%; background-color: #FFFFFF; border: 1px solid ${EMAIL.line}; border-radius: 14px; overflow: hidden; box-shadow: 0 8px 24px rgba(15, 23, 42, 0.06);">
            <tr>
              <td style="height: 4px; background-color: #16A34A; line-height: 4px; font-size: 0;">&nbsp;</td>
            </tr>
            <!-- Corporate Brand Header -->
            <tr>
              <td class="email-header" style="background-color: #0A1015; padding: 22px 28px;">
                <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
                  <tr>
                    <td align="left" style="vertical-align: middle;">
                      <table role="presentation" cellpadding="0" cellspacing="0" border="0">
                        <tr>
                          <td width="44" height="44" align="center" valign="middle" style="width: 44px; height: 44px; background-color: #FFFFFF; border-radius: 12px;">
                            <img src="${escapeHtml(emailLogoUrl())}" width="40" height="40" alt="Yekis" style="display: inline-block; width: 40px; height: 40px; border: 0; outline: none; text-decoration: none; -ms-interpolation-mode: bicubic;" />
                          </td>
                          <td style="padding-left: 12px; vertical-align: middle;">
                            <div style="font-size: 20px; font-weight: 800; letter-spacing: 0.01em; color: #FFFFFF; line-height: 1.1;">
                              YEKIS
                            </div>
                            <div class="email-tagline" style="font-size: 10px; font-weight: 600; letter-spacing: 0.14em; color: #94A3B8; text-transform: uppercase; margin-top: 4px;">
                              Ethiopian Freelance &amp; Escrow
                            </div>
                          </td>
                        </tr>
                      </table>
                    </td>
                    <td align="right" style="vertical-align: middle;">
                      <span class="email-badge" style="display: inline-block; font-size: 10px; font-weight: 700; letter-spacing: 0.08em; color: #4ADE80; text-transform: uppercase; border: 1px solid #1E5A3C; padding: 6px 10px; border-radius: 20px; background-color: #12251C; white-space: nowrap;">
                        ${escapeHtml(categoryBadge)}
                      </span>
                    </td>
                  </tr>
                </table>
              </td>
            </tr>

            <!-- Main Content Area -->
            <tr>
              <td class="email-body email-body-cell" style="padding: 34px 32px 30px; background-color: #FFFFFF;">
                ${bodyContent}
              </td>
            </tr>

            <!-- Corporate Footer -->
            <tr>
              <td class="email-footer" style="background-color: #F7F9FB; border-top: 1px solid ${EMAIL.line}; padding: 22px 32px; text-align: center;">
                <p class="email-footer-text" style="margin: 0; font-size: 12px; line-height: 1.7; color: ${EMAIL.muted};">
                  <strong class="email-title" style="color: ${EMAIL.ink};">Yekis Technologies PLC</strong> &bull; Addis Ababa, Ethiopia<br />
                  Secure Ethiopian Freelance Marketplace &amp; Professional Digital Infrastructure.
                </p>
                <p class="email-footer-faint" style="margin: 10px 0 0; font-size: 11px; line-height: 1.7; color: ${EMAIL.faint};">
                  You received this email because of activity on your Yekis account.<br />
                  &copy; ${currentYear} Yekis Technologies PLC. All rights reserved.${environmentNote}
                </p>
              </td>
            </tr>
          </table>
        </td>
      </tr>
    </table>
  </body>
</html>`;
}

/**
 * 1. Password Reset Transactional Email
 */
export async function sendPasswordResetEmail(
  options: PasswordResetEmailOptions,
) {
  const resetUrl =
    options.resetUrl ||
    `${env.FRONTEND_URL}/reset-password?token=${encodeURIComponent(options.token)}`;
  // Keep the raw name for the text alternative; escaping belongs at the point
  // where the value enters HTML, or the plain-text part would show `&amp;`.
  const userName = options.name || "Yekis Member";

  const bodyContent = `
    <h1 class="email-title" style="margin: 0 0 10px; font-size: 24px; line-height: 1.3; font-weight: 700; color: ${EMAIL.ink}; letter-spacing: -0.02em;">Reset your password</h1>
    <p class="email-text" style="margin: 0 0 14px; font-size: 15px; line-height: 1.6; color: ${EMAIL.body};">Hello ${escapeHtml(userName)},</p>
    <p class="email-text" style="margin: 0 0 4px; font-size: 15px; line-height: 1.7; color: ${EMAIL.body};">
      We received a request to reset the password for your Yekis account. Choose a new password with the button below.
    </p>

    ${emailButton("Choose a new password", resetUrl)}

    ${emailSectionLabel("Or open this link")}
    ${emailValueBox(resetUrl)}

    ${emailSectionLabel("Or enter this token in the app")}
    ${emailValueBox(options.token, "code")}

    ${emailCallout("<strong>Security notice.</strong> This link and token expire in 1 hour and can be used once. If you did not request a reset, ignore this email — your password is unchanged.")}
  `;

  const html = wrapCorporateEmail({
    title: "Reset your Yekis password",
    preheader:
      "Choose a new password for your Yekis account. This link expires in 1 hour.",
    categoryBadge: "Account Security",
    bodyContent,
  });

  return sendEmail({
    to: options.email,
    subject: "Reset your Yekis password",
    html,
    text: `Reset your Yekis password\n\nHello ${userName},\n\nWe received a request to reset the password for your Yekis account. Choose a new password with the link below.\n\n${resetUrl}\n\nOr enter this token in the app:\n${options.token}\n\nSecurity notice: This link and token expire in 1 hour and can be used once. If you did not request a reset, ignore this email — your password is unchanged.`,
  });
}

/**
 * 1b. Security notice sent to the OLD address when the account address changes.
 *
 * Changing the recovery address is the first step of a takeover: whoever holds
 * the session can point password reset at their own inbox. Requiring a recent
 * session plus a code to the NEW address closes the main hole; telling the OLD
 * address is how the real owner finds out and can act. It is fire-and-forget —
 * a delivery failure must never undo a change the member already proved — so it
 * returns the send result instead of throwing.
 */
export async function sendEmailAddressChangedNoticeEmail(options: {
  email: string;
  newEmail: string;
  name?: string;
}) {
  const userName = options.name || "Yekis Member";

  const bodyContent = `
    <h1 class="email-title" style="margin: 0 0 10px; font-size: 24px; line-height: 1.3; font-weight: 700; color: ${EMAIL.ink}; letter-spacing: -0.02em;">Your sign-in email was changed</h1>
    <p class="email-text" style="margin: 0 0 14px; font-size: 15px; line-height: 1.6; color: ${EMAIL.body};">Hello ${escapeHtml(userName)},</p>
    <p class="email-text" style="margin: 0 0 4px; font-size: 15px; line-height: 1.7; color: ${EMAIL.body};">
      The email address on your Yekis account was changed. This address is no longer the recovery address for the account.
    </p>

    ${emailSectionLabel("New sign-in address")}
    ${emailValueBox(options.newEmail)}

    ${emailCallout("<strong>If you did not make this change</strong>, sign in immediately and review Settings → Security, then change your password. Contact support if you can no longer sign in.", "danger")}
  `;

  const html = wrapCorporateEmail({
    title: "Your Yekis sign-in email changed",
    preheader:
      "The sign-in email on your Yekis account was changed. Review this if it was not you.",
    categoryBadge: "Account Security",
    bodyContent,
  });

  return sendEmail({
    to: options.email,
    subject: "Your Yekis sign-in email was changed",
    html,
    text: `Your Yekis sign-in email was changed\n\nHello ${userName},\n\nThe email address on your account was changed to ${options.newEmail}. This address is no longer the recovery address.\n\nIf you did not make this change, sign in immediately and review Settings -> Security, then change your password.`,
  });
}

/**
 * 2. Milestone Escrow Invoice & Order Receipt Email
 */
export async function sendInvoiceReceiptEmail(options: InvoiceEmailOptions) {
  const formattedAmount = options.amountEtb.toLocaleString("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  const recipient = options.recipientName
    ? escapeHtml(options.recipientName)
    : "Valued Customer";
  const dateStr = (options.paidAt || new Date()).toLocaleDateString("en-US", {
    year: "numeric",
    month: "long",
    day: "numeric",
  });

  const bodyContent = `
    <h1 class="email-title" style="margin: 0 0 10px; font-size: 24px; line-height: 1.3; font-weight: 700; color: ${EMAIL.ink}; letter-spacing: -0.02em;">Payment confirmation</h1>
    <p class="email-text" style="margin: 0 0 14px; font-size: 15px; line-height: 1.6; color: ${EMAIL.body};">Hello ${recipient},</p>
    <p class="email-text" style="margin: 0 0 22px; font-size: 15px; line-height: 1.7; color: ${EMAIL.body};">
      This email confirms that Yekis is holding your payment for the milestone below, pending your approval.
    </p>

    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background-color: ${EMAIL.surface}; border: 1px solid ${EMAIL.line}; border-radius: 10px; margin-bottom: 22px;">
      <tr>
        <td width="50%" style="padding: 16px 18px 6px; vertical-align: top;">
          <div style="font-size: 10px; font-weight: 700; letter-spacing: 0.08em; color: ${EMAIL.muted}; text-transform: uppercase;">Invoice number</div>
          <div style="font-size: 14px; font-weight: 700; color: ${EMAIL.ink}; margin-top: 4px;">${escapeHtml(options.invoiceNumber)}</div>
        </td>
        <td width="50%" style="padding: 16px 18px 6px; vertical-align: top;">
          <div style="font-size: 10px; font-weight: 700; letter-spacing: 0.08em; color: ${EMAIL.muted}; text-transform: uppercase;">Transaction date</div>
          <div style="font-size: 14px; font-weight: 700; color: ${EMAIL.ink}; margin-top: 4px;">${dateStr}</div>
        </td>
      </tr>
      <tr>
        <td width="50%" style="padding: 8px 18px 16px; vertical-align: top;">
          <div style="font-size: 10px; font-weight: 700; letter-spacing: 0.08em; color: ${EMAIL.muted}; text-transform: uppercase;">Client / Payer</div>
          <div style="font-size: 14px; font-weight: 600; color: ${EMAIL.ink}; margin-top: 4px;">${escapeHtml(options.payerName)}</div>
        </td>
        <td width="50%" style="padding: 8px 18px 16px; vertical-align: top;">
          <div style="font-size: 10px; font-weight: 700; letter-spacing: 0.08em; color: ${EMAIL.muted}; text-transform: uppercase;">Freelancer / Payee</div>
          <div style="font-size: 14px; font-weight: 600; color: ${EMAIL.ink}; margin-top: 4px;">${escapeHtml(options.payeeName)}</div>
        </td>
      </tr>
    </table>

    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background-color: #FFFFFF; border: 1px solid ${EMAIL.line}; border-radius: 10px; margin: 0 0 6px; overflow: hidden;">
      <thead>
        <tr style="background-color: ${EMAIL.surface}; border-bottom: 1px solid ${EMAIL.line};">
          <th align="left" style="padding: 11px 16px; font-size: 10px; font-weight: 700; letter-spacing: 0.08em; color: ${EMAIL.muted}; text-transform: uppercase;">Milestone description</th>
          <th align="right" style="padding: 11px 16px; font-size: 10px; font-weight: 700; letter-spacing: 0.08em; color: ${EMAIL.muted}; text-transform: uppercase;">Amount (ETB)</th>
        </tr>
      </thead>
      <tbody>
        <tr>
          <td style="padding: 15px 16px; border-bottom: 1px solid ${EMAIL.line}; font-size: 14px; color: ${EMAIL.ink};">
            <strong>${escapeHtml(options.milestoneTitle)}</strong>
            ${options.contractTitle ? `<br /><span style="font-size: 12px; color: ${EMAIL.muted};">Contract: ${escapeHtml(options.contractTitle)}</span>` : ""}
          </td>
          <td align="right" style="padding: 15px 16px; border-bottom: 1px solid ${EMAIL.line}; font-size: 15px; font-weight: 600; color: ${EMAIL.ink}; white-space: nowrap;">
            ETB ${formattedAmount}
          </td>
        </tr>
        <tr style="background-color: ${EMAIL.surface};">
          <td style="padding: 13px 16px; font-size: 14px; font-weight: 700; color: ${EMAIL.ink};">Total held</td>
          <td align="right" style="padding: 13px 16px; font-size: 17px; font-weight: 800; color: ${EMAIL.brand}; white-space: nowrap;">ETB ${formattedAmount}</td>
        </tr>
      </tbody>
    </table>

    ${emailCallout(`<strong>How this payment is held:</strong> Yekis holds this amount until the milestone is delivered. It is released when you approve the delivered work, or automatically after ${env.AUTO_RELEASE_WINDOW_DAYS} days if you do not respond. If either party raises a dispute, the amount stays held until that dispute is resolved.`)}
  `;

  const html = wrapCorporateEmail({
    title: `Receipt: Escrow Payment for ${options.milestoneTitle}`,
    preheader: `Escrow payment receipt for ${options.milestoneTitle} (ETB ${formattedAmount}).`,
    categoryBadge: "Payment Receipt",
    bodyContent,
  });

  return sendEmail({
    to: options.email,
    subject: `Receipt: Escrow Payment for ${options.milestoneTitle} (ETB ${formattedAmount})`,
    html,
    text: `Payment Receipt: ${options.milestoneTitle}\n\nInvoice: ${options.invoiceNumber}\nAmount: ETB ${formattedAmount}\nDate: ${dateStr}\nClient: ${options.payerName}\nFreelancer: ${options.payeeName}\n\nYekis holds this amount until the milestone is delivered. It is released when you approve the delivered work, or automatically after ${env.AUTO_RELEASE_WINDOW_DAYS} days if you do not respond. If either party raises a dispute, the amount stays held until that dispute is resolved.`,
  });
}

/**
 * 3. Platform Movement Notification Email
 */
export async function sendPlatformMovementEmail(
  options: PlatformMovementEmailOptions,
) {
  const recipient = options.recipientName || "Member";
  const actionUrl = options.actionUrl || `${env.FRONTEND_URL}`;
  const actionText = options.actionText || "View in Workspace";

  const bodyContent = `
    <h1 class="email-title" style="margin: 0 0 10px; font-size: 24px; line-height: 1.3; font-weight: 700; color: ${EMAIL.ink}; letter-spacing: -0.02em;">${escapeHtml(options.title)}</h1>
    <p class="email-text" style="margin: 0 0 16px; font-size: 15px; line-height: 1.6; color: ${EMAIL.body};">Hello ${escapeHtml(recipient)},</p>

    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
      <tr>
        <td style="background-color: ${EMAIL.surface}; border: 1px solid ${EMAIL.line}; border-left: 4px solid ${EMAIL.brand}; border-radius: 8px; padding: 18px 20px; font-size: 15px; line-height: 1.7; color: ${EMAIL.body};">
          ${escapeHtml(options.message)}
        </td>
      </tr>
    </table>

    ${emailButton(actionText, actionUrl)}
  `;

  const isMoneyEvent =
    options.eventType.startsWith("escrow") ||
    options.eventType.startsWith("gig") ||
    options.eventType.startsWith("payment") ||
    options.eventType.startsWith("payout") ||
    options.eventType.startsWith("topup") ||
    options.eventType.startsWith("dispute");
  const badge = options.eventType.startsWith("security")
    ? "Account Security"
    : isMoneyEvent
      ? "Account Activity"
      : "Workspace Update";

  const html = wrapCorporateEmail({
    title: options.title,
    preheader: options.message.slice(0, 110),
    categoryBadge: badge,
    bodyContent,
  });

  return sendEmail({
    to: options.email,
    subject: `Yekis: ${options.title}`,
    html,
    text: `${options.title}\n\nHello ${recipient},\n\n${options.message}\n\nOpen workspace: ${actionUrl}`,
  });
}

/**
 * Notifies a member that staff requested an identity re-check.
 *
 * This is a transactional account notice, not a broadcast: it is sent even
 * when the member has opted out of product announcements, because the notice
 * asks the member to act on their own verification.
 */
export async function sendKycRereviewEmail(options: KycRereviewEmailOptions) {
  const recipientName = options.recipientName?.trim() || "Member";
  const recipient = escapeHtml(recipientName);
  // Keep the member-facing route exact. This is the workspace route used by
  // the verification screen; do not substitute the public /verification path.
  const actionUrl = "#/app/verification";
  const safeActionUrl = escapeHtml(actionUrl);
  const title = "Action required: verify your Yekis identity";
  const message =
    "Yekis needs to complete an identity verification re-check on your account. Open your verification page and submit your current identity details so the review can continue.";

  const bodyContent = `
    <h2 style="margin: 0 0 14px; font-size: 20px; font-weight: 700; color: #0f172a; letter-spacing: -0.02em;">${escapeHtml(title)}</h2>
    <p style="margin: 0 0 12px; font-size: 15px; line-height: 1.5; color: #334155;">Hello ${recipient},</p>
    <div style="background-color: #f8fafc; border: 1px solid #e2e8f0; border-radius: 8px; padding: 16px 18px; margin: 18px 0; font-size: 15px; line-height: 1.6; color: #334155;">
      ${escapeHtml(message)}
    </div>
    <div style="text-align: center; margin: 24px 0 10px;">
      <a href="${safeActionUrl}" style="display: inline-block; background-color: #16a34a; color: #ffffff !important; padding: 12px 26px; text-decoration: none; border-radius: 8px; font-weight: 700; font-size: 15px;">
        Review verification
      </a>
    </div>
    <p style="margin: 16px 0 0; font-size: 13px; line-height: 1.6; color: #64748b;">
      If you have already submitted fresh identity details, our team can see them and will update the review.
    </p>
  `;

  const html = wrapCorporateEmail({
    title,
    preheader: "Yekis needs to complete an identity verification re-check.",
    categoryBadge: "Account Verification",
    bodyContent,
  });

  return sendEmail({
    to: options.email,
    subject: `Yekis: ${title}`,
    html,
    text: `${title}\n\nHello ${recipientName},\n\n${message}\n\nReview verification: ${actionUrl}\n\nIf you have already submitted fresh identity details, our team can see them and will update the review.`,
  });
}

export interface MoneyReceiptEmailOptions {
  email: string;
  recipientName?: string;
  /** The receipt number the wallet shows for the same movement. */
  receiptNumber: string;
  /** "Wallet top-up approved", "Escrow funded", "Milestone released", … */
  title: string;
  /** What moved, in the member's own terms. */
  description: string;
  amountEtb: number;
  feeEtb?: number;
  netEtb?: number;
  contractTitle?: string;
  milestoneTitle?: string;
  /** The other side of the movement, when there is one. */
  counterpartyName?: string;
  rail?: string;
  providerReference?: string;
  statusLabel: string;
  issuedAt: Date;
  /** Deep link to the wallet movement; falls back to the wallet. */
  receiptUrl: string;
}

/**
 * 4. Money Movement Receipt Email
 *
 * The receipt copy of a movement that changed the member's balance: a top-up
 * credited, escrow funded, a milestone released to a freelancer, a dispute
 * refund, or a payout that settled or failed. It carries the SAME receipt
 * number the wallet renders for the movement (`finance/receiptNumber.ts`), so
 * the letter and the screen agree — a member can quote either to support.
 *
 * It says on the page that it is a platform record, not a tax invoice: every
 * document this platform issues has to state its own limits (docs/rule.md,
 * "Formal Document Layouts").
 */
export async function sendMoneyReceiptEmail(options: MoneyReceiptEmailOptions) {
  const money = (value: number) =>
    `ETB ${value.toLocaleString("en-US", {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    })}`;
  const recipient = options.recipientName
    ? escapeHtml(options.recipientName)
    : "Member";
  const dateStr = options.issuedAt.toLocaleString("en-US", {
    year: "numeric",
    month: "long",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });

  const facts: Array<[string, string]> = [
    ["Receipt number", options.receiptNumber],
    ["Status", options.statusLabel],
    ["Recorded", dateStr],
    ["Payment method", options.rail || "Wallet balance"],
  ];
  if (options.contractTitle) facts.push(["Contract", options.contractTitle]);
  if (options.milestoneTitle) facts.push(["Milestone", options.milestoneTitle]);
  if (options.counterpartyName) facts.push(["Counterparty", options.counterpartyName]);
  if (options.providerReference) facts.push(["Provider reference", options.providerReference]);

  const factRows = facts
    .map(
      ([label, value]) => `
      <tr>
        <td width="34%" style="padding: 8px 0; vertical-align: top; font-size: 11px; font-weight: 700; color: #64748b; text-transform: uppercase;">${escapeHtml(label)}</td>
        <td style="padding: 8px 0; vertical-align: top; font-size: 14px; font-weight: 600; color: #0f172a; overflow-wrap: anywhere;">${escapeHtml(value)}</td>
      </tr>`,
    )
    .join("");

  const amounts = ([
    ["Amount", money(options.amountEtb)],
    ...(options.feeEtb !== undefined ? [["Platform fee", money(options.feeEtb)]] : []),
    ...(options.netEtb !== undefined ? [["Net movement", money(options.netEtb)]] : []),
  ] as Array<[string, string]>)
    .map(
      ([label, value]) => `
      <tr>
        <td style="padding: 10px 14px; font-size: 14px; color: #475569;">${escapeHtml(label)}</td>
        <td align="right" style="padding: 10px 14px; font-size: 15px; font-weight: 700; color: #0f172a;">${escapeHtml(value)}</td>
      </tr>`,
    )
    .join("");

  const bodyContent = `
    <h2 style="margin: 0 0 12px; font-size: 20px; font-weight: 700; color: #0f172a; letter-spacing: -0.02em;">${escapeHtml(options.title)}</h2>
    <p style="margin: 0 0 14px; font-size: 15px; line-height: 1.5; color: #334155;">Hello ${recipient},</p>
    <p style="margin: 0 0 20px; font-size: 15px; line-height: 1.5; color: #475569;">
      ${escapeHtml(options.description)}
    </p>

    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="border: 1px solid #e2e8f0; border-radius: 8px; margin-bottom: 18px;">
      <tr>
        <th align="left" style="padding: 10px 14px; font-size: 11px; font-weight: 700; color: #475569; text-transform: uppercase; background-color: #f8fafc; border-radius: 8px 8px 0 0;">Movement</th>
        <th align="right" style="padding: 10px 14px; font-size: 11px; font-weight: 700; color: #475569; text-transform: uppercase; background-color: #f8fafc; border-radius: 8px 8px 0 0;">Amount (ETB)</th>
      </tr>
      ${amounts}
    </table>

    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background-color: #f8fafc; border: 1px solid #e2e8f0; border-radius: 8px; padding: 6px 16px 14px;">
      ${factRows}
    </table>

    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background-color: #f0fdf4; border-left: 4px solid #16a34a; border-radius: 4px; padding: 12px 14px; margin-top: 18px;">
      <tr>
        <td style="font-size: 13px; line-height: 1.5; color: #166534;">
          <strong>Where this receipt lives in the app:</strong> open
          <strong>Wallet</strong> and find this movement in the activity list — its
          <strong>Receipt</strong> button reopens this exact document, which you can print or
          save as PDF under the same number. This email is that same receipt, sent to the
          address on your account. It is a Yekis platform record, not a tax invoice issued
          by a third party.
        </td>
      </tr>
    </table>

    <div style="text-align: center; margin: 24px 0 10px;">
      <a href="${escapeHtml(options.receiptUrl)}" style="display: inline-block; background-color: #16a34a; color: #ffffff !important; padding: 12px 26px; text-decoration: none; border-radius: 8px; font-weight: 700; font-size: 15px;">
        Open receipt in your wallet
      </a>
    </div>
  `;

  const html = wrapCorporateEmail({
    title: `Receipt ${options.receiptNumber} — ${options.title}`,
    preheader: `${options.title}: ${money(options.amountEtb)} (${options.receiptNumber}).`,
    categoryBadge: "Payment Receipt",
    bodyContent,
  });

  const text = [
    `${options.title} — receipt ${options.receiptNumber}`,
    "",
    `Hello ${options.recipientName ?? "Member"},`,
    "",
    options.description,
    "",
    `Amount: ${money(options.amountEtb)}`,
    ...(options.feeEtb !== undefined ? [`Platform fee: ${money(options.feeEtb)}`] : []),
    ...(options.netEtb !== undefined ? [`Net movement: ${money(options.netEtb)}`] : []),
    `Status: ${options.statusLabel}`,
    `Recorded: ${dateStr}`,
    ...(options.contractTitle ? [`Contract: ${options.contractTitle}`] : []),
    ...(options.milestoneTitle ? [`Milestone: ${options.milestoneTitle}`] : []),
    ...(options.providerReference ? [`Provider reference: ${options.providerReference}`] : []),
    "",
    "This receipt is in your wallet as well: open Wallet and use the Receipt button on this movement. It is a Yekis platform record, not a tax invoice.",
    `Open: ${options.receiptUrl}`,
  ].join("\n");

  return sendEmail({
    to: options.email,
    subject: `Receipt ${options.receiptNumber}: ${options.title} (${money(options.amountEtb)})`,
    html,
    text,
  });
}

/**
 * 5. Chat Reminder Email
 *
 * The ONLY email chat produces. Replaces the per-message letter the platform
 * used to send: one reminder, batched across conversations, for a member who
 * has left somebody unanswered past CHAT_EMAIL_REMINDER_AFTER_MINUTES. It is
 * written to be skimmable in a notification preview — the sender, the line,
 * and how long it has been waiting.
 */
export async function sendChatReminderEmail(options: ChatReminderEmailOptions) {
  const recipient = options.recipientName
    ? escapeHtml(options.recipientName)
    : "Member";
  const total = Math.max(options.total, options.conversations.length);
  const shown = options.conversations.slice(0, 3);
  const hiddenCount = Math.max(total - shown.length, 0);
  const headline =
    total === 1
      ? "You have a message waiting"
      : `${total} conversations are waiting for your reply`;

  const rows = shown
    .map((conversation, index) => {
      const title = conversation.subject
        ? escapeHtml(conversation.subject)
        : "New message";
      const initials = conversation.senderName
        .split(/\s+/)
        .filter(Boolean)
        .slice(0, 2)
        .map((word) => Array.from(word)[0]?.toUpperCase() ?? "")
        .join("");
      return `
        <tr>
          <td style="padding: ${index === 0 ? "0" : "10px"} 0 0;">
            <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background-color: ${EMAIL.surface}; border: 1px solid ${EMAIL.line}; border-radius: 10px;">
              <tr>
                <td width="44" style="padding: 14px 0 14px 16px; vertical-align: top;">
                  <table role="presentation" cellpadding="0" cellspacing="0" border="0">
                    <tr>
                      <td width="36" height="36" align="center" valign="middle" style="width: 36px; height: 36px; background-color: ${EMAIL.brandWash}; border-radius: 18px; color: ${EMAIL.brand}; font-size: 13px; font-weight: 800; letter-spacing: 0.02em;">${escapeHtml(initials)}</td>
                    </tr>
                  </table>
                </td>
                <td style="padding: 14px 16px 14px 12px; vertical-align: top;">
                  <div style="font-size: 15px; font-weight: 700; color: ${EMAIL.ink};">${escapeHtml(conversation.senderName)}</div>
                  <div style="font-size: 11px; font-weight: 700; letter-spacing: 0.04em; color: ${EMAIL.brand}; margin-top: 3px; text-transform: uppercase;">
                    ${title} &bull; waiting ${escapeHtml(conversation.waitingFor)}
                  </div>
                  <div style="font-size: 14px; line-height: 1.6; color: ${EMAIL.body}; margin-top: 7px;">
                    ${escapeHtml(conversation.preview)}
                  </div>
                </td>
              </tr>
            </table>
          </td>
        </tr>`;
    })
    .join("");

  const bodyContent = `
    <h1 class="email-title" style="margin: 0 0 10px; font-size: 24px; line-height: 1.3; font-weight: 700; color: ${EMAIL.ink}; letter-spacing: -0.02em;">${escapeHtml(headline)}</h1>
    <p class="email-text" style="margin: 0 0 14px; font-size: 15px; line-height: 1.6; color: ${EMAIL.body};">Hello ${recipient},</p>
    <p class="email-text" style="margin: 0 0 18px; font-size: 15px; line-height: 1.7; color: ${EMAIL.body};">
      These conversations have messages you have not replied to yet. A short answer now keeps the work moving.
    </p>

    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
      <tbody>
        ${rows}
      </tbody>
    </table>

    ${hiddenCount > 0 ? `<p class="email-muted" style="margin: 12px 0 0; font-size: 13px; line-height: 1.6; color: ${EMAIL.muted};">and ${hiddenCount} more ${hiddenCount === 1 ? "conversation" : "conversations"} waiting in Messages.</p>` : ""}

    ${emailButton("Open Messages", shown[0]?.url ?? `${env.FRONTEND_URL}/#/chat`)}

    <p class="email-muted" style="margin: 18px 0 0; font-size: 13px; line-height: 1.6; color: ${EMAIL.muted};">
      This is a single reminder — Yekis does not email you for every message you receive.
    </p>
  `;

  const html = wrapCorporateEmail({
    title: headline,
    preheader: shown[0]
      ? `${shown[0].senderName}: ${shown[0].preview}`.slice(0, 100)
      : headline,
    categoryBadge: "Waiting for your reply",
    bodyContent,
  });

  const text = [
    headline,
    "",
    `Hello ${options.recipientName ?? "Member"},`,
    "",
    ...shown.map(
      (conversation) =>
        `- ${conversation.senderName}${conversation.subject ? ` (${conversation.subject})` : ""}: ${conversation.preview} — waiting ${conversation.waitingFor}\n  ${conversation.url}`,
    ),
    ...(hiddenCount > 0
      ? ["", `and ${hiddenCount} more ${hiddenCount === 1 ? "conversation" : "conversations"} waiting in Messages.`]
      : []),
    "",
    "Open messages: " + (shown[0]?.url ?? `${env.FRONTEND_URL}/#/chat`),
    "",
    "This is a single reminder — Yekis does not email you for every message you receive.",
  ].join("\n");

  return sendEmail({
    to: options.email,
    subject:
      total === 1
        ? `Yekis: ${shown[0]?.senderName ?? "A member"} is waiting for your reply`
        : `Yekis: ${total} conversations are waiting for your reply`,
    html,
    text,
  });
}

/**
 * 7. Email Verification Code (onboarding OTP)
 */
export async function sendEmailVerificationCodeEmail(
  options: EmailVerificationCodeOptions,
) {
  const code = escapeHtml(options.code);
  const purposeLabel = options.purposeLabel
    ? escapeHtml(options.purposeLabel)
    : "Confirm your email address";

  const bodyContent = `
    <h1 class="email-title" style="margin: 0 0 10px; font-size: 24px; line-height: 1.3; font-weight: 700; color: ${EMAIL.ink}; letter-spacing: -0.02em;">${purposeLabel}</h1>
    <p class="email-text" style="margin: 0 0 6px; font-size: 15px; line-height: 1.7; color: ${EMAIL.body};">
      Enter this 6-digit code in Yekis to verify your email address and continue setting up your account.
    </p>

    <!-- Verification Code Card -->
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin: 24px 0 0;">
      <tr>
        <td align="center" style="background-color: ${EMAIL.surface}; border: 1px solid ${EMAIL.line}; border-radius: 12px; padding: 26px 18px;">
          <div style="font-size: 10px; font-weight: 700; letter-spacing: 0.12em; color: ${EMAIL.muted}; text-transform: uppercase; margin-bottom: 10px;">
            Your verification code
          </div>
          <div style="font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, 'Courier New', monospace; font-size: 38px; font-weight: 800; letter-spacing: 10px; color: ${EMAIL.ink}; line-height: 1.2; word-break: break-all;">
            ${code}
          </div>
          <div style="font-size: 12px; font-weight: 600; color: ${EMAIL.brand}; margin-top: 10px;">
            Expires in 10 minutes &bull; single-use code
          </div>
        </td>
      </tr>
    </table>

    ${emailCallout("<strong>Security notice.</strong> Yekis staff will never ask for this code by phone, chat, or email. Do not share it with anyone. If you did not request it, you can safely ignore this email.")}
  `;

  const html = wrapCorporateEmail({
    title: purposeLabel,
    preheader: `Your Yekis verification code is ${options.code}. Valid for 10 minutes.`,
    categoryBadge: "Security Verification",
    bodyContent,
  });

  return sendEmail({
    to: options.email,
    subject: `${options.purposeLabel ?? "Your Yekis verification code"}: ${options.code}`,
    html,
    text: `${options.purposeLabel ?? "Your Yekis verification code"}: ${options.code}\n\nEnter this code in Yekis to continue.\nThis code expires in 10 minutes and can be used once. We will never ask you to share it.`,
  });
}
