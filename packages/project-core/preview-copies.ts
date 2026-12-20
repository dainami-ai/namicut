import { backgroundProcess, pauseBackground } from "./background-process";
import { type ChildProcess } from "node:child_process";
import { createHash } from "node:crypto";
import { promises as fs } from "node:fs";
import { setPriority } from "node:os";
import path from "node:path";
import { binary, run } from "./store";
import { activeClips, uid, type Asset, type Project } from "./index";
import { alphaDecoder } from "../motion/alpha-input";

/**
 * Preview copies: a light H.264 copy of each video bigger than 1080p, made in the background, one at a time.
 * Preview may play the copy; export, stills and review frames always read the original. Copies keep the
 * original's timestamps (no frame-rate change, the same timescale) and its sound untouched, so a copy shows the
 * same frame at the same time. They live in `<project>/.cache/previews/<key>` and are keyed by content, not path.
 * See-through sources (VP9 alpha, ProRes 4444…) get a see-through VP9 WebM copy instead.
 */
export const PREVIEW_FORMAT = "v1";
export const PREVIEW_BOX = { width: 1920, height: 1080 };
/** Seconds between keyframes. Measured on the 4K60 camera: seek+decode 141 ms (vs 125 ms all-keyframe and
 * 1497 ms for the original) at 0.41 MB per second of video (vs 3.1 MB/s all-keyframe). */
export const PREVIEW_KEYFRAME_SECONDS = 0.5;

export type PreviewState = "waiting" | "making" | "ready" | "failed";
/** `required`: the decoder can't play the original, so preview always plays this copy (Full too). */
export type PreviewStatus = { state: PreviewState; progress: number; error?: string };

export const isHeavyVideo = (a: Pick<Asset, "kind" | "width" | "height">) =>
  a.kind === "video" && (a.width || 0) * (a.height || 0) > PREVIEW_BOX.width * PREVIEW_BOX.height;

/** Codecs (ffprobe names) the preview's WebCodecs decoder plays. Anything else (ProRes, DNxHD, MJPEG…) always
 * plays from an H.264 preview copy, whatever its size. */
export const PLAYABLE_CODECS = new Set(["h264", "hevc", "vp8", "vp9", "av1"]);
export const needsPreviewCopy = (a: Pick<Asset, "kind" | "width" | "height">, codec?: string) =>
  isHeavyVideo(a) || (a.kind === "video" && !!codec && !PLAYABLE_CODECS.has(codec));

/** The video codec of a file (ffprobe name), or "" if unknown. */
export async function videoCodec(file: string) {
  try {
    const p = JSON.parse(await run(binary("ffprobe"), ["-v", "error", "-select_streams", "v:0", "-show_entries", "stream=codec_name", "-of", "json", file]));
    return String(p.streams?.[0]?.codec_name || "");
  } catch {
    return "";
  }
}

/** Fits inside 1920×1080 with the aspect kept; even sides for H.264. */
export function previewSize(width: number, height: number) {
  const scale = Math.min(1, PREVIEW_BOX.width / width, PREVIEW_BOX.height / height);
  const even = (v: number) => Math.max(2, Math.round((v * scale) / 2) * 2);
  return { width: even(width), height: even(height) };
}

/** Size, the first and last megabyte, and the format version: the same file anywhere has the same key. */
export async function previewKey(file: string): Promise<string> {
  const h = await fs.open(file, "r");
  try {
    const { size } = await h.stat();
    const part = Math.min(size, 1 << 20);
    const head = Buffer.alloc(part), tail = Buffer.alloc(part);
    await h.read(head, 0, part, 0);
    await h.read(tail, 0, part, Math.max(0, size - part));
    return createHash("sha256").update(`${PREVIEW_FORMAT}:${size}:`).update(head).update(tail).digest("hex").slice(0, 32);
  } finally {
    await h.close();
  }
}

type Stream = { codec_name?: string; pix_fmt?: string; tags?: Record<string, string> };
/** A video stream with alpha: VP9 with alpha side data, or a pixel format with an alpha plane (ProRes 4444, PNG…). */
export const streamAlpha = (s: Stream) => alphaDecoder(s).length > 0 || /^(yuva|rgba|argb|bgra|abgr|gbrap|ya\d)/.test(s.pix_fmt ?? "");
/** For a see-through file: the input options that read its alpha (VP9 needs libvpx). Undefined for opaque files. */
export async function sourceAlpha(file: string): Promise<string[] | undefined> {
  try {
    const p = JSON.parse(await run(binary("ffprobe"), ["-v", "error", "-select_streams", "v:0", "-show_streams", "-of", "json", file]));
    const s: Stream = p.streams?.[0] ?? {};
    return streamAlpha(s) ? alphaDecoder(s) : undefined;
  } catch {
    return undefined;
  }
}

