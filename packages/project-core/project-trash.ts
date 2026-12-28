import { inside as within } from "./files";
import { promises as fs } from "node:fs";
import path from "node:path";
import { readLocations, saveLocation } from "./project-locations";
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
  const inside = (child: string, parent: string) => within(parent, child);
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
  const file=path.join(real,"project.nami.json");
  if (await confined(real,file)!==file) throw Error("Check the project document.");
  const p = JSON.parse(await fs.readFile(file, "utf8"));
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

// A reversible Bin on volumes without a native Trash. Keep files in place. Never
// interpret an unreadable index as permission to open or overwrite its projects.
type BinItem = { id: string; name: string; relative: string; revision: number; removedAt: string; purging?: true };
const binFile = (root:string) => path.join(root, ".nami-editor", "bin.json");
export async function readBin(root:string): Promise<BinItem[]> {
  try {
    const file = await confined(root,binFile(root));
    const items = JSON.parse(await fs.readFile(file,"utf8"));
    if (!Array.isArray(items) || items.some(row => !row || typeof row.id !== "string" ||
        typeof row.name !== "string" || typeof row.relative !== "string" || !Number.isSafeInteger(row.revision)))
      throw Error("Cannot read the NamiCut Bin.");
    return items;
  } catch(e:any) {
    if(e.code==="ENOENT") {
      await fs.access(path.join(root,".nami-editor","workspace.json"));
      return [];
    }
    throw e;
  }
}
export async function changeBin(root:string,id:string,locations:Record<string,string>,restore:boolean, movedFrom?:string) {
  const rows=await readBin(root);
  const old=rows.find(item=>item.id===id);
  if (!!old !== restore || !Object.hasOwn(locations,id)) throw Error("The project list changed. Refresh and retry.");
  const relative=locations[id];
  const dir=await trashableFolder(root,path.join(root,relative),id,locations);
  const p=JSON.parse(await fs.readFile(await confined(dir,path.join(dir,"project.nami.json")),"utf8"));
  if (p.id!==id || typeof p.name!=="string" || !Number.isSafeInteger(p.revision) ||
      (old && ((old.relative!==relative && old.relative!==movedFrom) || old.revision!==p.revision)))
    throw Error("The project changed. Check the original before restoring.");
  if (!restore && !(await readLocations(root))[id]) await saveLocation(root,id,relative);
  const next=restore ? rows.filter(row=>row.id!==id) :
    [...rows,{id,name:p.name,relative,revision:p.revision,removedAt:new Date().toISOString()}];
  await confined(root,path.dirname(binFile(root)));
  await atomic(binFile(root),next);
  if (JSON.stringify(await readBin(root))!==JSON.stringify(next)) throw Error("Could not verify the Bin. Refresh the workspace.");
}

export async function moveToSystemTrash(root:string,id:string,folder:string,move:(folder:string)=>Promise<void>) {
  if(!/^[a-zA-Z0-9-]+$/.test(id)) throw Error("Invalid project ID");
  const relative=path.relative(root,folder).split(path.sep).join("/");
  const pending=path.join(root,".nami-editor","trash-pending-"+id+".json");
  await confined(root,path.dirname(pending));
  await atomic(pending,{id,relative});
  try { await move(folder); }
  catch (e) {
    const p=await fs.readFile(path.join(folder,"project.nami.json"),"utf8").then(s=>JSON.parse(s)).catch(()=>null);
    if (p?.id!==id) throw Error("Move interrupted. Reconnect the drive and check the project before retrying.");
    await fs.rm(pending,{force:true});
    throw Error("Trash unavailable. The original project is still in place.");
  }
  // The OS has committed the move. A bookkeeping error cannot undo it.
  try {
    await atomic(pending,{id,relative,confirmed:true});
    await noteTrashed(root,id,relative);
    await fs.rm(pending,{force:true});
  } catch (e) { console.warn("Trash moved, pending workspace refresh",e); }
}
