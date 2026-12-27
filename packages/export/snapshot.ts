import { footageOf } from "../project-core/motion-bindings";
import { canvasFade, evaluatedCanvas, layoutBoundaries } from "../project-core/layouts";
import { promises as fs } from "node:fs";
import { copyWorkingFile, LARGE_INPUT } from "./working-copy";
import path from "node:path";
import type { Project } from "../project-core";
import type { AssetRoot } from "../project-core/asset-roots";
import { resolveAssetFile, fileHash } from "../project-core/linked-media";
import { confined, atomic } from "../project-core/store";
import type {
  ExportRange,
  SnapshotFile,
  ExportRequest,
  ExportProgress,
} from "./types";
/** Resolve permissions and identities at acceptance; copying/hashing happens in the isolated worker. */
export async function planSnapshot(
  project: Project,
  dir: string,
  roots: AssetRoot[],
  range: ExportRange,
  draft?: { motionIds: string[]; directory: string },
  options?: { videoOnly?: boolean },
) {
  const p = structuredClone(project),
    files: SnapshotFile[] = [];
  const assetById = new Map(p.assets.map((a) => [a.id, a]));
  const trackById = new Map(p.tracks.map((t) => [t.id, t]));
  const clips = p.clips.filter((c) => {
    if (c.start >= range.end || c.start + c.duration <= range.start) return false;
    if (!options?.videoOnly) return true;
    if (trackById.get(c.trackId)?.hidden) return false;
    if (c.sourceStream === "audio") return false;
    if (!c.motionId && assetById.get(c.assetId || "")?.kind === "audio") return false;
    return true;
  });
  const used = new Set(clips.map((c) => c.assetId));
  for (const c of clips) if (c.denoise?.enabled) used.add(c.denoise.voiceId);
  for (const m of p.motions) if (clips.some(c => c.motionId === m.id))
    for (const ref of footageOf(p, m)) used.add(ref.assetId);
  const scan = (v: unknown) => {
    if (!v || typeof v !== "object") return;
    for (const [k, x] of Object.entries(v)) {
      if (k === "backgroundAssetId" && typeof x === "string") used.add(x);
      // Premium wallpapers: every format's image (the export may resize the canvas).
      else if (k === "wallpaperSet" && x && typeof x === "object")
        for (const id of Object.values((x as { assets?: Record<string, string> }).assets || {})) used.add(id);
      else if (typeof x === "object") scan(x);
    }
  };
  if (options?.videoOnly) {
    const boundaries = layoutBoundaries(p, range.start, range.end);
    for (const start of boundaries.slice(0, -1)) {
      scan(evaluatedCanvas(p, start));
      const fade = canvasFade(p, start);
      if (fade) scan(fade.from);
    }
  } else {
    scan(p.canvas);
    scan(p.layouts);
  }
  // Mask files (a cut-out read as a mask) go along too; a missing one is left for the export to explain.
  const masks = new Set(clips.flatMap((c) => [...(c.masks ?? []), ...(c.effects ?? []).flatMap((e) => e.masks ?? [])])
    .flatMap((m) => (m.source.kind === "file" && !used.has(m.source.assetId) ? [m.source.assetId] : [])));
  async function pin(source: string, target: string, hash?: string) {
    const st = await fs.stat(source);
    if (!st.isFile()) throw new Error("Export source is not a file");
    if (files.some((f) => f.target === target)) return;
    files.push({ source, target, size: st.size, mtimeMs: st.mtimeMs, hash });
  }
  for (const a of p.assets.filter((a) => used.has(a.id) || masks.has(a.id))) {
    const source = masks.has(a.id) ? await resolveAssetFile(dir, a, roots).catch(() => null) : await resolveAssetFile(dir, a, roots);
    if (!source) { a.path = `missing/${a.id}`; continue; }
    const target = `media/${a.id}${path.extname(source)}`;
    await pin(source, target, a.linked?.hash);
    a.path = target;
    delete a.linked;
  }
  // Browser pointers are separate from the video. Pin only the used takes, under
  // generated names, so frame checks, previews and exports all see the same path.
  for (const [index, take] of p.takes.entries()) {
    const capture = take.capture;
    if (capture?.clock !== "browser" || !capture.cursor || !capture.sources.some(s => used.has(s.assetId))) continue;
    const relative = capture.cursor.path;
    if (!/^media\/[a-zA-Z0-9_-]+\.cursor\.json$/.test(relative)) throw new Error("Invalid browser pointer file");
    const target = `pointers/${index}.cursor.json`;
    await pin(await confined(dir, path.resolve(dir, relative)), target);
    capture.cursor.path = target;
  }
  const motionIds = new Set(clips.map((c) => c.motionId));
  for (const m of p.motions.filter((m) => motionIds.has(m.id)))
    if (m.package)
      for (const f of m.package.files) {
        const relative = `motion-sources/${m.package.id}/${f.path}`;
        const sourceRoot = draft?.motionIds.includes(m.id) ? draft.directory : dir;
        await pin(
          await confined(sourceRoot, path.resolve(sourceRoot, relative)),
          relative,
          f.hash,
        );
      }
  // Original timing is retained: rendering a range must not restart entrances or animation cues.
  // Retain timing/binding metadata even for clips outside the export range.
  return { project: p, files };
}
/** Files at least this big are pointed to instead of copied when they sit on another drive. */
export const LINK_MIN_BYTES = LARGE_INPUT;
/**
 * A big file on another drive (for example a Nami Cloud folder, which downloads on demand) is pointed to, not copied:
 * copying a 3 GB film to export 20 seconds downloads and duplicates all of it. Large same-volume inputs try native cloning.
 * Small inputs are copied directly. NamiCut never changes source media; linked files are checked for changes
 * before and after rendering instead.
 */
