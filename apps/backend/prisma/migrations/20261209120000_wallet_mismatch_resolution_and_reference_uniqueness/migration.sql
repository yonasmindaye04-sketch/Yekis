-- 1. The staff member who resolved a WALLET_MISMATCH flag must be recorded on
--    the flag itself: review notes alone cannot show WHO decided, and the
--    self-clearance guard needs a durable record of the flagger.
ALTER TABLE "TransactionFlag" ADD COLUMN "flagActorKind" TEXT;
ALTER TABLE "TransactionFlag" ADD COLUMN "flaggedByStaffId" TEXT;

-- 2. One provider reference backs at most one live wallet top-up, platform-wide.
--    The service guard is an advisory-locked check; this index is the part that
--    cannot be raced. The WHERE clause is what makes it a partial index: a
--    REJECTED row keeps its reference reusable (a receipt can be rejected for
--    image quality while the transfer was real).
--
--    lower(btrim()) is the comparison the application uses, so the index and
--    the service agree on what "the same reference" means. Existing rows are
--    normalised first, otherwise an index built on the raw column would miss
--    historical case/whitespace variants -- exactly the rows that need it.
UPDATE "WalletTopUp"
SET "referenceNumber" = btrim("referenceNumber")
WHERE "referenceNumber" IS NOT NULL
  AND "referenceNumber" <> btrim("referenceNumber");

CREATE UNIQUE INDEX "WalletTopUp_live_reference_unique"
ON "WalletTopUp" (lower(btrim("referenceNumber")))
--    "status" compares as the enum, not "status"::text: Postgres refuses a cast
--    in an index predicate ("functions in index predicate must be marked
--    IMMUTABLE"), and the literal list is cast to the enum instead.
WHERE "status" IN ('PENDING', 'CHECKOUT_PENDING', 'APPROVED', 'FLAGGED')
  AND "referenceNumber" IS NOT NULL
  AND btrim("referenceNumber") <> '';
