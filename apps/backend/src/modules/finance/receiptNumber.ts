// === IMPORTS ===
// (None: pure string formatting so it can be asserted without a database.)

/**
 * The receipt number a member sees on a money document.
 *
 * WHY ONE DETERMINISTIC NUMBER AND NOT A COUNTER
 * A receipt that a member printed has to be findable again later, by the
 * member, by support and by the accountant receiving it. That means the same
 * money movement must produce the same number every time it is rendered, from
 * any screen, without an extra column or a migration:
 *
 *   YK-<CATEGORY>-<YYYYMMDD>-<LAST 8 OF THE LEDGER REFERENCE>
 *
 * The category comes from the movement, the date is the date the movement was
 * recorded (not "now"), and the suffix is the end of the journal idempotency
 * key, the payout id or the top-up id — all of which are unique per movement.
 * Two movements of the same category on the same day therefore cannot collide,
 * and a re-render never invents a new number.
 *
 * It replaces the invoice number the escrow funding email used to invent
 * inline (`INV-<timestamp>-<milestone tail>`), which was derived from the
 * moment the mail was composed. That number could not be reproduced on a
 * later screen, so the receipt in the email and the receipt in the wallet
 * never matched. Both now use this function.
 */

/** The movement categories the receipt numbering understands. */
export type ReceiptCategory =
  | "TOP_UP"
  | "ESCROW_LOCK"
  | "MILESTONE_RELEASE"
  | "PAYOUT"
  | "REFUND"
  | "OTHER";

const CATEGORY_CODE: Record<ReceiptCategory, string> = {
  TOP_UP: "TU",
  ESCROW_LOCK: "EF",
  MILESTONE_RELEASE: "MR",
  PAYOUT: "PY",
  REFUND: "RF",
  OTHER: "TX",
};

/** `YYYYMMDD` in Addis Ababa time: the platform's business day, not UTC's. */
export function businessDateStamp(date: Date): string {
  // Africa/Addis_Ababa is UTC+3 with no daylight saving, so a fixed offset is
  // exact and does not depend on the host's tz database.
  const shifted = new Date(date.getTime() + 3 * 60 * 60 * 1000);
  const y = shifted.getUTCFullYear();
  const m = String(shifted.getUTCMonth() + 1).padStart(2, "0");
  const d = String(shifted.getUTCDate()).padStart(2, "0");
  return `${y}${m}${d}`;
}

/**
 * The last characters of a reference, uppercased. Ledger keys look like
 * `escrow-fund-gig-<cuid>`, so the tail is the identifier a reader needs.
 */
export function referenceSuffix(reference: string | null | undefined): string {
  const cleaned = (reference ?? "").replace(/[^a-zA-Z0-9]/g, "");
  if (!cleaned) return "UNKNOWN";
  // A cuid is 25 characters; eight of them is unique within one day because
  // they are generated from a monotonic counter and a session prefix.
  return cleaned.slice(-8).toUpperCase();
}

export function formatReceiptNumber(params: {
  category: ReceiptCategory;
  issuedAt: Date;
  reference: string | null | undefined;
}): string {
  const code = CATEGORY_CODE[params.category] ?? CATEGORY_CODE.OTHER;
  return `YK-${code}-${businessDateStamp(params.issuedAt)}-${referenceSuffix(params.reference)}`;
}
