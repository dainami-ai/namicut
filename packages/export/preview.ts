import { promises as fs } from "node:fs";
import { availableParallelism } from "node:os";
import path from "node:path";
import { duration, type Project } from "../project-core/index";
import { resolveOutput } from "../project-core/output";
import { exportFrameCount, frameTime } from "../project-core/frames";
import { binary, run } from "../project-core/store";
import { exportAudio } from "../motion/audio-mix";
import { withCompositionAudio } from "../project-core/composition-media";
import { composeFrame } from "./frame";
import { renderVideo } from "./render-video";
import type { ExportRequest, SnapshotFile } from "./types";

/** Longest range one preview covers. */
export const PREVIEW_MAX_US = 60_000_000;
export const PREVIEW_SHOWS = ["frames", "sound", "video"] as const;
export type PreviewShow = (typeof PREVIEW_SHOWS)[number];
export type PreviewMode = "quick" | "quality";
export type PreviewModeRequest = PreviewMode | "auto";

export function choosePreviewMode(mode: PreviewModeRequest, underLoad: boolean): PreviewMode {
  return mode === "auto" ? (underLoad ? "quick" : "quality") : mode;
}

export type PreviewPlan = { start: number; end: number; show: PreviewShow[]; frames: number; times: number[]; adjusted: string[]; mode: PreviewModeRequest };

/** "0:07.50": minutes, seconds and hundredths, as agents and the sheet labels show timeline time. */
export function timecode(us: number) {
  const cs = Math.max(0, Math.round(us / 10_000)), s = Math.floor(cs / 100), h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60);
  const rest = `${String(s % 60).padStart(2, "0")}.${String(cs % 100).padStart(2, "0")}`;
  return h ? `${h}:${String(m).padStart(2, "0")}:${rest}` : `${m}:${rest}`;
}

/**
 * Checks a preview request against the timeline. Unclear-but-fixable values (an end past the timeline, a frame
 * count outside 4-25) are clamped and named in `adjusted`; a range over 60 s or outside the timeline is refused.
 */
export function planPreview(p: Project, a: { start?: unknown; end?: unknown; show?: unknown; frames?: unknown; mode?: unknown }): PreviewPlan {
  const mode = a.mode === undefined ? "auto" : a.mode;
  if (mode !== "auto" && mode !== "quick" && mode !== "quality")
    throw new Error('Preview mode must be "auto", "quick" or "quality"');
  const total = duration(p), adjusted: string[] = [];
  if (total <= 0) throw new Error("This video is empty. Add media or a graphic before asking for a preview.");
  const start = Number(a.start ?? 0);
  if (!Number.isSafeInteger(start) || start < 0 || start >= total)
    throw new Error(`start must be a whole number of microseconds inside the timeline (0 to ${total - 1})`);
  let end = Number(a.end ?? Math.min(total, start + 10_000_000));
  if (!Number.isSafeInteger(end) || end <= start) throw new Error("end must be a whole number of microseconds after start");
  if (end > total) {
    adjusted.push(`end ${end} is past the timeline; used ${total}`);
    end = total;
  }
  if (end - start > PREVIEW_MAX_US)
    throw new Error(`A preview covers at most 60 s; this range is ${((end - start) / 1e6).toFixed(1)} s. Ask for a narrower start/end.`);
  const asked = a.show === undefined ? ["frames", "sound"] : Array.isArray(a.show) ? a.show : [a.show];
  for (const s of asked) if (!PREVIEW_SHOWS.includes(s as PreviewShow)) throw new Error(`show must list "frames", "sound" and/or "video", not ${JSON.stringify(s)}`);
  const show = PREVIEW_SHOWS.filter((s) => asked.includes(s));
  if (!show.length) throw new Error('show must list "frames", "sound" and/or "video"');
  let frames = a.frames === undefined ? 6 : Math.round(Number(a.frames));
  if (!Number.isFinite(frames)) throw new Error("frames must be a number from 4 to 25");
  if (frames < 4 || frames > 25) {
    adjusted.push(`frames ${a.frames} is outside 4-25; used ${Math.min(25, Math.max(4, frames))}`);
    frames = Math.min(25, Math.max(4, frames));
  }
  const range = { start, end }, available = exportFrameCount(range, p.canvas.fps);
  if (frames > available) {
    adjusted.push(`the range holds only ${available} frame${available === 1 ? "" : "s"}; used ${available}`);
    frames = available;
  }
  // Evenly spread over the export frame grid, first and last frame included, never the same frame twice.
  const times = Array.from({ length: frames }, (_, i) =>
    frameTime(range, p.canvas.fps, frames === 1 ? 0 : Math.round((i * (available - 1)) / (frames - 1))));
  return { start, end, show, frames, times, adjusted, mode };
}

