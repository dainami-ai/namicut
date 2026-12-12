import { promises as fs } from "node:fs";
import path from "node:path";
import { atomic, confined } from "./store";
import type { Project, Take } from "./index";
import type { CaptureRole } from "./capture-take";

/**
 * A project's filmed video and its Materials (long recordings, clips, images agents search).
 * Kept in `materials.nami.json` beside the Page, so adding them never changes the Page file.
 * Items are asset ids of the project; the files themselves are ordinary imported assets.
 */
export type MaterialEntry = {
  assetId: string;
  addedAt: string;
  /** Who added it: "user", "recorded" (recorded in NamiCut) or the agent's name. Absent on older entries. */
  by?: string;
  /** The user's name for it (Rename). The file and the asset keep theirs. */
  name?: string;
  /** Files this entry used before a swap (oldest first). Shown again if the swap is undone. */
  was?: string[];
  /** Files recorded with it (camera, microphone) that go on the timeline with it as one linked set. */
  with?: string[];
  /** Recorded in NamiCut: every file of the set with its role and start on the recorder's shared clock. */
  sources?: MaterialSource[];
};
export type MaterialSource = { assetId: string; role: CaptureRole; startOffset: number };
export type Materials = {
  schemaVersion: 1;
  version: number;
  updatedAt: string;
  film: { assetId: string } | null;
  materials: MaterialEntry[];
  /** Set once older imported files have been sorted into Materials (see media-buckets). */
  sorted?: 1;
};
export type MaterialsOp =
  | { op: "film"; assetId: string | null }
  | { op: "add"; assetIds: string[]; by?: string; with?: Record<string, string[]>; name?: Record<string, string>; sources?: Record<string, MaterialSource[]> }
  | { op: "remove"; assetId: string }
  | { op: "rename"; assetId: string; name: string }
  /**
   * A file was swapped under the edit (replaceMedia): the same entry now uses `to`. An entry follows when it uses
   * `from`, or shows `from` again because its newer file is gone (an undone swap). `live`: the project's asset ids.
   */
  | { op: "swap"; from: string; to: string; live?: string[] }
  /** The one-time sort of older imported files is done; `was` lists the files each kept entry replaced. */
  | { op: "sorted"; was?: Record<string, string[]> };

