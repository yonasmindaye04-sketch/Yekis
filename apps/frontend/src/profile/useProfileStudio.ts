import { useCallback, useMemo } from "react";
import { api } from "../api/client";
import type {
  StudioDraft,
  StudioPersistence,
  StudioRevision,
} from "./studioTypes";

/**
 * Adapter for screens that need Profile Studio persistence outside the full
 * page wrapper. The API calls are strict: an unavailable backend is reported
 * instead of being replaced with offline mock state.
 */
export function useProfileStudioPersistence(): StudioPersistence {
  const saveDraft = useCallback<StudioPersistence["saveDraft"]>(
    async (draft, baseRevision) =>
      (await api.saveProfileStudioDraft(draft, baseRevision)) as {
        draft: StudioDraft;
        revision: number;
      },
    [],
  );

  const publish = useCallback<StudioPersistence["publish"]>(
    async (targetRevision, note) =>
      (await api.publishProfileStudio(targetRevision, note)) as {
        draft: StudioDraft;
        revision: number;
      },
    [],
  );

  const uploadImage = useCallback<NonNullable<StudioPersistence["uploadImage"]>>(
    async (file) =>
      (await api.uploadProfileStudioMedia(file)) as {
        id: string;
        url: string;
        alt: string;
      },
    [],
  );

  const loadRevisions = useCallback<
    NonNullable<StudioPersistence["loadRevisions"]>
  >(async () => (await api.getProfileStudioRevisions()) as StudioRevision[], []);

  const restoreRevision = useCallback<
    NonNullable<StudioPersistence["restoreRevision"]>
  >(
    async (revisionId) =>
      (await api.restoreProfileStudioRevision(revisionId)) as {
        draft: StudioDraft;
        revision: number;
      },
    [],
  );

  return useMemo<StudioPersistence>(
    () => ({
      saveDraft,
      publish,
      uploadImage,
      loadRevisions,
      restoreRevision,
    }),
    [loadRevisions, publish, restoreRevision, saveDraft, uploadImage],
  );
}
