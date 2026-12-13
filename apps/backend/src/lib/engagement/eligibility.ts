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
// This module is dependency-free apart from Prisma *types*, so the pure
// predicate can be unit tested without a database.
// ==========================================================================

import type { Prisma, UserRole } from "@prisma/client";
import {
  NEVER_TARGET_SUFFIXES,
  PROTECTED_EMAILS,
  SEEDED_DEMO_EMAILS,
} from "../demoAccounts.js";

/** The two sides of the marketplace that have independent lifecycles. */
export type LifecycleRole = "CLIENT" | "FREELANCER";

export interface MembershipFacts {
  email: string;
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

  const email = facts.email.trim().toLowerCase();
  if (PROTECTED_EMAILS.includes(email)) return false;
  if (SEEDED_DEMO_EMAILS.includes(email)) return false;
  if (email.endsWith("@example.com")) return false;
  if (NEVER_TARGET_SUFFIXES.some((suffix) => email.endsWith(suffix))) {
    return false;
  }
  return true;
}

/**
 * The same rules as a Prisma filter, for aggregate queries that must not load
 * every user into memory first.
 */
export function eligibleMemberWhere(): Prisma.UserWhereInput {
  return {
    staffRole: null,
    isGuestContact: false,
    isSuspended: false,
    AND: [
      { email: { notIn: [...SEEDED_DEMO_EMAILS, ...PROTECTED_EMAILS] } },
      { NOT: { email: { endsWith: "@example.com", mode: "insensitive" } } },
      ...NEVER_TARGET_SUFFIXES.map((suffix) => ({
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
