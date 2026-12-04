// === IMPORTS ===
import { env } from "../../config/env.js";
import type { BroadcastAudience } from "./broadcast.message.js";

// === TYPES ===
export type BroadcastPresetCategory = "PRODUCT" | "LEGAL" | "OPERATIONS" | "SECURITY";

export interface BroadcastPreset {
  key: string;
  label: string;
  description: string;
  category: BroadcastPresetCategory;
  /** Suggested internal name, so the library stays searchable after sending. */
  name: string;
  heading: string;
  body: string;
  emailSubject: string;
  linkLabel: string | null;
  /** Absolute URL returned to the console; null when the preset has no CTA. */
  linkUrl: string | null;
  audience: BroadcastAudience;
  /** Bracketed words the admin must replace before sending. */
  placeholders: string[];
}

interface PresetDefinition extends Omit<BroadcastPreset, "linkUrl"> {
  linkPath: string | null;
}

/**
 * The messages the team sends most often.
 *
 * These are starting points, not legal advice: the terms and privacy entries
 * tell the member what changed and where to read it, and leave the effective
 * date as an explicit placeholder so nobody can send "effective today" by
 * accident. Every preset stays inside Telegram's limit so it can be used on
 * either destination without a surprise validation error.
 */
const PRESETS: PresetDefinition[] = [
  {
    key: "release",
    label: "New version",
    description: "A product release with the changes members should know about.",
    category: "PRODUCT",
    name: "New version announcement",
    heading: "A new version of Yekis is live",
    body:
      "We have shipped a new version of Yekis with improvements to the way you hire, work and get paid.\n\nWhat is new:\n• [describe the most important change]\n• [describe the second change]\n• [describe the third change]\n\nOpen Yekis to try it. If something looks wrong, reply to this message and our team will take a look.",
    emailSubject: "A new version of Yekis is live",
    linkLabel: "Open Yekis",
    linkPath: "",
    audience: "ALL",
    placeholders: ["describe the most important change", "describe the second change", "describe the third change"],
  },
  {
    key: "terms",
    label: "Updated terms",
    description: "Tell members the Terms of Service changed and where to read them.",
    category: "LEGAL",
    name: "Terms of Service update",
    heading: "We have updated our Terms of Service",
    body:
      "Our Terms of Service have changed. The updated terms take effect on [effective date].\n\nWhat changed:\n• [summarise the change in one sentence]\n• [summarise the next change]\n\nPlease review the updated terms before the effective date. If you continue using Yekis after that date, the updated terms apply to your account. If you have a question, contact support@yekis.com.",
    emailSubject: "Yekis Terms of Service update — please review",
    linkLabel: "Review the terms",
    linkPath: "/#/terms",
    audience: "ALL",
    placeholders: ["effective date", "summarise the change in one sentence", "summarise the next change"],
  },
  {
    key: "privacy",
    label: "Privacy update",
    description: "Announce a Privacy Policy change and link to the full policy.",
    category: "LEGAL",
    name: "Privacy Policy update",
    heading: "Our Privacy Policy has changed",
    body:
      "We have updated our Privacy Policy. The new version takes effect on [effective date].\n\nWhat changed:\n• [describe the data or practice that changed]\n• [explain what it means for members]\n\nYou can read the full policy, including how to exercise your rights, at the link below. For privacy questions, contact privacy@yekis.com.",
    emailSubject: "Yekis Privacy Policy update",
    linkLabel: "Read the policy",
    linkPath: "/#/privacy",
    audience: "ALL",
    placeholders: ["effective date", "describe the data or practice that changed", "explain what it means for members"],
  },
  {
    key: "fees",
    label: "Fees or payouts",
    description: "Explain a fee, payout or payment-window change before it starts.",
    category: "LEGAL",
    name: "Fees and payouts update",
    heading: "An update to fees and payouts",
    body:
      "We are changing [what is changing] from [start date].\n\nWhat this means for you:\n• [new fee or payout timing]\n• [what stays the same]\n\nThe updated fee schedule is on the fees page. If you have a question about a specific contract, contact support@yekis.com before the change takes effect.",
    emailSubject: "Yekis fees and payouts update",
    linkLabel: "See the fee schedule",
    linkPath: "/#/fees",
    audience: "ALL",
    placeholders: ["what is changing", "start date", "new fee or payout timing", "what stays the same"],
  },
  {
    key: "feature",
    label: "New feature",
    description: "Introduce one feature and tell members how to use it.",
    category: "PRODUCT",
    name: "New feature announcement",
    heading: "A new feature is ready for you",
    body:
      "We have added [feature name] to Yekis.\n\nIt helps you [the member benefit] without leaving your workspace.\n\nHow to use it:\n1. Open Yekis.\n2. Go to [where the feature lives].\n3. [the one action that starts it].\n\nTry it and tell us what you think.",
    emailSubject: "A new Yekis feature is ready",
    linkLabel: "Open Yekis",
    linkPath: "",
    audience: "ALL",
    placeholders: ["feature name", "the member benefit", "where the feature lives", "the one action that starts it"],
  },
  {
    key: "maintenance",
    label: "Scheduled maintenance",
    description: "Warn members about a short maintenance window.",
    category: "OPERATIONS",
    name: "Scheduled maintenance notice",
    heading: "Scheduled maintenance on [date]",
    body:
      "Yekis will be unavailable for scheduled maintenance on [date] from [start time] to [end time] (East Africa Time).\n\nDuring this window you may not be able to sign in, send messages or release escrow. Your data and balances stay safe.\n\nWe will post an update when the work is finished. Thank you for your patience.",
    emailSubject: "Scheduled Yekis maintenance on [date]",
    linkLabel: null,
    linkPath: null,
    audience: "ALL",
    placeholders: ["date", "start time", "end time"],
  },
  {
    key: "security",
    label: "Security reminder",
    description: "A short reminder that never asks for a password or code.",
    category: "SECURITY",
    name: "Security reminder",
    heading: "Keep your Yekis account safe",
    body:
      "A quick reminder: Yekis will never ask for your password, your one-time code or your wallet PIN in a message.\n\nIf someone contacts you asking for them, stop and report the message to support@yekis.com. Review your active sessions in Settings and sign out of anything you do not recognise.",
    emailSubject: "A security reminder from Yekis",
    linkLabel: null,
    linkPath: null,
    audience: "ALL",
    placeholders: [],
  },
  {
    key: "welcome",
    label: "Welcome",
    description: "A first-week message for new members with the next useful step.",
    category: "PRODUCT",
    name: "Welcome message",
    heading: "Welcome to Yekis",
    body:
      "Welcome aboard. Yekis connects clients with vetted Ethiopian freelancers, with escrow protection on every contract.\n\nHere is the best next step:\n• Looking for work? Complete your profile and browse open jobs.\n• Hiring? Post a job and review proposals from freelancers.\n\nYour first contract is protected by escrow, so funds are only released when the agreed work is delivered.",
    emailSubject: "Welcome to Yekis",
    linkLabel: "Open Yekis",
    linkPath: "",
    audience: "ALL",
    placeholders: [],
  },
];

// === CATALOGUE ===
/** The presets as the composer receives them, with absolute links. */
export function listBroadcastPresets(): BroadcastPreset[] {
  const base = env.FRONTEND_URL.replace(/\/+$/, "");
  return PRESETS.map(({ linkPath, ...preset }) => ({
    ...preset,
    linkUrl: linkPath === null ? null : `${base}${linkPath}`,
  }));
}
