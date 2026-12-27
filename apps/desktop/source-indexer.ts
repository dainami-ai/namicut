import { moveFile } from "../../packages/project-core/files";
import { backgroundProcess, pauseBackground } from "../../packages/project-core/background-process";
import { promises as fs } from "node:fs";
import path from "node:path";
import sharp from "sharp";
import { uid } from "../../packages/project-core/index";
import { INDEX_VERSION, indexIsFresh, type IndexFrame, type SourceIndex } from "../../packages/project-core/source-index";
import type { TextResult } from "./screen-text";

export type IndexStatus = {
  assetId: string;
  state: "queued" | "indexing" | "ready" | "failed";
  stage?: "frames" | "text" | "speech";
  percent?: number;
  frames?: number;
  error?: string;
  /** How long the index took to build. */
  seconds?: number;
};
type TextReader = { read(file: string): Promise<TextResult>; close(): Promise<void>; kill(): void };
export type IndexerDeps = {
  ffmpeg: string;
  /** Starts a text reader (the native helper's `ocr` mode). */
  /** Reads text in pictures. Absent where the computer has no reader (Windows). */
  text?: () => TextReader;
  /** Transcribes a file's sound; times in microseconds. Throws a plain reason when it can't. */
  speech?: (job: IndexJob, notify: (percent: number) => void, signal: AbortSignal) => Promise<{ words: SourceIndex["speech"] }>;
};
export type IndexJob = {
  projectId: string;
  directory: string;
  asset: { id: string; name: string; kind: "video" | "audio" | "image"; duration: number; hasAudio?: boolean };
  file: string;
};

// Two frames count as the same picture when at most SAME_PIXELS of a 160×120 grey copy differ by more
// than SAME_LEVEL (0–255). Strict on purpose: one new line of chat text must count as a change.
const SIG_W = 160, SIG_H = 120, SAME_LEVEL = 16, SAME_PIXELS = 4;
const SELECT = "fps=10,select='isnan(prev_selected_t)+gt(scene\\,0.12)*gte(t-prev_selected_t\\,0.5)+gte(t-prev_selected_t\\,2)',showinfo";
export const indexRoot = (directory: string) => path.join(directory, ".cache", "materials-index");
const THUMBS = /^[A-Za-z0-9_-]{1,64}\.[0-9a-f-]{36}$/;

/**
 * Builds recording indexes one file at a time (they use the whole Mac): frames on scene change and at
 * least every 2 s, text read from each new-looking frame, and speech. The finished folder appears in one
 * rename, so a stopped run never leaves an index that looks complete.
 */
export class SourceIndexer {
  private stopped = false;
  private pauses = new Set<string>();
  private get paused() { return this.pauses.size > 0; }
  private child?: ReturnType<typeof backgroundProcess>;
  private generations = new Map<string, number>();
  pause(on: boolean, reason: "playing" | "preview" | "export" | "processing" = "playing") {
    const before = this.paused;
    if (on) this.pauses.add(reason);
    else this.pauses.delete(reason);
    if (before === this.paused) return;
    pauseBackground(this.child, on);
    if (!on) void this.pump();
  }
  stop() {
    this.stopped = true;
    this.queue = [];
    this.running?.abort.abort();
    this.states.clear();
  }
  private queue: IndexJob[] = [];
  private running: { job: IndexJob; abort: AbortController } | null = null;
  private states = new Map<string, Map<string, IndexStatus>>();
  private listeners = new Set<(projectId: string, s: IndexStatus) => void>();
  constructor(private readonly deps: IndexerDeps) {}

