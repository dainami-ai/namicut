import { promises as fs } from "node:fs";
import path from "node:path";

/** Rendered graphics kept for the next export or preview. Anything removed is drawn again when needed. */
export const MOTION_CACHE_LIMIT = 5 * 1024 ** 3;
/** Longer than any preview may run, so a file a preview just picked is never removed. Exports are covered by `busy`. */
const KEEP_MS = 60 * 60 * 1000;
/** A finished render, or the partly written file of one. Nothing else in the folder is ever touched. */
const RENDER = /^[a-f0-9]{64}\.mov(\.[a-zA-Z0-9-]+\.mov)?$/;

/** Marks a render as just used, so the least recently used ones go first. */
export async function markUsed(file: string) {
  const now = new Date();
  await fs.utimes(file, now, now).catch(() => {});
}

/**
 * Removes the least recently used renders until the folder fits the limit, and part files left by a crash.
 * Does nothing while `busy` (an export may need any of its renders until it ends).
 */
export async function trimMotionCache(
  root: string,
  busy: () => boolean,
  { limit = MOTION_CACHE_LIMIT, keepMs = KEEP_MS } = {},
) {
  const files: { file: string; size: number; used: number; part: boolean }[] = [];
  for (const name of await fs.readdir(root).catch(() => [] as string[])) {
    const match = RENDER.exec(name);
    if (!match) continue;
    const file = path.join(root, name);
    const stat = await fs.lstat(file).catch(() => null);
    if (stat?.isFile()) files.push({ file, size: stat.size, used: stat.mtimeMs, part: !!match[1] });
  }
  let total = files.reduce((n, f) => n + f.size, 0);
  let removed = 0;
  files.sort((a, b) => Number(b.part) - Number(a.part) || a.used - b.used);
  for (const f of files) {
    if (!f.part && total <= limit) continue;
    if (busy()) break;
    // Read again: a preview may have started using it since the list was made.
    const stat = await fs.lstat(f.file).catch(() => null);
    if (!stat || Date.now() - stat.mtimeMs < keepMs) continue;
    try {
      await fs.rm(f.file);
      total -= f.size;
      removed++;
    } catch { /* In use on Windows: the next sweep tries again. */ }
  }
  return { removed, bytes: total };
}
