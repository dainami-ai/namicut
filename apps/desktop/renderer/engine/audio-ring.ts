import { envelopeGain, resolvedGain } from "../../../../packages/project-core/audio-envelope";
/**
 * Decoded sound shared between the engine worker (writer) and the audio worklet (reader), in SharedArrayBuffers.
 * Each slot holds one sound run, stereo, addressed by TIMELINE sample: sample s lives at ring index s % capacity.
 * The worker has already applied the run's speed, so the worklet only mixes and applies gains.
 */
export const RING = {
  slots: 16,
  seconds: 3,
  /** Int32 fields per slot in the meta buffer. */
  fields: 4,
  /** Meta fields. runIndex −1 = free. validFrom/validTo: timeline samples present, end exclusive. */
  runIndex: 0,
  validFrom: 1,
  validTo: 2,
  /** The model key the run index belongs to. */
  key: 3,
} as const;

export type AudioRings = { meta: SharedArrayBuffer; data: SharedArrayBuffer[]; sampleRate: number; capacity: number };

export function createRings(sampleRate: number): AudioRings {
  const capacity = sampleRate * RING.seconds;
  const meta = new SharedArrayBuffer(RING.slots * RING.fields * 4);
  new Int32Array(meta).fill(-1);
  return { meta, data: Array.from({ length: RING.slots }, () => new SharedArrayBuffer(capacity * 2 * 4)), sampleRate, capacity };
}

/** Timeline µs → timeline sample index. */
export const toSample = (us: number, rate: number) => Math.round((us * rate) / 1e6);
export const toMicros = (sample: number, rate: number) => Math.round((sample * 1e6) / rate);

/** A run as the mixer needs it: samples and the gain inputs (seconds). */
export type MixRun = {
  index: number;
  start: number;
  end: number;
  volume: number;
  fadeIn?: number;
  fadeOut?: number;
  gainEnvelopes?: { offset: number; duration: number; fadeIn: number; fadeOut: number }[];
};

/** A run's gain at timeline sample `s`: volume × fades × gain envelopes, the same math as export. */
export function mixGain(run: MixRun, s: number, sampleRate: number) {
  const t = (s - run.start) / sampleRate, dur = (run.end - run.start) / sampleRate;
  return Math.max(0, run.volume * envelopeGain(t, dur, run.fadeIn, run.fadeOut) * resolvedGain(t, run.gainEnvelopes));
}

/** Worklet ↔ main thread messages. */
export type MixerCommand =
  | { type: "init"; rings: AudioRings; clock: SharedArrayBuffer }
  | { type: "runs"; key: number; runs: MixRun[] }
  | { type: "start"; time: number; rate: number }
  | { type: "pause" }
  | { type: "probe"; on: boolean };
