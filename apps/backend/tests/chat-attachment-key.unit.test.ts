import { describe, expect, it } from "vitest";
import {
  CHAT_ATTACHMENT_URL_PREFIX,
  canonicalChatAttachmentUrl,
  isChatAttachmentKey,
} from "../src/lib/chatAttachmentKey.js";

/**
 * Regression tests for the chat-attachment traversal that allowed any signed-in
 * account to read arbitrary files from the server.
 *
 * The old route decoded the request path twice and resolved the result against
 * `process.cwd()/uploads`, so a key such as `../../../.env` (expressed as
 * `%252e%252e%252f…`) escaped the upload directory. These cases pin the key
 * shape that `uploadChatAttachment` actually produces and prove that every
 * traversal spelling is refused before it can reach storage.
 */

const VALID_KEY =
  "chat-attachments/ab/123e4567-e89b-42d3-a456-426614174000-statement.pdf";

describe("isChatAttachmentKey", () => {
  it("accepts the exact shape uploadChatAttachment produces", () => {
    expect(isChatAttachmentKey(VALID_KEY)).toBe(true);
  });

  it("accepts every sanitised filename character", () => {
    expect(
      isChatAttachmentKey(
        "chat-attachments/0f/123e4567-e89b-42d3-a456-426614174000-CV_final.v2.docx",
      ),
    ).toBe(true);
  });

  it("rejects direct path traversal", () => {
    expect(isChatAttachmentKey("../../../.env")).toBe(false);
    expect(isChatAttachmentKey("chat-attachments/ab/../../../.env")).toBe(false);
  });

  it("rejects the double-encoded traversal used in the exploit", () => {
    // After the route's extra decode this was `chat-attachments/../../.env`.
    expect(isChatAttachmentKey("chat-attachments/%2e%2e/%2e%2e/.env")).toBe(false);
    expect(isChatAttachmentKey("chat-attachments/..%2f..%2f.env")).toBe(false);
  });

  it("rejects absolute paths, URLs and NUL bytes", () => {
    expect(isChatAttachmentKey("/etc/passwd")).toBe(false);
    expect(isChatAttachmentKey("C:\\Windows\\win.ini")).toBe(false);
    expect(isChatAttachmentKey("file:///etc/passwd")).toBe(false);
    expect(
      isChatAttachmentKey(
        "chat-attachments/ab/123e4567-e89b-42d3-a456-426614174000-a\u0000b",
      ),
    ).toBe(false);
  });

  it("rejects a wrong prefix, shard or uuid", () => {
    expect(
      isChatAttachmentKey(
        "proposal-attachments/ab/123e4567-e89b-42d3-a456-426614174000-cv.pdf",
      ),
    ).toBe(false);
    expect(
      isChatAttachmentKey(
        "chat-attachments/zz/123e4567-e89b-42d3-a456-426614174000-cv.pdf",
      ),
    ).toBe(false);
    expect(isChatAttachmentKey("chat-attachments/ab/not-a-uuid-cv.pdf")).toBe(false);
  });
});

describe("canonicalChatAttachmentUrl", () => {
  it("accepts the canonical encoded URL and returns it unchanged", () => {
    const url = `${CHAT_ATTACHMENT_URL_PREFIX}${encodeURIComponent(VALID_KEY)}`;
    expect(canonicalChatAttachmentUrl(url)).toBe(url);
  });

  it("re-encodes a URL that decodes to a valid key", () => {
    // A client may send the key unencoded or partially encoded; the stored
    // form is always the canonical one, so the indexed lookup still matches.
    expect(
      canonicalChatAttachmentUrl(`${CHAT_ATTACHMENT_URL_PREFIX}${VALID_KEY}`),
    ).toBe(`${CHAT_ATTACHMENT_URL_PREFIX}${encodeURIComponent(VALID_KEY)}`);
  });

  it("rejects a traversal payload encoded once", () => {
    expect(
      canonicalChatAttachmentUrl(
        `${CHAT_ATTACHMENT_URL_PREFIX}${encodeURIComponent("../../../.env")}`,
      ),
    ).toBeNull();
  });

  it("rejects the double-encoded traversal payload", () => {
    expect(
      canonicalChatAttachmentUrl(
        `${CHAT_ATTACHMENT_URL_PREFIX}%252e%252e%252f%252e%252e%252f.env`,
      ),
    ).toBeNull();
  });

  it("rejects a URL from another route", () => {
    expect(
      canonicalChatAttachmentUrl(
        `/api/v1/jobs/proposals/abc/attachments/0`,
      ),
    ).toBeNull();
  });

  it("rejects malformed percent-encoding without throwing", () => {
    expect(
      canonicalChatAttachmentUrl(`${CHAT_ATTACHMENT_URL_PREFIX}%E0%A4%A`),
    ).toBeNull();
  });
});
