import { CLOCK, heardTime, type EngineCommand, type EngineEvent, type EngineStats, type PlaybackModel, type ProbeRow } from "./contract";
import { createRings, toSample, type MixRun, type MixerCommand } from "./audio-ring";
import type { PlaybackState } from "../playback-transport";
import type { Project } from "../../../../packages/project-core/index";
import { LayerTableBuilder } from "./layer-table";

/**
 * The editor's handle on the new player (main thread). Same surface as the old PlaybackTransport — start, tick,
 * pause, state, error — so the play loop in main.tsx keeps its shape. Picture and sound run elsewhere: frames in the
 * engine worker, sound in the audio worklet; this only orchestrates prepare → start and reads the clock.
 */
export class EnginePlayer {
  state: PlaybackState = "paused";
  /** A playback error: stops playing and shows as the editor's error. */
  error = "";
  /** Set when the player can't run at all; the preview shows "Player could not start: <reason>". "" = fine. */
  startError = "";
  onStartError?: (message: string) => void;
  private worker: Worker;
  private ctx: AudioContext;
  private node?: AudioWorkletNode;
  private nodeReady: Promise<void>;
  private clockBuffer = new SharedArrayBuffer(CLOCK.SLOTS * 8);
  private clock = new Float64Array(this.clockBuffer);
  private model?: PlaybackModel;
  private canvases: (HTMLCanvasElement | undefined)[] = [];
  /** What the decoders depend on (sources, runs, bands) for the model sent last: layer-only edits keep them. */
  private signature = "";
  private table = new LayerTableBuilder((chunk) => this.send({ type: "layers", chunk }, [chunk.data.buffer]));
  private startId = 0;
  private latest?: EngineStats;
  private statsWaiters: ((s: EngineStats) => void)[] = [];
  private rate = 1;
  private pausedAt = 0;
  private lastSeek = { at: 0, time: -1 };
  /** QA: every paused seek and when its frames reached the stage (performance.now ms; n = frame number read back). */
  seekLog: { time: number; sent: number; scrubbing: boolean; exact?: number; n?: number; still?: number; stillN?: number; scrub?: number; scrubN?: number }[] = [];
  /** Smoothing of the worklet clock for the main thread (bursty writes). */
  private anchor = { time: 0, at: 0, raw: NaN };
  probeRows: ProbeRow[] = [];
  beeps: { contextTime: number; timeline: number; wall: number }[] = [];
  /** QA: measured beep pitch (Hz) at the output. */
  pitches: number[] = [];
  onPresented?: (time: number) => void;
  /** A source the decoder can't play (ProRes…): the editor makes and plays its preview copy instead. */
  onUnsupported?: (assetId: string) => void;
  constructor(base = "./") {
    this.worker = new Worker(`${base}engine-worker.js`);
    this.worker.onmessage = (e: MessageEvent<EngineEvent>) => this.event(e.data);
    this.worker.onerror = (e) => { e.preventDefault(); this.fail(e.message || "the player worker stopped"); };
    this.ctx = new AudioContext({ latencyHint: "interactive" });
    const rings = createRings(this.ctx.sampleRate);
    this.nodeReady = this.ctx.audioWorklet.addModule(`${base}audio-mixer.js`).then(() => {
      this.node = new AudioWorkletNode(this.ctx, "nami-mixer", { numberOfInputs: 0, outputChannelCount: [2] });
      this.node.connect(this.ctx.destination);
      this.node.port.onmessage = (e) => {
        if (e.data?.type === "beep") this.beeps.push({ ...e.data, wall: this.contextToWall(e.data.contextTime) });
        else if (e.data?.type === "pitch") this.pitches.push(e.data.hz);
      };
      this.mixer({ type: "init", rings, clock: this.clockBuffer });
      if (this.model) this.sendRuns(this.model);
    }).catch((e) => this.fail(`sound: ${e?.message || e}`));
    this.send({ type: "init", canvases: [], clock: this.clockBuffer, audio: rings });
    void this.ctx.suspend();
  }
  private fail(reason: string) {
    const message = `Player could not start: ${reason}`;
    if (this.startError === message) return;
    this.startError = this.error = message;
    this.onStartError?.(message);
  }
  private send(m: EngineCommand, transfer: Transferable[] = []) { this.worker.postMessage(m, transfer); }
  private mixer(m: MixerCommand) { this.node?.port.postMessage(m); }
  private event(e: EngineEvent) {
    if (e.type === "stats") { this.latest = e.stats; for (const w of this.statsWaiters.splice(0)) w(e.stats); }
    else if (e.type === "error") {
      console.warn("NAMI_ENGINE", e.message, e.sourceId ?? "");
      if (e.fatal) this.fail(e.message);
      else if (!e.sourceId) this.error = e.message;
      else if (e.unsupported) this.onUnsupported?.(this.model?.sources.find((s) => s.id === e.sourceId)?.assetId ?? e.sourceId);
    }
    else if (e.type === "probe") this.probeRows.push(...e.rows);
    else if (e.type === "shown") { this.shownWaiters.get(e.id)?.(true); this.shownWaiters.delete(e.id); }
    else if (e.type === "restored") {
      if (!this.startError) return;
      this.startError = this.error = "";
      this.onStartError?.("");
    }
    else if (e.type === "presented") {
      if (!e.playing && e.kind) {
        const now = performance.now();
        const row = [...this.seekLog].reverse().find((r) => r.time === e.time);
        if (row && e.kind === "exact" && row.exact === undefined) Object.assign(row, { exact: now, n: e.n });
        else if (row && e.kind === "still" && row.still === undefined) Object.assign(row, { still: now, stillN: e.n });
        else if (row && e.kind === "scrub" && row.scrub === undefined) Object.assign(row, { scrub: now, scrubN: e.n });
      }
      this.onPresented?.(e.time);
    }
  }
  /** A band's canvas (0 = under everything). A canvas can be handed over only once; a new element gets a new transfer. */
  attach(canvas: HTMLCanvasElement, band = 0) {
    if (this.canvases[band] === canvas) return;
    this.canvases[band] = canvas;
    const off = canvas.transferControlToOffscreen();
    this.send({ type: "canvas", band, canvas: off }, [off]);
  }
  setSize(width: number, height: number) {
    this.send({ type: "size", width: Math.max(2, Math.round(width)), height: Math.max(2, Math.round(height)) });
  }
  /** A new model. Sent on only when sources, runs or bands changed, so a crop, zoom or layout edit keeps the decoders. */
  setModel(model: PlaybackModel) {
    const { key: _k, revision: _r, ...rest } = model;
    const signature = JSON.stringify(rest);
    if (signature === this.signature) return false;
    this.signature = signature;
    this.model = model;
    this.send({ type: "model", model });
    this.sendRuns(model);
    return true;
  }
  /** Rebuilds the layer table for `project` (where every picture goes), the part at `playhead` first. */
  setLayers(project: Project, playhead: number, imageUrl: (assetId: string) => string) {
    if (!this.model) return;
    this.table.build(project, this.model.bands.flat(), playhead, imageUrl);
  }
  /** Paused: draw lane `laneId` with this record (a layer being dragged or cropped); null goes back to the table. */
  override(laneId: string, record: Float32Array | null) {
    this.send({ type: "override", laneId, record });
  }
  private sendRuns(model: PlaybackModel) {
    const sr = this.ctx.sampleRate;
    const runs: MixRun[] = model.audioRuns.map((r, index) => ({
      index, start: toSample(r.start, sr), end: toSample(r.end, sr), volume: r.volume, fadeIn: r.fadeIn, fadeOut: r.fadeOut, gainEnvelopes: r.gainEnvelopes,
    }));
    this.mixer({ type: "runs", key: model.key, runs });
  }
  /**
   * Paused: show the frame at `time` (µs). Positions coming faster than every 80 ms (dragging, held keys) are a
   * scrub: the nearest ready frame shows at once and the exact one follows when they stop.
   */
  seek(time: number, o: { scrubbing?: boolean } = {}) {
    time = Math.round(time);
    this.pausedAt = time;
    const now = performance.now();
    if (time === this.lastSeek.time && o.scrubbing === undefined) return void this.send({ type: "seek", time, exact: true, scrubbing: false });
    const scrubbing = o.scrubbing ?? now - this.lastSeek.at < 80;
    this.lastSeek = { at: now, time };
    if (this.seekLog.length < 2000) this.seekLog.push({ time, sent: now, scrubbing });
    this.send({ type: "seek", time, exact: !scrubbing, scrubbing });
  }
  /** Same call as PlaybackTransport.start: `position` in seconds. */
  start(position: number, rate: number, _now?: number) {
    const id = ++this.startId, time = Math.round(position * 1e6);
    this.rate = rate;
    this.pausedAt = time;
    this.state = "preparing";
    this.clock[CLOCK.position] = time;
    this.clock[CLOCK.rate] = 0;
    this.anchor = { time, at: performance.now(), raw: NaN };
    const prepared = new Promise<void>((resolve) => {
      const listen = (e: MessageEvent<EngineEvent>) => {
        if (e.data.type === "prepared" && e.data.time === time) { this.worker.removeEventListener("message", listen); resolve(); }
      };
      this.worker.addEventListener("message", listen);
    });
    this.send({ type: "prepare", time, rate });
    void Promise.all([prepared, this.nodeReady, this.ctx.resume()]).then(() => {
      if (id !== this.startId) return;
      this.clock[CLOCK.latency] = (this.ctx.outputLatency || 0) + (this.ctx.baseLatency || 0);
      this.clock[CLOCK.outWall] = 0;
      this.mixer({ type: "start", time, rate });
      this.send({ type: "play" });
      this.state = "playing";
    });
  }
  /** Same as PlaybackTransport.tick: the position (seconds) now. */
  tick(now: number) {
    if (this.state !== "playing") return this.pausedAt / 1e6;
    this.clock[CLOCK.latency] = (this.ctx.outputLatency || 0) + (this.ctx.baseLatency || 0);
    // Which context time the device plays when (the worker reads it from the clock to place the picture).
    const ts = this.ctx.getOutputTimestamp?.();
    if (ts?.contextTime && ts.performanceTime) {
      this.clock[CLOCK.outContext] = ts.contextTime;
      this.clock[CLOCK.outWall] = performance.timeOrigin + ts.performanceTime;
    }
    const raw = heardTime(this.clock, performance.timeOrigin + now), perMs = this.clock[CLOCK.rate] / 1000;
    if (!perMs) return raw / 1e6;
    const estimate = this.anchor.time + (now - this.anchor.at) * perMs;
    if (raw !== this.anchor.raw) {
      const error = raw - estimate;
      this.anchor = Math.abs(error) > 40_000 ? { time: raw, at: now, raw } : { time: estimate + error * 0.08, at: now, raw };
    }
    return Math.max(0, this.anchor.time + (now - this.anchor.at) * perMs) / 1e6;
  }
  pause() {
    if (this.state === "paused") return;
    if (this.state === "playing") this.pausedAt = Math.round(this.tick(performance.now()) * 1e6);
    this.startId++;
    this.state = "paused";
    this.mixer({ type: "pause" });
    this.send({ type: "pause" });
    void this.ctx.suspend();
  }
  private shownWaiters = new Map<number, (ok: boolean) => void>();
  private shownId = 0;
  /**
   * Paused: resolves true once the exact frame of every layer at `time` (µs) is on the canvas with the model sent
   * last (a review capture waits for it, as it waits for video tags in the old player); false after `ms`.
   */
  whenShown(time: number, ms = 5000): Promise<boolean> {
    const id = ++this.shownId;
    return new Promise((resolve) => {
      const timer = setTimeout(() => { this.shownWaiters.delete(id); resolve(false); }, ms);
      this.shownWaiters.set(id, (ok) => { clearTimeout(timer); resolve(ok); });
      this.send({ type: "whenShown", time: Math.round(time), id });
    });
  }
  stats(reset = false): Promise<EngineStats> {
    return new Promise((resolve) => { this.statsWaiters.push(resolve); this.send({ type: "stats", reset }); });
  }
  probe(on: boolean) {
    this.probeRows = [];
    this.beeps = [];
    this.pitches = [];
    this.send({ type: "probe", on });
    this.mixer({ type: "probe", on });
  }
  /** Audio context time → epoch ms when it reaches the speakers. */
  private contextToWall(contextTime: number) {
    const ts = this.ctx.getOutputTimestamp();
    const perf = (ts.performanceTime ?? performance.now()) + (contextTime - (ts.contextTime ?? this.ctx.currentTime)) * 1000;
    // The output timestamp is what is heard now, so the latency is already in it.
    return performance.timeOrigin + perf;
  }
  get lastStats() { return this.latest; }
  dispose() {
    this.startId++;
    this.table.dispose();
    this.send({ type: "dispose" });
    this.worker.terminate();
    void this.ctx.close();
  }
}

/**
 * The new player is the default. View → "Use old player" (kept for one release) turns it off; the page keeps the
 * choice in localStorage `oldPlayer`.
 */
export const newPlayerEnabled = () => {
  try { return localStorage.getItem("oldPlayer") !== "true"; } catch { return true; }
};

/** Why the new player can't run in this window ("" = it can): the preview shows it instead of a black picture. */
export function engineUnsupported(g: Record<string, unknown> = globalThis as unknown as Record<string, unknown>) {
  if (typeof g.SharedArrayBuffer !== "function") return "SharedArrayBuffer is not available";
  if (typeof g.VideoDecoder !== "function" || typeof g.AudioDecoder !== "function") return "WebCodecs is not available";
  if (typeof g.AudioWorkletNode !== "function") return "AudioWorklet is not available";
  if (typeof g.OffscreenCanvas !== "function") return "OffscreenCanvas is not available";
  return "";
}