/**
 * Fast 480p (short edge) settings, like the export's fast preset, plus two shortcuts
 * only previews take: a cheaper x264 preset (about a quarter less encoder work for a bigger file) and the Mac's
 * hardware video decoder for the sources. Exports never get these.
 */
export function previewOutput(p: Project, mode: PreviewMode = "quality") {
  const short = Math.min(p.canvas.width, p.canvas.height), scale = Math.min(1, 480 / short);
  const fps = mode === "quick" ? Math.min(15, p.canvas.fps) : p.canvas.fps;
  const output = resolveOutput(p, { kind: "video", preset: "fast", size: "custom", width: Math.round(p.canvas.width * scale), fps });
  return { ...output, encoderPreset: "superfast", hardwareDecode: true };
}

/** A heavy video's ready preview copy (the editor's Fast playback file), pinned into the worker at `target`. */
export type PreviewCopy = { assetId: string; target: string; width: number; height: number };
/** The project the small video is drawn from: videos with a ready preview copy read the copy instead. */
export function withPreviewCopies(p: Project, copies: PreviewCopy[] = []) {
  if (!copies.length) return p;
  const q = structuredClone(p);
  for (const c of copies) {
    const a = q.assets.find((x) => x.id === c.assetId);
    if (a) Object.assign(a, { path: c.target, width: c.width, height: c.height });
  }
  return q;
}

// ---- Frame sheet: a grid of frames with a timecode on each, drawn without a font library. ----

