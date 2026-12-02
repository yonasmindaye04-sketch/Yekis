const PLACEHOLDER_DISPLAY_NAMES = new Set(["Telegram Member"]);

export interface MemberNameFields {
  displayName?: string | null;
  firstName?: string | null;
  lastName?: string | null;
}

/**
 * Resolves a member's filled name from `displayName`, `firstName`, and `lastName`,
 * treating blank strings and `"Telegram Member"` as unset when a real name exists.
 */
export function resolveMemberDisplayName(
  member?: MemberNameFields | null,
): string {
  if (!member) return "";
  const fullName = [member.firstName, member.lastName]
    .map((part) => (typeof part === "string" ? part.trim() : ""))
    .filter(Boolean)
    .join(" ");
  const rawDisplay =
    typeof member.displayName === "string" ? member.displayName.trim() : "";
  const isPlaceholder =
    !rawDisplay || PLACEHOLDER_DISPLAY_NAMES.has(rawDisplay);

  if (fullName && isPlaceholder) {
    return fullName;
  }
  if (!isPlaceholder) {
    return rawDisplay;
  }
  return fullName || rawDisplay;
}
