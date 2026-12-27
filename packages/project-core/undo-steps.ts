import { duration, type Command, type Project } from "./index";

/** One undo/redo step as the top bar shows it: a short name and, for agent edits, who made it. */
export type UndoStep = { label: string; agent?: string };

const NAMES: Record<string, string> = {
  replaceDemoStep: "Replace demo step", gradeSave: "Save grade", gradeApply: "Apply grade", gradeRemove: "Remove grade", sound: "Change sound", audioApply: "Use processed voice",
  background: "Background", lookSave: "Save look", lookApply: "Apply look",
  split: "Split clip", join: "Join clips", remove: "Delete clip", insert: "Add clip", duplicate: "Duplicate clip",
  speedRamp: "Speed ramp",
  speed: "Change speed", rename: "Rename project", canvas: "Change canvas", link: "Link clips",
  separateAudio: "Separate audio", removeTrack: "Remove track", moveTrack: "Move track", overlayTrack: "Add overlay track",
  zoomAdd: "Add zoom", zoomUpdate: "Change zoom", zoomRemove: "Remove zoom", zoomSplit: "Split zoom",
  zoomApplyAll: "Apply zoom to all", zoomAuto: "Auto zoom", zoomStyle: "Change zoom style", cursorStyle: "Change cursor",
  layoutAdd: "Add layout", layoutUpdate: "Change layout", layoutSplit: "Split layout", layoutDuplicate: "Duplicate layout",
  layoutRemove: "Remove layout", layoutBackgroundReset: "Reset background", layoutStyle: "Change layout style",
  layoutApplyAll: "Apply layout to all", screenLook: "Change screen look", motion: "Add graphic",
  graphicStyle: "Change matching graphics", motionUpdate: "Change graphic", motionSourceUpdate: "Update graphic", wordText: "Edit caption",
  removeCaption: "Remove caption", captionsEnabled: "Toggle captions", caption: "Move caption", captionUpdate: "Move caption",
  scene: "Change recording", moveScene: "Move recording", sceneRemove: "Remove recording", useTake: "Use take",
  takeRename: "Rename take", takeArchive: "Archive take", restoreChunkTake: "Restore take", moveTake: "Move take",
  teleprompter: "Change teleprompter", import: "Import media", replaceMedia: "Replace footage", assetRelink: "Relink media",
  restoreMedia: "Restore media", comment: "Add note", resolve: "Resolve note", placePart: "Place part",
  reviewDeleteComment: "Delete earlier note",
  reviewBatch: "Save review pass", reviewDelete: "Delete feedback", reviewSave: "Save feedback", reviewStatus: "Update feedback",
  transcriptSpacing: "Edit transcript", guidanceSelect: "Choose style",
};
const seconds = (us: number) => `${Math.round(us / 100_000) / 10} s`;
export function shortStep(text: string, max = 40) {
  const one = text.replace(/\s+/g, " ").trim();
  return one.length > max ? one.slice(0, max - 1).trimEnd() + "…" : one;
}
/** Short name for a user's own edit, from its command ("Cut 1.4 s", "Split clip", "Add zoom"). */
export function stepLabel(command: Command, before: Project, next: Project): string {
  const type = command.type;
  if (type === "cutRange") return `Cut ${seconds((command as any).end - (command as any).start)}`;
  if (type === "cutWords") return `Cut ${seconds(Math.max(0, duration(before) - duration(next)))}`;
  if (type === "batch") {
    const kinds = [...new Set((command as any).commands.map((c: Command) => c.type))] as string[];
    return kinds.length === 1 ? NAMES[kinds[0]] ?? sentence(kinds[0]) : "Several changes";
  }
  return NAMES[type] ?? sentence(type);
}
function sentence(type: string) {
  const words = type.replace(/([a-z])([A-Z])/g, "$1 $2").toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
}
export function undoStep(command: Command, before: Project, next: Project, meta?: { author: { kind: string; client?: string }; summary?: string }): UndoStep {
  if (meta?.author.kind === "agent")
    return { label: shortStep(meta.summary || stepLabel(command, before, next)), agent: meta.author.client || "Agent" };
  return { label: shortStep(stepLabel(command, before, next)) };
}
