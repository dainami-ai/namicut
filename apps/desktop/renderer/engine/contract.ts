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
  | { type: "init"; canvases: OffscreenCanvas[]; clock: SharedArrayBuffer }
  | { type: "model"; model: PlaybackModel }
  | { type: "size"; width: number; height: number }
  /** Prepare to play from `time`: fill queues, then reply `prepared`. */
  | { type: "prepare"; time: number; rate: number }
  | { type: "play" }
  | { type: "pause" }
  /** exact: the exact frame (paused click, step). scrubbing: show the nearest ready frame fast, refine at rest. */
  | { type: "seek"; time: number; exact: boolean; scrubbing: boolean }
  | { type: "dispose" };

/** Engine worker → editor. */
export type EngineEvent =
  | { type: "prepared"; time: number; key: number }
  /** Sent on every presented frame while playing, and once after each seek lands. */
  | { type: "presented"; time: number; key: number; playing: boolean }
  | { type: "stats"; stats: EngineStats }
  | { type: "error"; message: string };

export type EngineStats = {
  presented: number;
  dropped: number;
  repeated: number;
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
  SLOTS: 8,
} as const;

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
