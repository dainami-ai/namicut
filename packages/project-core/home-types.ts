export const STAGES = [
  "Planning",
  "Recording",
  "Editing",
  "Ready",
  "Archived",
] as const;
export type PublishDraft = {
  version: number;
  stage: (typeof STAGES)[number];
  title: string;
  description: string;
  caption: string;
  tags: string;
  checklist: string[];
  brief: string;
  copyFolder: string;
  updatedAt: string;
  /** The stage a project had before it was archived; Unarchive puts it back. */
  archivedFrom?: Exclude<(typeof STAGES)[number], "Archived">;
  /** The publishing pack (new). Older builds keep it when they save, and ignore it otherwise. */
  pack?: import("./publish-pack").Pack;
};
export function emptyDraft(): PublishDraft {
  return {
    version: 0,
    stage: "Planning",
    title: "",
    description: "",
    caption: "",
    tags: "",
    checklist: [],
    brief: "",
    copyFolder: "",
    updatedAt: "",
  };
}
/** Archive keeps the stage the project had, so Unarchive can put it back. Files are not touched. */
export function archiveChanges(draft: PublishDraft): Partial<PublishDraft> {
  if (draft.stage === "Archived") return {};
  return { stage: "Archived", archivedFrom: draft.stage };
}
export function unarchiveChanges(draft: PublishDraft): Partial<PublishDraft> {
  if (draft.stage !== "Archived") return {};
  const back = draft.archivedFrom && STAGES.includes(draft.archivedFrom) && (draft.archivedFrom as string) !== "Archived" ? draft.archivedFrom : "Planning";
  return { stage: back, archivedFrom: undefined };
}