export function shouldLinkSnapshotFile(size: number, sourceDevice: number, snapshotDevice: number) {
  return size >= LINK_MIN_BYTES && sourceDevice !== snapshotDevice;
}
/** Windows only lets administrators (or developer mode) make file links. Without one the file is copied. */
export async function pointTo(source: string, target: string, symlink: (a: string, b: string) => Promise<void> = fs.symlink) {
  try { await symlink(source, target); return true; }
  catch (error: any) { if (error?.code === "EPERM") return false; throw error; }
}
export async function materializeSnapshot(
  request: ExportRequest,
  report: (p: ExportProgress) => void,
  signal: AbortSignal,
  options: { link?: (f: SnapshotFile, source: import("node:fs").Stats, snapshotDevice: number) => boolean } = {},
) {
  const root = path.join(request.directory, "snapshot");
  await fs.mkdir(root, { recursive: true });
  const snapshotDevice = (await fs.stat(root)).dev;
  const link = options.link ?? ((f: SnapshotFile, st: import("node:fs").Stats, dev: number) => shouldLinkSnapshotFile(f.size, st.dev, dev));
  let completed = 0;
  for (const f of request.files) {
    signal.throwIfAborted();
    const target = path.resolve(root, f.target);
    if (!target.startsWith(root + path.sep))
      throw new Error("Snapshot dependency escapes job directory");
    const before = await fs.stat(f.source).catch((error) => {
      if (request.job.retryOf && error.code === "ENOENT")
        throw new Error("Reconnect or restore the original file to retry: " + path.basename(f.source));
      throw error;
    });
    if (before.size !== f.size || before.mtimeMs !== f.mtimeMs)
      throw new Error(
        "Source changed after export was queued: " + path.basename(f.source),
      );
    await fs.mkdir(path.dirname(target), { recursive: true });
    // A retry uses the same verified snapshot. Never mutate original source files.
    let exists = false;
    try {
      await fs.lstat(target);
      exists = true;
    } catch {}
    // Reading a very big file takes minutes. Say how far it is, or the export looks stuck and is stopped.
    let told = 0;
    const share = (from: number, to: number) => (bytes: number) => {
      const part = from + (to - from) * Math.min(1, bytes / Math.max(1, f.size));
      if (part - told < 0.01) return;
      told = part;
      report({ stage: "preparing", message: "Preparing files", completed: completed + part, total: request.files.length, unit: "files" });
    };
    const pointed = !exists && link(f, before, snapshotDevice) && await pointTo(f.source, target);
    if (pointed) f.linked = true;
    else if (!exists)
      await copyWorkingFile(f.source, target, f.size, before.dev === snapshotDevice, undefined, share(0, 0.5), signal);
    else if ((await fs.lstat(target)).isSymbolicLink()) f.linked = true;
    // Linked files are identified by size and modified time (reading 3 GB from the cloud to hash it would download all
    // of it); a recorded hash (deliberately linked external media) is still checked.
    const actual = f.linked && !f.hash ? undefined : await fileHash(target, share(told, 0.99)),
      after = await fs.stat(f.source);
    if (
      after.size !== f.size ||
      after.mtimeMs !== f.mtimeMs ||
      (f.hash && actual !== f.hash)
    )
      throw new Error(
        "Export source changed or failed integrity verification: " +
          path.basename(f.source) + (request.job.retryOf ? ". Restore the original or export the current edit." : ""),
      );
    if (actual) f.hash = actual;
    report({
      stage: "preparing",
      message: "Preparing files",
      completed: ++completed,
      total: request.files.length,
      unit: "files",
    });
  }
  await atomic(path.join(root, "project.nami.json"), request.project);
  await atomic(
    path.join(request.directory, "snapshot-manifest.json"),
    request.files,
  );
  return root;
}

/** After rendering: a linked source that changed while exporting fails the export instead of shipping a mixed result. */
export async function verifyLinkedSources(request: ExportRequest) {
  for (const f of request.files) {
    if (!f.linked) continue;
    const st = await fs.stat(f.source);
    if (st.size !== f.size || st.mtimeMs !== f.mtimeMs)
      throw new Error("A source file changed while exporting: " + path.basename(f.source) + ". Export again.");
  }
}
