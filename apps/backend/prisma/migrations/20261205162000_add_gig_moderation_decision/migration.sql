-- The staff moderation decision is recorded on the gig so the seller can
-- see, on their own gig card, WHY a listing was not approved and WHEN the
-- decision was made. Both columns are nullable: a gig that has not been
-- moderated yet has no decision to show.
ALTER TABLE "Gig" ADD COLUMN     "moderationNote" TEXT,
ADD COLUMN     "moderatedAt" TIMESTAMP(3);