/** A .mov stays .mov so any sound it carries can be copied as is. */
export const previewExtension = (file: string) => (path.extname(file).toLowerCase() === ".mov" ? ".mov" : ".mp4");

/** `alpha`: the source is see-through (its input options): the copy is a see-through VP9 WebM. */
export function previewArgs(input: string, output: string, o: { width: number; height: number; timescale?: number; hardware: boolean; alpha?: string[] }) {
  if (o.alpha) return [
    "-v", "error", "-nostdin", "-y", "-progress", "pipe:1", ...o.alpha, "-i", input,
    "-map", "0:v:0", "-map", "0:a:0?",
    "-vf", `scale=${o.width}:${o.height}`,
    "-c:v", "libvpx-vp9", "-pix_fmt", "yuva420p", "-b:v", "0", "-crf", "30", "-deadline", "realtime", "-cpu-used", "8", "-row-mt", "1",
    "-auto-alt-ref", "0",
    "-force_key_frames", `expr:gte(t,n_forced*${PREVIEW_KEYFRAME_SECONDS})`,
    "-fps_mode", "passthrough",
    "-c:a", "libopus", "-b:a", "160k",
    output,
  ];
  return [
    "-v", "error", "-nostdin", "-y", "-progress", "pipe:1", "-i", input,
    "-map", "0:v:0", "-map", "0:a:0?",
    "-vf", `scale=${o.width}:${o.height}`,
    ...(o.hardware
      ? ["-c:v", "h264_videotoolbox", "-q:v", "55", "-realtime", "0"]
      : ["-c:v", "libx264", "-preset", "veryfast", "-crf", "21", "-threads", "2"]),
    "-pix_fmt", "yuv420p",
    "-force_key_frames", `expr:gte(t,n_forced*${PREVIEW_KEYFRAME_SECONDS})`,
    // Every frame keeps its own time: variable-rate screen recordings stay variable-rate.
    "-fps_mode", "passthrough",
    ...(o.timescale ? ["-video_track_timescale", String(o.timescale)] : []),
    "-c:a", "copy",
    "-movflags", "+faststart",
    output,
  ];
}

export type PreviewJob = { assetId: string; input: string; output: string; duration: number; width: number; height: number; alpha?: string[] };
/** Runs one copy job. Reports progress 0..1. Returns the child so the queue can pause or stop it. */
export type PreviewEncoder = (job: PreviewJob, progress: (fraction: number) => void) => { done: Promise<void>; child?: ChildProcess; stop?: () => void };

let hardware: Promise<boolean> | undefined;
function hasHardware() {
  return (hardware ??= run(binary("ffmpeg"), ["-hide_banner", "-encoders"]).then(t => /h264_videotoolbox/.test(t), () => false));
}
async function timescale(file: string) {
  try {
    const p = JSON.parse(await run(binary("ffprobe"), ["-v", "error", "-select_streams", "v:0", "-show_entries", "stream=time_base", "-of", "json", file]));
    const den = Number(String(p.streams?.[0]?.time_base || "").split("/")[1]);
    return Number.isSafeInteger(den) && den > 0 && den <= 1_000_000 ? den : undefined;
  } catch {
    return undefined;
  }
}

/** The bundled ffmpeg, at low priority, with the hardware encoder when there is one. */
export const ffmpegEncoder: PreviewEncoder = (job, progress) => {
  let child: ChildProcess | undefined;
  const attempt = (hw: boolean, scale?: number) =>
    new Promise<void>((resolve, reject) => {
      child = backgroundProcess(binary("ffmpeg"), previewArgs(job.input, job.output, { width: job.width, height: job.height, timescale: scale, hardware: hw, alpha: job.alpha }), job.output);
      try { if (child.pid) setPriority(child.pid, 15); } catch {}
      let errors = "", out = "";
      child.stdout!.on("data", (d: Buffer) => {
        out = (out + d).slice(-2000);
        const m = [...out.matchAll(/out_time_us=(\d+)/g)].pop();
        if (m && job.duration > 0) progress(Math.min(0.99, Number(m[1]) / job.duration));
      });
      child.stderr!.on("data", d => (errors = (errors + d).slice(-1000)));
      child.on("error", reject);
      child.on("close", (code, signal) => (code === 0 ? resolve() : reject(new Error(signal ? "Stopped" : errors.trim() || "Preview copy failed"))));
    });
  // A stopped job must not look like a failed hardware encode: that used to start a software encode in its place.
  let stopped = false;
  const handle = {
    child: undefined as ChildProcess | undefined,
    stop() {
      stopped = true;
      child?.stdin?.end();
    },
    done: (async () => {
      const [hw, scale] = await Promise.all([hasHardware(), timescale(job.input)]);
      const go = (h: boolean) => {
        if (stopped) throw new Error("Stopped");
        const p = attempt(h, scale); handle.child = child; return p;
      };
      try {
        await go(hw);
      } catch (e) {
        if (!hw || stopped) throw stopped ? new Error("Stopped") : e;
        await go(false);
      }
    })(),
  };
  return handle;
};