const GLYPHS: Record<string, string[]> = {
  "0": ["01110", "10001", "10011", "10101", "11001", "10001", "01110"],
  "1": ["00100", "01100", "00100", "00100", "00100", "00100", "01110"],
  "2": ["01110", "10001", "00001", "00010", "00100", "01000", "11111"],
  "3": ["11110", "00001", "00001", "01110", "00001", "00001", "11110"],
  "4": ["00010", "00110", "01010", "10010", "11111", "00010", "00010"],
  "5": ["11111", "10000", "11110", "00001", "00001", "10001", "01110"],
  "6": ["00110", "01000", "10000", "11110", "10001", "10001", "01110"],
  "7": ["11111", "00001", "00010", "00100", "01000", "01000", "01000"],
  "8": ["01110", "10001", "10001", "01110", "10001", "10001", "01110"],
  "9": ["01110", "10001", "10001", "01111", "00001", "00010", "01100"],
  ":": ["00000", "00100", "00100", "00000", "00100", "00100", "00000"],
  ".": ["00000", "00000", "00000", "00000", "00000", "01100", "01100"],
  " ": ["00000", "00000", "00000", "00000", "00000", "00000", "00000"],
};
/** Layout of a sheet with `n` cells of the canvas's shape, at most `maxWidth` wide. */
export function sheetLayout(n: number, canvas: { width: number; height: number }, maxWidth = 1600) {
  const cols = Math.ceil(Math.sqrt(n)), rows = Math.ceil(n / cols), gap = 4;
  const long = Math.min(480, Math.floor((maxWidth - gap * (cols + 1)) / cols));
  const landscape = canvas.width >= canvas.height;
  const even = (v: number) => Math.max(2, Math.round(v / 2) * 2);
  const cellW = even(landscape ? long : (long * canvas.width) / canvas.height);
  const cellH = even(landscape ? (long * canvas.height) / canvas.width : long);
  return { cols, rows, gap, cellW, cellH, width: cols * cellW + gap * (cols + 1), height: rows * cellH + gap * (rows + 1) };
}
/** Draws the RGB cells into one sheet with a timecode label in each cell's top-left corner. */
export function drawSheet(cells: Buffer[], labels: string[], layout: ReturnType<typeof sheetLayout>) {
  const { cols, gap, cellW, cellH, width, height } = layout, out = Buffer.alloc(width * height * 3, 24);
  const scale = cellW >= 320 ? 3 : 2;
  cells.forEach((cell, i) => {
    const x0 = gap + (i % cols) * (cellW + gap), y0 = gap + Math.floor(i / cols) * (cellH + gap);
    for (let y = 0; y < cellH; y++) cell.copy(out, ((y0 + y) * width + x0) * 3, y * cellW * 3, (y + 1) * cellW * 3);
    const text = labels[i] || "", pad = 2 * scale, boxW = Math.min(cellW, text.length * 6 * scale + pad * 2 - scale), boxH = Math.min(cellH, 7 * scale + pad * 2);
    for (let y = 0; y < boxH; y++)
      for (let x = 0; x < boxW; x++) {
        const o = ((y0 + y) * width + x0 + x) * 3;
        for (let c = 0; c < 3; c++) out[o + c] = Math.round(out[o + c] * 0.25);
      }
    [...text].forEach((ch, k) => {
      const g = GLYPHS[ch] || GLYPHS[" "];
      for (let gy = 0; gy < 7; gy++)
        for (let gx = 0; gx < 5; gx++) {
          if (g[gy][gx] !== "1") continue;
          for (let sy = 0; sy < scale; sy++)
            for (let sx = 0; sx < scale; sx++) {
              const x = pad + (k * 6 + gx) * scale + sx, y = pad + gy * scale + sy;
              if (x >= cellW || y >= cellH) continue;
              out.fill(255, ((y0 + y) * width + x0 + x) * 3, ((y0 + y) * width + x0 + x) * 3 + 3);
            }
        }
    });
  });
  return out;
}

// ---- Sound facts, measured from decoded samples. ----

const db = (meanSquare: number) => (meanSquare > 1e-12 ? Math.round(10 * Math.log10(meanSquare) * 10) / 10 : -120);
/** Loudest channel's mean square over [from, to) samples of interleaved audio. */
function meanSquare(samples: Float32Array, channels: number, from: number, to: number) {
  let best = 0;
  for (let c = 0; c < channels; c++) {
    let sum = 0, n = 0;
    for (let i = Math.max(0, from); i < Math.min(to, samples.length / channels); i++, n++) sum += samples[i * channels + c] ** 2;
    if (n) best = Math.max(best, sum / n);
  }
  return best;
}
export const SILENCE_DB = -50, SILENCE_MIN_US = 400_000, CLIP_LEVEL = 0.999;
/**
 * Levels (RMS dBFS, loudest channel) every 0.5 s, peak, silent stretches (below -50 dBFS for 0.4 s or more) and
 * clipped samples. Times are timeline microseconds: `start` is the timeline time of the first sample.
 */
