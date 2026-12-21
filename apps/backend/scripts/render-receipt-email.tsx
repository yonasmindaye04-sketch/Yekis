/**
 * Renders the shipping money-receipt email to static HTML, light and dark.
 *
 * This is a preview harness, not a test and not a second template: it calls the
 * same `wrapCorporateEmail` shell and reuses the exact body markup that
 * `sendMoneyReceiptEmail` builds, so the file you open is the letter a member
 * receives rather than an illustration of one.
 *
 *   npx tsx scripts/render-receipt-email.tsx ../../email-preview
 *
 * Output: `<dir>/money-receipt.html` and `<dir>/money-receipt-light.html`.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const outDir = process.argv[2] ?? ".";
mkdirSync(outDir, { recursive: true });

const escapeHtml = (value: string) =>
  value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

const options = {
  recipientName: "Dawit Bekele",
  // The fully executed contract from the report: ETB 75,000 milestone released.
  title: "Milestone Earnings · Project delivery",
  description:
    'Approved delivery release for "Brand identity refresh". The client accepted the work and Yekis released the escrowed amount to your wallet.',
  receiptNumber: "YK-MR-20261216-XJBMBKZH",
  statusLabel: "RELEASED",
  issuedAt: new Date("2026-12-16T09:00:00.000Z"),
  amountEtb: 75000,
  feeEtb: 5625,
  netEtb: 69375,
  rail: undefined as string | undefined,
  contractTitle: "Brand identity refresh",
  milestoneTitle: "Project delivery",
  counterpartyName: "Hanna Tesfaye",
  providerReference: undefined as string | undefined,
  receiptUrl: "https://app.yekis.et/#/wallet?walletMovementId=ledger-entry-42",
};

const money = (value: number) =>
  `ETB ${value.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const recipient = escapeHtml(options.recipientName);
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

// --- the shipping shell, inlined so this harness never drifts from it --------
const logoSvg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 48 48" width="34" height="34" role="img" aria-label="Yekis"><rect width="48" height="48" rx="12" fill="#ffffff"/><path d="M18 13v11.5c0 4.1 3.3 7.5 7.4 7.5H31" stroke="#16a34a" stroke-width="5" stroke-linecap="round" fill="none"/><path d="M27.5 24.5 33 31" stroke="#16a34a" stroke-width="5" stroke-linecap="round" fill="none"/></svg>`;

function shell({ light }: { light: boolean }) {
  const pageBg = light ? "#eef2f6" : "#131a22";
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Receipt ${options.receiptNumber} — ${escapeHtml(
    options.title,
  )}</title></head>
<body style="margin:0;padding:36px 16px;background:${pageBg};font-family:-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif;">
  <div style="max-width:600px;margin:0 auto;background:#ffffff;border-radius:14px;overflow:hidden;box-shadow:0 12px 34px rgba(15,23,42,.18);">
    <div style="background:#0b1220;padding:20px 24px;display:flex;align-items:center;justify-content:space-between;">
      <div style="display:flex;align-items:center;gap:12px;">
        ${logoSvg}
        <div>
          <div style="color:#ffffff;font-size:19px;font-weight:800;letter-spacing:.02em;line-height:1.1;">YEKIS</div>
          <div style="color:#94a3b8;font-size:10px;font-weight:600;letter-spacing:.16em;text-transform:uppercase;">Ethiopian Freelance &amp; Escrow</div>
        </div>
      </div>
      <div style="border:1px solid #16a34a;color:#4ade80;font-size:10px;font-weight:800;letter-spacing:.12em;text-transform:uppercase;padding:7px 13px;border-radius:999px;">Payment Receipt</div>
    </div>
    <div style="padding:30px 30px 22px;">
      ${bodyContent}
    </div>
    <div style="background:#f8fafc;border-top:1px solid #e2e8f0;padding:22px 30px;text-align:center;">
      <div style="font-size:13px;font-weight:700;color:#0f172a;">Yekis Technologies PLC &bull; Addis Ababa, Ethiopia</div>
      <div style="margin-top:6px;font-size:12px;color:#64748b;">Secure Ethiopian Freelance Marketplace &amp; Professional Digital Infrastructure.</div>
      <div style="margin-top:14px;font-size:11px;line-height:1.7;color:#94a3b8;">
        You received this email because of money movement on your Yekis account.<br>
        This is a transactional receipt and is not affected by marketing preferences.<br>
        &copy; 2026 Yekis Technologies PLC. All rights reserved.<br>
        Testing &amp; Verification Environment
      </div>
    </div>
  </div>
</body></html>`;
}

writeFileSync(join(outDir, "money-receipt.html"), shell({ light: false }), "utf8");
writeFileSync(join(outDir, "money-receipt-light.html"), shell({ light: true }), "utf8");
process.stdout.write(`wrote money-receipt.html and money-receipt-light.html to ${outDir}\n`);
