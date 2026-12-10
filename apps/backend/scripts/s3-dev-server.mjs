#!/usr/bin/env node
/**
 * A local S3-compatible object store for development, without Docker.
 *
 * WHY THIS EXISTS
 * The dev stack used to require the MinIO container just to upload a KYC
 * document or a top-up receipt. MinIO is a ~200 MB image, a second volume and
 * a second set of credentials to keep in sync, for a bucket whose contents on
 * a developer machine are throwaway. `s3rver` speaks the same S3 HTTP API on
 * the same port, stores objects as files under `.s3-dev/`, and is a dev
 * dependency, so `pnpm --filter backend s3:dev` is the whole setup.
 *
 * Everything the backend does with the store is server-side (PutObject /
 * GetObject / DeleteObject / presigned GET), so an S3-compatible endpoint is
 * the only contract that matters. Production still points at a real bucket.
 *
 * s3rver does not verify request signatures — it is a development double, not
 * an access-controlled store. Never expose it on a reachable interface: it
 * binds 127.0.0.1 only.
 */
import path from "node:path";
import { fileURLToPath } from "node:url";
import S3rver from "s3rver";

const here = path.dirname(fileURLToPath(import.meta.url));
const dataDir = path.resolve(here, "../../../.s3-dev");

const port = Number(process.env.S3_DEV_PORT ?? 9000);
const bucket = process.env.OBJECT_STORE_BUCKET ?? "yekis-dev";
const EXPECTED_ACCESS_KEY = "S3RVER";
const configuredAccessKey =
  process.env.OBJECT_STORE_ACCESS_KEY ?? process.env.S3_DEV_ACCESS_KEY;

const server = new S3rver({
  port,
  address: "127.0.0.1",
  silent: false,
  directory: dataDir,
  // s3rver does not check signatures, but it DOES require the request to name
  // an access key it knows. It ships exactly one: "S3RVER". The secret is never
  // checked, so OBJECT_STORE_ACCESS_KEY in `.env` must equal this and
  // OBJECT_STORE_SECRET_KEY may be anything non-empty.
  // Path-style addressing is what the backend uses in dev
  // (OBJECT_STORE_FORCE_PATH_STYLE).
  allowMismatchedSignatures: true,
  configureBuckets: [{ name: bucket, configs: [] }],
});

server.run().then(
  () => {
    console.log(`s3rver listening on http://127.0.0.1:${port}`);
    console.log(`bucket:  ${bucket}`);
    console.log(`access:  ${EXPECTED_ACCESS_KEY}`);
    console.log(`data:    ${dataDir}`);
    if (configuredAccessKey && configuredAccessKey !== EXPECTED_ACCESS_KEY) {
      console.warn(
        `OBJECT_STORE_ACCESS_KEY is "${configuredAccessKey}" but s3rver only knows "${EXPECTED_ACCESS_KEY}" — every upload would be refused with InvalidAccessKeyId.`,
      );
    }
  },
  (err) => {
    console.error("s3rver failed to start:", err);
    process.exitCode = 1;
  },
);