export const MATERIALS_LIMIT = 1000;
const FILE = "materials.nami.json";
const ID = /^[A-Za-z0-9_-]{1,64}$/;
const ROLES: CaptureRole[] = ["screen", "camera", "microphone", "systemAudio"];
function sourcesOf(v: unknown): MaterialSource[] | undefined {
  if (!Array.isArray(v) || !v.length) return undefined;
  const out = v.slice(0, 8).flatMap((s: any) =>
    s && ID.test(String(s.assetId)) && ROLES.includes(s.role) && Number.isSafeInteger(s.startOffset) && s.startOffset >= 0
      ? [{ assetId: String(s.assetId), role: s.role as CaptureRole, startOffset: s.startOffset as number }] : []);
  return out.length ? out : undefined;
}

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
  const ids = (x: unknown) => (Array.isArray(x) && x.length ? x.slice(-100).map(assetId) : undefined);
  const materials: MaterialEntry[] = v.materials.map((m: any) => {
    const entry: MaterialEntry = { assetId: assetId(m?.assetId), addedAt: typeof m?.addedAt === "string" ? m.addedAt : "" };
    if (typeof m?.by === "string" && m.by.trim()) entry.by = m.by.trim().slice(0, 80);
    if (typeof m?.name === "string" && m.name.trim()) entry.name = m.name.trim().slice(0, 200);
    const was = ids(m?.was), with_ = ids(m?.with);
    if (was) entry.was = was;
    if (with_) entry.with = with_;
    const sources = sourcesOf(m?.sources);
    if (sources) entry.sources = sources;
    return entry;
  });
  if (new Set(materials.map((m) => m.assetId)).size !== materials.length) throw new Error("Invalid materials file");
  return { schemaVersion: 1, version: v.version, updatedAt: typeof v.updatedAt === "string" ? v.updatedAt : "", film, materials, ...(v.sorted === 1 ? { sorted: 1 as const } : {}) };
}
/** Applies edits in order. Adding something already listed does nothing; the film is never also a material. */
export function applyMaterialsOps(m: Materials, ops: MaterialsOp[], now = new Date().toISOString()): Materials {
  let next: Materials = { ...m, film: m.film && { ...m.film }, materials: m.materials.map((x) => ({ ...x })) };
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
        const with_ = op.with?.[id]?.map(assetId);
        const name = String(op.name?.[id] ?? "").trim().slice(0, 200), sources = sourcesOf(op.sources?.[id]);
        next.materials.push({ assetId: id, addedAt: now, ...(op.by ? { by: op.by } : {}), ...(name ? { name } : {}),
          ...(with_?.length ? { with: with_ } : {}), ...(sources ? { sources } : {}) });
      }
    } else if (op?.op === "remove") {
      const id = assetId(op.assetId);
      next.materials = next.materials.filter((x) => x.assetId !== id);
    } else if (op?.op === "rename") {
      const id = assetId(op.assetId), entry = next.materials.find((x) => x.assetId === id);
      if (!entry) throw new Error("That file isn't in Materials");
      const name = String(op.name ?? "").trim();
      if (name) entry.name = name.slice(0, 200);
      else delete entry.name;
    } else if (op?.op === "swap") {
      const from = assetId(op.from), to = assetId(op.to), live = Array.isArray(op.live) ? new Set(op.live) : null;
      if (next.film?.assetId === from) next.film = { assetId: to };
      for (const x of next.materials) {
        // Shown as `from`: its own file, or an earlier one after its newer file left the project.
        const shows = x.assetId === from || (!!live && !live.has(x.assetId) && x.was?.includes(from)
          && [...x.was].reverse().find((w) => live.has(w)) === from);
        if (shows) {
          const gone = x.assetId === from ? [] : [x.assetId];
          x.was = [...(x.was ?? []).filter((w) => w !== to && w !== from && !gone.includes(w)), ...gone, from].slice(-100);
          x.assetId = to;
        }
        if (x.with?.includes(from)) x.with = x.with.map((w) => (w === from ? to : w));
        if (x.sources?.some((s) => s.assetId === from)) x.sources = x.sources.map((s) => (s.assetId === from ? { ...s, assetId: to } : s));
      }
    } else if (op?.op === "sorted") {
      next.sorted = 1;
      for (const [id, ids] of Object.entries(op.was ?? {})) {
        const entry = next.materials.find((x) => x.assetId === id);
        if (entry) entry.was = [...new Set([...(entry.was ?? []), ...ids.map(assetId)])].slice(-100);
      }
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
/**
 * Two asset records were merged into one (see dedupe-assets): every id in `map` becomes its kept id, and an
 * entry that now repeats another is dropped. Writes only when something changed.
 */
export function repointMaterials(dir: string, map: Record<string, string>): Promise<Materials | null> {
  return serial(dir, async () => {
    const before = await readMaterials(dir);
    const to = (id: string) => map[id] ?? id, ids = (xs?: string[]) => xs && [...new Set(xs.map(to))];
    const seen = new Set<string>(), materials: MaterialEntry[] = [];
    for (const x of before.materials) {
      const id = to(x.assetId);
      if (seen.has(id)) continue;
      seen.add(id);
      materials.push({ ...x, assetId: id, ...(x.was ? { was: ids(x.was) } : {}), ...(x.with ? { with: ids(x.with) } : {}),
        ...(x.sources ? { sources: x.sources.map((s) => ({ ...s, assetId: to(s.assetId) })) } : {}) });
    }
    const film = before.film && { assetId: to(before.film.assetId) };
    const next = { ...before, film, materials: materials.filter((x) => x.assetId !== film?.assetId) };
    if (JSON.stringify(next) === JSON.stringify(before)) return null;
    const now = new Date().toISOString();
    const saved = validateMaterials({ ...next, version: before.version + 1, updatedAt: now });
    await atomic(path.join(dir, FILE), saved);
    return saved;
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
