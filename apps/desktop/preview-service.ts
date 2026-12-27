import { moveFile } from "../../packages/project-core/files";
import { promises as fs } from "node:fs";
import path from "node:path";
import { uid, type Project } from "../../packages/project-core/index";
import type { AssetRoot } from "../../packages/project-core/asset-roots";
import { planSnapshot } from "../../packages/export/snapshot";
import { planPreview, timecode, type PreviewCopy, type PreviewResult, type PreviewMode } from "../../packages/export/preview";
import { isHeavyVideo, previewExtension, previewKey, previewSize } from "../../packages/project-core/preview-copies";
import type { SnapshotFile } from "../../packages/export/types";
import type { FrameService } from "./frame-service";

/** Small preview videos agents make for the user live here, never in Exports. */
export const previewFolder = (directory: string) => path.join(directory, ".namicut", "previews");
export const KEEP_PREVIEWS = 10;
export type PreviewRecord = {
  id: string;
  projectId: string;
  revision: number;
  start: number;
  end: number;
  createdAt: string;
  client: string;
  label?: string;
  video: string;
  thumb: string;
  width: number;
  height: number;
  bytes: number;
  fps?: number;
  mode?: PreviewMode;
};
const ID = /^pv_[a-z0-9_]+$/;

/** This video's previews, newest first. Broken or half-written entries are skipped. */
export async function listPreviews(directory: string): Promise<PreviewRecord[]> {
  const dir = previewFolder(directory);
  const names = await fs.readdir(dir).catch(() => [] as string[]);
  const rows: PreviewRecord[] = [];
  for (const name of names.filter((n) => n.endsWith(".json"))) {
    try {
      const r = JSON.parse(await fs.readFile(path.join(dir, name), "utf8")) as PreviewRecord;
      if (ID.test(r.id) && r.id + ".json" === name) rows.push(r);
    } catch {}
  }
  return rows.sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id));
}

/** Keeps the newest `keep` previews and deletes the files of older ones (and leftovers of failed runs). */
export async function prunePreviews(directory: string, keep = KEEP_PREVIEWS) {
  const dir = previewFolder(directory), rows = await listPreviews(directory);
  const kept = new Set(rows.slice(0, keep).map((r) => r.id)), listed = new Set(rows.map((r) => r.id));
  const names = await fs.readdir(dir).catch(() => [] as string[]);
  const removed: string[] = [];
  for (const name of names) {
    const id = name.split(".")[0];
    if (!ID.test(id) || kept.has(id)) continue;
    // Files of a run still writing its video (no record yet) are left alone for an hour.
    if (!listed.has(id)) {
      const st = await fs.stat(path.join(dir, name)).catch(() => null);
      if (st && Date.now() - st.mtimeMs < 3_600_000) continue;
    }
    await fs.rm(path.join(dir, name), { force: true });
    if (name.endsWith(".json")) removed.push(id);
  }
  return removed;
}

/** A file of one preview, confined to the previews folder (for the app's media protocol). */
export function previewFile(directory: string, name: string) {
  if (!/^pv_[a-z0-9_]+\.(mp4|jpg)$/.test(name)) throw new Error("Not a preview file");
  return path.join(previewFolder(directory), name);
}

/**
 * Ready preview copies (the editor's Fast playback files in `.cache/previews`) for the heavy videos of a snapshot,
 * found by content key, so they are used whichever video is on screen. Screen recordings with zooms or a redrawn
 * cursor keep their originals: those are placed in source pixels. The copies are added to `files`.
 */
export async function readyCopies(project: Project, files: SnapshotFile[], directory: string) {
  const copies: PreviewCopy[] = [];
  const screen = new Set([
    ...(project.zooms || []).map((z) => z.assetId),
    ...project.takes.flatMap((t) => (t.capture?.cursor ? t.capture.sources.filter((s) => s.role === "screen").map((s) => s.assetId) : [])),
  ]);
  for (const a of project.assets) {
    if (!isHeavyVideo(a) || screen.has(a.id)) continue;
    const source = files.find((f) => f.target === a.path)?.source;
    if (!source) continue;
    try {
      const name = (await previewKey(source)) + previewExtension(source), file = path.join(directory, ".cache", "previews", name);
      const st = await fs.stat(file);
      if (!st.isFile()) continue;
      const target = `preview-copies/${name}`;
      if (!files.some((f) => f.target === target)) files.push({ source: file, target, size: st.size, mtimeMs: st.mtimeMs });
      copies.push({ assetId: a.id, target, ...previewSize(a.width || 0, a.height || 0) });
    } catch {}
  }
  return copies;
}

