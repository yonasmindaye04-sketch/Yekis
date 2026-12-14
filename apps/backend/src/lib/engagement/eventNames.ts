// === THE EVENT VOCABULARY =================================================
//
// The names, and what each one means. No database, no Redis, no config: this
// module is data, and everything that reasons about the event log - the
// writer, the call-site guard, the tests - reads it from here.
//
// THE ROLE AXIS
//
// An event either belongs to one side of the marketplace or to neither.
// A role-specific event MUST name the side it happened under. Stored as
// "BOTH" it counts for both journeys, which is how a client's hire ends up
// in the freelancer funnel.
//
// THE ACTIVITY AXIS
//
// Whether the event was caused by the member's own action. The two axes
// are independent: a contract the member EXECUTED is role-specific and
// is activity; a contract the other side CREATED is role-specific and is
// not.
// ==========================================================================

/** The side an event happened under. "BOTH" is an account-level role. */
export type EventRole = "CLIENT" | "FREELANCER";

/** Events that belong to exactly ONE side of the marketplace. */
export const ROLE_SPECIFIC_EVENT_NAMES = [
  "job.posted",
  "proposal.submitted",
  "proposal.received",
  "proposal.accepted",
  "contract.created",
  "contract.executed",
  "milestone.funded",
  "milestone.submitted",
  "milestone.accepted",
  "dispute.raised",
  "dispute.resolved",
  "gig.created",
  "gig.ordered",
  "gig.delivered",
  "gig.accepted",
  "review.submitted",
  "wallet.topup",
  "wallet.withdrawal",
] as const;

export type RoleSpecificEventName = (typeof ROLE_SPECIFIC_EVENT_NAMES)[number];

/**
 * Which side may own each role-specific event.
 *
 * A call site that names the wrong side (or no side at all) is a bug, and the
 * event is refused rather than stored against the wrong journey.
 */
export const ROLE_SPECIFIC_EVENT_ROLES: Readonly<
  Record<RoleSpecificEventName, readonly EventRole[]>
> = {
  "job.posted": ["CLIENT"],
  "proposal.submitted": ["FREELANCER"],
  "proposal.received": ["CLIENT"],
  "proposal.accepted": ["CLIENT"],
  "contract.created": ["CLIENT", "FREELANCER"],
  "contract.executed": ["CLIENT", "FREELANCER"],
  "milestone.funded": ["CLIENT"],
  "milestone.submitted": ["FREELANCER"],
  "milestone.accepted": ["CLIENT"],
  "dispute.raised": ["CLIENT", "FREELANCER"],
  "dispute.resolved": ["CLIENT", "FREELANCER"],
  "gig.created": ["FREELANCER"],
  "gig.ordered": ["CLIENT"],
  "gig.delivered": ["FREELANCER"],
  "gig.accepted": ["CLIENT", "FREELANCER"],
  "review.submitted": ["CLIENT", "FREELANCER"],
  "wallet.topup": ["CLIENT"],
  "wallet.withdrawal": ["FREELANCER"],
};

/**
 * Events that are about the ACCOUNT, not about one side: signing in,
 * verifying a contact, editing a profile, submitting KYC. They are stored
 * with the account's own role, which may be "BOTH", and they count for both
 * journeys of a dual-role account because both journeys belong to the same
 * person.
 */
export const SHARED_EVENT_NAMES = [
  "account.registered",
  "auth.login",
  "session.active",
  "email.verified",
  "phone.verified",
  "profile.updated",
  "kyc.started",
  "kyc.submitted",
  "kyc.verified",
] as const;

export type SharedEventName = (typeof SHARED_EVENT_NAMES)[number];

export const ENGAGEMENT_EVENT_NAMES = [
  ...ROLE_SPECIFIC_EVENT_NAMES,
  ...SHARED_EVENT_NAMES,
] as const;

export type EngagementEventName = (typeof ENGAGEMENT_EVENT_NAMES)[number];

const EVENT_NAME_SET: ReadonlySet<string> = new Set(ENGAGEMENT_EVENT_NAMES);

export function isEngagementEventName(
  value: string,
): value is EngagementEventName {
  return EVENT_NAME_SET.has(value);
}

// === THE ACTIVITY AXIS ====================================================
//
// Being on the platform and doing something are different questions, and
// only the second one is activity.
//
// An event that happened TO a member - a proposal they received, a contract
// the other side signed, a gig the other side accepted, a dispute staff
// resolved - is recorded (the journey logic needs it) but it is NOT activity.
// Counting it would let a member who has not touched the platform for a
// month look busy because other people were busy around them.
//
// `account.registered` is absent on purpose: registration is the START of
// the journey, not activity within it. Counting it would make every cohort
// look fully retained in its first month.
//
// One vocabulary decides it, and three surfaces read it: the
// `User.lastActiveAt` mirror, the retention cohorts and the lifecycle stage.

/**
 * Events caused by the MEMBER'S OWN action.
 */
export const ACTIVITY_EVENT_NAMES: readonly EngagementEventName[] = [
  "auth.login",
  "session.active",
  "email.verified",
  "phone.verified",
  "profile.updated",
  "kyc.started",
  "kyc.submitted",
  "kyc.verified",
  "job.posted",
  "proposal.submitted",
  "proposal.accepted",
  "contract.executed",
  "milestone.funded",
  "milestone.submitted",
  "milestone.accepted",
  "dispute.raised",
  "gig.created",
  "gig.ordered",
  "gig.delivered",
  "review.submitted",
  "wallet.topup",
  "wallet.withdrawal",
];

export const ACTIVITY_EVENTS: ReadonlySet<string> = new Set(ACTIVITY_EVENT_NAMES);

/** Whether the event was caused by the member's own action. */
export function isActivityEvent(eventName: string): boolean {
  return ACTIVITY_EVENTS.has(eventName);
}