export function soundFacts(samples: Float32Array, channels: number, rate: number, start: number) {
  const frames = Math.floor(samples.length / channels), toUs = (i: number) => start + Math.round((i * 1e6) / rate);
  const step = Math.round(rate / 2), levels: number[] = [];
  for (let i = 0; i < frames; i += step) levels.push(db(meanSquare(samples, channels, i, i + step)));
  let peak = 0;
  for (let i = 0; i < samples.length; i++) peak = Math.max(peak, Math.abs(samples[i]));
  // Silence on a 50 ms grid, joined into stretches.
  const win = Math.round(rate / 20), silences: { start: number; end: number }[] = [];
  let runStart = -1;
  for (let i = 0; i <= frames; i += win) {
    const quiet = i < frames && db(meanSquare(samples, channels, i, i + win)) < SILENCE_DB;
    if (quiet && runStart < 0) runStart = i;
    if (!quiet && runStart >= 0) {
      const end = Math.min(i, frames);
      if (((end - runStart) * 1e6) / rate >= SILENCE_MIN_US) silences.push({ start: toUs(runStart), end: toUs(end) });
      runStart = -1;
    }
  }
  // Clipped samples, grouped into moments at least 0.1 s apart.
  let clipped = 0;
  const clipAt: number[] = [];
  for (let i = 0; i < frames; i++) {
    let hit = false;
    for (let c = 0; c < channels; c++) if (Math.abs(samples[i * channels + c]) >= CLIP_LEVEL) hit = true;
    if (!hit) continue;
    clipped++;
    const t = toUs(i);
    if (!clipAt.length || t - clipAt[clipAt.length - 1] >= 100_000) clipAt.push(t);
  }
  return {
    levelsDb: levels,
    rmsDb: db(meanSquare(samples, channels, 0, frames)),
    peakDb: peak > 0 ? Math.round(20 * Math.log10(peak) * 10) / 10 : -120,
    silences,
    clipping: { samples: clipped, at: clipAt.slice(0, 20) },
  };
}

/** Integrated loudness (ITU-R BS.1770-4 / EBU R128, LUFS) of 48 kHz interleaved audio; null when too short or silent. */
export function integratedLoudness(samples: Float32Array, channels: number, rate = 48000) {
  if (rate !== 48000) throw new Error("Loudness expects 48 kHz audio");
  const frames = Math.floor(samples.length / channels), block = 19200, hop = 4800;
  if (frames < block) return null;
  // K-weighting: high shelf then high pass, 48 kHz coefficients from the standard.
  const stages = [
    { b: [1.53512485958697, -2.69169618940638, 1.19839281085285], a: [-1.69065929318241, 0.73248077421585] },
    { b: [1, -2, 1], a: [-1.99004745483398, 0.99007225036621] },
  ];
  const squared = new Float64Array(frames);
  for (let c = 0; c < channels; c++) {
    const state = stages.map(() => [0, 0, 0, 0]);
    for (let i = 0; i < frames; i++) {
      let x = samples[i * channels + c];
      stages.forEach((s, k) => {
        const z = state[k], y = s.b[0] * x + s.b[1] * z[0] + s.b[2] * z[1] - s.a[0] * z[2] - s.a[1] * z[3];
        z[1] = z[0]; z[0] = x; z[3] = z[2]; z[2] = y;
        x = y;
      });
      squared[i] += x * x;
    }
  }
  const prefix = new Float64Array(frames + 1);
  for (let i = 0; i < frames; i++) prefix[i + 1] = prefix[i] + squared[i];
  const blocks: number[] = [];
  for (let i = 0; i + block <= frames; i += hop) blocks.push((prefix[i + block] - prefix[i]) / block);
  const lufs = (z: number) => -0.691 + 10 * Math.log10(z);
  const absolute = blocks.filter((z) => z > 0 && lufs(z) > -70);
  if (!absolute.length) return null;
  const gate = lufs(absolute.reduce((s, z) => s + z, 0) / absolute.length) - 10;
  const kept = absolute.filter((z) => lufs(z) > gate);
  return Math.round(lufs(kept.reduce((s, z) => s + z, 0) / kept.length) * 10) / 10;
}

/** Level 0.25 s before and after each cut; jumps of 6 dB or more are listed. */
export function cutJumps(samples: Float32Array, channels: number, rate: number, start: number, cuts: number[]) {
  const span = Math.round(rate / 4), at = (us: number) => Math.round(((us - start) * rate) / 1e6);
  return cuts
    .map((cut) => {
      const i = at(cut), before = db(meanSquare(samples, channels, i - span, i)), after = db(meanSquare(samples, channels, i, i + span));
      return { at: cut, beforeDb: before, afterDb: after, jumpDb: Math.round((after - before) * 10) / 10 };
    })
    .filter((c) => Math.abs(c.jumpDb) >= 6);
}