/** One background queue for the open project. Only the set of heavy videos starts work: edits never do. */
export class PreviewCopies {
  status = new Map<string, PreviewStatus>();
  private ready = new Map<string, string>();
  private directory = "";
  private signature = "";
  private queue: { asset: Asset; resolve: () => Promise<string> }[] = [];
  private current?: { assetId: string; job: { child?: ChildProcess; stop?: () => void }; stopped: boolean };
  private paused = new Set<string>();
  private keys = new Map<string, string>();
  private running = false;
  /** Off until the editor says Fast is on; Full cancels all copy work except copies preview can't play without. */
  private enabled = false;
  /** Videos the editor's decoder said it can't play (on top of the codecs known as unplayable). */
  required = new Set<string>();
  /** Copy jobs started since launch (for tests and agents). */
  jobsStarted = 0;
  /** Video codec per asset id, probed once in the background (decides copies for unplayable codecs). */
  codecs = new Map<string, string>();
  private probing = new Set<string>();
  private pendingProbes: string[] = [];
  private probeCount = 0;
  private playhead = 0;
  private last?: { project: Project | null | undefined; directory: string; resolve: (assetId: string) => Promise<string> };
  onChange?: () => void;
  constructor(private encode: PreviewEncoder = ffmpegEncoder, private key: (file: string) => Promise<string> = previewKey, private codecOf: (file: string) => Promise<string> = videoCodec,
    private alphaOf: (file: string) => Promise<string[] | undefined> = sourceAlpha) {}

  /** Call on every project change. Cheap unless the project or its heavy videos changed. */
  sync(project: Project | null | undefined, directory: string, resolve: (assetId: string) => Promise<string>) {
    if (directory !== this.directory) {
      this.stop();
      this.status.clear();
      this.ready.clear();
      this.codecs.clear();
      this.required.clear();
      this.playhead = 0;
      this.directory = directory;
    }
    this.last = { project, directory, resolve };
    const placed = firstUses(project);
    this.pendingProbes = (project?.assets ?? [])
      .filter(a => a.kind === "video" && placed.has(a.id) && !this.codecs.has(a.id) && !this.probing.has(a.id))
      .map(a => a.id).sort((a, b) => placed.get(a)! - placed.get(b)!);
    this.probe();
    const heavy = this.wanted(project);
    const signature = `${directory}\n${heavy.map(a => `${a.id}:${a.path}:${a.linked?.hash || ""}`).join("\n")}`;
    if (signature === this.signature) return;
    this.signature = signature;
    const ids = new Set(heavy.map(a => a.id));
    for (const id of [...this.status.keys()]) if (!ids.has(id)) { this.status.delete(id); this.ready.delete(id); }
    if (this.current && !ids.has(this.current.assetId)) this.stopCurrent();
    // A copy preview can't play without goes first and stops a lower one (that one waits its turn again).
    const first = heavy.find(a => this.mustCopy(a.id) && this.status.get(a.id)?.state !== "ready");
    if (first && this.current && !this.current.stopped && this.current.assetId !== first.id && !this.mustCopy(this.current.assetId)) this.stopCurrent();
    this.queue = heavy.filter(a => this.status.get(a.id)?.state !== "ready" && (this.current?.assetId !== a.id || this.current.stopped)).map(a => ({ asset: a, resolve: () => resolve(a.id) }));
    this.prioritize(this.playhead);
    for (const q of this.queue) if (!this.status.has(q.asset.id) || this.status.get(q.asset.id)!.state === "failed") this.status.set(q.asset.id, { state: "waiting", progress: 0 });
    this.changed();
    void this.pump();
  }

