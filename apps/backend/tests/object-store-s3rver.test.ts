import { describe, it, expect } from "vitest";

/**
 * The object store, over the real S3 HTTP API.
 *
 * WHY THIS SUITE EXISTS
 * Every unit suite mocks `lib/objectStore.ts`, so nothing in the suite proved
 * that the client this repository configures can actually put and get an
 * object. Switching the dev store (MinIO -> an S3-compatible server such as
 * s3rver) is exactly the kind of change a mock cannot validate.
 *
 * It talks to `OBJECT_STORE_ENDPOINT` from the test environment. CI and a bare
 * checkout start no such server, so the suite SKIPS when the endpoint refuses
 * a connection instead of failing; a developer or CI job that runs `pnpm
 * --filter backend s3:dev` gets the real check. The skip is reported, never
 * silent.
 */

import { objectStoreClient, uploadTopUpReceipt } from "../src/lib/objectStore.js";
import { env } from "../src/config/env.js";
import { GetObjectCommand } from "@aws-sdk/client-s3";

const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64",
);

async function endpointIsUp(): Promise<boolean> {
  try {
    const res = await fetch(env.OBJECT_STORE_ENDPOINT, { method: "GET" });
    return res.status < 500;
  } catch {
    return false;
  }
}

describe("object store (real S3 endpoint)", () => {
  it("round-trips a receipt through the configured bucket", async (ctx) => {
    if (!(await endpointIsUp())) {
      ctx.skip();
      return;
    }
    const key = await uploadTopUpReceipt({
      userId: `s3-probe-${Date.now()}`,
      fileBuffer: PNG,
      contentType: "image/png",
    });
    expect(key.startsWith("topup-receipts/")).toBe(true);

    const res = await objectStoreClient.send(
      new GetObjectCommand({ Bucket: env.OBJECT_STORE_BUCKET, Key: key }),
    );
    const bytes = await res.Body!.transformToByteArray();
    expect(Buffer.from(bytes).equals(PNG)).toBe(true);
    expect(res.ContentType).toBe("image/png");
  });
});