/** Where audible clips start or end strictly inside the range: the cuts a listener hears. */
export function audibleCuts(p: Project, range: { start: number; end: number }) {
  const q = withCompositionAudio(p), edges = new Set<number>();
  for (const c of q.clips) {
    const track = q.tracks.find((t) => t.id === c.trackId);
    if (c.muted || c.volume <= 0 || track?.muted || c.sourceStream === "picture") continue;
    if (!q.assets.find((a) => a.id === c.assetId)?.hasAudio) continue;
    for (const t of [c.start, c.start + c.duration]) if (t > range.start && t < range.end) edges.add(t);
  }
  return [...edges].sort((a, b) => a - b);
}

async function decodeFloat(file: string, temp: string, signal: AbortSignal) {
  const raw = path.join(temp, path.basename(file) + ".f32");
  await run(binary("ffmpeg"), ["-v", "error", "-y", "-i", file, "-f", "f32le", "-acodec", "pcm_f32le", "-ar", "48000", "-ac", "2", raw], { signal });
  const b = await fs.readFile(raw);
  await fs.rm(raw, { force: true });
  return new Float32Array(b.buffer, b.byteOffset, Math.floor(b.byteLength / 4));
}

// ---- The worker side: one hidden process draws whatever the agent asked for. ----

export type PreviewRequest = {
  kind: "preview";
  project: Project;
  files: SnapshotFile[];
  root: string;
  cacheRoot: string;
  sourceCache: string;
  start: number;
  end: number;
  show: PreviewShow[];
  times: number[];
  mode?: PreviewMode;
  /** Preview copies the small video reads instead of the originals (frames and sound always read originals). */
  copies?: PreviewCopy[];
  /** Folder for the sheet and temporary audio. */
  work: string;
  /** Where the small video goes (a `.partial` name the app renames), and its thumbnail. */
  video?: string;
  thumb?: string;
};
export type SoundReport = {
  mix: ReturnType<typeof soundFacts> & { lufs: number | null; cuts: number; jumps: ReturnType<typeof cutJumps> };
  tracks: (ReturnType<typeof soundFacts> & { trackId: string; name: string })[];
  levelStepUs: 500_000;
  silenceBelowDb: number;
} | { silent: true; note: string };
export type PreviewResult = {
  sheet?: { file: string; width: number; height: number; png?: Buffer };
  sound?: SoundReport;
  video?: { file: string; thumb: string; width: number; height: number; bytes: number; fps: number; mode: PreviewMode };
  timings: Partial<Record<PreviewShow | "queue", number>>;
};

