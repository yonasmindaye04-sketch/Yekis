/**
 * Renders the real `FiscalDocumentSheet` to static HTML so the receipt can be
 * screenshotted without a database or a signed-in session.
 *
 * This is a preview harness, not a test: it imports the shipped component and
 * passes it the same props `BrowserWallet.openFiscalDocForMovement` builds, so
 * what it prints is the document a member sees rather than a mock-up of one.
 *
 *   npx tsx --tsconfig tsconfig.app.json scripts/render-receipt-preview.tsx
 *
 * The `--tsconfig tsconfig.app.json` matters: without it `tsx` uses the classic
 * JSX runtime and every component in the tree throws "React is not defined".
 */
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { FiscalDocumentSheet } from "../src/components/FiscalDocumentModal";

// The movement the screenshot in the request showed: a fully executed contract,
// milestone "Project delivery", ETB 75,000, released to the freelancer.
const html = renderToStaticMarkup(
  <FiscalDocumentSheet
    mode="embedded"
    data={{
      documentMode: "WALLET_STATEMENT",
      movementId: "ledger-entry-42",
      receiptNumber: "YK-MR-20261216-XJBMBKZH",
      principalEtb: 75000,
      movementTitle: "Milestone Earnings · Project delivery",
      movementDescription: 'Approved delivery release for "Brand identity refresh"',
      movementCategory: "MILESTONE RELEASE",
      movementDirection: "IN",
      amountEtb: 75000,
      feeEtb: 5625,
      netAmountEtb: 69375,
      currency: "ETB",
      // `FiscalRail` is the set of rails money actually travels on. A release
      // between two Yekis wallets never touches one, so it is left undefined
      // and the sheet says "Not recorded" — which is the truth.
      issuedAtIso: "2026-12-16T09:00:00.000Z",
      statusLabel: "RELEASED",
    }}
  />,
);

process.stdout.write(html);
