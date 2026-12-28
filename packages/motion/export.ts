import { moveFile } from "../project-core/files";
import { availableParallelism } from "node:os";
import { isolateMotionFrames, motionConnections } from "./isolation";
import {pipeVideo} from '../export/video-pipe';
import { renderHyperframesMotion } from "./hyperframes-export";
import { graphicFootage, resolveMotion } from "../project-core/motion-bindings";
import { zoomFilter, slideOffset, effectAlphaFilter, pictureEffects, clipMaskFile, maskFileUses, fileHasAlpha } from "./effect-filter";
import { withCompositionAudio } from "../project-core/composition-media";
import { shadeAdjustItems, shadeCustomClips } from "./shader-export";
import { createWriteStream } from "node:fs";
import { finished } from "node:stream/promises";
import { alphaInputOptions, videoInput } from "./alpha-input";
import { packageAsset } from "./source-package";
import { mediaResponse } from "../project-core/media-response";
import { backgroundAsset } from "../project-core/backgrounds";
import { audioClipFilter, audioMixFilter } from "./audio-mix";
import {
  backdropFile,
  chromeFile,
  alphaFilter,
  shapeMaskFile,
  transitionFilter,
  opacityFilter,
  overlayPosition,
} from "./export-visuals";
import { frameGeometry } from "../project-core/visuals";
import { glideLayer, type GlideClip } from "./export-glide";
import { planZoomPiece, planCursorForGlide, planCameraEffects } from "./export-zoom";
import { useCursorTracks, cursorFolder } from "../project-core/cursor-file";
import {
  evaluatedClip,
  evaluatedCanvas,
  canvasFade,
  layoutBoundaries,
  layoutPieces,
} from "../project-core/layouts";
import { renderCaptions } from "./caption-export";
import { promises as fs } from "node:fs";
import path from "node:path";
import {createHash} from "node:crypto";
import { Project, Clip, duration, seconds, stackOrder, uid } from "../project-core/index";
import { binary, confined, confinedMedia, run } from "../project-core/store";
import { frameDocument } from "./index";
import { blockCutFrame, exportFrameCount, frameTime, SOURCE_FRAME_SLACK } from "../project-core/frames";
// A clip shows, at every moment, the newest source frame that has already started: the frame
// the preview's <video> shows at the same source time. FFmpeg's seek instead starts at the first
// frame at or after the seek point, so read the real frame times and start on the showing frame.
const sourceClocks = new Map<string, Promise<{ origin: number; tick: number }>>();
const gcd = (a: number, b: number): number => (b ? gcd(b, a % b) : a);
/** File start (µs) and the smallest whole-microsecond step of the video stream's clock. */
function sourceClock(file: string, signal?: AbortSignal) {
  let clock = sourceClocks.get(file);
  if (!clock) {
    clock = run(binary("ffprobe"), ["-v", "error", "-select_streams", "v:0", "-show_entries", "format=start_time:stream=time_base", "-of", "json", file], { signal })
      .then((out) => {
        const info = JSON.parse(out), [num, den] = String(info.streams?.[0]?.time_base || "1/1000000").split("/").map(Number);
        const origin = Math.round((Number(info.format?.start_time) || 0) * 1e6);
        return { origin, tick: num > 0 && den > 0 ? (1e6 * num) / gcd(den, 1e6 * num) : 1 };
      });
    sourceClocks.set(file, clock);
    clock.catch(() => sourceClocks.delete(file));
  }
  return clock;
}
/** Frame-time windows read so far in one export, per file, shared by every block. */
export type SourceFrameIndex = Map<string, { from: number; to: number; starts: Promise<number[]> }[]>;
/** How far past a block a shared read reaches (s), so the next blocks reuse it instead of probing again. */
const INDEX_LOOKAHEAD = 30;
/** How far past the asked end (s) packets are listed. Files with B-frames store frames out of order and the listing
 * stops at the first stored packet past its end, so without this the last frames before the end are missing (the
 * frame tool then started 2–3 frames early). */
const REORDER_READ = 2;
/** Frame start times (s, from the file start, sorted). With `index`, a window around `from`–`to` (plus a lookahead) is
 * read once and shared by the export's blocks. Never the whole file: an 11-minute 4K film in a cloud folder would be
 * downloaded in full to export 20 seconds of it. */
async function sourceFrameStarts(file: string, from: number, to: number, signal?: AbortSignal, index?: SourceFrameIndex) {
  const { origin } = await sourceClock(file, signal);
  const read = (interval?: string) =>
    run(binary("ffprobe"), ["-v", "error", "-select_streams", "v:0", ...(interval ? ["-read_intervals", interval] : []),
      "-show_entries", "packet=pts_time", "-of", "csv=p=0", file], { signal, maxBytes: 256 * 1024 ** 2 })
      // A frame with side data (the see-through part of a cut-out) prints a comma after its time.
      .then((out) => out.split("\n").filter((l) => l.trim()).map((l) => Number(l.split(",")[0]) - origin / 1e6).filter(Number.isFinite).sort((a, b) => a - b));
  if (index) {
    const windows = index.get(file) ?? [];
    index.set(file, windows);
    // A window covers a block when it starts 2 s before it (the frame already showing) and reaches its end.
    const hit = windows.find((w) => w.from <= Math.max(0, from - 2) && w.to >= to);
    if (hit) return hit.starts;
    const w = { from: Math.max(0, from - 2), to: to + INDEX_LOOKAHEAD, starts: read(`${origin / 1e6 + Math.max(0, from - 2)}%${origin / 1e6 + to + INDEX_LOOKAHEAD + REORDER_READ}`) };
    windows.push(w);
    w.starts.catch(() => { const i = windows.indexOf(w); if (i >= 0) windows.splice(i, 1); });
    return w.starts;
  }
  // Packets are listed from the interval start onward, so start 2 s early to include the frame
  // already showing at `from`. (A gap over 2 s between frames falls back to FFmpeg's own seek.)
  return read(`${Math.max(0, origin / 1e6 + from - 2)}%${origin / 1e6 + to + REORDER_READ}`);
}
/** A seek point (s) at or before `time` that FFmpeg can subtract from frame times without rounding. */
async function exactSeek(file: string, time: number, signal?: AbortSignal) {
  const { origin, tick } = await sourceClock(file, signal);
  if (tick > 100_000) return Math.max(0, time);
  const at = Math.floor((origin + Math.round(time * 1e6)) / tick) * tick - origin;
  return Math.max(0, at) / 1e6;
}
/** Start time (s) of the source frame showing at `time`: the preview's rule, slack included (SOURCE_FRAME_SLACK). */
function showingFrame(starts: number[], time: number) {
  return starts[showingIndex(starts, time)];
}
function showingIndex(starts: number[], time: number) {
  let lo = 0, hi = starts.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (starts[mid] <= time + SOURCE_FRAME_SLACK / 1e6) lo = mid + 1;
    else hi = mid;
  }
  return lo - 1;
}