/** Frames composed at once for a sheet. */
export const FRAME_JOBS = Math.max(1, Math.min(4, Math.floor((availableParallelism() - 2) / 2)));
export async function renderPreview(
  r: PreviewRequest,
  options: { runtime: string; signal: AbortSignal; chromePath?: string },
): Promise<PreviewResult> {
  const range = { start: r.start, end: r.end }, timings: PreviewResult["timings"] = {}, result: PreviewResult = { timings };
  await fs.mkdir(r.work, { recursive: true });
  if (r.show.includes("frames")) {
    const t0 = Date.now(), layout = sheetLayout(r.times.length, r.project.canvas), cells: Buffer[] = [];
    const draw = async (i: number) => {
      const png = await composeFrame(r.project, r.root, r.times[i], {
        runtime: options.runtime, cacheRoot: r.cacheRoot, sourceCache: r.sourceCache, signal: options.signal,
        temp: path.join(r.work, "frame-" + i), width: layout.cellW, chromePath: options.chromePath,
      });
      const input = path.join(r.work, `cell-${i}.png`), raw = path.join(r.work, `cell-${i}.rgb`);
      await fs.writeFile(input, png);
      await run(binary("ffmpeg"), ["-v", "error", "-y", "-i", input, "-vf", `scale=${layout.cellW}:${layout.cellH}`, "-f", "rawvideo", "-pix_fmt", "rgb24", raw], { signal: options.signal });
      cells[i] = await fs.readFile(raw);
    };
    // Each frame decodes its sources on its own, so a few at once use the Mac's cores instead of waiting in line.
    let next = 0;
    await Promise.all(Array.from({ length: Math.min(FRAME_JOBS, r.times.length) }, async () => {
      while (next < r.times.length) await draw(next++);
    }));
    const raw = path.join(r.work, "sheet.rgb"), file = path.join(r.work, "sheet.png");
    await fs.writeFile(raw, drawSheet(cells, r.times.map(timecode), layout));
    await run(binary("ffmpeg"), ["-v", "error", "-y", "-f", "rawvideo", "-pix_fmt", "rgb24", "-s", `${layout.width}x${layout.height}`, "-i", raw, "-frames:v", "1", file], { signal: options.signal });
    result.sheet = { file, width: layout.width, height: layout.height };
    timings.frames = Date.now() - t0;
  }
  if (r.show.includes("sound")) {
    const t0 = Date.now(), audio = withCompositionAudio(r.project);
    const audible = (p: Project) => p.clips.some((c) => c.start < range.end && c.start + c.duration > range.start && !c.muted && c.volume > 0 &&
      c.sourceStream !== "picture" && !p.tracks.find((t) => t.id === c.trackId)?.muted && p.assets.find((a) => a.id === c.assetId)?.hasAudio);
    if (!audible(audio)) result.sound = { silent: true, note: "Nothing is audible in this range (no audio, or its tracks/clips are muted)." };
    else {
      const mixFile = path.join(r.work, "mix.wav");
      await exportAudio(r.project, r.root, mixFile, "wav", 2, options.signal, undefined, range);
      const mix = await decodeFloat(mixFile, r.work, options.signal);
      const cuts = audibleCuts(r.project, range);
      const tracks: Extract<SoundReport, { mix: unknown }>["tracks"] = [];
      for (const track of r.project.tracks) {
        // Each track alone: every other track muted, same mixer as export.
        const only = structuredClone(r.project);
        for (const t of only.tracks) if (t.id !== track.id) t.muted = true;
        if (!audible(withCompositionAudio(only))) continue;
        const file = path.join(r.work, `track-${tracks.length}.wav`);
        await exportAudio(only, r.root, file, "wav", 2, options.signal, undefined, range);
        tracks.push({ trackId: track.id, name: track.name, ...soundFacts(await decodeFloat(file, r.work, options.signal), 2, 48000, r.start) });
      }
      result.sound = {
        mix: { ...soundFacts(mix, 2, 48000, r.start), lufs: integratedLoudness(mix, 2), cuts: cuts.length, jumps: cutJumps(mix, 2, 48000, r.start, cuts) },
        tracks,
        levelStepUs: 500_000,
        silenceBelowDb: SILENCE_DB,
      };
    }
    timings.sound = Date.now() - t0;
  }
  if (r.show.includes("video") && r.video && r.thumb) {
    const mode = r.mode ?? "quality";
    const t0 = Date.now(), settings = previewOutput(r.project, mode), directory = path.join(r.work, "video");
    await fs.mkdir(directory, { recursive: true });
    const request = { job: { settings, range }, project: withPreviewCopies(r.project, r.copies), directory, cacheRoot: r.cacheRoot, sourceCache: r.sourceCache } as unknown as ExportRequest;
    if (options.chromePath) process.env.NAMI_EXPORT_CHROME = options.chromePath;
    await renderVideo(request, r.root, r.video, options.runtime, options.signal, () => {}, { preview: true });
    await run(binary("ffmpeg"), ["-v", "error", "-y", "-i", r.video, "-frames:v", "1", "-vf", "scale=-2:120", "-f", "image2", r.thumb], { signal: options.signal });
    result.video = { file: r.video, thumb: r.thumb, width: settings.width, height: settings.height, mode, fps: settings.fps, bytes: (await fs.stat(r.video)).size };
    timings.video = Date.now() - t0;
  }
  return result;
}
