/**
 * Attachment file names — the single place that decides what a stored
 * attachment is called.
 *
 * The object store keeps every attachment under an opaque key. The ORIGINAL
 * name is kept as the LAST path segment of that key so the UI can show
 * "cv.pdf" instead of a uuid, and so a proposal's attachment list survives a
 * page reload without a second metadata table.
 *
 * Two rules make that safe:
 *
 *  1. The name is sanitised to a single path segment before it is written —
 *     no separators, no traversal, no control characters.
 *  2. The name is NEVER used for authorisation. Access to an attachment is
 *     always decided from the database row that points at the key.
 */

/** Longest stored name. Anything longer is truncated, extension kept. */
const MAX_NAME_LENGTH = 120;

/**
 * Strips directories and unsafe characters from a client-supplied file name.
 *
 * Returns "attachment" when nothing usable is left, so a key always has a
 * non-empty final segment.
 */
export function sanitiseAttachmentFileName(raw: string | undefined | null): string {
  // Take the last path segment only: "C:\Users\me\cv.pdf" -> "cv.pdf".
  const base = (raw ?? "").split(/[\\/]/).pop() ?? "";
  const cleaned = base
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f\u007f]/g, "")
    .replace(/[^A-Za-z0-9._-]+/g, "_")
    // A leading dot would create a hidden file / traversal-looking segment.
    .replace(/^[.]+/, "")
    .slice(0, MAX_NAME_LENGTH);
  return cleaned || "attachment";
}

/**
 * The display name of an already-stored attachment, recovered from its key.
 * Legacy keys (written before the name became part of the key) have no name
 * segment — those fall back to a generic label rather than a uuid.
 */
export function attachmentNameFromKey(key: string): string {
  const segment = key.split("/").pop() ?? "";
  let decoded = segment;
  try {
    decoded = decodeURIComponent(segment);
  } catch {
    // A malformed escape sequence is not a reason to fail the read.
    decoded = segment;
  }
  // Keys written before the name became part of the key end in an opaque
  // id. Those get the generic label rather than a uuid in the UI.
  if (!attachmentExtension(decoded)) return "attachment";
  return sanitiseAttachmentFileName(decoded);
}

/**
 * Content types a proposal attachment may have, keyed by file extension.
 * The server checks this list on upload so an executable or an HTML file can
 * never enter the bucket and be served back with its own content type.
 */
export const ALLOWED_ATTACHMENT_TYPES: Record<
  string,
  { contentType: string; label: string }
> = {
  pdf: { contentType: "application/pdf", label: "PDF" },
  doc: { contentType: "application/msword", label: "Word" },
  docx: {
    contentType:
      "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    label: "Word",
  },
  jpg: { contentType: "image/jpeg", label: "image" },
  jpeg: { contentType: "image/jpeg", label: "image" },
  png: { contentType: "image/png", label: "image" },
  webp: { contentType: "image/webp", label: "image" },
};

/** The extension of a file name, lower-cased and without the dot. */
export function attachmentExtension(name: string): string {
  const segment = name.split("/").pop() ?? name;
  const dot = segment.lastIndexOf(".");
  if (dot < 0 || dot === segment.length - 1) return "";
  return segment.slice(dot + 1).toLowerCase();
}

/**
 * The content type to store and serve for a file name, or null when the
 * extension is not one this platform accepts.
 */
export function allowedAttachmentContentType(
  name: string,
): { contentType: string; label: string } | null {
  return ALLOWED_ATTACHMENT_TYPES[attachmentExtension(name)] ?? null;
}

/**
 * The content type to serve for an already-stored attachment. Unknown
 * extensions fall back to a binary stream: the browser downloads them
 * instead of trying to render them.
 */
export function attachmentContentTypeFromKey(key: string): string {
  const allowed = allowedAttachmentContentType(attachmentNameFromKey(key));
  return allowed?.contentType ?? "application/octet-stream";
}
