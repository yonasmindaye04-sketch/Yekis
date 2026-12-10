-- A contract carries TWO reviews, not one: the client reviews the freelancer
-- and the freelancer reviews the client. The old unique index on contractId
-- alone made the second submission fail with P2002 even though the API and
-- the double-blind reveal logic were written for both directions.
--
-- Replaced with one review per (contract, author). Existing rows already
-- satisfy the narrower key, so no backfill is needed.
DROP INDEX "Review_contractId_key";

CREATE UNIQUE INDEX "Review_contractId_authorId_key"
ON "Review" ("contractId", "authorId");
