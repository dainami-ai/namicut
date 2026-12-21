/**
 * The new preview player: shared shapes between the editor (main thread), the engine worker and the audio worklet.
 * Design: specs/2026-12-14-native-player-engine.md (private workspace). One player for the whole timeline,
 * one decoder per source file, frames decoded ahead across cuts, one canvas, sound is the clock.
 *
 * Timeline times are integer microseconds. Source times (`in`) are integer microseconds of the source file.
 */

/** One media file the engine can read. Several clips may use the same source; they share its decoder. */
export type PlaybackSource = {
  id: string;
  assetId: string;
  kind: "video" | "audio" | "image";
  /** What playback reads: the preview copy (Fast) or the original. */
  url: string;
  /** The original, for a sharp still when paused on a preview copy. Absent when `url` is the original. */
  stillUrl?: string;
  width?: number;
  height?: number;
  hasAudio: boolean;
};

/** A stretch of one lane that shows one source continuously (adjacent clips with the same mapping are merged). */
export type VideoRun = {
  id: string;
  laneId: string;
  sourceId: string;
  /** Timeline µs, end exclusive. */
  start: number;
  end: number;
  /** Source µs shown at `start`. */
  in: number;
  speed: number;
};

/** A stretch of sound. Gains use the existing envelope math in packages/project-core/audio-envelope.ts. */
/** Start/end/in are timeline/source µs; fadeIn, fadeOut and gainEnvelopes are output seconds (audio-envelope.ts). */
export type AudioRunModel = {
  id: string;
  sourceId: string;
  laneId: string;
  start: number;
  end: number;
  in: number;
  speed: number;
  volume: number;
  fadeIn?: number;
  fadeOut?: number;
  gainEnvelopes?: { offset: number; duration: number; fadeIn: number; fadeOut: number }[];
};

export type PlaybackModel = {
  /** Project revision this model was built from. */
  revision: number;
  /** Bumps on every new model, so stale engine replies can be dropped. */
  key: number;
  fps: number;
  width: number;
  height: number;
  /** Timeline µs. */
  duration: number;
  sources: PlaybackSource[];
  videoRuns: VideoRun[];
  audioRuns: AudioRunModel[];
  /** Media lanes drawn into each canvas, bottom to top. HTML graphics sit between bands. Usually one band. */
  bands: string[][];
};

/** Editor → engine worker. */
export type EngineCommand =
  | { type: "init"; canvases: OffscreenCanvas[]; clock: SharedArrayBuffer; audio: AudioRingBuffers }
  /** A new canvas for band `band` (bottom = 0); the old one was unmounted. */
  | { type: "canvas"; band: number; canvas: OffscreenCanvas }
  | { type: "model"; model: PlaybackModel }
  /** Part of the layer table (where each lane's picture sits, frame by frame). Replaces older parts it covers. */
  | { type: "layers"; chunk: LayerChunk }
  /** Paused only: draw this lane with `record` (a layer being dragged or cropped) instead of the table; null ends it. */
  | { type: "override"; laneId: string; record: Float32Array | null }
  | { type: "size"; width: number; height: number }
  /** Prepare to play from `time`: fill queues, then reply `prepared`. */
  | { type: "prepare"; time: number; rate: number }
  | { type: "play" }
  | { type: "pause" }
  /** exact: the exact frame (paused click, step). scrubbing: show the nearest ready frame fast, refine at rest. */
  | { type: "seek"; time: number; exact: boolean; scrubbing: boolean }
  | { type: "stats"; reset?: boolean }
  /** QA: read the test clip's frame number back from every presented frame. */
  | { type: "probe"; on: boolean }
  /** Paused: answer `shown` once the exact frame of every layer at `time` (with the latest model) is on the canvas. */
  | { type: "whenShown"; time: number; id: number }
  | { type: "dispose" };

/**
 * The layer table: for every timeline frame (project fps) and every canvas lane, one record of LAYER.STRIDE floats,
 * in canvas pixels. Built on the main thread with the same functions as the page preview and export
 * (evaluatedClip, layerFrame) and sent in parts of `count` frames, transferred.
 */
export type LayerChunk = {
  /** Bumps on every rebuild (edit). */
  gen: number;
  fps: number;
  /** First timeline frame in `data`, and how many. */
  first: number;
  count: number;
  /** Lane ids in record order. */
  lanes: string[];
  data: Float32Array;
  /** Image files (record field `picture` − 1 indexes this). */
  images: string[];
  /** Mask sets (record field `maskSet` − 1 indexes this). */
  maskSets?: MaskSetData[];
  /** Custom effect code (record field `custom` − 1 indexes this). */
  customs?: string[];
  /** Additional passes indexed by the offset of that frame's layer record. */
  prior?: Record<number, import("../../../../packages/project-core/effects").EffectFrame["prior"]>;
};

