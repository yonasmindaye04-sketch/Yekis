import { SECTION_IDS, type StudioDraft } from "./studioTypes";

export function studioDraftFingerprint(draft: StudioDraft): string {
  return JSON.stringify(draft);
}

export function downloadStudioDraft(draft: StudioDraft): void {
  const blob = new Blob([JSON.stringify(draft, null, 2)], {
    type: "application/json",
  });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = "yekis-profile-studio-draft.json";
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  URL.revokeObjectURL(url);
}

export async function readStudioDraftFile(file: File): Promise<StudioDraft> {
  const text = await file.text();
  const parsed: unknown = JSON.parse(text);
  if (!parsed || typeof parsed !== "object") {
    throw new Error("The selected file is not a valid profile draft.");
  }
  const draft = parsed as Partial<StudioDraft>;
  if (draft.version !== 1 || !Array.isArray(draft.projects)) {
    throw new Error("The selected file is not a version 1 profile draft.");
  }
  const sectionIds = Array.isArray(draft.sections)
    ? draft.sections.map((section) => section?.id)
    : [];
  if (!SECTION_IDS.every((id) => sectionIds.includes(id))) {
    throw new Error("The selected profile draft is missing required sections.");
  }
  if (draft.projects.length > 20) {
    throw new Error("The selected profile draft has too many projects.");
  }
  if (draft.projects.filter((project) => project?.featured).length > 3) {
    throw new Error("The selected profile draft has too many featured projects.");
  }
  return draft as StudioDraft;
}
