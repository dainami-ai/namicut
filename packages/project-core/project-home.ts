import { resolveAssetFile } from "./linked-media";
import type { AssetRoot } from "./asset-roots";
import { promises as fs } from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { atomic, confined } from "./store";
import type { Project } from "./index";
import { STAGES, emptyDraft, type PublishDraft } from "./home-types";
import { validatePage, emptyPage, applyPageOps, type Page, type PageOp, type PageApp, type Author } from "./page";
import { validatePack, packFromDraft, applyPackOps, type Pack, type PackOp } from "./publish-pack";
export { STAGES, emptyDraft, type PublishDraft } from "./home-types";
export async function readDraft(dir: string): Promise<PublishDraft> {
  try {
    const v = JSON.parse(
      await fs.readFile(
        await confined(dir, path.join(dir, "publish.nami.json")),
        "utf8",
      ),
    );
    if (
      !Number.isSafeInteger(v.version) ||
      v.version < 0 ||
      !STAGES.includes(v.stage) ||
      [
        "title",
        "description",
        "caption",
        "tags",
        "brief",
        "copyFolder",
        "updatedAt",
      ].some((k) => typeof v[k] !== "string") ||
      !Array.isArray(v.checklist) ||
      v.checklist.some((s: unknown) => typeof s !== "string")
    )
      throw new Error("Invalid publishing draft");
    return v;
  } catch (e: any) {
    if (e.code === "ENOENT") return emptyDraft();
    throw e;
  }
}
export function saveDraft(
  dir: string,
  changes: Partial<PublishDraft>,
  version: number,
) {
  return serial(dir + "#publish", () => writeDraft(dir, changes, version));
}
async function writeDraft(
  dir: string,
  changes: Partial<PublishDraft>,
  version: number,
) {
  const before = await readDraft(dir);
  if (version !== before.version)
    throw new Error("Publishing draft changed. Refresh before saving.");
  const next = {
    ...before,
    ...changes,
    version: before.version + 1,
    updatedAt: new Date().toISOString(),
  };
  if (
    !STAGES.includes(next.stage) ||
    [
      next.title,
      next.description,
      next.caption,
      next.tags,
      next.brief,
      next.copyFolder,
    ].some((v) => typeof v !== "string" || v.length > 100000) ||
    !Array.isArray(next.checklist) ||
    next.checklist.some((v) => typeof v !== "string")
  )
    throw new Error("Invalid publishing draft");
  await atomic(path.join(dir, "publish.nami.json"), next);
  return next;
}
export function renderIdentity(p: Project) {
  const {
    name,
    revision,
    updatedAt,
    createdAt,
    comments,
    scenes,
    takes,
    ...content
  } = p;
  return createHash("sha256").update(JSON.stringify(content)).digest("hex");
}
export async function projectFiles(dir: string, p: Project, roots:AssetRoot[]=[]) {
  const rows: {
    id: string;
    name: string;
    path: string;
    bytes: number;
    group: string;
    used: boolean;
    original?: string;
    missing?: boolean;
  }[] = [];
  for (const asset of p.assets) {
    try {
      const file = await resolveAssetFile(dir,asset,roots);
      rows.push({
        id: asset.id,
        name: asset.name,
        path: asset.path,
        bytes: (await fs.stat(file)).size,
        group: asset.path.startsWith("recordings/")
          ? "Recordings"
          : "Imported media",
        used:
          p.clips.some((c) => c.assetId === asset.id) ||
          p.canvas.backgroundAssetId === asset.id ||
          Object.values(p.canvas.wallpaperSet?.assets || {}).includes(
            asset.id,
          ) ||
          !!p.layouts?.some((l) =>
            Object.values(l.wallpaperSet?.assets || {}).includes(asset.id),
          ) ||
          !!p.layouts?.some((l) => l.backgroundAssetId === asset.id),
        original: asset.originalPath,
      });
    } catch {
      rows.push({
        id: asset.id,
        name: asset.name,
        path: asset.path,
        bytes: 0,
        group: "Missing media",
        used: p.clips.some((c) => c.assetId === asset.id),
        missing: true,
      });
    }
  }
  for (const group of ["motion", "exports"]) {
    async function walk(folder: string, depth = 0) {
      if (depth > 4) return;
      let entries;
      try {
        entries = await fs.readdir(await confined(dir, folder), {
          withFileTypes: true,
        });
      } catch (e: any) {
        if (e.code === "ENOENT") return;
        throw e;
      }
      for (const e of entries) {
        if (e.isSymbolicLink()) continue;
        const file = path.join(folder, e.name);
        if (e.isDirectory()) await walk(file, depth + 1);
        else if (e.isFile() && !e.name.includes(".partial"))
          rows.push({
            id: path.relative(dir, file),
            name: e.name,
            path: path.relative(dir, file),
            bytes: (await fs.stat(file)).size,
            group: group === "motion" ? "Motion" : "Exports",
            used: true,
          });
      }
    }
    await walk(path.join(dir, group));
  }
  return rows;
}
// One write at a time per project folder, so two saves can't both pass the version check.
const pageQueue = new Map<string, Promise<unknown>>();
function serial<T>(dir: string, fn: () => Promise<T>): Promise<T> {
  const work = (pageQueue.get(dir) ?? Promise.resolve()).then(fn);
  const tail = work.catch(() => {});
  pageQueue.set(dir, tail);
  void tail.then(() => { if (pageQueue.get(dir) === tail) pageQueue.delete(dir); });
  return work;
}
export async function readPage(dir: string): Promise<Page> {
  const file = path.join(dir, "page.nami.json");
  try {
    return validatePage(JSON.parse(await fs.readFile(await confined(dir, file), "utf8")));
  } catch (e: any) {
    if (e.code === "ENOENT") return emptyPage();
    throw e;
  }
}
const STALE = "This page changed. Refresh before saving.";
/** Replaces the page (the app's autosave). Rejects a stale version. */
export function savePage(dir: string, next: { madeFor: unknown; blocks: unknown }, version: number): Promise<Page> {
  return serial(dir, async () => {
    const before = await readPage(dir);
    if (version !== before.version) throw new Error(STALE);
    const page = validatePage({ ...before, madeFor: next.madeFor, blocks: next.blocks, version: before.version + 1, updatedAt: new Date().toISOString() });
    await atomic(path.join(dir, "page.nami.json"), page);
    return page;
  });
}
/** Applies block edits (agents). Rejects a stale version. */
export function editPage(dir: string, ops: PageOp[], version: number, author: Author): Promise<Page> {
  return serial(dir, async () => {
    const before = await readPage(dir);
    if (version !== before.version) throw new Error(STALE + " Call editor_page_read for the current version.");
    const page = { ...applyPageOps(before, ops, author), version: before.version + 1, updatedAt: new Date().toISOString() };
    await atomic(path.join(dir, "page.nami.json"), page);
    return page;
  });
}
/** Copies a file into page-files/ under a fresh name. The original is never moved or changed. */
export function addPageFile(dir: string, name: string, data: Uint8Array | { from: string }) {
  return addFile(dir, "page-files", name, data);
}
/** Copies a cover image into publish-files/ under a fresh name. */
export function addPublishFile(dir: string, name: string, data: Uint8Array | { from: string }) {
  return addFile(dir, "publish-files", name, data);
}
async function addFile(dir: string, sub: "page-files" | "publish-files", name: string, data: Uint8Array | { from: string }) {
  const clean = path.basename(String(name)).replace(/[^\w.\- ]+/g, "_").replace(/^\.+/, "").slice(-120) || "file";
  const folder = path.join(dir, sub);
  await fs.mkdir(folder, { recursive: true });
  await confined(dir, folder);
  const ext = path.extname(clean), stem = clean.slice(0, clean.length - ext.length);
  for (let n = 0; n < 1000; n++) {
    const file = path.join(folder, n ? `${stem}-${n + 1}${ext}` : clean);
    try {
      if ("from" in data) await fs.copyFile(data.from, file, fs.constants.COPYFILE_EXCL);
      else await fs.writeFile(file, data, { flag: "wx" });
      return { path: sub + "/" + path.basename(file), name: clean };
    } catch (e: any) {
      if (e.code !== "EEXIST") throw e;
    }
  }
  throw new Error("Too many files with that name");
}
/** Resolves a page-files/ path for showing it, refusing anything outside the folder. */
export async function pageFile(dir: string, rel: string) {
  if (!/^page-files\/[^/\\]+$/.test(rel) || rel.includes("..")) throw new Error("Not a page file");
  return confined(path.join(dir, "page-files"), path.join(dir, rel));
}
/** Resolves a publish-files/ path (covers), refusing anything outside the folder. */
export async function publishFile(dir: string, rel: string) {
  if (!/^publish-files\/[^/\\]+$/.test(rel) || rel.includes("..")) throw new Error("Not a publishing file");
  return confined(path.join(dir, "publish-files"), path.join(dir, rel));
}
/** The pack, or (before its first save) the old draft shown as a pack. Old fields are never changed. */
export async function readPack(dir: string, madeFor: PageApp[]): Promise<{ pack: Pack; migrated: boolean }> {
  const draft = await readDraft(dir);
  if (draft.pack) return { pack: validatePack(draft.pack), migrated: false };
  return { pack: packFromDraft(draft, madeFor), migrated: true };
}
const PACK_STALE = "The publishing pack changed. Refresh before saving.";
/** Saves the whole pack (the app's autosave), checked against pack.version. */
export function savePack(dir: string, pack: unknown, version: number): Promise<Pack> {
  return serial(dir + "#publish", async () => {
    const draft = await readDraft(dir);
    const current = draft.pack ? validatePack(draft.pack).version : 0;
    if (version !== current) throw new Error(PACK_STALE);
    const next = validatePack({ ...(pack as object), version: current + 1, updatedAt: new Date().toISOString() });
    await atomic(path.join(dir, "publish.nami.json"), { ...draft, pack: next });
    return next;
  });
}
/** Applies pack edits (agents), checked against pack.version. */
export function editPack(dir: string, madeFor: PageApp[], ops: PackOp[], version: number, author: Author, exportIds: string[], prepare?: (p: Pack) => Promise<Pack>): Promise<Pack> {
  return serial(dir + "#publish", async () => {
    const draft = await readDraft(dir);
    const before = draft.pack ? validatePack(draft.pack) : packFromDraft(draft, madeFor);
    if (version !== before.version) throw new Error(PACK_STALE + " Call editor_publish_read for the current version.");
    let next = ops.length ? applyPackOps(before, ops, author, exportIds) : before;
    if (prepare) next = await prepare(next);
    next = validatePack({ ...next, version: before.version + 1, updatedAt: new Date().toISOString() });
    await atomic(path.join(dir, "publish.nami.json"), { ...draft, pack: next });
    return next;
  });
}