/** Frames per part of the layer table: small enough that building one part never holds the editor up. */
export const LAYER_CHUNK_FRAMES = 60;

/** Fields of one layer record. Boxes are x, y, width, height in canvas pixels; `clip` is x0, y0, x1, y1. */
export const LAYER = {
  /** Clip number + 1 (0 = nothing on this lane at this frame). Frames with the same key can be blended. */
  key: 0,
  opacity: 1,
  box: 2,
  content: 6,
  image: 10,
  clip: 14,
  radius: 18,
  topCorners: 19,
  circle: 20,
  elevation: 21,
  shadow: 22,
  margin: 23,
  /** 1 = the page draws device chrome (bezel, bar, shadow) above this picture. */
  chrome: 24,
  /** 0 = the lane's video frame; n = image `images[n - 1]`; −1 = an Adjust item (changes what is drawn below it). */
  picture: 25,
  /** Blur effect: sigma (canvas px), weight 0..1. */
  blur: 26,
  /** Colour effect: brightness, contrast, saturation, weight 0..1. */
  colour: 28,
  /** 0 = no masks; n = mask set `maskSets[n - 1]` (the clip's masks and those of its effects showing now). */
  maskSet: 32,
  /** 0 = none; n = custom effect code `customs[n - 1]`, then its seconds, weight and up to 8 slider values. */
  custom: 33,
  customTime: 34,
  customWeight: 35,
  customValues: 36,
  STRIDE: 44,
} as const;

/**
 * A clip's masks as shader uniforms (masks.ts math). Per mask three vec4: a = target (0 clip, 1 blur, 2 colour),
 * mode (1 keep, −1 cut), kind (0 rect, 1 rounded, 2 circle, 3 path, 4 file), channel (0 auto, 1 alpha, 2 luma);
 * b = box x, y, width, height (shares of the clip box); c = radius, softness, grow, 0. One path per set.
 */
export type MaskSetData = { count: number; a: Float32Array; b: Float32Array; c: Float32Array; pathCount: number; path: Float32Array; file: boolean };
export const MASK_SLOTS = 12;
export const PATH_SLOTS = 32;

/** Sound rings shared by the worker (writes) and the worklet (reads); see engine/audio-ring.ts. */
export type AudioRingBuffers = { meta: SharedArrayBuffer; data: SharedArrayBuffer[]; sampleRate: number; capacity: number };

/** QA probe row: one presented frame. `wall` = epoch ms the frame is meant to be on screen. */
export type ProbeRow = { t: number; n: number; flash: boolean; wall: number; playing: boolean;
  /** ms from the display frame's start to the end of this draw (probe only). */ late?: number};

/** Engine worker → editor. */
export type EngineEvent =
  | { type: "prepared"; time: number; key: number }
  /**
   * Sent on every presented frame while playing, and once after each seek lands. Paused: `kind` "exact" (the exact
   * frame of every layer), "scrub" (the nearest ready frame while dragging), "still" (the sharp original on top).
   * `n`: QA frame number read back (probe on).
   */
  | { type: "presented"; time: number; key: number; playing: boolean; kind?: "exact" | "scrub" | "still"; n?: number }
  | { type: "stats"; stats: EngineStats }
  /**
   * `unsupported`: the decoder can't play this source; the editor switches it to its preview copy.
   * `fatal`: the player can't draw at all (no WebGL2, GPU context lost and not restored); the preview says so.
   */
  | { type: "error"; message: string; sourceId?: string; unsupported?: boolean; fatal?: boolean }
  | { type: "probe"; rows: ProbeRow[] }
  /** The GPU context came back after a loss: the player draws again. */
  | { type: "restored" }
  /** Mask files that can't be read (missing) or have no frame yet (still loading, online-only): the clip shows without them. */
  | { type: "maskFiles"; failed: string[]; waiting: string[] }
  /** Custom effect code that does not compile (those clips show unchanged), one message per code. */
  | { type: "shaderErrors"; errors: string[] }
  | { type: "shown"; id: number };

export type EngineStats = {
  presented: number;
  /** Presents where a layer's right frame was not decoded yet (an older frame stayed up). */
  dropped: number;
  repeated: number;
  /** Presents where a layer had no frame at all to show. */
  blank: number;
  /** Decoded frames currently held, all sources. */
  framesHeld: number;
  framesHeldMax: number;
  underruns: number;
  seeks: number;
  /** Decoders thrown back to their last keyframe (a seek or an edit that moved what shows); edits of place only keep them. */
  decoderResets: number;
  /** Paused draws: after an edit, every draw waited for all of its new frames (0 = the stage never showed a part-ready picture). */
  pausedDraws: number;
  /** Paused draws that showed a layer without its frame (a hold or nothing) after waiting too long. */
  pausedIncomplete: number;
  decodeMsAvg: number;
  decodeMsMax: number;
  queueDepthMin: number;
  /** Picture minus sound, ms (positive = picture late). */
  avOffsetMs: number;
};

