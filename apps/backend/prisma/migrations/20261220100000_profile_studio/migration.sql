-- Profile Studio persistence: one draft row per member, immutable published
-- revisions for the public profile, and uploaded media bytes behind short
-- platform URLs. No existing columns are altered or removed.

CREATE TABLE "ProfileStudio" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "draft" JSONB NOT NULL,
    "revision" INTEGER NOT NULL DEFAULT 1,
    "publishedRevision" INTEGER,
    "publishedAt" TIMESTAMP(3),
    "hiddenAt" TIMESTAMP(3),
    "hiddenByStaffId" TEXT,
    "hiddenReason" VARCHAR(300),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ProfileStudio_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "ProfileStudioRevision" (
    "id" TEXT NOT NULL,
    "studioId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "revision" INTEGER NOT NULL,
    "draft" JSONB NOT NULL,
    "note" VARCHAR(200),
    "publishedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdByUserId" TEXT,

    CONSTRAINT "ProfileStudioRevision_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "ProfileStudioMedia" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "studioId" TEXT,
    "contentType" VARCHAR(64) NOT NULL,
    "data" BYTEA NOT NULL,
    "sizeBytes" INTEGER NOT NULL,
    "width" INTEGER,
    "height" INTEGER,
    "originalName" VARCHAR(180),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ProfileStudioMedia_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "ProfileStudio_userId_key" ON "ProfileStudio"("userId");
CREATE INDEX "ProfileStudio_publishedAt_idx" ON "ProfileStudio"("publishedAt");

CREATE UNIQUE INDEX "ProfileStudioRevision_studioId_revision_key" ON "ProfileStudioRevision"("studioId", "revision");
CREATE INDEX "ProfileStudioRevision_userId_publishedAt_idx" ON "ProfileStudioRevision"("userId", "publishedAt");

CREATE INDEX "ProfileStudioMedia_userId_createdAt_idx" ON "ProfileStudioMedia"("userId", "createdAt");

ALTER TABLE "ProfileStudio"
  ADD CONSTRAINT "ProfileStudio_userId_fkey"
  FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "ProfileStudioRevision"
  ADD CONSTRAINT "ProfileStudioRevision_studioId_fkey"
  FOREIGN KEY ("studioId") REFERENCES "ProfileStudio"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "ProfileStudioRevision"
  ADD CONSTRAINT "ProfileStudioRevision_userId_fkey"
  FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "ProfileStudioMedia"
  ADD CONSTRAINT "ProfileStudioMedia_userId_fkey"
  FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "ProfileStudioMedia"
  ADD CONSTRAINT "ProfileStudioMedia_studioId_fkey"
  FOREIGN KEY ("studioId") REFERENCES "ProfileStudio"("id") ON DELETE CASCADE ON UPDATE CASCADE;