  /** Copies to make now: in Fast every heavy or unplayable video; in Full only those preview can't play without. */
  wanted(project: Project | null | undefined) {
    const all = project ? heavyAssets(project, this.codecs, this.required) : [];
    const list = this.enabled ? all : all.filter(a => this.mustCopy(a.id));
    return [...list.filter(a => this.mustCopy(a.id)), ...list.filter(a => !this.mustCopy(a.id))];
  }
  /** The original can't be played by the preview's decoder. */
  mustCopy(assetId: string) {
    const codec = this.codecs.get(assetId);
    return this.required.has(assetId) || (!!codec && !PLAYABLE_CODECS.has(codec));
  }
  /** The editor's decoder can't play this video: make its copy first, in Full too. */
  require(assetId: string) {
    if (this.required.has(assetId)) return;
    this.required.add(assetId);
    this.signature = "";
    if (this.last) this.sync(this.last.project, this.last.directory, this.last.resolve);
  }
  /** Keep the current encode. Move visible footage ahead of other waiting work,
   * without delaying a required decoder fallback behind an optional copy. */
  prioritize(time: number) {
    const project = this.last?.project;
    if (!project || !Number.isFinite(time) || time < 0) return;
    this.playhead = time;
    if (this.queue.length < 2 && this.pendingProbes.length < 2) return;
    const visible = new Set(activeClips(project, time).map(c => c.assetId));
    const score = (id: string) => 2 * Number(this.mustCopy(id)) + Number(visible.has(id));
    this.queue.sort((a, b) => score(b.asset.id) - score(a.asset.id));
    this.pendingProbes.sort((a, b) => score(b) - score(a));
  }
  /** Bound simultaneous ffprobe reads, including across project switches. */
  private probe() {
    while (this.last && this.pendingProbes.length && this.probeCount < 2) {
      const id = this.pendingProbes.shift()!;
      const { resolve } = this.last;
      const generation = this.generation;
      this.probing.add(id);
      this.probeCount++;
      void resolve(id).then(f => this.codecOf(f)).catch(() => "").then(codec => {
        this.probeCount--;
        if (generation === this.generation) {
          this.probing.delete(id);
          this.codecs.set(id, codec);
          if (codec && !PLAYABLE_CODECS.has(codec) && this.last) {
            this.signature = "";
            this.sync(this.last.project, this.last.directory, this.last.resolve);
          }
        }
        this.probe();
      });
    }
  }
  get hasWork() {
    return this.running || this.queue.length > 0;
  }
  /** Fast on: copy work may run (call sync next). Off (Full): the running copy is stopped and thrown away. */
  setEnabled(on: boolean) {
    if (on === this.enabled) return;
    this.enabled = on;
    this.signature = "";
    if (!on) {
      this.queue = [];
      if (this.current && !this.mustCopy(this.current.assetId)) this.stopCurrent();
      for (const [id, s] of this.status) if (s.state !== "ready" && !(this.mustCopy(id) && this.current?.assetId === id)) this.status.set(id, { state: "waiting", progress: 0 });
    }
    this.changed();
  }
  get isEnabled() {
    return this.enabled;
  }
  /** Ready copy for preview, or undefined (play the original). */
  file(assetId: string) {
    return this.ready.get(assetId);
  }
  /** Stops work while something heavier runs (an export, playback). Reasons stack. */
  pause(reason: string, on: boolean) {
    const id = this.current?.assetId;
    const before = this.pausedFor(id);
    on ? this.paused.add(reason) : this.paused.delete(reason);
    const now = this.pausedFor(id);
    if (before !== now) try { pauseBackground(this.current?.job.child, now); } catch {}
    if (!now) void this.pump();
  }
  /** Playback does not hold a copy the preview can't play without (it has nothing else to show). */
  private pausedFor(assetId: string | undefined) {
    return [...this.paused].some(r => r !== "playing" || !assetId || !this.mustCopy(assetId));
  }
  get isPaused() {
    return this.paused.size > 0;
  }
  summary() {
    const rows = [...this.status.values()];
    return { total: rows.length, ready: rows.filter(r => r.state === "ready").length, making: rows.findIndex(r => r.state === "making") >= 0, paused: this.isPaused };
  }
  async bytes() {
    return folderBytes(path.join(this.directory, ".cache", "previews"));
  }
  /** Removes this project's copies. They are made again next time the project opens or media is added. */
  async clear() {
    this.stop();
    this.queue = [];
    this.ready.clear();
    this.status.clear();
    if (this.directory) await fs.rm(path.join(this.directory, ".cache", "previews"), { recursive: true, force: true });
    // The signature is kept, so nothing is remade until the project is opened again or its heavy videos change.
    this.changed();
  }
  private generation = 0;
  stop() {
    this.generation++;
    this.pendingProbes = [];
    this.probing.clear();
    this.queue = [];
    this.stopCurrent();
  }