/**
 * editor_preview: frames, sound facts and/or a small video of one range of `project`, drawn in the hidden
 * worker from a frozen copy, so editing goes on and the playhead never moves.
 */
export async function makePreview(options: {
  draft?: { motionIds: string[]; directory: string };
  project: Project;
  directory: string;
  roots: AssetRoot[];
  args: { start?: unknown; end?: unknown; show?: unknown; frames?: unknown; label?: unknown; mode?: unknown };
  frames: FrameService;
  exportActive: () => boolean;
  frameRoot: string;
  cacheRoot: string;
  owner: string;
  client: string;
}) {
  const p = options.project, t0 = Date.now();
  const plan = planPreview(p, options.args);
  const snapshot = await planSnapshot(p, options.directory, options.roots, { start: plan.start, end: plan.end }, options.draft);
  const id = `pv_${Date.now().toString(36)}_${uid().replace(/[^a-z0-9]/gi, "").toLowerCase().slice(0, 6)}`;
  const folder = previewFolder(options.directory), wantsVideo = plan.show.includes("video");
  if (wantsVideo) await fs.mkdir(folder, { recursive: true });
  const copies = wantsVideo ? await readyCopies(snapshot.project, snapshot.files, options.directory) : [];
  const partial = path.join(folder, `${id}.mp4.partial`), thumb = path.join(folder, `${id}.jpg`);
  let result: PreviewResult;
  try {
    result = await options.frames.preview(
      {
        project: snapshot.project,
        files: snapshot.files,
        root: options.frameRoot,
        cacheRoot: options.cacheRoot,
        sourceCache: path.join(options.directory, ".cache", "motion"),
        start: plan.start,
        end: plan.end,
        show: plan.show,
        times: plan.times,
        ...(copies.length ? { copies } : {}),
        ...(wantsVideo ? { video: partial, thumb } : {}),
      },
      options.owner, plan.mode, options.exportActive,
    );
  } catch (e) {
    await fs.rm(partial, { force: true });
    await fs.rm(thumb, { force: true });
    throw e;
  }
  let record: PreviewRecord | undefined;
  if (result.video) {
    const video = path.join(folder, `${id}.mp4`);
    await moveFile(partial, video);
    const label = typeof options.args.label === "string" ? options.args.label.trim().slice(0, 80) : "";
    record = {
      id, projectId: p.id, revision: p.revision, start: plan.start, end: plan.end, createdAt: new Date().toISOString(),
      client: options.client, ...(label ? { label } : {}), video, thumb, width: result.video.width, height: result.video.height, bytes: result.video.bytes, fps: result.video.fps, mode: result.video.mode,
    };
    await fs.writeFile(path.join(folder, `${id}.json`), JSON.stringify(record, null, 2));
    await prunePreviews(options.directory);
  }
  const seconds = (ms?: number) => (ms === undefined ? undefined : Math.round(ms / 100) / 10);
  return {
    response: {
      revision: p.revision,
      start: plan.start,
      end: plan.end,
      range: `${timecode(plan.start)}–${timecode(plan.end)}`,
      ...(plan.adjusted.length ? { adjusted: plan.adjusted } : {}),
      ...(result.sheet ? { frames: { times: plan.times, timecodes: plan.times.map(timecode), note: "One picture: frames left to right, top to bottom, each labelled with its timeline time." } } : {}),
      ...(result.sound ? { sound: result.sound } : {}),
      ...(record ? { video: { previewId: record.id, file: record.video, seconds: (plan.end - plan.start) / 1e6, size: `${record.width}x${record.height}`, fps: record.fps, mode: record.mode, note: "Saved for the user in NamiCut > Agents > Previews (Play). Not an export." } } : {}),
      seconds: { queue: seconds(result.timings.queue), frames: seconds(result.timings.frames), sound: seconds(result.timings.sound), video: seconds(result.timings.video), total: seconds(Date.now() - t0) },
    },
    sheet: result.sheet?.png,
    record,
  };
}
