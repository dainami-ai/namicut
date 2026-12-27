import { promises as fs, createWriteStream } from "node:fs";
import { finished } from "node:stream/promises";
import path from "node:path";
import { duration, type Project } from "../project-core/index";
import type { AssetRoot } from "../project-core/asset-roots";
import { resolveOutput } from "../project-core/output";
import { rawFrameBytes } from "../project-core/frames";
import { atomic, binary, run } from "../project-core/store";
import { exportProject } from "../motion/export";
import { findCachedMotion, renderHyperframesMotion } from "../motion/hyperframes-export";
import { renderCaptionFrame } from "../motion/caption-export";
import { copyWorkingFile } from "./working-copy";
import { planSnapshot, pointTo, shouldLinkSnapshotFile } from "./snapshot";
import type { SnapshotFile } from "./types";

/** The one-frame range that contains `time`, by the shared export frame rule. */
export function frameRange(p: Project, time: number) {
  const total = duration(p);
  if (total <= 0) throw new Error("This video is empty. Add media or a graphic before asking for a frame.");
  if (!Number.isSafeInteger(time) || time < 0 || time >= total)
    throw new Error("Frame time must be inside the timeline, in microseconds");
  // Rounded like frameTime, so the range always holds exactly one frame.
  return { start: time, end: Math.min(total, time + Math.round(1e6 / p.canvas.fps)) };
}

/** Which files one frame needs, resolved and permission-checked in the app process. */
export async function planFrame(p: Project, directory: string, roots: AssetRoot[], time: number) {
  const range = frameRange(p, time);
  const plan = await planSnapshot(p, directory, roots, range, undefined, { videoOnly: true });
  return { ...plan, range };
}

/**
 * Keeps a private per-project copy of the frame's media. Large files on another drive (e.g. Nami Cloud)
 * are symlinked when `allowLink` is enabled in a private slot directory, avoiding multi-GB cloud downloads
 * for a single frame. Same-drive files use copy-on-write clones where supported and are reused while unchanged.
 */
