/**
 * Profile-completeness nudge rules.
 *
 * The completeness score is computed by the API. The threshold at which the
 * workspace stops reminding a member to finish their profile is a UI policy,
 * so it lives here as one named constant instead of being repeated as a magic
 * number in the banner and in the effect that clears the dismissal.
 *
 * The banner must never turn "not known yet" into a percentage. A member with
 * an unknown score sees the instruction without a number; a member whose
 * score is known sees exactly the number the API returned, clamped to 0-100.
 */
export const PROFILE_NUDGE_THRESHOLD = 85;

export function normalizeProfileCompleteness(
  value: number | null | undefined,
): number | null {
  if (value === null || value === undefined) return null;
  if (!Number.isFinite(value)) return null;
  return Math.min(100, Math.max(0, Math.round(value)));
}

export function isProfileNudgeComplete(
  avatarUrl: string | null | undefined,
  profileCompleteness: number | null | undefined,
): boolean {
  const score = normalizeProfileCompleteness(profileCompleteness);
  return Boolean(avatarUrl) && score !== null && score >= PROFILE_NUDGE_THRESHOLD;
}
