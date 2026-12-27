// Small file rules that differ between Mac and Windows. No imports from the rest of the app.
import { createReadStream, createWriteStream, promises as fs, renameSync } from "node:fs";
import path from "node:path";
import { Transform } from "node:stream";
import { pipeline } from "node:stream/promises";

/** Is `file` the folder `root` or something in it? Both must be absolute. Also right for a drive root (D:\). */
export function inside(root: string, file: string, p: Pick<typeof path, "relative" | "isAbsolute" | "sep"> = path) {
  const rel = p.relative(root, file);
  return !p.isAbsolute(rel) && rel !== ".." && !rel.startsWith(".." + p.sep);
}
/** The same place? Windows does not tell big and small letters apart: a shortcut may say NamiCut where the disk says namicut. */
export const samePath = (a: string, b: string, p: Pick<typeof path, "relative"> = path) => p.relative(a, b) === "";

const BUSY = new Set(["EPERM", "EACCES", "EBUSY"]);
/** Windows refuses a rename while a virus scanner, the search index or OneDrive holds the file open. That passes, so try again for about two seconds. */
export async function retryBusy<T>(work: () => T | Promise<T>, windows = process.platform === "win32", wait = 50): Promise<T> {
  for (let delay = wait; ; delay *= 1.5) {
    try {
      return await work();
    } catch (error: any) {
      if (!windows || !BUSY.has(error?.code) || delay > wait * 14) throw error;
      await new Promise((done) => setTimeout(done, delay));
    }
  }
}
/** Put a finished file or folder in its place. */
export const moveFile = (from: string, to: string) => retryBusy(() => fs.rename(from, to));
/** The same, with a last check that runs in the same step as the rename, on every try. */
export const moveFileChecked = (from: string, to: string, check: () => void) =>
  retryBusy(() => { check(); renameSync(from, to); });

/** A plain copy that says how far it is. Never replaces a file. */
export async function copyWithProgress(from: string, to: string, onBytes: (bytes: number) => void, signal?: AbortSignal) {
  let bytes = 0;
  const count = new Transform({
    transform(chunk: Buffer, _, next) { onBytes((bytes += chunk.length)); next(null, chunk); },
  });
  await pipeline(createReadStream(from, { highWaterMark: 1 << 20 }), count, createWriteStream(to, { flags: "wx" }), { signal });
}
