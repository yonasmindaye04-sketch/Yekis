// === CHAT ATTACHMENT KEY VALIDATION ===
//
// Pure, dependency-free helpers shared by the storage layer and the chat
// service. Kept out of objectStore.ts so a test can import them without
// constructing an S3 client or loading the full env schema.
//
// WHY THIS EXISTS
// ---------------
// Chat attachments used to be served by decoding the request path twice and
// passing the result to `path.resolve(cwd, "uploads", ...key.split("/"))`.
// `chat-attachments/%252e%252e/%252e%252e/%252e%252e/.env` decoded once by
// Express and once by the route, became `../../../.env`, and the fallback read
// the server's environment file for any signed-in account.
//
// The defence is to accept only the exact shape `uploadChatAttachment`
// produces: `chat-attachments/<two hex>/<uuid>-<sanitised name>`. Anything
// else — path separators inside the name, `..`, a scheme, NUL — is rejected
// before it can reach a filesystem or object-store call.

/** Canonical shape of a chat-attachment storage key. */
const CHAT_ATTACHMENT_KEY_RE =
  /^chat-attachments\/[0-9a-f]{2}\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}-[A-Za-z0-9._-]+$/;

/** Prefix under which a chat attachment URL is served. */
export const CHAT_ATTACHMENT_URL_PREFIX = "/api/v1/chat/attachments/";

export function isChatAttachmentKey(key: string): boolean {
  return CHAT_ATTACHMENT_KEY_RE.test(key);
}

/**
 * Validates and canonicalises a client-supplied attachment reference.
 *
 * The upload endpoint returns `<prefix><encodeURIComponent(key)>` and the
 * composer sends that string back. We decode exactly once, require the result
 * to be a real chat-attachment key, and rebuild the canonical URL. A caller
 * can no longer store `../../.env` (or an encoded variant) as an attachment
 * URL and have the serving route resolve it to a file outside the attachment
 * directory.
 *
 * @returns the canonical URL, or null when the reference is not a chat key.
 */
export function canonicalChatAttachmentUrl(url: string): string | null {
  if (!url.startsWith(CHAT_ATTACHMENT_URL_PREFIX)) return null;
  let key: string;
  try {
    key = decodeURIComponent(url.slice(CHAT_ATTACHMENT_URL_PREFIX.length));
  } catch {
    return null;
  }
  if (!isChatAttachmentKey(key)) return null;
  return `${CHAT_ATTACHMENT_URL_PREFIX}${encodeURIComponent(key)}`;
}

/** Builds the canonical URL for a key that has already been validated. */
export function chatAttachmentUrl(key: string): string {
  return `${CHAT_ATTACHMENT_URL_PREFIX}${encodeURIComponent(key)}`;
}

/**
 * Resolves a stored attachment reference back to its object-store key.
 *
 * Chat rows store the public serving URL, not the raw storage key. Erasure
 * must decode that URL before it can delete the object; passing the URL to the
 * S3 client as a key creates a second, orphaned object under the wrong name.
 * A raw key is accepted too because older rows predate the serving URL.
 */
export function chatAttachmentStorageKey(reference: string): string | null {
  if (isChatAttachmentKey(reference)) return reference;
  if (!reference.startsWith(CHAT_ATTACHMENT_URL_PREFIX)) return null;

  try {
    const key = decodeURIComponent(
      reference.slice(CHAT_ATTACHMENT_URL_PREFIX.length),
    );
    return isChatAttachmentKey(key) ? key : null;
  } catch {
    return null;
  }
}
