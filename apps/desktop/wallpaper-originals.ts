import { moveFile } from "../../packages/project-core/files";
import { createHash, randomUUID } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import { ticks, uid, type Asset, type Project } from "../../packages/project-core/index";
import { operationScope } from "../../packages/project-core/operation-scope";
import { confined, type ProjectStore } from "../../packages/project-core/store";
import { DEFAULT_WALLPAPER, premiumWallpapers, type WallpaperVariant, type WallpaperDesign } from "../../packages/project-core/wallpaper-library";
import { wallpaperFormats, type WallpaperFormat, type WallpaperSelection } from "../../packages/project-core/backgrounds";
import { bundledWallpaperFile } from "./background-library";

function wallpaperVariant(id: string, format: WallpaperFormat) {
  const d = premiumWallpapers.find(d => d.id === id);
  if (!d || !wallpaperFormats.includes(format)) throw Error("Wallpaper not found");
  return d.variants[format];
}

// The catalogue pins the complete encoded image, including its dimensions.
function verified(data: Buffer, v: WallpaperVariant) {
  return data.length === v.bytes && createHash("sha256").update(data).digest("hex") === v.sha256;
}

type Transfer = { controller: AbortController; result: Promise<string>; clients: number };

export class WallpaperOriginals {
  private transfers = new Map<string, Transfer>();
  private pending = 0;
  constructor(readonly bundle: string, readonly cache: string, private origin: string, private request = fetch) {}

  get onDemand() { return !!this.origin; }
  get busy() { return this.pending > 0; }

  private file(v: WallpaperVariant) {
    return path.join(this.cache, v.sha256 + ".webp");
  }

  async available(project?: Project | null) {
    if (!this.origin) return premiumWallpapers.map(d => d.id);
    const present = new Set(await fs.readdir(this.cache).catch(() => []));
    const names = new Set<string>();
    for (const a of project?.assets || []) {
      if (a.kind !== "image" || !a.path.startsWith("media/")) continue;
      names.add(a.name);
      // Older imports used e.g. prism-08/portrait.webp. The source path is
      // a display hint only. Never open the old installation's files.
      if (a.originalPath) {
        const parts = a.originalPath.split(/[\\/]/);
        if (parts.at(-1) === a.name) names.add(parts.slice(-2).join("/"));
      }
    }
    return premiumWallpapers.filter(d => d.id === DEFAULT_WALLPAPER ||
      wallpaperFormats.every(f => present.has(path.basename(this.file(d.variants[f]))) ||
        names.has(assetName(d, f)) || names.has(d.variants[f].file))).map(d => d.id);
  }

  async local(id: string, format: WallpaperFormat) {
    const v = wallpaperVariant(id, format);
    if (!this.origin || id === DEFAULT_WALLPAPER) return bundledWallpaperFile(this.bundle, id, format);
    if (!(await fs.lstat(this.cache)).isDirectory()) throw Error("Invalid wallpaper cache");
    const file = await confined(this.cache, this.file(v));
    if ((await fs.stat(file)).size !== v.bytes || !verified(await fs.readFile(file), v)) throw Error("Wallpaper verification failed");
    return file;
  }

  async resolve(id: string, format: WallpaperFormat, signal: AbortSignal) {
    signal.throwIfAborted();
    const v = wallpaperVariant(id, format);
    try { return await this.local(id, format); }
    catch (e) { if (!this.origin || id === DEFAULT_WALLPAPER) throw e; }
    signal.throwIfAborted();
    const key = v.sha256;
    let current = this.transfers.get(key);
    if (!current) {
      const controller = new AbortController();
      // The last waiter can leave before a cancelled write finishes cleaning up.
      this.pending++;
      const result = this.download(v, controller.signal).finally(() => { this.pending--; });
      current = { controller, result, clients: 0 };
      this.transfers.set(key, current);
    }
    const job = current;
    job.clients++;
    let cancel: () => void;
    return new Promise<string>((resolve, reject) => {
      cancel = () => reject(signal.reason);
      signal.addEventListener("abort", cancel, { once: true });
      job.result.then(resolve, reject);
    }).finally(() => {
      signal.removeEventListener("abort", cancel);
      if (--job.clients === 0) {
        this.transfers.delete(key);
        job.controller.abort();
      }
    });
  }