/** Discard extra pictures before scaling only when the packet times prove a
 * constant stride across this entire block. Keep the original timestamps so
 * zoom, fades and masks still see exactly the same clock. */
function earlySelection(starts: number[], from: number, fps: number, frames: number) {
  if (frames < 2) return "";
  const first = showingIndex(starts, from);
  const stride = showingIndex(starts, from + 1 / fps) - first;
  if (first < 0 || stride < 2) return "";
  for (let n = 2; n < frames; n++) {
    if (showingIndex(starts, from + n / fps) !== first + n * stride) return "";
  }
  return `,select='not(mod(n,${stride}))'`;
}
// Seek to the cached frame containing the requested time, not the next frame.
// Stay just below its timestamp so FFmpeg's microsecond rounding cannot discard it.
function cachedFrameSeek(offset: number, fps: number) {
  return Math.max(0, Math.floor(seconds(offset) * fps + 1e-9) / fps - 1e-6);
}
export async function renderMotion(
  p: Project,
  c: Clip,
  cache: string,
  onProgress: (text: string) => void,
  signal?: AbortSignal,
  runtime?: string,
) {
  const resolved=resolveMotion(p,c);
  if(resolved.issues.length)throw new Error(resolved.issues.join("; "));
  const m = resolved.motion!;
  const projectRoot=path.dirname(path.dirname(cache));
  const doc = frameDocument(m, runtime);
  const cacheKey=createHash("sha256").update(JSON.stringify(["namicut-motion-pixels-1",doc,m.package?.files,m.duration,c.in,c.duration,c.speed??1,p.canvas.width,p.canvas.height,p.canvas.fps])).digest("hex");
  const motionCache=path.join(projectRoot,".cache","motion"),cached=path.join(motionCache,cacheKey+".mov");
  await fs.mkdir(motionCache,{recursive:true});
  try {if((await fs.stat(cached)).size>0){await confined(projectRoot,cached);onProgress(`Using prepared animation: ${m.name}`);return cached;}}catch(error:any){if(error.code!=="ENOENT")throw error;}
  const dir = path.join(cache, uid());
  await fs.mkdir(dir, { recursive: true });
  const [{BrowserWindow,screen},{captureStillPNG}]=await Promise.all([import("electron"),import("./capture-still")]);
  const display=screen.getPrimaryDisplay(), scale=display.scaleFactor || 1;
  const win = new BrowserWindow({
    show: false,
    x:display.bounds.x,y:display.bounds.y,
    width: Math.ceil(p.canvas.width/scale),
    height: Math.ceil(p.canvas.height/scale),
    useContentSize: true,
    transparent: true,
    frame: false,
    webPreferences: {
      sandbox: true,
      nodeIntegration: false,
      contextIsolation: true,
      backgroundThrottling: false,
      partition: `motion-${uid()}`,
    },
  });
  isolateMotionFrames(win.webContents);
  win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  win.webContents.session.setPermissionRequestHandler((_w, _p, cb) =>
    cb(false),
  );
  let exportPage="";
  win.webContents.session.protocol.handle("nami-motion",async request=>{
    try {const u=new URL(request.url); if(u.hostname==="render")return new Response(exportPage,{headers:{"content-type":"text/html; charset=utf-8","Connection-Allowlist":motionConnections(m.package?`nami-motion://asset/${m.package.id}/`:undefined, graphicFootage(m).map(r => r.url))}});if(u.hostname!=="asset")return new Response(null,{status:404});
      const [id,...parts]=u.pathname.slice(1).split("/").map(decodeURIComponent);
      const root=path.dirname(path.dirname(cache));
      const ref = id === "live-" + m.id && parts.length === 1 ? graphicFootage(m).find(r => r.id === parts[0]) : undefined;
      if (ref) return mediaResponse(await confinedMedia(root,p.assets.find(a => a.id === ref.assetId)!.path), request);
      return mediaResponse(await packageAsset(root,m.package?[m.package]:[],id,parts.join("/")),request);
    }catch{return new Response(null,{status:404});}
  });
  exportPage =
    `<!doctype html><html style="margin:0;width:100%;height:100%;background:transparent;overflow:hidden;color-scheme:dark"><meta charset="utf-8"><body style="margin:0;width:100%;height:100%;background:transparent;overflow:hidden"><iframe id="motion" sandbox="allow-scripts" style="display:block;border:0;width:100%;height:100%;background:transparent"></iframe><script>const f=document.querySelector('iframe');let sequence=0;const pending=new Map();window.ready=new Promise((resolve,reject)=>{const timer=setTimeout(()=>reject(new Error('Composition did not initialize')),5000);window.addEventListener('message',e=>{if(e.source!==f.contentWindow)return;if(e.data.kind==='nami:ready'){const {width,height}=e.data;if(Number.isFinite(width)&&Number.isFinite(height)&&width>0&&height>0&&width<=16384&&height<=16384){const scale=Math.min(innerWidth/width,innerHeight/height);Object.assign(f.style,{position:'absolute',width:width+'px',height:height+'px',left:(innerWidth-width*scale)/2+'px',top:(innerHeight-height*scale)/2+'px',transformOrigin:'top left',transform:'scale('+scale+')'});}clearTimeout(timer);resolve()}if(e.data.kind==='nami:motion-error'){clearTimeout(timer);reject(new Error(e.data.message));pending.get(e.data.requestId)?.reject(new Error(e.data.message))}if(e.data.kind==='nami:frame'){const p=pending.get(e.data.requestId);if(p){clearTimeout(p.timer);pending.delete(e.data.requestId);p.resolve()}}});});f.srcdoc=${JSON.stringify(doc).replace(/</g, "\\u003c")};window.seek=async(time)=>{await window.ready;return new Promise((resolve,reject)=>{const requestId=++sequence;const timer=setTimeout(()=>reject(new Error('Composition seek timed out')),5000);pending.set(requestId,{resolve,reject,timer});f.contentWindow.postMessage({kind:'nami:seek',requestId,time,parameters:${JSON.stringify(m.parameters).replace(/</g, "\\u003c")}},'*');});};</script></body></html>`;
  try {
    await win.loadURL("nami-motion://render/index.html");
    await win.webContents.executeJavaScript("window.ready");
    const frames = Math.ceil(seconds(c.duration) * p.canvas.fps);
    for (let i = 0; i < frames; i++) {
      if (signal?.aborted) throw new Error("Export canceled");
      await win.webContents.executeJavaScript(
        `window.seek(${seconds(c.in) + (i / p.canvas.fps) * (c.speed ?? 1)})`,
      );
      await fs.writeFile(
        path.join(dir, String(i).padStart(6, "0") + ".png"),
        await captureStillPNG(win, { width: p.canvas.width, height: p.canvas.height },true),
      );
      if (i % 30 === 0)
        onProgress(`Rendering ${m.name}: ${Math.round((i / frames) * 100)}%`);
    }
  } finally {
    win.destroy();
  }
  const result = path.join(dir, "motion.mov");
  await run(
    binary("ffmpeg"),
    [
      "-hide_banner",
      "-loglevel",
      "error",
      "-y",
      "-framerate",
      String(p.canvas.fps),
      "-i",
      path.join(dir, "%06d.png"),
      "-c:v",
      "qtrle",
      "-pix_fmt",
      "argb",
      result,
    ],
    { signal },
  );
  // Publish a complete disposable cache entry. Original source/parameters remain authoritative.
  const temporary=cached+"."+uid()+".tmp";
  try {await fs.copyFile(result,temporary);await moveFile(temporary,cached);}
  finally {await fs.rm(temporary,{force:true});}
  return cached;
}
/** The order export draws clips in, back to front: the shared stacking rule (`stackOrder`). */
export function exportClipOrder(p: Project): Clip[] {
  return [...p.clips].sort(stackOrder(p));
}

