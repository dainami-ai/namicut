import { constants, createReadStream, createWriteStream, promises as fs } from "node:fs";
import path from "node:path";
import { pipeline } from "node:stream/promises";
import { uid } from "../../packages/project-core";

export type DragSource = { projectId: string } & (
  { kind: "asset" | "export" | "job"; id: string } |
  { kind: "range"; revision: number; range: { start: number; end: number } }
);
type Progress = (message: string) => void;
const DAY = 24 * 60 * 60 * 1000;

// Finder can move a dropped file. Hand off a private clone, never the source.
// On another volume stream it once, without reading the whole file into RAM.
export async function stageFile(source: string, dir: string, signal: AbortSignal, progress: Progress, name?: string) {
  const before = await fs.stat(source);
  if (!before.isFile() || !before.size) throw new Error("File unavailable");
  const safe = name && !/[\/\\:\x00-\x1f]/.test(name) && !name.startsWith(".")
    && Buffer.byteLength(name) <= 255 && path.extname(name).toLowerCase() === path.extname(source).toLowerCase();
  const file = path.join(dir, safe ? name : path.basename(source));
  signal.throwIfAborted();
  try {
    await fs.copyFile(source, file, constants.COPYFILE_EXCL | constants.COPYFILE_FICLONE_FORCE);
  } catch (e: any) {
    if (!["ENOTSUP", "ENOSYS", "EXDEV", "EINVAL", "EOPNOTSUPP"].includes(e.code)) throw e;
    const volume = await fs.statfs(dir);
    if (volume.bavail * volume.bsize < before.size + 1024 ** 3)
      throw new Error("Free up disk space before preparing this file.");
    const input = createReadStream(source, { highWaterMark: 1024 * 1024 });
    let last = -1;
    input.on("data", () => {
      const percent = Math.min(99, Math.floor(input.bytesRead * 100 / before.size));
      if (percent !== last) progress((last = percent) + "%");
    });
    await pipeline(input, createWriteStream(file, { flags: "wx", mode: 0o600 }), { signal });
  }
  const after = await fs.stat(source);
  if (before.ino !== after.ino || before.size !== after.size || before.mtimeMs !== after.mtimeMs ||
      (await fs.stat(file)).size !== before.size) throw new Error("File changed. Try again.");
  return file;
}

export class FileDrags {
  private active?: { key: string; controller: AbortController };
  private ready = new Map<string, { file: string; workspace: string; until: number }>();
  constructor(private root: string) {}

  async sweep() {
    const now = Date.now();
    for (const [key, entry] of this.ready) if (entry.until <= now) this.ready.delete(key);
    for (const name of await fs.readdir(this.root).catch(() => [])) {
      if (!/^drag-[a-f0-9-]{36}$/.test(name) || name === "drag-" + this.active?.key) continue;
      const dir = path.join(this.root, name);
      const stat = await fs.lstat(dir).catch(() => null);
      if (stat?.isDirectory() && now - stat.mtimeMs > DAY)
        await fs.rm(dir, { recursive: true, force: true }).catch(() => {});
    }
  }

  async prepare(workspace: string, key: string, build: (dir: string, signal: AbortSignal) => Promise<string>) {
    if (this.active) throw new Error("Another file is being prepared");
    if (typeof key !== "string" || !/^[a-f0-9-]{36}$/.test(key)) throw new Error("Invalid drag ID");
    const controller = new AbortController();
    this.active = { key, controller };
    const dir = path.join(this.root, "drag-" + key);
    try {
      await fs.mkdir(this.root, { recursive: true, mode: 0o700 });
      await fs.mkdir(dir, { mode: 0o700 });
      try {
        const file = await build(dir, controller.signal);
        controller.signal.throwIfAborted();
        const token = uid();
        this.ready.set(token, { workspace, file, until: Date.now() + DAY });
        return token;
      } catch (error) {
        await fs.rm(dir, { recursive: true, force: true }).catch(() => {});
        throw error;
      }
    } finally {
      this.active = undefined;
    }
  }

  cancel(key?: string) {
    if (this.active && (key === undefined || key === this.active.key)) this.active.controller.abort();
  }

  async discard(token: string) {
    const entry = this.ready.get(token);
    if (!entry) return;
    this.ready.delete(token);
    await fs.rm(path.dirname(entry.file), { recursive: true, force: true });
  }

  take(workspace: string, token: string) {
    const entry = this.ready.get(token);
    if (!entry || entry.workspace !== workspace || entry.until <= Date.now())
      throw new Error("Prepare the file again");
    this.ready.delete(token);
    const now = new Date();
    void fs.utimes(path.dirname(entry.file), now, now).catch(() => {});
    return entry.file;
  }
}
