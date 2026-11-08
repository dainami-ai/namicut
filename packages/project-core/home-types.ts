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
