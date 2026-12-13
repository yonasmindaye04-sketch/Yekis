// === DEMO / TEST ACCOUNT VOCABULARY =======================================
//
// This module is deliberately dependency-free (no Prisma, no env) so that pure
// code — engagement tracking, proof statistics, lifecycle eligibility — can
// decide "is this a real member?" without pulling the database client into a
// unit test.
//
// `bootstrap/demoCleanup.ts` is the authority on actually deleting these rows;
// it re-exports these names so there is one list, not two.
//
// The three families of non-member account are:
//
//   1. The seeded demo world (`prisma/seed.ts`), all at @yekis.et.
//   2. Automated verification accounts under the RFC 2606 reserved
//      `example.com` domain.
//   3. Non-routable synthetic addresses used by the guest support widget and
//      the PDPP erasure tombstone.
// ==========================================================================

/** Accounts `prisma/seed.ts` creates, excluding the administrator. */
export const SEEDED_DEMO_EMAILS: readonly string[] = [
  "compliance@yekis.et",
  "support@yekis.et",
  "seller@yekis.et",
  "client@yekis.et",
  "freelancer@yekis.et",
  "newbie@yekis.et",
];

/** RFC 2606 reserves `example.com` for documentation and testing. */
export const AUTOMATED_TEST_EMAIL_PATTERN = "%@example.com";

/** Never deleted and never counted as a member. */
export const PROTECTED_EMAILS: readonly string[] = ["admin@yekis.et"];

/** Real-member domains that must never match the demo/test selector. */
export const NEVER_TARGET_SUFFIXES: readonly string[] = [
  "@guest.invalid",
  "@erased.invalid",
  "@yekis.local",
];

/**
 * True when an address belongs to a person whose activity must not drive
 * lifecycle messages or public proof statistics.
 *
 * Staff is handled separately by the caller because it is a column, not an
 * address. This function only answers the address question.
 */
export function isNonMemberEmail(email: string): boolean {
  const normalised = email.trim().toLowerCase();
  if (PROTECTED_EMAILS.includes(normalised)) return true;
  if (SEEDED_DEMO_EMAILS.includes(normalised)) return true;
  if (normalised.endsWith("@example.com")) return true;
  if (NEVER_TARGET_SUFFIXES.some((suffix) => normalised.endsWith(suffix))) {
    return true;
  }
  return false;
}
