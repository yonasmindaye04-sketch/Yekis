-- A withheld proof statistic is stored as NULL, not 0.
--
-- The snapshot used to write 0 when a statistic was below its publication
-- threshold, which made "we are not publishing this yet" indistinguishable
-- from a real zero. The read side already treats NULL as withheld; this
-- migration lets the writer say so. It only relaxes a constraint: no row is
-- rewritten and no data is lost.
ALTER TABLE "ProofStatSnapshot" ALTER COLUMN "value" DROP NOT NULL;

COMMENT ON COLUMN "ProofStatSnapshot"."value" IS
  'Publishable value; NULL when the statistic was withheld (below threshold).';