export async function syncFrameRoot(
  root: string,
  project: Project,
  files: SnapshotFile[],
  options: {
    /** Allow symlinking large cross-device sources with a verified sibling `snapshot-manifest.json`. */
    allowLink?: boolean;
    link?: (f: SnapshotFile, source: import("node:fs").Stats, rootDevice: number) => boolean;
  } = {},
) {
  await fs.mkdir(root, { recursive: true });
  const folder = await fs.lstat(root);
  if (!folder.isDirectory()) throw new Error("Invalid frame folder");
  // Mark ownership only after checking the slot itself. Atomic replacement also
  // avoids writing through a stale link in place of the process marker.
  await atomic(path.join(root, "worker.pid"), process.pid);
  const allowLink = Boolean(options.allowLink || options.link);
  if (allowLink) {
    const parent = path.dirname(root);
    if (!(await fs.lstat(parent)).isDirectory()) throw new Error("Invalid frame folder");
    await atomic(path.join(parent, "worker.pid"), process.pid);
  }
  const device = folder.dev;
  const link = options.link ?? (options.allowLink
    ? (f: SnapshotFile, st: import("node:fs").Stats, dev: number) => shouldLinkSnapshotFile(f.size, st.dev, dev)
    : () => false);
  const parents = new Set([root]);
  async function destination(relative: string) {
    const file = path.resolve(root, relative);
    if (!file.startsWith(root + path.sep)) throw new Error("Frame dependency escapes its folder");
    let parent = root;
    for (const part of path.relative(root, path.dirname(file)).split(path.sep)) {
      parent = path.join(parent, part);
      if (parents.has(parent)) continue;
      try { await fs.mkdir(parent); }
      catch (e: any) { if (e.code !== "EEXIST") throw e; }
      if (!(await fs.lstat(parent)).isDirectory()) throw new Error("Frame dependency escapes its folder");
      parents.add(parent);
    }
    return file;
  }
  const manifestFile = path.join(root, "frame-manifest.json");
  const manifest: Record<string, { source: string; size: number; mtimeMs: number; ino: number; ctimeMs: number; linked?: boolean }> =
    JSON.parse(await fs.readFile(manifestFile, "utf8").catch(() => "{}"));
  // The previous worker has released this slot. Prune only its known inputs.
  const keep = new Set(files.map(f => f.target));
  for (const target of Object.keys(manifest)) {
    if (keep.has(target)) continue;
    await fs.rm(await destination(target), { force: true });
    delete manifest[target];
  }
  for (const f of files) {
    const target = await destination(f.target);
    const known = manifest[f.target];
    const before = await fs.stat(f.source);
    const changed = () => new Error("Source changed while preparing the frame: " + path.basename(f.source));
    if (!before.isFile() || before.size !== f.size || before.mtimeMs !== f.mtimeMs) throw changed();
    const wantsLink = link(f, before, device);
    const intact = known?.source === f.source && known.size === f.size && known.mtimeMs === f.mtimeMs &&
      known.ino === before.ino && known.ctimeMs === before.ctimeMs &&
      (known.linked
        ? wantsLink && await fs.lstat(target).then(st => st.isSymbolicLink(), () => false) &&
          await fs.readlink(target).then(dest => path.resolve(path.dirname(target), dest) === f.source, () => false)
        : await fs.lstat(target).then(st => st.isFile(), () => false));
    if (intact) {
      if (known.linked) f.linked = true;
      continue;
    }
    await fs.rm(target, { force: true });
    const pointed = wantsLink && await pointTo(f.source, target);
    if (pointed) f.linked = true;
    else {
      delete f.linked;
      await copyWorkingFile(f.source, target, f.size, before.dev === device);
    }
    const after = await fs.stat(f.source);
    if (after.size !== f.size || after.mtimeMs !== f.mtimeMs || after.ino !== before.ino) throw changed();
    manifest[f.target] = {
      source: f.source, size: f.size, mtimeMs: f.mtimeMs, ino: after.ino, ctimeMs: after.ctimeMs,
      ...(pointed ? { linked: true } : {}),
    };
  }
  await atomic(manifestFile, manifest);
  if (allowLink) await atomic(path.join(path.dirname(root), "snapshot-manifest.json"), files);
  await atomic(path.join(root, "project.nami.json"), project);
}

/** Re-verify symlinked sources after frame rendering so mid-render edits never produce mixed evidence. */
export async function verifyLinkedFrameSources(files: SnapshotFile[]) {
  for (const f of files) {
    if (!f.linked) continue;
    const st = await fs.stat(f.source);
    if (!st.isFile() || st.size !== f.size || st.mtimeMs !== f.mtimeMs)
      throw new Error("Source changed while preparing the frame: " + path.basename(f.source));
  }
}

/**
 * Draws one composed frame (media, layout, motion, captions) with the same code path as export,
 * without any window. Returns PNG bytes at canvas size, optionally scaled to fit `maxEdge`.
 */