  onEvent(fn: (projectId: string, s: IndexStatus) => void) {
    this.listeners.add(fn);
    return () => void this.listeners.delete(fn);
  }
  status(projectId: string): IndexStatus[] {
    return [...(this.states.get(projectId)?.values() ?? [])].map((s) => ({ ...s }));
  }
  private set(projectId: string, s: IndexStatus) {
    let m = this.states.get(projectId);
    if (!m) this.states.set(projectId, (m = new Map()));
    m.set(s.assetId, s);
    for (const fn of this.listeners) fn(projectId, { ...s });
  }
  async read(directory: string, assetId: string): Promise<SourceIndex | null> {
    try {
      const v = JSON.parse(await fs.readFile(path.join(indexRoot(directory), assetId + ".json"), "utf8"));
      return v?.version === INDEX_VERSION && v.assetId === assetId && Array.isArray(v.frames) && THUMBS.test(String(v.thumbs)) ? v : null;
    } catch {
      return null;
    }
  }
  async fresh(directory: string, assetId: string, file: string) {
    const st = await fs.stat(file);
    return indexIsFresh(await this.read(directory, assetId), { size: st.size, mtimeMs: Math.round(st.mtimeMs) }, assetId);
  }
  thumb(directory: string, index: Pick<SourceIndex, "thumbs">, name: string) {
    if (!/^\d{6}\.jpg$/.test(name) || !THUMBS.test(index.thumbs)) throw new Error("Not an index picture");
    return path.join(indexRoot(directory), index.thumbs, name);
  }
  /** Ready if a fresh index is on disk; otherwise queued (rebuilt). */
  async ensure(job: IndexJob): Promise<IndexStatus> {
    const generation = this.generations.get(job.projectId);
    const current = this.states.get(job.projectId)?.get(job.asset.id);
    if (current && current.state !== "ready" && current.state !== "failed") return current;
    if (current?.state === "failed") return current;
    if (await this.fresh(job.directory, job.asset.id, job.file).catch(() => false)) {
      const idx = (await this.read(job.directory, job.asset.id))!;
      const s: IndexStatus = { assetId: job.asset.id, state: "ready", frames: idx.frames.length, seconds: Math.round(idx.timing.total / 1000) };
      if (current?.state !== "ready") this.set(job.projectId, s);
      return s;
    }
    if (this.stopped || generation !== this.generations.get(job.projectId))
      return { assetId: job.asset.id, state: "failed", error: "Indexing stopped" };
    this.enqueue(job);
    return this.states.get(job.projectId)!.get(job.asset.id)!;
  }
  enqueue(job: IndexJob) {
    if (this.stopped) return;
    const same = (j: IndexJob) => j.projectId === job.projectId && j.asset.id === job.asset.id;
    if (this.queue.some(same) || (this.running && !this.running.abort.signal.aborted && same(this.running.job))) return;
    this.queue.push(job);
    this.set(job.projectId, { assetId: job.asset.id, state: "queued" });
    void this.pump();
  }
  /** Retry a failed one. */
  retry(job: IndexJob) {
    this.states.get(job.projectId)?.delete(job.asset.id);
    this.enqueue(job);
  }
  /** Stops and forgets this project's work (queued and running). */
  cancel(projectId: string, assetId?: string) {
    this.generations.set(projectId, (this.generations.get(projectId) ?? 0) + 1);
    const match = (j: IndexJob) => j.projectId === projectId && (!assetId || j.asset.id === assetId);
    this.queue = this.queue.filter((j) => !match(j));
    if (this.running && match(this.running.job)) this.running.abort.abort();
    if (assetId) this.states.get(projectId)?.delete(assetId);
    else this.states.delete(projectId);
  }
  private async pump() {
    if (this.running || this.stopped || this.paused) return;
    const job = this.queue.shift();
    if (!job) return;
    const abort = new AbortController();
    this.running = { job, abort };
    try {
      const idx = await this.build(job, abort.signal, (s) => { if (!abort.signal.aborted) this.set(job.projectId, s); });
      if (!abort.signal.aborted)
        this.set(job.projectId, { assetId: job.asset.id, state: "ready", frames: idx.frames.length, seconds: Math.round(idx.timing.total / 1000) });
    } catch (e) {
      if (!abort.signal.aborted)
        this.set(job.projectId, { assetId: job.asset.id, state: "failed", error: e instanceof Error ? e.message : String(e) });
    } finally {
      this.child = undefined;
      this.running = null;
      void this.pump();
    }
  }

