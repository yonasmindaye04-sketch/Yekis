-- Backfill User."displayName" from filled firstName/lastName where displayName is
-- NULL, blank, or still holds the generic "Telegram Member" placeholder.
UPDATE "User"
SET "displayName" = btrim(
  concat_ws(
    ' ',
    NULLIF(btrim(COALESCE("firstName", '')), ''),
    NULLIF(btrim(COALESCE("lastName", '')), '')
  )
)
WHERE ("displayName" IS NULL OR btrim("displayName") = '' OR "displayName" = 'Telegram Member')
  AND (
    NULLIF(btrim(COALESCE("firstName", '')), '') IS NOT NULL
    OR NULLIF(btrim(COALESCE("lastName", '')), '') IS NOT NULL
  );
