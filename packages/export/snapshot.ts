import { promises as fs, constants } from "node:fs";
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
) {
  const p = structuredClone(project),
    files: SnapshotFile[] = [];
  const clips = p.clips.filter(
    (c) => c.start < range.end && c.start + c.duration > range.start,
  );
  const used = new Set(clips.map((c) => c.assetId));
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
  scan(p.canvas);
  scan(p.layouts);
  async function pin(source: string, target: string, hash?: string) {
    const st = await fs.stat(source);
    if (!st.isFile()) throw new Error("Export source is not a file");
    if (files.some((f) => f.target === target)) return;
    files.push({ source, target, size: st.size, mtimeMs: st.mtimeMs, hash });
  }
  for (const a of p.assets.filter((a) => used.has(a.id))) {
    const source = await resolveAssetFile(dir, a, roots),
      target = `media/${a.id}${path.extname(source)}`;
    await pin(source, target, a.linked?.hash);
    a.path = target;
    delete a.linked;
  }
  const motionIds = new Set(clips.map((c) => c.motionId));
  for (const m of p.motions.filter((m) => motionIds.has(m.id)))
    if (m.package)
      for (const f of m.package.files) {
        const relative = `motion-sources/${m.package.id}/${f.path}`;
        await pin(
          await confined(dir, path.resolve(dir, relative)),
          relative,
          f.hash,
        );
      }
  // Original timing is retained: rendering a range must not restart entrances or animation cues.
  // Retain timing/binding metadata even for clips outside the export range.
  return { project: p, files };
}
export async function materializeSnapshot(
  request: ExportRequest,
  report: (p: ExportProgress) => void,
  signal: AbortSignal,
) {
  const root = path.join(request.directory, "snapshot");
  await fs.mkdir(root, { recursive: true });
  let completed = 0;
  for (const f of request.files) {
    signal.throwIfAborted();
    const target = path.resolve(root, f.target);
    if (!target.startsWith(root + path.sep))
      throw new Error("Snapshot dependency escapes job directory");
    const before = await fs.stat(f.source);
    if (before.size !== f.size || before.mtimeMs !== f.mtimeMs)
      throw new Error(
        "Source changed after export was queued: " + path.basename(f.source),
      );
    await fs.mkdir(path.dirname(target), { recursive: true });
    // A retry uses the same verified snapshot. Never mutate original source files.
    let exists = false;
    try {
      await fs.stat(target);
      exists = true;
    } catch {}
    if (!exists)
      await fs.copyFile(
        f.source,
        target,
        constants.COPYFILE_EXCL | constants.COPYFILE_FICLONE,
      );
    const actual = await fileHash(target),
      after = await fs.stat(f.source);
    if (
      after.size !== f.size ||
      after.mtimeMs !== f.mtimeMs ||
      (f.hash && actual !== f.hash)
    )
      throw new Error(
        "Export source changed or failed integrity verification: " +
          path.basename(f.source),
      );
    f.hash = actual;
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