  /** Removes this asset's picture folders except `keep` (and the one the saved index uses), ignoring failures. */
  private async sweep(root: string, id: string, keep: string | null) {
    let current = keep;
    if (!current) try {
      current = JSON.parse(await fs.readFile(path.join(root, id + ".json"), "utf8")).thumbs ?? null;
    } catch (e: any) {
      if (e.code !== "ENOENT") return;
    }
    for (const entry of await fs.readdir(root).catch(() => [] as string[])) {
      const mine = entry === id || (entry.startsWith(id + ".") && THUMBS.test(entry));
      if (mine && entry !== current) await fs.rm(path.join(root, entry), { recursive: true, force: true }).catch(() => {});
      if (entry.startsWith(id + ".json.") && entry.endsWith(".tmp")) await fs.rm(path.join(root, entry), { force: true }).catch(() => {});
    }
  }
  private async build(job: IndexJob, signal: AbortSignal, report: (s: IndexStatus) => void): Promise<SourceIndex> {
    const started = Date.now();
    const root = indexRoot(job.directory), id = job.asset.id;
    await fs.mkdir(root, { recursive: true });
    // Each build writes its pictures into a new folder and finishes by replacing <assetId>.json (a file,
    // written then renamed). No folder is renamed, and old folders are removed only if they can be:
    // on Nami Cloud a local-only file can become unreadable (EIO), and that must never block a rebuild.
    await this.sweep(root, id, null);
    const name = `${id}.${uid()}`, build = path.join(root, name), work = path.join(build, "work"), thumbs = build;
    const st = await fs.stat(job.file);
    signal.throwIfAborted();
    await fs.mkdir(work, { recursive: true });
    const duration = Math.max(1, job.asset.duration);
    const speechToo = !!(job.asset.hasAudio && this.deps.speech);
    const span = speechToo ? 80 : 100;
    let percent = 0, stage: IndexStatus["stage"] = "frames", last = 0;
    const progress = (p: number, force = false) => {
      percent = Math.max(percent, Math.min(99, Math.floor(p)));
      if (force || Date.now() - last > 300) { last = Date.now(); report({ assetId: id, state: "indexing", stage, percent }); }
    };
    progress(0, true);
    const frames: IndexFrame[] = [];
    const reader = this.deps.text?.();
    const stop = () => reader?.kill();
    signal.addEventListener("abort", stop, { once: true });
    try {
      signal.throwIfAborted();
      let lastSig: Buffer | null = null, lastRead = -1, extracted = 0, readUpTo = 0;
      const reads: Promise<void>[] = [];
      const done = new Set<number>();
      const advance = () => {
        while (done.has(readUpTo)) readUpTo++;
        const tRead = readUpTo > 0 ? frames[readUpTo - 1].t : 0;
        progress(span * (0.35 * (extracted / duration) + 0.65 * (tRead / duration)));
      };
      /** Thumbnail, same-as-before check, then text (in the background) for one extracted picture. */
      const take = async (file: string, t: number, keep = false) => {
        const i = frames.length, name = String(i + 1).padStart(6, "0") + ".jpg";
        const img = sharp(file);
        const [, sig] = await Promise.all([
          img.clone().resize({ width: 320, withoutEnlargement: true }).jpeg({ quality: 72 }).toFile(path.join(thumbs, name)),
          img.clone().resize(SIG_W, SIG_H, { fit: "fill" }).greyscale().raw().toBuffer(),
        ]);
        const frame: IndexFrame = { t, thumb: name };
        frames.push(frame);
        if (lastSig && changedPixels(lastSig, sig) <= SAME_PIXELS) {
          frame.same = lastRead;
          done.add(i);
          if (!keep) await fs.rm(file, { force: true });
          return;
        }
        lastSig = sig;
        lastRead = i;
        if (!reader) {
          done.add(i);
          if (!keep) await fs.rm(file, { force: true });
          return;
        }
        const read = reader.read(file).then(async (r) => {
          if (r.error && !signal.aborted) throw new Error(r.error);
          frame.lines = r.lines ?? [];
          done.add(i);
          if (!keep) await fs.rm(file, { force: true });
          advance();
        });
        read.catch(() => {}); // awaited below with Promise.all
        reads.push(read);
      };
      const framesStarted = Date.now();
      if (job.asset.kind === "image") {
        await take(job.file, 0, true);
      } else if (job.asset.kind === "video") {
        await extract(child => { this.child = child; pauseBackground(child, this.paused); }, this.deps.ffmpeg, job.file, work, signal, async (file, t) => {
          extracted = t;
          await take(file, t);
          advance();
        });
        extracted = duration;
      }
      const framesMs = Date.now() - framesStarted;
      stage = "text";
      progress(percent, true);
      await Promise.all(reads);
      await reader?.close();
      signal.throwIfAborted();
      const ocrMs = Date.now() - started;
      let speech: SourceIndex["speech"] = [], speechNote: string | undefined;
      const speechStarted = Date.now();
      if (!job.asset.hasAudio) speechNote = job.asset.kind === "image" ? undefined : "No sound in this file";
      else if (!this.deps.speech) speechNote = "Speech isn't indexed in this build";
      else {
        stage = "speech";
        progress(span, true);
        try {
          speech = (await this.deps.speech(job, (p) => progress(span + ((100 - span) * p) / 100), signal)).words;
        } catch (e) {
          signal.throwIfAborted();
          speechNote = "Speech not indexed: " + (e instanceof Error ? e.message : String(e));
        }
      }
      signal.throwIfAborted();
      const index: SourceIndex = {
        version: INDEX_VERSION, assetId: id, name: job.asset.name, duration: job.asset.duration, thumbs: name,
        fingerprint: { size: st.size, mtimeMs: Math.round(st.mtimeMs) }, frames, speech, ...(speechNote ? { speechNote } : {}),
        timing: { frames: framesMs, ocr: ocrMs, speech: Date.now() - speechStarted, total: Date.now() - started },
        builtAt: new Date().toISOString(),
      };
      await fs.rm(work, { recursive: true, force: true }).catch(() => {});
      const file = path.join(root, id + ".json"), tmp = `${file}.${uid()}.tmp`;
      await fs.writeFile(tmp, JSON.stringify(index));
      await moveFile(tmp, file);
      await this.sweep(root, id, name);
      return index;
    } catch (e) {
      reader?.kill();
      await fs.rm(build, { recursive: true, force: true }).catch(() => {});
      throw signal.aborted ? new Error("Indexing stopped") : e;
    } finally {
      signal.removeEventListener("abort", stop);
    }
  }
}

