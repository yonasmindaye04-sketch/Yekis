// === IMPORTS ===
import { HeadObjectCommand, PutObjectCommand } from "@aws-sdk/client-s3";
import { objectStoreClient } from "../../lib/objectStore.js";
import { env } from "../../config/env.js";

/**
 * Contracts are stored immutably — a key is never overwritten. If a contract
 * is ever regenerated (e.g. a future amendment flow), that must create a new
 * object and a new Contract row referencing it, never mutate the bytes behind
 * an existing storagePath.
 *
 * The one exception is the *recovery* upload below: when the accept path could
 * not reach the object store, the Contract row already points at the key the
 * bytes were supposed to get, and the download path retries the upload to that
 * same key. No contract row ever changes meaning, and the bytes are identical.
 */

// === MAIN FUNCTIONS ===

/**
 * The key a contract's agreement PDF is (or will be) stored under.
 *
 * Kept in one place because the accept path writes it into the Contract row
 * *before* the upload is attempted: if the object store is unreachable the row
 * still has to name the object it will retry, and the retry has to land on the
 * same key rather than leaking a second PDF per attempt.
 */
export function newContractDocumentKey(jobId: string): string {
  return `contracts/${jobId}/service-agreement-${Date.now()}.pdf`;
}

export async function uploadContractDocument(params: {
  jobId: string;
  fileBuffer: Buffer;
  /** Reuse a key already recorded on the Contract row (recovery retry). */
  key?: string;
}): Promise<string> {
  const key = params.key ?? newContractDocumentKey(params.jobId);

  await objectStoreClient.send(
    new PutObjectCommand({
      Bucket: env.OBJECT_STORE_BUCKET,
      Key: key,
      Body: params.fileBuffer,
      ContentType: "application/pdf",
    }),
  );

  return key;
}

/**
 * Whether the agreement bytes are actually in the bucket.
 *
 * Signing a download URL never touches the store, so a Contract row created
 * while the store was down would otherwise hand the user a URL that answers
 * 404/NoSuchKey. This check is what makes "regenerate on download" possible.
 *
 * A store that cannot be reached throws — the caller decides whether that
 * means "regenerate" (best effort) or "tell the user to try again".
 */
export async function contractDocumentExists(storageKey: string): Promise<boolean> {
  try {
    await objectStoreClient.send(
      new HeadObjectCommand({
        Bucket: env.OBJECT_STORE_BUCKET,
        Key: storageKey,
      }),
    );
    return true;
  } catch (err: unknown) {
    const error = err as { name?: string; $metadata?: { httpStatusCode?: number } };
    if (error?.name === "NotFound" || error?.$metadata?.httpStatusCode === 404) {
      return false;
    }
    throw err;
  }
}