export async function composeFrame(
  project: Project,
  root: string,
  time: number,
  options: {
    runtime: string;
    cacheRoot: string;
    sourceCache: string;
    signal: AbortSignal;
    temp: string;
    maxEdge?: number;
    chromePath?: string;
    /** Compose at this width instead of the canvas size (previews draw small frames faster). */
    width?: number;
  },
): Promise<Buffer> {
  const range = frameRange(project, time);
  const longEdge = Math.max(project.canvas.width, project.canvas.height);
  const targetWidth = options.width ?? (
    options.maxEdge && longEdge > options.maxEdge
      ? Math.max(2, Math.round((project.canvas.width * options.maxEdge) / longEdge))
      : undefined
  );
  const settings = resolveOutput(project, targetWidth
    ? { kind: "video", size: "custom", width: targetWidth, fps: project.canvas.fps }
    : { kind: "video", size: "original", fps: project.canvas.fps });
  const p = structuredClone(project);
  p.canvas.width = settings.width;
  p.canvas.height = settings.height;
  await fs.mkdir(options.temp, { recursive: true });
  try {
    const prepared: Record<string, string> = {}, motionOffsets: Record<string, number> = {};
    const motionClips = p.clips.filter(
      (c) =>
        c.motionId &&
        c.start < range.end &&
        c.start + c.duration > range.start &&
        !p.tracks.find((t) => t.id === c.trackId)?.hidden,
    );
    const uncached: typeof motionClips = [];
    for (const c of motionClips) {
      options.signal.throwIfAborted();
      // Reuse any already-rendered full-clip motion (at composed or original canvas size) to skip Chromium boot.
      const cached =
        (await findCachedMotion(p, c, { cacheRoot: options.cacheRoot, sourceCache: options.sourceCache, runtime: options.runtime })) ||
        (p.canvas.width !== project.canvas.width || p.canvas.height !== project.canvas.height
          ? await findCachedMotion(project, c, { cacheRoot: options.cacheRoot, sourceCache: options.sourceCache, runtime: options.runtime })
          : null);
      if (cached) {
        prepared[c.id] = cached;
        motionOffsets[c.id] = 0;
      } else {
        uncached.push(c);
      }
    }
    let nextMotion = 0;
    await Promise.all(
      Array.from({ length: Math.min(2, uncached.length) }, async () => {
        while (nextMotion < uncached.length) {
          const c = uncached[nextMotion++];
          options.signal.throwIfAborted();
          const captureRange = { start: Math.max(0, range.start - c.start), end: Math.min(c.duration, range.end - c.start) };
          motionOffsets[c.id] = captureRange.start;
          prepared[c.id] = await renderHyperframesMotion(p, c, root, {
            cacheRoot: options.cacheRoot,
            sourceCache: options.sourceCache,
            runtime: options.runtime,
            signal: options.signal,
            captureRange,
            chromePath: options.chromePath,
            report: () => {},
          });
        }
      }),
    );
    const captions =
      p.captionsEnabled !== false && p.captions?.length
        ? await renderCaptionFrame(p, time, options.temp)
        : null;
    const raw = path.join(options.temp, "frame.yuv");
    const stream = createWriteStream(raw);
    const flushed = finished(stream);
    void flushed.catch(() => {});
    try {
      await exportProject(p, root, () => {}, {
        ...settings,
        output: path.join(options.temp, "unused"),
        range,
        losslessVideoOnly: true,
        videoStream: stream,
        videoFrames: 1,
        preparedMotion: prepared,
        motionOffsets,
        preparedCaptions: captions,
        captionOrigin: time,
        motionRuntime: options.runtime,
        signal: options.signal,
      });
      stream.end();
      await flushed;
    } catch (e) {
      stream.destroy();
      await flushed.catch(() => {});
      throw e;
    }
    const bytes = (await fs.stat(raw)).size;
    if (bytes !== rawFrameBytes(settings.encodedWidth, settings.encodedHeight, 1))
      throw new Error("The frame could not be composed");
    // Drop the even-size padding the encoder path adds, then fit the requested size.
    const scale = options.maxEdge && Math.max(settings.width, settings.height) > options.maxEdge
      ? `,scale='if(gt(iw,ih),${options.maxEdge},-2)':'if(gt(iw,ih),-2,${options.maxEdge})'`
      : "";
    const png = path.join(options.temp, "frame.png");
    await run(binary("ffmpeg"), [
      "-v", "error", "-y",
      "-f", "rawvideo", "-pix_fmt", "yuv420p", "-s", `${settings.encodedWidth}x${settings.encodedHeight}`,
      "-i", raw,
      "-vf", `crop=${settings.width}:${settings.height}:0:0${scale}`,
      "-frames:v", "1", png,
    ], { signal: options.signal });
    return await fs.readFile(png);
  } finally {
    await fs.rm(options.temp, { recursive: true, force: true, maxRetries: 3 });
  }
}
