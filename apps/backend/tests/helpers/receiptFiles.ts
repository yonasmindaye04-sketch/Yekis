/**
 * Real (tiny) receipt files for upload tests.
 *
 * The top-up routes now sniff the first bytes of a receipt, so a fixture that
 * is just the string "not-a-real-image" with `contentType: image/png` is
 * rejected — correctly. These helpers keep every suite on files whose magic
 * number matches the type it claims, so a test that fails is a test about the
 * behaviour under test and not about a lazy fixture.
 */

/** 1x1 transparent PNG. */
export const PNG_RECEIPT = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64",
);

/** Smallest JPEG-shaped file: SOI marker, an APP0 segment, EOI marker. */
export const JPEG_RECEIPT = Buffer.from([
  0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01,
  0x00, 0x00, 0x01, 0x00, 0x01, 0x00, 0x00, 0xff, 0xd9,
]);

/** RIFF/WEBP container header. */
export const WEBP_RECEIPT = Buffer.concat([
  Buffer.from("RIFF", "ascii"),
  Buffer.from([0x1a, 0x00, 0x00, 0x00]),
  Buffer.from("WEBPVP8 ", "ascii"),
  Buffer.alloc(16),
]);

/** A four-byte-short PDF is enough for the magic check, not for a parser. */
export const PDF_RECEIPT = Buffer.from(
  "%PDF-1.4\n1 0 obj\n<<>>\nendobj\ntrailer\n<<>>\n%%EOF\n",
  "ascii",
);

/** An HTML document, the payload the type check exists to keep out. */
export const HTML_RECEIPT = Buffer.from(
  "<!doctype html><script>alert(document.domain)</script>",
  "utf8",
);
