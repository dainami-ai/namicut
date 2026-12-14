import { promises as fs } from "node:fs";
import path from "node:path";
import { atomic, confined } from "./store";
import type { Project } from "./index";
import { readPage } from "./project-home";
import { readParts } from "./parts";
import { readMaterials } from "./materials";
import { readDelivery } from "./delivery";

/** The name a project gets from Home's New video buttons. */
export const DEFAULT_PROJECT_NAME = "Untitled video";
/**
 * Marks a project the user started from Home. While it is still empty it is a draft: hidden from
 * every list, and moved to the Trash when the user leaves it. Agent-made projects never get it.
 */
const DRAFT_MARKER = ".nami-draft";

export async function markDraft(dir: string) {
  await fs.writeFile(path.join(dir, DRAFT_MARKER), "");
}
async function marked(dir: string) {
  try {
    await fs.lstat(path.join(dir, DRAFT_MARKER));
    return true;
  } catch {
    return false;
  }
}

/** Nothing the user would miss: default name, no takes, media, Page, parts, materials, exports or notes. */
export function projectHasNoContent(p: Project) {
  const wallpaper = new Set(Object.values(p.canvas.wallpaperSet?.assets ?? {}));
  return (
    p.name === DEFAULT_PROJECT_NAME &&
    !p.takes.length && !p.recordingTemplates?.length && !p.recordingDefault &&
    !p.clips.length &&
    !p.motions.length &&
    !p.comments.length &&
    !p.captions?.length &&
    !p.transcript.length &&
    !p.teleprompter?.text?.trim() &&
    p.assets.every((a) => wallpaper.has(a.id))
  );
}
export async function isEmptyProject(dir: string, p: Project) {
  if (!projectHasNoContent(p)) return false;
  const [page, parts, materials, delivery] = await Promise.all([
    readPage(dir),
    readParts(dir),
    readMaterials(dir),
    readDelivery(dir),
  ]);
  return (
    !page.blocks.length &&
    !parts.parts.length &&
    !materials.materials.length &&
    !delivery.exports.length
  );
}
/**
 * True while the project is a user draft that is still empty. Once anything is added (or it is
 * renamed) the mark is removed for good, so emptying it again later never throws it away.
 */
export async function isEmptyDraft(dir: string, p: Project) {
  if (!(await marked(dir))) return false;
  let empty = false;
  try {
    empty = await isEmptyProject(dir, p);
  } catch {
    // A file we cannot read is not proof of an empty project.
  }
  if (!empty) await fs.rm(path.join(dir, DRAFT_MARKER), { force: true });
  return empty;
}

/**
 * The project's own folder, safe to move to the Trash. Refuses the workspace, anything above it,
 * its metadata, the projects folders and any folder that is not exactly this project's registered home.
 */
export async function trashableFolder(
  root: string,
  dir: string,
  id: string,
  locations: Record<string, string>,
) {
  const realRoot = await fs.realpath(root);
  const real = await confined(realRoot, dir);
  const inside = (child: string, parent: string) =>
    child === parent || child.startsWith(parent + path.sep);
  const reserved = [".nami-editor", "NamiCut Projects", "Nami Editor Projects"].map((f) =>
    path.join(realRoot, f),
  );
  if (
    real === realRoot ||
    inside(realRoot, real) ||
    inside(real, reserved[0]) ||
    reserved.includes(real)
  )
    throw new Error("Only a project's own folder can be moved to the Trash");
  if (!locations[id] || path.join(realRoot, locations[id]) !== real)
    throw new Error("That folder is not this project's folder");
  const others = Object.entries(locations).filter(([other]) => other !== id);
  if (others.some(([, rel]) => inside(path.join(realRoot, rel), real)))
    throw new Error("That folder holds other projects");
  const p = JSON.parse(await fs.readFile(path.join(real, "project.nami.json"), "utf8"));
  if (p.id !== id) throw new Error("That folder is not this project's folder");
  return real;
}

/** Projects the app moved to the Trash. Hidden while their folder is gone; shown again once restored. */
const TRASHED = "trashed.json";
export async function readTrashed(root: string): Promise<Record<string, string>> {
  try {
    const v = JSON.parse(await fs.readFile(path.join(root, ".nami-editor", TRASHED), "utf8"));
    return v && typeof v.projects === "object" && !Array.isArray(v.projects) ? v.projects : {};
  } catch {
    return {};
  }
}
export async function noteTrashed(root: string, id: string, relative: string) {
  const projects = await readTrashed(root);
  projects[id] = relative;
  await atomic(path.join(root, ".nami-editor", TRASHED), { schemaVersion: 1, projects });
}
