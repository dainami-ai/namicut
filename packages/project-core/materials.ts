import { promises as fs } from "node:fs";
import path from "node:path";
import { atomic, confined } from "./store";
import type { Project, Take } from "./index";

/**
 * A project's filmed video and its Materials (long recordings, clips, images agents search).
 * Kept in `materials.nami.json` beside the Page, so adding them never changes the Page file.
 * Items are asset ids of the project; the files themselves are ordinary imported assets.
 */
export type Materials = {
  schemaVersion: 1;
  version: number;
  updatedAt: string;
  film: { assetId: string } | null;
  materials: { assetId: string; addedAt: string }[];
};
export type MaterialsOp =
  | { op: "film"; assetId: string | null }
  | { op: "add"; assetIds: string[] }
  | { op: "remove"; assetId: string };

export const MATERIALS_LIMIT = 200;
const FILE = "materials.nami.json";
const ID = /^[A-Za-z0-9_-]{1,64}$/;

export function emptyMaterials(): Materials {
  return { schemaVersion: 1, version: 0, updatedAt: "", film: null, materials: [] };
}
function assetId(v: unknown) {
  if (typeof v !== "string" || !ID.test(v)) throw new Error("Invalid asset id");
  return v;
}
export function validateMaterials(v: any): Materials {
  if (!v || typeof v !== "object") throw new Error("Invalid materials file");
  if (v.schemaVersion !== 1)
    throw new Error(Number(v.schemaVersion) > 1 ? "A newer NamiCut saved this project's materials. Update NamiCut to change them." : "Invalid materials file");
  if (!Number.isSafeInteger(v.version) || v.version < 0) throw new Error("Invalid materials file");
  if (!Array.isArray(v.materials) || v.materials.length > MATERIALS_LIMIT) throw new Error("Invalid materials file");
  const film = v.film == null ? null : { assetId: assetId(v.film.assetId) };
  const materials = v.materials.map((m: any) => ({ assetId: assetId(m?.assetId), addedAt: typeof m?.addedAt === "string" ? m.addedAt : "" }));
  if (new Set(materials.map((m: { assetId: string }) => m.assetId)).size !== materials.length) throw new Error("Invalid materials file");
  return { schemaVersion: 1, version: v.version, updatedAt: typeof v.updatedAt === "string" ? v.updatedAt : "", film, materials };
}
/** Applies edits in order. Adding something already listed does nothing; the film is never also a material. */
export function applyMaterialsOps(m: Materials, ops: MaterialsOp[], now = new Date().toISOString()): Materials {
  let next: Materials = { ...m, film: m.film && { ...m.film }, materials: [...m.materials] };
  for (const op of ops) {
    if (op?.op === "film") {
      const id = op.assetId === null ? null : assetId(op.assetId);
      next.film = id ? { assetId: id } : null;
      if (id) next.materials = next.materials.filter((x) => x.assetId !== id);
    } else if (op?.op === "add") {
      if (!Array.isArray(op.assetIds)) throw new Error("add needs assetIds");
      for (const raw of op.assetIds) {
        const id = assetId(raw);
        if (next.film?.assetId === id) throw new Error("That file is the filmed video. Replace the filmed video instead.");
        if (next.materials.some((x) => x.assetId === id)) continue;
        if (next.materials.length >= MATERIALS_LIMIT) throw new Error(`Materials hold up to ${MATERIALS_LIMIT} files`);
        next.materials.push({ assetId: id, addedAt: now });
      }
    } else if (op?.op === "remove") {
      const id = assetId(op.assetId);
      next.materials = next.materials.filter((x) => x.assetId !== id);
    } else throw new Error(`Unknown materials edit: ${String((op as any)?.op)}`);
  }
  return validateMaterials(next);
}

// One write at a time per project folder, so two saves can't both pass the version check.
const queue = new Map<string, Promise<unknown>>();
function serial<T>(dir: string, fn: () => Promise<T>): Promise<T> {
  const work = (queue.get(dir) ?? Promise.resolve()).then(fn);
  const tail = work.catch(() => {});
  queue.set(dir, tail);
  void tail.then(() => { if (queue.get(dir) === tail) queue.delete(dir); });
  return work;
}
export async function readMaterials(dir: string): Promise<Materials> {
  const file = path.join(dir, FILE);
  try {
    return validateMaterials(JSON.parse(await fs.readFile(await confined(dir, file), "utf8")));
  } catch (e: any) {
    if (e.code === "ENOENT") return emptyMaterials();
    throw e;
  }
}
/** Applies edits against `version`; a stale version is refused. Saved with a temp file and rename. */
export function editMaterials(dir: string, ops: MaterialsOp[], version: number): Promise<Materials> {
  return serial(dir, async () => {
    const before = await readMaterials(dir);
    if (version !== before.version) throw new Error("Materials changed. Refresh and try again.");
    const now = new Date().toISOString();
    const next = { ...applyMaterialsOps(before, ops, now), version: before.version + 1, updatedAt: now };
    await atomic(path.join(dir, FILE), next);
    return next;
  });
}
/** Edits against whatever is current (for the app's own steps, e.g. after a copy finishes). */
export async function updateMaterials(dir: string, ops: MaterialsOp[]): Promise<Materials> {
  for (let i = 0; ; i++) {
    const { version } = await readMaterials(dir);
    try {
      return await editMaterials(dir, ops, version);
    } catch (e) {
      if (i >= 4 || !/Materials changed/.test(String(e))) throw e;
    }
  }
}

type Footage = Pick<Project, "assets" | "takes" | "clips">;
const isVideo = (p: Footage, id: string | undefined) => !!id && p.assets.some((a) => a.id === id && a.kind === "video");
/** The file a take gives as the filmed video: its camera, else its screen, else its first video (what Record picks). */
export function takeFilm(p: Footage, take: Take): string | null {
  const role = (r: string) => take.capture?.sources.find((s) => s.role === r && isVideo(p, s.assetId))?.assetId;
  return role("camera") || role("screen") || take.assetIds.find((id) => isVideo(p, id)) || null;
}
/**
 * For a project with no filmed video yet but footage on its timeline (an older recorded or imported project):
 * the footage the Page offers to use. The first take that is on the timeline, as Record would pick; with no
 * takes on the timeline, the first video on it. Null when a film is set or nothing is on the timeline.
 */
export function suggestedFilm(p: Footage, m: Pick<Materials, "film">): string | null {
  if (m.film) return null;
  const used = new Set(p.clips.map((c) => c.assetId).filter(Boolean));
  for (const take of p.takes) {
    if (!take.assetIds.some((id) => used.has(id))) continue;
    const pick = takeFilm(p, take);
    if (pick && used.has(pick)) return pick;
  }
  const first = [...p.clips].sort((a, b) => a.start - b.start).find((c) => isVideo(p, c.assetId));
  return first?.assetId ?? null;
}
