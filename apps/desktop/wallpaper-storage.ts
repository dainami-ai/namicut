import { promises as fs } from "node:fs";
import path from "node:path";
import { wallpaperFormats } from "../../packages/project-core/backgrounds";
import { DEFAULT_WALLPAPER, premiumWallpapers } from "../../packages/project-core/wallpaper-library";
import type { WallpaperOriginals } from "./wallpaper-originals";

export type WallpaperUsage = {
  bytes: number;
  missing: number;
  pinned: boolean;
  progress?: number;
  error?: string;
};

async function info(file: string) {
  return fs.lstat(file).catch((e: NodeJS.ErrnoException) => {
    if (e.code !== "ENOENT") throw e;
    return null;
  });
}

async function freeBytes(directory: string) {
  const { bavail, bsize } = await fs.statfs(directory);
  return bavail * bsize;
}

export class WallpaperStorage {
  private verified = new Map<string, string>();
  private readonly entries;
  private readonly pin;
  private job?: AbortController;
  private progress = 0;
  private changing = false;
  private error?: string;
  get clearing() { return this.changing; }

  constructor(private files: WallpaperOriginals, private refresh: () => void,
    designs = premiumWallpapers, private space = freeBytes) {
    this.pin = path.join(files.cache, ".keep-offline");
    this.entries = designs.filter(d => d.id !== DEFAULT_WALLPAPER).flatMap(d =>
      wallpaperFormats.map(format => ({
        id: d.id, format, bytes: d.variants[format].bytes,
        file: path.join(files.cache, d.variants[format].sha256 + ".webp"),
      })));
  }

  // Never traverse the profile or project tree. Only this catalogue's known
  // regular files in a real cache directory are eligible for removal.
  private async directory() {
    const stat = await info(this.files.cache);
    if (stat && !stat.isDirectory()) throw Error("Invalid wallpaper cache");
    return !!stat;
  }

  private async usage(): Promise<WallpaperUsage> {
    const exists = await this.directory();
    const names = new Set(exists ? await fs.readdir(this.files.cache) : []);
    let bytes = 0, missing = 0;
    for (const entry of this.entries) {
      const stat = names.has(path.basename(entry.file)) && await info(entry.file);
      if (stat && stat.isFile()) bytes += stat.size;
      if (stat && stat.isFile() && stat.size === entry.bytes) {
        const stamp = [stat.ino, stat.ctimeMs, stat.mtimeMs].join("-");
        if (this.verified.get(entry.file) === stamp) continue;
        try {
          await this.files.local(entry.id, entry.format);
          this.verified.set(entry.file, stamp);
          continue;
        } catch { /* A damaged file needs a fresh download, even at the correct size. */ }
      }
      missing += entry.bytes;
    }
    return { bytes, missing, pinned: !!(exists && await info(this.pin)), error: this.error };
  }

  async run(action: string, selecting = false): Promise<WallpaperUsage | null> {
    if (!this.files.onDemand) return null;
    if (action === "cancel") this.job?.abort();
    if (this.job) {
      if (action !== "status" && action !== "cancel") throw Error("Wallpaper download in progress");
      return { bytes: 0, missing: 0, pinned: false, progress: this.progress };
    }
    if (action === "status" || action === "cancel") return this.usage();
    if (this.changing) throw Error("Wallpaper storage is busy");
    this.error = undefined;
    if (action === "download") {
      const job = this.job = new AbortController();
      this.progress = 0;
      void this.download(job).finally(() => {
        this.job = undefined;
        this.refresh();
      });
      return { bytes: 0, missing: 0, pinned: false, progress: 0 };
    }
    if (action !== "clear" && action !== "unpin") throw Error("Unknown wallpaper action");
    if (selecting || this.files.busy) throw Error("A wallpaper is in use");
    this.changing = true;
    try {
      if (await this.directory()) {
        if (action === "unpin") await fs.rm(this.pin, { force: true });
        else {
          if (await info(this.pin)) throw Error("Offline wallpapers are protected");
          for (const entry of this.entries) {
            if ((await info(entry.file))?.isFile()) await fs.unlink(entry.file);
          }
        }
      }
      return await this.usage();
    } finally {
      this.changing = false;
      this.refresh();
    }
  }

  private async download(job: AbortController) {
    try {
      const { missing } = await this.usage();
      job.signal.throwIfAborted();
      await fs.mkdir(this.files.cache, { recursive: true });
      if (missing && await this.space(this.files.cache) < missing + 16 * 1024 * 1024) {
        this.error = "Free up space and try again.";
        return;
      }
      let next = 0, complete = 0;
      const worker = async () => {
        while (next < this.entries.length) {
          const { id, format } = this.entries[next++];
          await this.files.resolve(id, format, job.signal);
          this.progress = Math.floor(++complete * 100 / this.entries.length);
        }
      };
      await Promise.all([worker(), worker()]);
      job.signal.throwIfAborted();
      await fs.writeFile(this.pin, "", { flag: "wx" }).catch((e: NodeJS.ErrnoException) => {
        if (e.code !== "EEXIST") throw e;
      });
    } catch {
      if (!job.signal.aborted) this.error = "Download interrupted. Retry to finish the collection.";
      job.abort();
    }
  }
}
