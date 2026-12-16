-- Phase C of the engagement / retention system.
--
-- One additive table: "ProofStatSnapshot".
--
-- A snapshot is a dated, aggregate-only record of ONE publishable platform
-- statistic, computed by the shared proof-stat service from the double-entry
-- ledger. It holds no member id, no name and no transaction reference.
--
-- The unique (statKey, snapshotDate) pair is what makes the daily job
-- idempotent: running it twice on the same day updates that day's row rather
-- than growing a pile of near-identical rows.

CREATE TABLE "ProofStatSnapshot" (
  "id"           TEXT          NOT NULL,
  "statKey"      VARCHAR(60)   NOT NULL,
  "unit"         VARCHAR(12)   NOT NULL,
  "value"        INTEGER       NOT NULL,
  "rawValue"     INTEGER       NOT NULL,
  "asOf"         TIMESTAMP(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "snapshotDate" TIMESTAMP(3)  NOT NULL,
  "createdAt"    TIMESTAMP(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt"    TIMESTAMP(3)  NOT NULL,

  CONSTRAINT "ProofStatSnapshot_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "ProofStatSnapshot_statKey_snapshotDate_key"
  ON "ProofStatSnapshot" ("statKey", "snapshotDate");

CREATE INDEX "ProofStatSnapshot_statKey_asOf_idx"
  ON "ProofStatSnapshot" ("statKey", "asOf");