  private async download(v: WallpaperVariant, signal: AbortSignal) {
    const response = await this.request(this.origin + "/v1/" + v.sha256 + ".webp", {
      signal: AbortSignal.any([signal, AbortSignal.timeout(30000)]), redirect: "error", credentials: "omit",
    });
    if (!response.ok || !response.body) {
      await response.body?.cancel();
      throw Error("Wallpaper unavailable");
    }
    const data = Buffer.alloc(v.bytes);
    let offset = 0;
    const stream = response.body.getReader();
    try {
      for (;;) {
        const { value, done } = await stream.read();
        if (done) break;
        if (offset + value.length > data.length) throw Error("Wallpaper too large");
        data.set(value, offset);
        offset += value.length;
      }
    } finally { await stream.cancel().catch(() => {}); }
    if (offset !== v.bytes || !verified(data, v)) throw Error("Wallpaper verification failed");
    await fs.mkdir(this.cache, { recursive: true });
    if (!(await fs.lstat(this.cache)).isDirectory()) throw Error("Invalid wallpaper cache");
    const file = this.file(v), tmp = file + "." + randomUUID() + ".part";
    try {
      await fs.writeFile(tmp, data, { flag: "wx" });
      signal.throwIfAborted();
      await moveFile(tmp, file);
      return file;
    } finally { await fs.rm(tmp, { force: true }); }
  }
}

const assetName = (design: WallpaperDesign, format: WallpaperFormat) => design.name + " (" + format + ").webp";

export async function projectOriginal(store: ProjectStore, id: string, format: WallpaperFormat) {
  const v = wallpaperVariant(id, format);
  const name = assetName(premiumWallpapers.find(d => d.id === id)!, format);
  // A portable copy may have lost its originalPath. Legacy filenames are
  // shared by many designs, so still verify the exact catalogue bytes.
  const legacyName = path.posix.basename(v.file);
  const media = path.join(store.directory, "media");
  for (const asset of store.project?.assets || []) {
    if ((asset.name !== name && asset.name !== legacyName) || asset.kind !== "image" || !asset.path.startsWith("media/")) continue;
    try {
      const file = await confined(media, path.join(store.directory, asset.path));
      if ((await fs.stat(file)).size === v.bytes && verified(await fs.readFile(file), v)) return asset;
    } catch { /* A missing project copy can be restored from the pinned source. */ }
  }
}

// A selection owns its staging files until the durable project write succeeds.
export async function installWallpaper(
  store: ProjectStore, files: WallpaperOriginals, id: string,
  projectId: string, revision: number, signal: AbortSignal, canvas: boolean,
) {
  const design = premiumWallpapers.find(d => d.id === id);
  if (!design) throw Error("Unknown wallpaper");
  const directory = store.directory;
  const check = () => {
    signal.throwIfAborted();
    if (store.directory !== directory || store.project?.id !== projectId || store.project.revision !== revision)
      throw Error("Project changed. Select the wallpaper again.");
  };
  check();

  const created: Asset[] = [];
  const assets = {} as WallpaperSelection["assets"];
  // The canvas already has its chosen format. Resolve the remaining three
  // together before copying anything to project media.
  const cancel = new AbortController();
  const combined = AbortSignal.any([signal, cancel.signal]);
  const staged: string[] = [];
  try {
    const media = await confined(directory, path.join(directory, "media"));
    const resolved = await Promise.all(wallpaperFormats.map(async format => {
      const existing = await projectOriginal(store, id, format);
      check();
      if (existing) return { format, existing };
      return { format, source: await files.resolve(id, format, combined) };
    }));
    for (const { format, existing, source } of resolved) {
      check();
      const v = design.variants[format];
      const name = assetName(design, format);
      if (existing) { assets[format] = existing.id; continue; }
      const data = await fs.readFile(source);
      if (!verified(data, v)) throw Error("Wallpaper changed during import");
      check();
      const assetId = uid(), relative = "media/" + assetId + ".webp";
      const file = path.join(media, assetId + ".webp");
      const handle = await fs.open(file, "wx");
      staged.push(file);
      try { await handle.writeFile(data); } finally { await handle.close(); }
      created.push({ id: assetId, name, path: relative, kind: "image", duration: ticks(5),
        width: v.width, height: v.height, hasAudio: false, offset: 0 });
      assets[format] = assetId;
    }
    check();
    const wallpaper = { id, version: design.version, assets };
    if (created.length || canvas) {
      await operationScope.run({ check }, () => store.commit({
        type: "import", insert: false, assets: created, ...(canvas && { wallpaper }),
      }, revision, { projectId, directory }));
    }
    return wallpaper;
  } catch (error) {
    cancel.abort();
    await Promise.all(staged.map(file => fs.rm(file, { force: true })));
    throw error;
  }
}
