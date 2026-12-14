// === MEMBER ELIGIBILITY ===================================================
//
// One question, asked in several places: is this account a real member whose
// behaviour may drive lifecycle messages, retention copies and proof numbers?
//
// The answer is deliberately conservative. A false positive puts a demo
// account in a public statistic or mails a former test fixture; a false
// negative only means one real person is skipped, and the mechanism-based
// fallback still shows the message.
//
// TWO RULES, ONE ANSWER
//
// The pure predicate (`isEligibleMember`) and the Prisma filter
// (`eligibleMemberWhere`) must agree EXACTLY. They are two answers to one
// question, and a member who is eligible in one and not in the other is a
// person the platform either counts twice or drops twice - depending on
// which surface asked. The parity test in
// `tests/eligibility-parity.test.ts` runs both over every shape of account.
//
// The two rules that used to disagree:
//
//   * CASE. The predicate lowercases the address; the SQL `notIn` did not.
//     A stored "Seller@Yekis.et" was excluded by the predicate and INCLUDED
//     by the filter, so the seeded demo world could appear in a public
//     figure.
//   * NULL. `NOT (email LIKE ...)` is NULL for a NULL address, so a member
//     without an address was dropped by the filter. The predicate now
//     treats a missing address as "a member who cannot be mailed", which is
//     what it is.
//
// This module is dependency-free apart from Prisma *types*, so the pure
// predicate can be unit tested without a database.
// ==========================================================================

import type { Prisma, UserRole } from "@prisma/client";
import {
  NON_MEMBER_EMAIL_SUFFIXES,
  PROTECTED_EMAILS,
  SEEDED_DEMO_EMAILS,
} from "../demoAccounts.js";

/** The two sides of the marketplace that have independent lifecycles. */
export type LifecycleRole = "CLIENT" | "FREELANCER";

export interface MembershipFacts {
  /**
   * The account's address, or null when it has none.
   *
   * A Telegram sign-up stores a placeholder (`telegram+<id>@yekis.local`),
   * not null - but the type says null is possible so that a future nullable
   * column cannot make this predicate throw and silently drop every event
   * for that account.
   */
  email: string | null;
  staffRole: string | null;
  isGuestContact: boolean;
  isSuspended: boolean;
}

/**
 * True when the account is a real member.
 *
 * Staff are excluded even when they are also customers: their activity is
 * platform operation, and a proof statistic that counts a colleague's test
 * purchase is exactly the fabrication the policy forbids.
 */
export function isEligibleMember(facts: MembershipFacts): boolean {
  if (facts.staffRole !== null) return false;
  if (facts.isGuestContact) return false;
  if (facts.isSuspended) return false;

  const email = facts.email?.trim().toLowerCase() ?? "";

  // No address at all. The person is still a member: they signed up, they
  // trade, their escrow is real. What they are not is reachable by email -
  // and that is a channel question, answered by the messaging rules, not a
  // question about whether they count.
  if (email === "") return true;

  if (PROTECTED_EMAILS.includes(email)) return false;
  if (SEEDED_DEMO_EMAILS.includes(email)) return false;
  if (email.endsWith("@example.com")) return false;
  if (NON_MEMBER_EMAIL_SUFFIXES.some((suffix) => email.endsWith(suffix))) {
    return false;
  }
  // NOTE: `@yekis.local` (the Telegram placeholder) is deliberately NOT
  // excluded. Those are real members; only their mailbox is missing.
  return true;
}

/**
 * The same rules as a Prisma filter, for aggregate queries that must not load
 * every user into memory first.
 *
 * NULL ADDRESSES
 *
 * `NOT (email ILIKE '%...')` is NULL for a NULL address, so a filter of this
 * shape drops every row whose address is NULL. That cannot happen here:
 * `User.email` is a NOT NULL column (the parity test asserts the constraint
 * against `information_schema`), and Prisma's own types reject `email: null`
 * for it. The predicate is still null-safe, so the day the column is made
 * nullable the in-code answer is already the right one - and the filter has
 * to grow an explicit "email IS NULL" branch in the same change.
 */
export function eligibleMemberWhere(): Prisma.UserWhereInput {
  const excludedAddresses = [...SEEDED_DEMO_EMAILS, ...PROTECTED_EMAILS];

  return {
    staffRole: null,
    isGuestContact: false,
    isSuspended: false,
    AND: [
      // Case-insensitive, one rule per address: the predicate lowercases the
      // stored value, so "Seller@Yekis.et" has to be excluded here as well.
      ...excludedAddresses.map((address) => ({
        NOT: { email: { equals: address, mode: "insensitive" as const } },
      })),
      { NOT: { email: { endsWith: "@example.com", mode: "insensitive" as const } } },
      ...NON_MEMBER_EMAIL_SUFFIXES.map((suffix) => ({
        NOT: { email: { endsWith: suffix, mode: "insensitive" as const } },
      })),
    ],
  };
}

/**
 * Which lifecycle rows a user has.
 *
 * A `BOTH` account is two journeys: a client who hires and a freelancer who
 * bids. Deriving one stage from both would let the busier side hide the other
 * side's silence, so each gets its own row and its own message budget.
 */
export function lifecycleRolesFor(role: UserRole): LifecycleRole[] {
  if (role === "BOTH") return ["CLIENT", "FREELANCER"];
  return [role];
}