  private stopCurrent() {
    if (!this.current) return;
    this.current.stopped = true;
    if (this.current.job.stop) return this.current.job.stop();
    try {
      if (process.platform !== "win32") this.current.job.child?.kill("SIGCONT");
      this.current.job.child?.kill("SIGTERM");
    } catch {}
  }
  private changed() {
    this.onChange?.();
  }
  private async pump() {
    if (this.running || !this.queue.length) return;
    this.running = true;
    try {
      while (this.queue.length && !this.pausedFor(this.queue[0].asset.id)) {
        const { asset, resolve } = this.queue.shift()!;
        const directory = this.directory;
        await this.make(asset, resolve, directory).catch(() => {});
      }
    } finally {
      this.running = false;
      this.changed();
    }
  }
  private async make(asset: Asset, resolve: () => Promise<string>, directory: string) {
    const set = (s: PreviewStatus) => { if (this.directory === directory) { this.status.set(asset.id, s); this.changed(); } };
    const generation = this.generation;
    let input: string;
    try {
      input = await resolve();
      const stat = await fs.stat(input);
      const memo = `${input}:${stat.size}:${stat.mtimeMs}`;
      const key = this.keys.get(memo) ?? (await this.key(input));
      this.keys.set(memo, key);
      const folder = path.join(directory, ".cache", "previews");
      const alpha = await this.alphaOf(input), extension = alpha ? ".webm" : previewExtension(input);
      const output = path.join(folder, key + extension);
      if (await exists(output)) {
        if (this.directory === directory) this.ready.set(asset.id, output);
        return set({ state: "ready", progress: 1 });
      }
      await fs.mkdir(folder, { recursive: true });
      if (generation !== this.generation) return;
      // A copy cut short (quit, crash) is thrown away and made again.
      for (const name of await fs.readdir(folder)) if (name.startsWith(key + ".") && name.includes(".part")) await fs.rm(path.join(folder, name), { force: true });
      const part = path.join(folder, `${key}.${uid().slice(0, 8)}.part${extension}`);
      if (generation !== this.generation) return;
      const size = previewSize(asset.width || PREVIEW_BOX.width, asset.height || PREVIEW_BOX.height);
      set({ state: "making", progress: 0 });
      this.jobsStarted++;
      let last = 0;
      const job = this.encode({ assetId: asset.id, input, output: part, duration: asset.duration, ...size, ...(alpha ? { alpha } : {}) }, f => {
        if (f - last < 0.01) return;
        last = f;
        set({ state: "making", progress: f });
      });
      const current = (this.current = { assetId: asset.id, job, stopped: false });
      // The encoder starts its process a moment later; a pause asked for meanwhile still applies.
      let seen: ChildProcess | undefined;
      const watch = setInterval(() => { if (job.child && job.child !== seen) { seen = job.child; if (this.pausedFor(asset.id)) try { pauseBackground(seen, true); } catch {} } }, 100);
      try {
        await job.done;
      } catch (e) {
        await fs.rm(part, { force: true });
        if (current.stopped) return set({ state: "waiting", progress: 0 });
        throw e;
      } finally {
        clearInterval(watch);
        if (this.current === current) this.current = undefined;
      }
      if (current.stopped || this.directory !== directory) return void (await fs.rm(part, { force: true }));
      await fs.rename(part, output);
      this.ready.set(asset.id, output);
      set({ state: "ready", progress: 1 });
    } catch (e) {
      set({ state: "failed", progress: 0, error: String((e as Error)?.message || e).slice(0, 300) });
    }
  }
}

/** Heavy videos used on the timeline, in the order they first play. Library files not placed get no copy. */
export function heavyAssets(project: Project, codecs?: Map<string, string>, required?: Set<string>): Asset[] {
  const first = firstUses(project);
  return project.assets.filter(a => (needsPreviewCopy(a, codecs?.get(a.id)) || (a.kind === "video" && !!required?.has(a.id))) && first.has(a.id)).sort((a, b) => first.get(a.id)! - first.get(b.id)!);
}

async function exists(file: string) {
  try {
    return (await fs.stat(file)).isFile();
  } catch {
    return false;
  }
}
async function folderBytes(folder: string) {
  try {
    let total = 0;
    for (const name of await fs.readdir(folder)) total += (await fs.stat(path.join(folder, name)).catch(() => ({ size: 0 }))).size;
    return total;
  } catch {
    return 0;
  }
}

function firstUses(project?: Project | null) {
  const first = new Map<string, number>();
  for (const c of project?.clips ?? []) if (c.assetId) first.set(c.assetId, Math.min(first.get(c.assetId) ?? Infinity, c.start));
  return first;
}
