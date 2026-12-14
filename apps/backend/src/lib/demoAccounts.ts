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

/**
 * Domains whose accounts are NOT members.
 *
 * Two families live here and they are not the same thing:
 *
 *   * `@guest.invalid` - the signed-out support widget's synthetic identity.
 *     It is not routable and it never signs in.
 *   * `@erased.invalid` - the PDPP erasure tombstone. The person asked to be
 *     forgotten; the row survives for the AML join keys only.
 */
export const NON_MEMBER_EMAIL_SUFFIXES: readonly string[] = [
  "@guest.invalid",
  "@erased.invalid",
];

/**
 * Domains that hold REAL members whose address is a placeholder.
 *
 * A Telegram sign-up has no mailbox, so the platform stores
 * `telegram+<id>@yekis.local`. The account behind it is a member: it bids,
 * it holds escrow, it is paid out. The placeholder only means "not reachable
 * by email", which the lifecycle channel rules decide, one channel at a time.
 *
 * Treating this domain as "not a member" would silently drop those people
 * from the event log, the retention cohorts and the proof figures - the
 * exact undercounting the engagement work is supposed to remove.
 */
export const PLACEHOLDER_MEMBER_EMAIL_SUFFIXES: readonly string[] = [
  "@yekis.local",
];

/**
 * Real-member domains that must never match the demo/test selector.
 *
 * This is the CLEANUP rule: none of these addresses may ever be deleted by
 * the demo sweeper, whatever else they are.
 */
export const NEVER_TARGET_SUFFIXES: readonly string[] = [
  ...NON_MEMBER_EMAIL_SUFFIXES,
  ...PLACEHOLDER_MEMBER_EMAIL_SUFFIXES,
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
  if (NON_MEMBER_EMAIL_SUFFIXES.some((suffix) => normalised.endsWith(suffix))) {
    return true;
  }
  return false;
}
