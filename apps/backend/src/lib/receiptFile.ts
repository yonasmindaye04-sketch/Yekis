/**
 * What a wallet top-up receipt is allowed to be.
 *
 * A receipt is an image or a PDF of a bank transfer, uploaded by a member and
 * later opened by a staff reviewer through a short-lived signed URL. That last
 * part is why a content check belongs here and not in the UI: the bucket must
 * never hold a file that a browser will render as HTML or run as script, or the
 * signed URL becomes a script host on the storage origin.
 *
 * Three rules, applied in this order:
 *
 *   1. SIZE — enforced by multer at 8 MB (see topup.routes.ts).
 *   2. DECLARED TYPE — the multipart part must claim one of the four types
 *      below. A `.docx` is not a receipt.
 *   3. ACTUAL CONTENT — the first bytes must be that type's magic number.
 *      A client controls its own `Content-Type` header, so the declaration
 *      alone proves nothing.
 *
 * The sniffing is deliberately minimal (JPEG, PNG, WebP, PDF). It is not a
 * virus scanner and it does not try to validate the whole file; its job is to
 * stop a mislabelled payload from reaching a signed URL.
 */

export type ReceiptContentType =
  | "image/jpeg"
  | "image/png"
  | "image/webp"
  | "application/pdf";

const ALLOWED: Record<string, ReceiptContentType> = {
  "image/jpeg": "image/jpeg",
  "image/jpg": "image/jpeg",
  "image/png": "image/png",
  "image/webp": "image/webp",
  "application/pdf": "application/pdf",
};

export class ReceiptTypeNotAllowedError extends Error {
  constructor(public readonly declaredType: string) {
    super(`Receipt content type ${declaredType || "(missing)"} is not allowed`);
    this.name = "ReceiptTypeNotAllowedError";
  }
}

export class ReceiptContentMismatchError extends Error {
  constructor(
    public readonly declaredType: string,
    public readonly detectedType: string | null,
  ) {
    super(
      `Receipt claims to be ${declaredType} but its first bytes are ${detectedType ?? "not a supported format"}`,
    );
    this.name = "ReceiptContentMismatchError";
  }
}

export class ReceiptEmptyError extends Error {
  constructor() {
    super("Receipt file is empty");
    this.name = "ReceiptEmptyError";
  }
}

/** The type the first bytes actually are, or null when none matches. */
function sniff(buffer: Buffer): ReceiptContentType | null {
  if (buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return "image/jpeg";
  }
  if (
    buffer.length >= 8 &&
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47 &&
    buffer[4] === 0x0d &&
    buffer[5] === 0x0a &&
    buffer[6] === 0x1a &&
    buffer[7] === 0x0a
  ) {
    return "image/png";
  }
  // RIFF....WEBP
  if (
    buffer.length >= 12 &&
    buffer.toString("ascii", 0, 4) === "RIFF" &&
    buffer.toString("ascii", 8, 12) === "WEBP"
  ) {
    return "image/webp";
  }
  if (buffer.length >= 5 && buffer.toString("ascii", 0, 5) === "%PDF-") {
    return "application/pdf";
  }
  return null;
}

/**
 * Validates a receipt and returns the content type to STORE with it.
 *
 * The returned type is the sniffed one, never the declared one, so the object
 * is stored with a type the bytes actually agree with.
 */
export function assertReceiptFile(params: {
  buffer: Buffer;
  declaredType: string;
}): ReceiptContentType {
  const declared = (params.declaredType || "").split(";")[0]!.trim().toLowerCase();
  const allowed = ALLOWED[declared];
  if (!allowed) throw new ReceiptTypeNotAllowedError(params.declaredType);
  if (params.buffer.length === 0) throw new ReceiptEmptyError();
  const detected = sniff(params.buffer);
  if (detected !== allowed) {
    throw new ReceiptContentMismatchError(allowed, detected);
  }
  return detected;
}
