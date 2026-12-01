import { promises as fs } from "node:fs";
import path from "node:path";
import { atomic } from "./store";
import type { SessionChange } from "./store";

/** One line in a project's change list: who changed what, and whether it was undone. */
export type ChangeEntry = {
  revision: number;
  at: string;
  author: { kind: "user" | "agent"; client?: string };
  summary: string;
  undone?: boolean;
};

const LIMIT = 200;
/** Kept beside the project file; the project format itself is unchanged. */
export const changeLogFile = (directory: string) =>
  path.join(directory, ".namicut", "changes.json");

const USER_SUMMARIES: Record<string, string> = {
  guidanceSelect: "Selected project style",
  rename: "Renamed the video",
  split: "Split a clip",
  cutWords: "Cut words",
  cutRange: "Cut a section",
  remove: "Removed a clip",
  patch: "Adjusted a clip",
  speed: "Changed clip speed",
  duplicate: "Duplicated a clip",
  insert: "Added a clip",
  import: "Imported media",
  motion: "Added a graphic",
  motionUpdate: "Changed a graphic",
  motionSourceUpdate: "Updated a graphic's source",
  captions: "Made captions",
  caption: "Edited a caption",
  removeCaption: "Removed a caption",
  canvas: "Changed the canvas",
  transcript: "Updated the transcript",
  wordText: "Corrected a word",
  restoreMedia: "Restored a removed section",
  reviewSave: "Saved a review note",
  reviewStatus: "Updated a review note",
  placePart: "Placed a part",
};

/** The sentence shown for a change: the agent's own summary, else a plain default. */
export function describe(change: SessionChange) {
  const own = change.meta?.summary?.replace(/\s+/g, " ").trim().slice(0, 200);
  if (own) return own;
  const type = change.command || "";
  if (USER_SUMMARIES[type]) return USER_SUMMARIES[type];
  if (type.startsWith("layout")) return "Changed the layout";
  if (type.startsWith("track") || type === "overlayTrack" || type === "removeTrack") return "Changed a track";
  return "Edited the video";
}

export async function readChanges(directory: string): Promise<ChangeEntry[]> {
  try {
    const value = JSON.parse(await fs.readFile(changeLogFile(directory), "utf8"));
    return Array.isArray(value) ? value : [];
  } catch {
    return [];
  }
}

/**
 * Records a commit, undo or redo. Undo marks the newest live entry undone and redo restores
 * the most recently undone one, matching the shared undo history. Callers serialise per project.
 */
export async function recordChange(directory: string, change: SessionChange, at = new Date()) {
  const entries = await readChanges(directory);
  if (change.kind === "undo") {
    const live = entries.findLast((e) => !e.undone);
    if (!live) return entries;
    live.undone = true;
  } else if (change.kind === "redo") {
    const undone = entries.find((e) => e.undone);
    if (!undone) return entries;
    delete undone.undone;
  } else {
    // A new edit after undo makes the undone entries unreachable, as in the undo history.
    const kept = entries.filter((e) => !e.undone);
    kept.push({
      revision: change.revision,
      at: at.toISOString(),
      author: change.meta?.author.kind === "agent"
        ? { kind: "agent", client: change.meta.author.client || "Agent" }
        : { kind: "user" },
      summary: describe(change),
    });
    entries.splice(0, entries.length, ...kept.slice(-LIMIT));
  }
  await atomic(changeLogFile(directory), entries);
  return entries;
}