function changedPixels(a: Buffer, b: Buffer) {
  let n = 0;
  for (let i = 0; i < a.length; i++) if (Math.abs(a[i] - b[i]) > SAME_LEVEL) n++;
  return n;
}

/**
 * Runs ffmpeg once over the file: a frame on each scene change (at most one per 0.5 s) and at least one
 * every 2 s, as full-size JPEGs. `onFrame` gets each picture once it is completely written, in order.
 */
function extract(owned: (child: ReturnType<typeof backgroundProcess>) => void, ffmpeg: string, file: string, out: string, signal: AbortSignal, onFrame: (file: string, t: number) => Promise<void>) {
  return new Promise<void>((resolve, reject) => {
    signal.throwIfAborted();
    const child = backgroundProcess(ffmpeg, [
      "-nostdin", "-hide_banner", "-v", "info", ...(process.platform === "darwin" ? ["-hwaccel", "videotoolbox"] : []), "-i", file,
      "-map", "0:v:0", "-an", "-sn", "-vf", SELECT, "-fps_mode", "vfr", "-q:v", "2", path.join(out, "%06d.jpg"),
    ], path.dirname(out));
    owned(child);
    const times: number[] = [];
    const name = (n: number) => path.join(out, String(n + 1).padStart(6, "0") + ".jpg");
    let handed = 0, buffer = "", errors = "", closed = false, failure: unknown = null, chain = Promise.resolve();
    /** ffmpeg writes pictures in order, so one is complete once the next exists (or ffmpeg ended). */
    const written = async (n: number) => {
      while (!closed && !(await fs.access(name(n + 1)).then(() => true, () => false))) await new Promise((r) => setTimeout(r, 40));
    };
    const hand = (upTo: number) => {
      while (handed < upTo) {
        const n = handed++;
        chain = chain.then(async () => {
          if (failure) return;
          await written(n);
          await onFrame(name(n), times[n]);
        }).catch((e) => { failure ??= e; child.stdin.end(); });
      }
    };
    child.stderr.on("data", (d) => {
      buffer += String(d);
      const lines = buffer.split("\n");
      buffer = lines.pop() || "";
      for (const line of lines) {
        const m = /Parsed_showinfo.*?\bn:\s*(\d+).*?\bpts_time:\s*([\d.]+)/.exec(line);
        if (m) {
          times[Number(m[1])] = Math.round(Number(m[2]) * 1e6);
          hand(Number(m[1]) + 1);
        } else errors = (errors + line + "\n").slice(-3000);
      }
    });
    const stop = () => child.stdin.end();
    signal.addEventListener("abort", stop, { once: true });
    child.on("error", reject);
    child.on("close", (code) => {
      closed = true;
      signal.removeEventListener("abort", stop);
      void chain.then(() => {
        if (signal.aborted) return reject(new Error("Indexing stopped"));
        if (failure) return reject(failure);
        if (code !== 0) return reject(new Error("Could not read the video: " + (errors.trim().split("\n").at(-1) || `ffmpeg ${code}`)));
        hand(times.length);
        chain.then(() => (failure ? reject(failure) : resolve()));
      });
    });
  });
}
