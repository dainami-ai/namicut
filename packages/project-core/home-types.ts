/** Planning → Recording → Editing → Ready → Posted. Archived stays separate (it hides a project). */
export const STAGES = [
  "Planning",
  "Recording",
  "Editing",
  "Ready",
  "Posted",
  "Archived",
] as const;
export type Stage = (typeof STAGES)[number];
/** The Board's columns, and every stage a person or an agent can pick. */
export const WORK_STAGES = ["Planning", "Recording", "Editing", "Ready", "Posted"] as const;
export type WorkStage = (typeof WORK_STAGES)[number];
/** The `stage` values builds before "Posted" accept in publish.nami.json; the field never holds anything else. */
export const STORED_STAGES = ["Planning", "Recording", "Editing", "Ready", "Archived"] as const;
export type StoredStage = (typeof STORED_STAGES)[number];
export type PublishDraft = {
  version: number;
  /** "Archived" hides the project. Otherwise it only mirrors a picked stage for older builds (Posted → Ready). */
  stage: StoredStage;
  /** A stage someone picked by hand (the stage menu, a Board drag) or an agent set. Absent = Auto. */
  stageOverride?: WorkStage;
  stageSetBy?: "user" | "agent";
  title: string;
  description: string;
  caption: string;
  tags: string;
  checklist: string[];
  brief: string;
  copyFolder: string;
  updatedAt: string;
  /** The stage a project had before it was archived; Unarchive puts it back. */
  archivedFrom?: Exclude<StoredStage, "Archived">;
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
  const back = draft.archivedFrom && STORED_STAGES.includes(draft.archivedFrom) && (draft.archivedFrom as string) !== "Archived" ? draft.archivedFrom : "Planning";
  return { stage: back, archivedFrom: undefined };
}
/** A stage pick from outside (IPC, an agent): one of the Board's stages, or Auto. */
export function stagePick(v: unknown): WorkStage | "Auto" {
  if (v === "Auto" || WORK_STAGES.includes(v as WorkStage)) return v as WorkStage | "Auto";
  throw new Error(`stage must be Auto or one of ${WORK_STAGES.join(", ")}`);
}
/**
 * Picks a stage by hand ("user") or for an agent, or "Auto" to let it move on its own again.
 * An archived project stays archived; its pick shows once it is back.
 */
export function stageChanges(draft: PublishDraft, pick: WorkStage | "Auto", by: "user" | "agent"): Partial<PublishDraft> {
  if (pick === "Auto") return { stageOverride: undefined, stageSetBy: undefined, ...(draft.stage === "Archived" ? {} : { stage: "Planning" as const }) };
  stagePick(pick);
  const stored: StoredStage = pick === "Posted" ? "Ready" : pick;
  return { stageOverride: pick, stageSetBy: by, ...(draft.stage === "Archived" ? {} : { stage: stored }) };
}
/** What the project does on its own, from its files (see deriveStage). */
export type StageFacts = { media: boolean; edited: boolean; final: boolean; scheduled: boolean; posted: boolean };
/**
 * The automatic stage: first take or import → Recording; a timeline edit after that → Editing;
 * an export set as Final (or a post scheduled) → Ready; any post that went out (a sender, an agent, or Mark posted) → Posted.
 */
export function deriveStage(f: StageFacts): WorkStage {
  if (f.posted) return "Posted";
  if (f.final || f.scheduled) return "Ready";
  if (f.edited) return "Editing";
  if (f.media) return "Recording";
  return "Planning";
}
/** The stage Home shows: Archived, else the picked stage, else the automatic one. */
export function shownStage(draft: Pick<PublishDraft, "stage" | "stageOverride">, auto: WorkStage): Stage {
  if (draft.stage === "Archived") return "Archived";
  return draft.stageOverride ?? auto;
}
