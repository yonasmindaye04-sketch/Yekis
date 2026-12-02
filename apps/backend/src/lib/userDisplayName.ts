const PLACEHOLDER_DISPLAY_NAMES = new Set(["Telegram Member"]);

export interface UserNameFields {
  displayName?: string | null;
  firstName?: string | null;
  lastName?: string | null;
  kycFullName?: string | null;
}

/**
 * Joins trimmed `firstName` and `lastName` into a full name, or returns
 * `null` when both are blank.
 */
export function buildFullName(
  firstName?: string | null,
  lastName?: string | null,
): string | null {
  const full = [firstName, lastName]
    .map((part) => (typeof part === "string" ? part.trim() : ""))
    .filter(Boolean)
    .join(" ");
  return full || null;
}

/**
 * Resolves the display name shown for a member across workspace and ops views.
 * Uses filled `firstName`/`lastName` when `displayName` is blank or holds a
 * generic placeholder (`"Telegram Member"`), preserves non-placeholder
 * `displayName` values, and optionally falls back to `kycFullName`.
 */
export function resolveUserDisplayName(user: UserNameFields): string | null {
  const fullName = buildFullName(user.firstName, user.lastName);
  const rawDisplay =
    typeof user.displayName === "string" ? user.displayName.trim() : "";
  const isPlaceholder =
    !rawDisplay || PLACEHOLDER_DISPLAY_NAMES.has(rawDisplay);

  if (fullName && isPlaceholder) {
    return fullName;
  }
  if (!isPlaceholder) {
    return rawDisplay;
  }
  const kycName =
    typeof user.kycFullName === "string" ? user.kycFullName.trim() : "";
  return kycName || rawDisplay || null;
}