/**
 * The shared clock (SharedArrayBuffer, written by the audio worklet, read by the engine worker).
 * Float64 slots.
 */
export const CLOCK = {
  /** Timeline µs of the sample being heard now (already corrected for output latency). */
  position: 0,
  /** Timeline µs per second of wall time while running; 0 when not running. */
  rate: 1,
  /** 0 paused, 1 preparing, 2 running, 3 underrun (waiting for sound data). */
  state: 2,
  /** Output latency in seconds, written by the main thread from the AudioContext. */
  latency: 3,
  /** Bumps on every start/seek so readers can tell a jump from motion. */
  generation: 4,
  /** Timeline µs of the next sample the worklet renders (ahead of `position` by the output latency). */
  render: 5,
  /** Times the worklet had to wait for sound data (count). */
  underruns: 6,
  /** Timeline µs per output second (the preview rate) while running. */
  previewRate: 7,
  /** Audio context time (s) at which `render` is output: the end of the block the worklet just wrote. */
  renderContext: 8,
  /** The output timestamp (main thread, AudioContext.getOutputTimestamp): context time `outContext` (s) is heard at
   * `outWall` (epoch ms). 0 = not known yet. */
  outContext: 9,
  outWall: 10,
  SLOTS: 11,
} as const;

/**
 * Timeline µs being heard at `wall` (epoch ms). The block the worklet wrote last is placed on the audio clock by its
 * context time, and the output timestamp says which context time the device plays when: the delay the browser reports
 * for this device, on any system. The worklet renders in bursts ahead of real time, so the time it writes a block is no
 * clock (it put the picture a few ms ahead of the sound). Falls back to `position` (render minus output latency).
 */
export function heardTime(c: Float64Array, wall: number) {
  const outWall = c[CLOCK.outWall], renderContext = c[CLOCK.renderContext];
  if (c[CLOCK.state] !== 2 || !outWall || !renderContext) return c[CLOCK.position];
  const heard = c[CLOCK.outContext] + (wall - outWall) / 1000;
  return Math.max(0, c[CLOCK.render] + (heard - renderContext) * (c[CLOCK.previewRate] || 1) * 1e6);
}

/** One anchor per playback start. A new seek may go backwards, a device clock correction may not. */
export function playbackAnchor(start: number) {
  return { start, time: start, at: 0, raw: NaN, last: -Infinity };
}

/** Smooth the worklet's bursts for the playhead and display. Latency compensation can
 * point before the seek, so hold the prepared frame until its presentation time. */
export function playbackTime(clock: Float64Array, anchor: ReturnType<typeof playbackAnchor>, now: number, lead = 0) {
  const raw = heardTime(clock, performance.timeOrigin + now);
  const perMs = clock[CLOCK.rate] / 1000;
  if (clock[CLOCK.state] !== 2 || !perMs) {
    anchor.raw = NaN;
    return Math.max(anchor.start, anchor.last + lead, raw);
  }
  if (raw !== anchor.raw) {
    const estimate = anchor.time + (now - anchor.at) * perMs;
    const error = raw - estimate;
    // Preparation time is not playback time. Start at the first real sample.
    anchor.time = Number.isNaN(anchor.raw) || Math.abs(error) > 40_000 ? raw : estimate + error * 0.08;
    anchor.at = now;
    anchor.raw = raw;
  }
  // Once displayed, earlier decoded frames can already have been released.
  anchor.last = Math.max(anchor.last, anchor.time + (now - anchor.at) * perMs);
  return Math.max(anchor.start, anchor.last + lead);
}

/**
 * Pitch-kept time stretch for speed ≠ 1 and preview rates (1.25×, 1.5×, 2×). Runs inside the audio worklet.
 * Push source samples in, pull stretched samples out. Must keep pitch, be click-free across rate changes, and
 * report its own latency so the clock can subtract it.
 */
export interface TimeStretcher {
  readonly channels: number;
  readonly sampleRate: number;
  /** Output length = input length / rate (approximately). */
  setRate(rate: number): void;
  push(input: Float32Array[]): void;
  /** Fills `output` (per channel) and returns frames written (fewer when it needs more input). */
  pull(output: Float32Array[]): number;
  /** Source frames buffered inside the stretcher (for clock correction). */
  readonly latencyFrames: number;
  reset(): void;
}
