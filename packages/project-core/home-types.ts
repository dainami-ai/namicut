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