export async function exportProject(
  p: Project,
  root: string,
  onProgress: (text: string) => void,
  options: {
    output?: string;
    losslessVideoOnly?: boolean;
    videoStream?: import("node:stream").Writable;
    videoFrames?: number;
    frameGrid?: { origin: number; blockFrame: number };
    preparedMotion?: Record<string,string>;
    motionOffsets?: Record<string,number>;
    /** null means the prepared range has no visible caption. */
    preparedCaptions?: string | null;
    /** Timeline microseconds corresponding to PTS 0 of the prepared captions. */
    captionOrigin?: number;
    captionTop?: number;
    /** Frame times of source videos, shared by the blocks of one export. */
    sourceFrames?: SourceFrameIndex;
    /** Shared by one export, including its recursive layout sections. */
    deliveryDecoder?: { enabled: boolean };
    width?: number;
    height?: number;
    fps?: number;
    crf?: number;
    encoderPreset?: string;
    captions?: boolean;
    signal?: AbortSignal;
    onPercent?: (seconds: number) => void;
    motionRuntime?: string;
    range?: {start:number;end:number};
    cacheRoot?: string;
    sourceCache?: string;
    onDetail?: (progress: import("../export/types").ExportProgress)=>void;
    /** Compose the whole range in one FFmpeg run (set for the per-section runs below). */
    oneRun?: boolean;
    /** Decode source videos on the Mac media engine for previews. */
    hardwareDecode?: boolean;
  } = {},
): Promise<string> {
  // A streamed block composes one layout section at a time, back to back. FFmpeg opens every
  // piece of a graph at once, so a block holding several sections (each glide with its picture
  // sequences) kept all of them in memory together; this way only one section is open.
  if (options.videoStream && options.losslessVideoOnly && options.range && !options.oneRun) {
    const rate = options.fps ?? p.canvas.fps, range = options.range,
      count = options.videoFrames ?? exportFrameCount(range, rate),
      { origin, blockFrame } = options.frameGrid ?? { origin: range.start, blockFrame: 0 },
      at = (index: number) => frameTime({ start: origin, end: range.end }, rate, blockFrame + index),
      cuts = [...new Set(layoutBoundaries(p, range.start, range.end).slice(1, -1)
        .map((t) => blockCutFrame(t, origin, blockFrame, rate)))].filter((k) => k > 0 && k < count);
    if (cuts.length) {
      let from = 0;
      for (const to of [...cuts, count]) {
        await exportProject(p, root, onProgress, {
          ...options,
          oneRun: true,
          videoFrames: to - from,
          range: { start: at(from), end: to === count ? range.end : at(to) },
        });
        from = to;
      }
      return options.output ?? "";
    }
  }
  const captionProject = p;
  p = withCompositionAudio(structuredClone(p));
  if (options.fps) p.canvas.fps = options.fps;
  // Recorded cursor data drives the redrawn cursor, zoom follow and the camera bubble.
  if (p.takes.some((t) => t.capture?.cursor)) await useCursorTracks(p, root);
  if (options.captions !== undefined) p.captionsEnabled = options.captions;
  const total = seconds(options.range?.end ?? duration(p));
  const rangeStart=options.range?.start ?? 0,rangeEnd=options.range?.end ?? duration(p);
  if (total <= 0) throw new Error("Add media or motion before exporting");
  const cache = path.join(root, ".cache", uid()),
    outputDir = path.join(root, "exports");
  await fs.mkdir(cache, { recursive: true });
  await fs.mkdir(outputDir, { recursive: true });
  const output =
      options.output ||
      path.join(outputDir, `export-r${p.revision}-${Date.now()}.mp4`),
    { width: w, height: h, fps, background } = p.canvas;
  const offset=options.losslessVideoOnly?rangeStart:0;
  // Frames this run must deliver, by the shared frame rule; the base layer always covers them.
  const frames=options.videoFrames??exportFrameCount({start:rangeStart,end:rangeEnd},fps);
  const baseSeconds=Math.max(total-seconds(offset),(frames+0.5)/fps+(options.range&&!options.losslessVideoOnly?seconds(rangeStart):0));
  const acceleratedInputs = new Set<number>();
  const args = [
      "-hide_banner",
      "-loglevel",
      "error",
      "-y",
      ...(options.videoStream ? ["-filter_complex_threads", String(Math.min(8, Math.max(2, availableParallelism() - 2)))] : []),
      "-f",
      "lavfi",
      "-i",
      `color=c=${background.replace("#", "0x")}:s=${w}x${h}:r=${fps}:d=${baseSeconds}`,
    ],
    filters: string[] = [],
    audio: string[] = [];
  /** Repeats a single picture for `length` seconds of frames from 0, sharing one buffer. */
  const repeat = (length: number) =>
    `,settb=1/${fps},loop=loop=${Math.max(0, Math.ceil(length * fps - 1e-6) - 1)}:size=1,setpts=N`;
  let layer = "0:v",
    input = 1,
    serial = 0;
  const overlay = (
    visual: string,
    start: number,
    end: number,
    x = "0",
    y = "0",
    exact = false,
  ) => {
    const next = `layer${serial++}`;
    // The overlay matches each frame to the nearest canvas frame in the canvas's time base.
    // Frames of video clips fall between canvas frames, so match them on a microsecond clock
    // (a frame then shows from the first canvas frame at or after its start), then return
    // to the frame clock for the layers above.
    const main = exact ? `exact${next}` : layer;
    if (exact) filters.push(`[${layer}]settb=1/1000000[${main}]`);
    filters.push(
      // Bounds sit half a microsecond early: a frame exactly on a piece start reads as t=2.1999…
      // in floating point and would otherwise fall in neither piece (a blank frame).
      `[${main}][${visual}]overlay=x='${x}':y='${y}':eof_action=pass:repeatlast=0:enable='gte(t,${seconds(start-offset)-5e-7})*lt(t,${seconds(end-offset)-5e-7})'${exact ? `,settb=1/${fps}` : ""}[${next}]`,
    );
    layer = next;
  };
  try {
    if (options.signal?.aborted) throw new Error("Export canceled");
    // Clips with custom effects: drawn by their shader in a hidden window first, then placed like any clip.
    p = await shadeAdjustItems(p, root, cache, { start: rangeStart, end: rangeEnd }, async (below, range, file) => {
      const stream = createWriteStream(file);
      const flushed = finished(stream);
      void flushed.catch(() => {});
      try {
        await exportProject(below, root, () => {}, { ...options, output: file + ".unused", losslessVideoOnly: true,
          videoStream: stream, range, width: undefined, height: undefined, oneRun: undefined, videoFrames: undefined, captions: false, preparedCaptions: null,
          onPercent: undefined, onDetail: undefined });
        stream.end();
        await flushed;
      } finally {
        stream.destroy();
      }
    }, options.signal);
    const shaded = await shadeCustomClips(p, root, cache, { start: rangeStart, end: rangeEnd }, options.signal);
    const boundaries = layoutBoundaries(p, rangeStart, rangeEnd);
    // A background that glides in: the old one, the new one fading over it (as the preview does), then the new one alone.
    const backgrounds = boundaries.slice(0, -1).flatMap((start, i) => {
      const end = boundaries[i + 1], canvas = evaluatedCanvas(p, start), fade = canvasFade(p, start);
      if (!fade) return [{ start, end, canvas }];
      const stop = Math.min(end, fade.end);
      return [{ start, end: stop, canvas: fade.from }, { start, end: stop, canvas, fade }, ...(stop < end ? [{ start: stop, end, canvas }] : [])];
    }) as { start: number; end: number; canvas: Project["canvas"]; fade?: { start: number; end: number } }[];
    for (const { start, end, canvas, fade } of backgrounds) {
      const v = input++;
      let file: string | null = null;
      if (backgroundAsset(canvas)) {
        const asset = p.assets.find(
          (a) => a.id === backgroundAsset(canvas) && a.kind === "image",
        );
        if (!asset) throw new Error("Background image not found");
        file = await confinedMedia(root, asset.path);
      } else file = await backdropFile(canvas, cache);
      // A still is read once and repeated by reference (repeat()); a looped input re-decodes
      // a full canvas picture for every frame and queues several of them.
      // A constant backdrop can be blended with the solid canvas just once.
      // Repeat the flattened picture, preserving alpha, colour conversion and
      // the canvas clock even when the wallpaper itself has another frame rate.
      if (file && options.videoStream && options.losslessVideoOnly && backgrounds.length === 1) {
        args.push("-i",file);
        filters.push(
          `[${v}:v]scale=${w}:${h}:force_original_aspect_ratio=increase,crop=${w}:${h},setsar=1,setpts=PTS-STARTPTS[bg${v}]`,
          `[0:v][bg${v}]overlay,trim=end_frame=1${repeat(frames / fps)}[backdrop]`,
        );
        layer = "backdrop";
        continue;
      }
      if (file) args.push("-i", file);
      else
        args.push(
          "-f",
          "lavfi",
          "-i",
          `color=c=${canvas.background.replace("#", "0x")}:s=${w}x${h}:r=${fps}:d=${seconds(end - start)}`,
        );
      // The fade's frames sit on the output's own frame times, so each has exactly the preview's mix.
      const first = fade ? offset + Math.round(Math.ceil(((start - offset) * fps) / 1e6 - 1e-6) * 1e6 / fps) : start;
      const fading = fade ? `,format=rgba,settb=1/1000000,setpts=PTS-STARTPTS+${first - fade.start},fade=t=in:st=0:d=${seconds(fade.end - fade.start)}:alpha=1,settb=1/${fps}` : "";
      filters.push(
        `[${v}:v]scale=${w}:${h}:force_original_aspect_ratio=increase,crop=${w}:${h},setsar=1${file ? repeat(seconds(end - start)) : ""},tpad=stop_mode=clone:stop=2${fading},setpts=PTS-STARTPTS+${seconds(first-offset)}/TB[bg${v}]`,
      );
      overlay(`bg${v}`, start, end);
    }
    for (const original of exportClipOrder(p)) {
      if(original.start>=rangeEnd||original.start+original.duration<=rangeStart)continue;
      if (options.signal?.aborted) throw new Error("Export canceled");
      const asset = p.assets.find((a) => a.id === original.assetId),
        track = p.tracks.find((t) => t.id === original.trackId);
      // Fixed geometry between layout changes. A glide is one piece holding each frame's geometry,
      // drawn as one layer: the graph grows with sections and glides, never with frames.
      type Piece = { start: number; end: number; clip: GlideClip; frames?: { at: number; clip: GlideClip }[] };
      const pieces: Piece[] = [];
      const role = original.trackId === "camera" ? "camera" : original.trackId === "video" ? "screen" : undefined;
      for (const { start, end, at, glide } of layoutPieces(
        p,
        Math.max(rangeStart,original.start),
        Math.min(rangeEnd,original.start + original.duration),
        { origin: rangeStart, fps },
      )) {
        // Fixed pieces: the camera bubble's shrink/fade for zooms is applied per frame below.
        const clip = evaluatedClip(p, original, at, glide ? {} : { effects: false }), previous = pieces[pieces.length - 1];
        if (!glide) { pieces.push({ start, end, clip }); continue; }
        const onFrame = rangeStart + Math.round(Math.round(((at - rangeStart) * fps) / 1e6) * 1e6 / fps) === at;
        if (previous?.frames && previous.end === start) previous.end = end;
        else pieces.push({ start, end, clip, frames: [] });
        if (onFrame) pieces[pieces.length - 1].frames!.push({ at, clip });
      }
      for (let i = pieces.length - 1; i >= 0; i--) {
        const frames = pieces[i].frames;
        if (!frames) continue;
        // A layer that keeps its geometry through the glide (or has no frame in this range) is fixed.
        const first = frames[0]?.clip ?? pieces[i].clip;
        if (frames.every((f) => JSON.stringify(f.clip) === JSON.stringify(first))) pieces[i] = { start: pieces[i].start, end: pieces[i].end, clip: first };
      }
      for (let i = pieces.length - 1; i >= 0; i--)
        if (!pieces[i].frames && pieces[i].clip.layoutVisible === false) pieces.splice(i, 1);
      const hasAudio = !!asset?.hasAudio && original.sourceStream !== "picture",
        audible =
          !options.losslessVideoOnly && hasAudio && !original.muted && !track?.muted && original.volume > 0;
      const visible =
        original.sourceStream !== "audio" && !track?.hidden && asset?.kind !== "audio" && pieces.length > 0;
      if (!audible && !visible) continue;
      const baseOffset=options.losslessVideoOnly?Math.max(0,rangeStart-original.start):0;
      let file: string;
      if (original.motionId)
        file = options.preparedMotion?.[original.id] || (options.cacheRoot ? await renderHyperframesMotion(p,original,root,{cacheRoot:options.cacheRoot,runtime:options.motionRuntime,sourceCache:options.sourceCache,signal:options.signal,report:options.onDetail,chromePath:process.env.NAMI_EXPORT_CHROME}) : await renderMotion(
          p,
          original,
          cache,
          onProgress,
          options.signal,
          options.motionRuntime,
        ));
      else {
        if (!asset) throw new Error("Missing asset");
        file = await confinedMedia(root, asset.path);
      }
      // Screen recordings get zooms and the redrawn cursor: full source size for both.
      const screenSource = role === "screen" && asset?.kind === "video" && asset.width && asset.height &&
        (p.zooms?.some((z) => z.assetId === asset.id) || p.takes.some((t) => t.capture?.cursor && t.capture.sources.some((s) => s.assetId === asset.id && s.role === "screen")))
        ? { width: asset.width, height: asset.height } : undefined;
      const rate =
        original.motionId || asset?.kind === "image"
          ? 1
          : (original.speed ?? 1);
      /**
       * Opens the source read from `readOffset` (µs into the clip) for the pieces in `span`.
       * Each piece reads its own part of the file: one stream split between pieces made FFmpeg
       * decode ahead to the latest piece and hold every frame in between for the earlier ones.
       */
      const shade = visible && shaded.get(original.id);
      const info = !shade && !original.motionId && asset?.kind === "video" ? await videoInput(file) : undefined;
      const openSource = async (readOffset: number, span?: { start: number; end: number }, soundOnly = false) => {
        const v = input++;
        let videoSeek: number | undefined,
          videoRead: number | undefined,
          videoTiming: ((start: number, end: number) => string) | undefined;
        if (shade && !soundOnly) {
          args.push("-i", shade.file);
          videoTiming = (start, end) => `trim=start=${seconds(start - shade.start)}:duration=${seconds(end - start)},setpts=PTS-STARTPTS`;
        } else if (original.motionId) {
          const motionOffset=Math.max(0,readOffset-(options.motionOffsets?.[original.id]||0));
          // Cached motion is sampled at a known FPS. Seeking between its frame timestamps
          // discards the containing frame and can leave the final output sample blank.
          // Seek just before that frame boundary to survive FFmpeg's microsecond rounding.
          const motionSeek=cachedFrameSeek(motionOffset,fps);
          args.push(...(options.videoStream?["-threads","2"]:[]),...(motionSeek?["-ss",String(motionSeek)]:[]),"-i", file);
        } else if (asset!.kind === "image")
          args.push(
            "-loop",
            "1",
            "-framerate",
            String(fps),
            "-t",
            String(seconds(original.duration)),
            "-i",
            file,
          );
        else {
          if (asset!.kind === "video" && visible && !audible && span) {
            const speed = original.speed ?? 1, sourceAt = (t: number) => seconds(original.in) + seconds(t - original.start) * speed;
            const from = sourceAt(span.start), starts = await sourceFrameStarts(file, from, sourceAt(span.end), options.signal, options.sourceFrames);
            const first = showingFrame(starts, from);
            // Seek a little before the showing frame, on a point of the file's own clock, so
            // FFmpeg neither drops that frame nor rounds the times of the frames after it.
            const seek = (videoSeek = await exactSeek(file, first === undefined ? from : first - 0.0005, options.signal));
            videoRead = sourceAt(span.end) - seek + 0.001;
            videoTiming = (start, end) => {
              const at = sourceAt(start), shown = showingFrame(starts, at) ?? at;
              const selection = info?.h264 && options.videoStream && speed === 1 &&
                start === offset && end === rangeEnd && !screenSource && !clipMaskFile(original)
                ? earlySelection(starts, at, fps, frames) : "";
              // Keep frames from the one showing at the piece start; place each where the preview first shows it,
              // SOURCE_FRAME_SLACK before its exact time (a cut a hair before a frame line still shows that frame).
              return `trim=start=${Math.max(0, shown - seek - 0.00025)}:end=${sourceAt(end) - seek}${selection},settb=1/1000000,setpts='max(0,(T-${at - seek + SOURCE_FRAME_SLACK / 1e6})/${speed})/TB'`;
            };
          }
          const alpha = info?.alpha ?? [];
          if (info?.uhd && options.deliveryDecoder?.enabled && !options.hardwareDecode)
            acceleratedInputs.add(args.length);
          args.push(
            ...alpha,
            ...(options.hardwareDecode && info && !alpha.length && process.platform === "darwin" ? ["-hwaccel", "videotoolbox"] : []),
            ...(options.videoStream ? ["-threads", "2"] : []),
            "-ss",
            String(videoSeek ?? seconds(original.in+Math.round(readOffset*(original.speed??1)))),
            "-t",
            String(videoRead ?? seconds(original.duration) * (original.speed ?? 1)),
            "-i",
            file,
          );
        }
        return {
          v,
          exact: !!videoTiming,
          timing: videoTiming ?? ((start: number, end: number) => `trim=start=${(seconds(start - original.start)-seconds(readOffset)) * rate}:duration=${seconds(end - start) * rate},setpts=(PTS-STARTPTS)/${rate}`),
        };
      };
      const main = await openSource(baseOffset, pieces.length ? { start: pieces[0].start, end: pieces[0].end } : undefined),
        v = shade && audible ? (await openSource(baseOffset, undefined, true)).v : main.v;
      if (visible) {
        for (let i = 0; i < pieces.length; i++) {
          const { start, end, clip: c } = pieces[i],
            source = i ? await openSource(start - original.start, pieces[i]) : main,
            tag = `${source.v}_${i}`,
            inputLabel = `${source.v}:v`,
            timing = source.timing(start, end);
          // The mask file of the clip, read from this piece's start (null when no mask uses one).
          const openMaskFile = async () => {
            const maskAsset = clipMaskFile(original), uses = maskFileUses(original);
            if (!maskAsset || !uses) return null;
            const a = p.assets.find((x) => x.id === maskAsset);
            const file = a && await confinedMedia(root, a.path).catch(() => null);
            if (!a || !file || !(await fs.stat(file).then((v) => v.size > 0, () => false)))
              throw new Error(`The mask file of "${original.name}" is missing${a ? ` (${a.name})` : ""}: make the cut-out again or remove that mask`);
            const channel = [...(original.masks ?? []), ...(original.effects ?? []).flatMap((e) => e.masks ?? [])].find((m) => m.source.kind === "file")?.source as { channel?: string };
            const alpha = channel.channel === "alpha" || (channel.channel !== "luma" && await fileHasAlpha(file));
            const mv = input++, speed = original.speed ?? 1;
            args.push(...await alphaInputOptions(file), "-ss", String(seconds(original.in + Math.round((start - original.start) * speed))), "-t", String(seconds(end - start) * speed + 0.1), "-i", file);
            const labels = Array.from({ length: uses }, (_, k) => `mf${tag}_${k}`);
            return { alpha, labels, stream: `[${mv}:v]setpts=(PTS-STARTPTS)/${speed}`, split: `split=${uses}${labels.map((o) => `[${o}]`).join("")}` };
          };
          if (pieces[i].frames) {
            const layer = await glideLayer({ frames: pieces[i].frames!, canvas: { width: w, height: h }, fps, offset, cache });
            if (!layer) {
              filters.push(`[${inputLabel}]nullsink`);
              continue;
            }
            const mask = input++, chrome = layer.chrome ? input++ : 0,
              sequence = (file: string) => ["-threads", "1", "-f", "image2", "-framerate", String(fps), "-start_number", "0", "-i", file];
            args.push(...sequence(layer.mask), ...(layer.chrome ? sequence(layer.chrome) : []));
            // The redrawn cursor goes on the source pixels first, so the glide crops/zooms it too.
            const cursorPlan = screenSource ? await planCursorForGlide({ p, clip: original, start, end, offset, fps, source: screenSource, cache, folder: cursorFolder(p, root, original.assetId!) }) : null;
            const atlasInput = cursorPlan?.atlas ? input++ : undefined;
            if (cursorPlan?.atlas) args.push("-i", cursorPlan.atlas);
            // Source frames land on the output frame grid by the same rule as a fixed piece (the
            // newest frame that has started, on a microsecond clock), so each gets its own geometry.
            if (cursorPlan) filters.push(...cursorPlan.filters(inputLabel, atlasInput, tag, timing), `[zfit${tag}]${layer.crop},format=rgba,${layer.scale}[glide${tag}]`);
            else filters.push(
              `[${inputLabel}]${timing},settb=1/1000000,${layer.crop},setpts=PTS+${start - offset},settb=1/2000000,setpts=PTS-1,fps=${fps}:round=up,format=rgba,${layer.scale}[glide${tag}]`);
            filters.push(
              `color=c=black@0:s=${layer.width}x${layer.height}:r=${fps}:d=${(layer.count + 1) / fps},format=rgba,setpts=PTS+${layer.first}[gbase${tag}]`,
              `[gbase${tag}][glide${tag}]overlay=x='${layer.x}':y='${layer.y}':eval=frame:format=rgb,format=rgba[gplaced${tag}]`,
            );
            // Colour, blur and masks as on a fixed piece, so they do not switch off while the picture moves.
            const matte = await openMaskFile();
            if (matte) filters.push(
              // The matte travels in the alpha of a clear layer, through the picture's own crop, scale and place.
              matte.alpha ? `${matte.stream},format=rgba[gmatte${tag}]`
                : `${matte.stream},split[gmattea${tag}][gmatteb${tag}];[gmattea${tag}]format=rgba[gmattec${tag}];[gmatteb${tag}]format=gray[gmatted${tag}];[gmattec${tag}][gmatted${tag}]alphamerge[gmatte${tag}]`,
              `[gmatte${tag}]settb=1/1000000,${layer.crop},setpts=PTS+${start - offset},settb=1/2000000,setpts=PTS-1,fps=${fps}:round=up,format=rgba,${layer.scale}[gmattes${tag}]`,
              `color=c=black@0:s=${layer.width}x${layer.height}:r=${fps}:d=${(layer.count + 1) / fps},format=rgba,setpts=PTS+${layer.first}[gmattebase${tag}]`,
              `[gmattebase${tag}][gmattes${tag}]overlay=x='${layer.x}':y='${layer.y}':eval=frame:format=rgb,format=rgba,alphaextract,${matte.split}`);
            const placed = await pictureEffects({ args, filters, nextInput: () => input++, cache, maskFile: async () => matte!.labels.shift()!,
              movingShapes: async (masks, combine) => ({ args: sequence(await layer.shapes(masks, combine)), first: layer.first }) },
              original, `gplaced${tag}`, layer.width, layer.height, h, seconds(offset - original.start), `gfx${tag}`);
            filters.push(
              `[${placed}]format=gbrap[gready${tag}]`,
              `[${mask}:v]format=gbrap,setpts=PTS+${layer.first}[gmask${tag}]`,
              `[gready${tag}][gmask${tag}]blend=c3_mode=multiply,format=rgba[gshaped${tag}]`,
            );
            let shaped = `gshaped${tag}`;
            if (layer.chrome) {
              filters.push(
                `[${chrome}:v]format=rgba,setpts=PTS+${layer.first}[gchrome${tag}]`,
                `[${shaped}][gchrome${tag}]overlay=format=rgb[gchromed${tag}]`,
              );
              shaped = `gchromed${tag}`;
            }
            filters.push(`[${shaped}]tpad=stop_mode=clone:stop=2[visual${tag}]`);
            overlay(`visual${tag}`, start, end, String(layer.left), String(layer.top));
            continue;
          }
          const rw = Math.max(2, Math.round(c.rect.width * w)),
            rh = Math.max(2, Math.round(c.rect.height * h)),
            geometry = frameGeometry(c, rw, rh),
            g = geometry.content,
            m = geometry.margin;
          // Crop and scale in the source pixel format, then convert only the fitted frame to
          // RGBA: converting a 4K source to RGBA before scaling cost most of the composition time.
          const crop = c.crop
            ? `crop=iw*${c.crop.width}:ih*${c.crop.height}:iw*${c.crop.x}:ih*${c.crop.y}:exact=1,`
            : "";
          const fit =
            c.fit === "cover"
              ? `scale=${g.width}:${g.height}:force_original_aspect_ratio=increase,format=rgba,crop=${g.width}:${g.height}`
              : `scale=${g.width}:${g.height}:force_original_aspect_ratio=decrease,format=rgba,pad=${g.width}:${g.height}:(ow-iw)/2:(oh-ih)/2:color=black@0`;
          // Screen recordings: zoom and the redrawn cursor, per output frame (null when neither applies here).
          const zoomPlan = screenSource ? await planZoomPiece({
            p, clip: original, base: evaluatedClip(p, original, start, { zoom: false }).crop, start, end, offset, fps,
            source: screenSource, cache, folder: cursorFolder(p, root, original.assetId!),
          }) : null;
          // Zoom pieces sit on the output frame grid already (absolute frame times).
          const elapsed = zoomPlan ? seconds(offset - original.start) : seconds(start - original.start);
          if (zoomPlan) {
            const atlasInput = zoomPlan.atlas ? input++ : undefined;
            if (zoomPlan.atlas) args.push("-i", zoomPlan.atlas);
            filters.push(...zoomPlan.filters(inputLabel, atlasInput, tag, timing, g, c.fit),
              `[zfit${tag}]pad=${rw}:${rh}:${g.x}:${g.y}:color=black@0,setsar=1[boxed${tag}]`);
          } else filters.push(
            `[${inputLabel}]${timing},${crop}${fit}${zoomFilter(original,g.width,g.height,elapsed)},pad=${rw}:${rh}:${g.x}:${g.y}:color=black@0,setsar=1[boxed${tag}]`,
          );
          // Effects and masks (effects.ts / masks.ts): blur, colour, then the clip's masks, on the boxed picture.
          let boxed = `boxed${tag}`;
          if (original.masks?.length || original.effects?.some((e) => e.type === "blur" || e.type === "colour")) {
            const matte = await openMaskFile();
            // WebM rounds timestamps to milliseconds. Hold the last matte through
            // frame sync at EOF. The picture clip still controls the end of the composite.
            if (matte) filters.push(`${matte.stream},${crop}${fit}${zoomFilter(original,g.width,g.height,elapsed)},pad=${rw}:${rh}:${g.x}:${g.y}:color=black@0,setsar=1,${matte.alpha ? "format=rgba,alphaextract" : "format=gray"},tpad=stop_mode=clone:stop=2,${matte.split}`);
            const opaque = info?.h264 && !zoomPlan && c.fit === "cover" && g.width === rw && g.height === rh;
            boxed = await pictureEffects({ opaque, args, filters, nextInput: () => input++, cache, maskFile: async () => matte!.labels.shift()! }, original, boxed, rw, rh, h, elapsed, `fx${tag}`);
          }
          // The shape is one still multiplied into the alpha (its single frame stays for every frame).
          const shape = await shapeMaskFile(c, rw, rh, cache);
          if (shape) {
            const sv = input++;
            args.push("-i", shape);
            filters.push(`[${boxed}]format=gbrap[boxedp${tag}]`, `[${sv}:v]format=gbrap[shape${tag}]`, `[boxedp${tag}][shape${tag}]blend=c3_mode=multiply,format=rgba[shaped${tag}]`);
          }
          filters.push(`[${shape ? `shaped${tag}` : boxed}]pad=${rw + 2 * m}:${rh + 2 * m}:${m}:${m}:color=black@0[fit${tag}]`);
          let visual = `fit${tag}`;
          const chrome = await chromeFile(c, rw, rh, cache);
          if (chrome) {
            const cv = input++;
            // Two frames longer than the piece: with shortest=1 a chrome input that ends with the
            // piece cut off its last picture frame (a blank frame where a glide or layout began).
            args.push("-i", chrome);
            filters.push(
              `[${cv}:v]${repeat(seconds(end - start) + 2 / fps).slice(1)}${zoomPlan ? `,setpts=PTS+${zoomPlan.first}` : ""}[chromeimage${tag}]`,
              `[${visual}][chromeimage${tag}]overlay=shortest=1:format=auto[chrome${tag}]`,
            );
            visual = `chrome${tag}`;
          }
          filters.push(
            `[${visual}]format=rgba${alphaFilter(c, rw + 2 * m, rh + 2 * m, elapsed)}${transitionFilter(c, elapsed)}${effectAlphaFilter(original, rw, rh, m, elapsed)}${opacityFilter(c)},tpad=stop_mode=clone:stop=2${zoomPlan ? "" : `,setpts=PTS+${seconds(start-offset)}/TB`}[visual${tag}]`,
          );
          const position = overlayPosition({...c,start:c.start-offset}, w, h, rw, rh), slide = slideOffset(original, w, h, seconds(offset - original.start));
          // Screen + camera while zoomed: the bubble layer shrinks and fades per frame.
          const lx = Math.round(c.rect.x * w) - m, ly = Math.round(c.rect.y * h) - m;
          const cameraFx = role === "camera" && !original.freePlacement && !c.transition ? planCameraEffects({
            p, start, end, offset, fps, cache,
            layer: { x: lx, y: ly, w: rw + 2 * m, h: rh + 2 * m }, box: { x: lx + m, y: ly + m, w: rw, h: rh },
          }) : null;
          if (cameraFx) filters.push(cameraFx.filters(`visual${tag}`, tag));
          overlay(
            cameraFx ? `camfx${tag}` : `visual${tag}`,
            start,
            end,
            cameraFx ? cameraFx.x : `(${position.x}${slide.x})-${m}`,
            cameraFx ? cameraFx.y : `(${position.y}${slide.y})-${m}`,
            zoomPlan ? false : source.exact,
          );
        }
      }
      if (audible) {
        filters.push(audioClipFilter(original, v, rate));
        audio.push(`[a${v}]`);
      }
    }
    if (options.preparedCaptions !== null && p.captionsEnabled !== false && p.captions?.length) {
      onProgress("Rendering captions…");
      const seek = options.captionOrigin === undefined
        ? cachedFrameSeek(offset, fps)
        : Math.max(0, Math.round((rangeStart - options.captionOrigin) * fps / 1e6) / fps - 1e-6);
      args.push(...(seek ? ["-ss", String(seek)] : []), "-i",
        options.preparedCaptions ?? await renderCaptions({ ...captionProject, canvas: p.canvas }, cache, options.signal));
      filters.push(
        `[${layer}][${input++}:v]overlay=y=${options.captionTop ?? 0}:eof_action=pass:repeatlast=0[captioned]`,
      );
      layer = "captioned";
    }
    filters.push(
      `[${layer}]${options.range&&!options.losslessVideoOnly?`trim=start=${seconds(rangeStart)}:end=${seconds(rangeStart)+frames/fps},setpts=PTS-STARTPTS,`:""}${options.width && options.height ? `scale=${options.width}:${options.height}:flags=lanczos,` : ""}pad=ceil(iw/2)*2:ceil(ih/2)*2,format=yuv420p[outv]`,
    );
    if (audio.length) {filters.push(audioMixFilter(audio, total));if(options.range)filters.push(`[outa]atrim=start=${seconds(rangeStart)}:end=${seconds(rangeEnd)},asetpts=PTS-STARTPTS[rangedAudio]`); }
    const graph = filters.join(";");
    // Windows allows about 32,000 characters in one command. A long recipe goes in a file instead.
    if (process.platform === "win32" && graph.length > 8000) {
      const file = path.join(cache, "graph.txt");
      await fs.writeFile(file, graph);
      args.push("-/filter_complex", file, "-map", "[outv]");
    } else args.push("-filter_complex", graph, "-map", "[outv]");
    if (audio.length)
      args.push("-map", options.range?"[rangedAudio]":"[outa]", "-c:a", "aac", "-b:a", "192k");
    if(options.videoStream)args.push("-an","-c:v","rawvideo","-threads","1","-pix_fmt","yuv420p","-r",String(fps),"-frames:v",String(frames),"-f","rawvideo","pipe:1");
    else if(options.losslessVideoOnly)args.push("-an","-c:v","ffv1","-level","3","-threads","2","-pix_fmt","yuv420p","-r",String(fps),"-frames:v",String(frames),"-f","matroska","-progress","pipe:1","-nostats",output);
    else args.push(
      "-c:v",
      "libx264",
      "-preset",
      options.encoderPreset || "fast",
      "-crf",
      String(options.crf ?? 18),
      "-r",
      String(fps),
      "-frames:v",
      String(frames),
      "-movflags",
      "+faststart",
      "-f",
      "mp4",
      "-progress",
      "pipe:1",
      "-nostats",
      output,
    );
    onProgress("Encoding the timeline…");
    if (options.videoStream) {
      const decoder = options.deliveryDecoder;
      const fast = decoder?.enabled && acceleratedInputs.size ? {
        args: args.flatMap((arg, index) => acceleratedInputs.has(index) ? ["-hwaccel", "videotoolbox", arg] : [arg]),
        disable: () => { decoder.enabled = false; },
      } : undefined;
      await pipeVideo(args, options.videoStream, options.signal, fast);
    }
    else await run(binary("ffmpeg"), args, {
      signal: options.signal,
      onProgress: options.onPercent,
    });
    onProgress("Export complete");
    return output;
  } catch (error) {
    await fs.rm(output, { force: true });
    throw error;
  } finally {
    await fs.rm(cache, { recursive: true, force: true });
  }
}
