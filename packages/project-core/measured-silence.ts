/**
 * Measured-silence helper for first cuts (pure, renderer-independent).
 *
 * Words decide what stays; measured audio decides where the cut lands.
 * Local noise floor (10th percentile of RMS dBFS over +-5 s) adapts to each room
 * instead of assuming one fixed dB threshold:
 *   clean = below floor + 5 dB for >= 60 ms
 *   soft  = below floor + 9 dB for >= 60 ms  ("listen to these first")
 *   glued = no quiet dip found               (do not cut there)
 */

const SECOND = 1_000_000;
export const ENVELOPE_SAMPLE_RATE = 16000;
export const ENVELOPE_WINDOW_MS = 20;
export const ENVELOPE_HOP_MS = 10;
export const QUIET_MARGIN_DB = 5;
export const SOFT_MARGIN_DB = 9;
export const MIN_QUIET_RUN_MS = 60;
export const SAFETY_PAD_US = 40_000;
export const LOCAL_FLOOR_RADIUS_US = 5_000_000;
export const STRETCHED_WORD_US = 800_000;
export const DEFAULT_MAX_PAUSE_US = 800_000;
export const DEFAULT_PAUSE_PRE_US = 280_000;
export const DEFAULT_PAUSE_POST_US = 220_000;

export type AudioEnvelope = {
  version: 1;
  sampleRate: number;
  hopMs: number;
  windowMs: number;
  durationUs: number;
  /** RMS dBFS per hop, rounded to 0.1 dB for compact caching. */
  db: number[];
};

export type BoundaryQuality = "clean" | "soft" | "glued";
export type QuietRun = { startUs: number; endUs: number };
export type SnappedEdge = {
  timeUs: number;
  quality: BoundaryQuality;
  floorDb: number;
  marginDb: number;
  shiftUs: number;
};
export type TimingDrift = {
  onsetMedianUs: number;
  onsetP10Us: number;
  onsetP90Us: number;
  offsetMedianUs: number;
  offsetP10Us: number;
  offsetP90Us: number;
  onsetSamples: number;
  offsetSamples: number;
};

function percentileSorted(sorted: number[], p: number): number {
  if (!sorted.length) return -80;
  const idx = (sorted.length - 1) * p;
  const lo = Math.floor(idx);
  const hi = Math.ceil(idx);
  if (lo === hi) return sorted[lo];
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (idx - lo);
}

/**
 * Compute a 20 ms window / 10 ms hop RMS dBFS envelope from mono PCM.
 * Uses prefix sum of squares so an 11-minute recording computes in milliseconds.
 */
export function computeRmsEnvelope(
  samples: Int16Array | Float32Array,
  sampleRate = ENVELOPE_SAMPLE_RATE,
): AudioEnvelope {
  const win = Math.max(1, Math.round((ENVELOPE_WINDOW_MS / 1000) * sampleRate));
  const hop = Math.max(1, Math.round((ENVELOPE_HOP_MS / 1000) * sampleRate));
  const len = samples.length;
  const durationUs = Math.round((len / sampleRate) * SECOND);
  if (len < win) {
    return { version: 1, sampleRate, hopMs: ENVELOPE_HOP_MS, windowMs: ENVELOPE_WINDOW_MS, durationUs, db: [] };
  }
  const sq = new Float64Array(len + 1);
  const scale = samples instanceof Int16Array ? 1 / 32768 : 1;
  for (let i = 0; i < len; i++) {
    const v = samples[i] * scale;
    sq[i + 1] = sq[i] + v * v;
  }
  const n = Math.floor((len - win) / hop) + 1;
  const db = new Array<number>(n);
  for (let i = 0; i < n; i++) {
    const start = i * hop;
    const meanSq = Math.max(0, (sq[start + win] - sq[start]) / win);
    const val = 20 * Math.log10(Math.sqrt(meanSq) + 1e-12);
    db[i] = Math.round(val * 10) / 10;
  }
  return { version: 1, sampleRate, hopMs: ENVELOPE_HOP_MS, windowMs: ENVELOPE_WINDOW_MS, durationUs, db };
}

/**
 * Streaming 16 kHz mono s16le RMS envelope builder so large files never load raw PCM into RAM.
 */
export class StreamingRmsEnvelope {
  private readonly win: number;
  private readonly hop: number;
  private readonly ring: Float64Array;
  private filled = 0;
  private totalSamples = 0;
  private sinceHop = 0;
  private sumSq = 0;
  private readonly db: number[] = [];

  constructor(private readonly sampleRate = ENVELOPE_SAMPLE_RATE) {
    this.win = Math.max(1, Math.round((ENVELOPE_WINDOW_MS / 1000) * sampleRate));
    this.hop = Math.max(1, Math.round((ENVELOPE_HOP_MS / 1000) * sampleRate));
    this.ring = new Float64Array(this.win);
  }

  pushInt16Chunk(buf: Buffer, carry?: { byte?: number }) {
    let offset = 0;
    if (carry?.byte !== undefined && buf.length) {
      const u16 = carry.byte | (buf[0] << 8);
      this.pushSample((u16 >= 32768 ? u16 - 65536 : u16) / 32768);
      carry.byte = undefined;
      offset = 1;
    }
    for (; offset + 1 < buf.length; offset += 2) {
      this.pushSample(buf.readInt16LE(offset) / 32768);
    }
    if (offset < buf.length && carry) carry.byte = buf[offset];
  }

  pushSample(v: number) {
    const s2 = v * v;
    const slot = this.totalSamples % this.win;
    if (this.filled === this.win) {
      this.sumSq -= this.ring[slot];
    } else {
      this.filled++;
    }
    this.ring[slot] = s2;
    this.sumSq += s2;
    this.totalSamples++;
    if (this.filled === this.win) {
      if (this.sinceHop === 0) {
        const meanSq = Math.max(0, this.sumSq / this.win);
        const val = 20 * Math.log10(Math.sqrt(meanSq) + 1e-12);
        this.db.push(Math.round(val * 10) / 10);
      }
      this.sinceHop++;
      if (this.sinceHop >= this.hop) this.sinceHop = 0;
    }
  }

  finish(): AudioEnvelope {
    return {
      version: 1,
      sampleRate: this.sampleRate,
      hopMs: ENVELOPE_HOP_MS,
      windowMs: ENVELOPE_WINDOW_MS,
      durationUs: Math.round((this.totalSamples / this.sampleRate) * SECOND),
      db: this.db,
    };
  }
}

/** 10th percentile RMS dBFS within +-radiusUs around timeUs (clamped to >= -80 dBFS for digital silence). */
export function localNoiseFloor(
  env: AudioEnvelope,
  timeUs: number,
  radiusUs = LOCAL_FLOOR_RADIUS_US,
): number {
  if (!env.db.length) return -80;
  const hopUs = env.hopMs * 1000;
  const a = Math.max(0, Math.floor((timeUs - radiusUs) / hopUs));
  const b = Math.min(env.db.length, Math.ceil((timeUs + radiusUs) / hopUs));
  if (b <= a) return -80;
  const slice = env.db.slice(a, b).sort((x, y) => x - y);
  return Math.max(-80, Math.round(percentileSorted(slice, 0.1) * 10) / 10);
}

/**
 * Find contiguous runs where RMS dBFS stays below thresholdDb for at least minRunMs.
 * Runs that start inside [startUs, endUs] extend to their natural end so speech onset is not missed.
 */
export function findQuietRuns(
  env: AudioEnvelope,
  startUs: number,
  endUs: number,
  thresholdDb: number,
  minRunMs = MIN_QUIET_RUN_MS,
): QuietRun[] {
  const hopUs = env.hopMs * 1000;
  const halfWinUs = Math.round((env.windowMs * 1000) / 2);
  const need = Math.max(1, Math.round(minRunMs / env.hopMs));
  const i0 = Math.max(0, Math.floor(startUs / hopUs));
  const i1 = Math.min(env.db.length, Math.ceil(endUs / hopUs));
  const out: QuietRun[] = [];
  let i = i0;
  while (i < i1) {
    if (env.db[i] < thresholdDb) {
      let j = i;
      while (j < env.db.length && env.db[j] < thresholdDb) j++;
      if (j - i >= need) {
        out.push({
          startUs: i * hopUs + halfWinUs,
          endUs: Math.min(env.durationUs, j * hopUs + halfWinUs),
        });
      }
      i = j;
    } else {
      i++;
    }
  }
  return out;
}

/**
 * Whisper/Parakeet often stretch sentence-final words across the following pause.
 * For words longer than 0.8 s, find where speech actually drops to quiet; genuinely long
 * continuous speech keeps its full word end.
 */
export function realWordEndUs(
  env: AudioEnvelope,
  word: { start: number; end: number },
): number {
  if (!env.db.length || word.end - word.start <= STRETCHED_WORD_US) return word.end;
  const floor = localNoiseFloor(env, word.start + 300_000);
  const searchStart = word.start + 120_000;
  if (searchStart >= word.end) return word.end;
  for (const add of [QUIET_MARGIN_DB, SOFT_MARGIN_DB]) {
    const runs = findQuietRuns(env, searchStart, word.end, floor + add, MIN_QUIET_RUN_MS);
    if (runs.length) return Math.min(word.end, runs[0].startUs);
  }
  return word.end;
}

/**
 * Snap the START of a cut (right after the last kept word) into measured silence.
 * Floored past afterWordStartUs so we never snap backward into the pause before the word.
 */
export function snapCutStart(
  env: AudioEnvelope,
  afterWordEndUs: number,
  afterWordStartUs: number,
): SnappedEdge {
  const ke = realWordEndUs(env, { start: afterWordStartUs, end: afterWordEndUs });
  const floorDb = localNoiseFloor(env, ke);
  const searchStart = Math.max(afterWordStartUs + 60_000, ke - 120_000);
  const searchEnd = Math.min(env.durationUs, ke + 600_000);
  for (const [add, quality] of [
    [QUIET_MARGIN_DB, "clean"],
    [SOFT_MARGIN_DB, "soft"],
  ] as const) {
    const runs = findQuietRuns(env, searchStart, searchEnd, floorDb + add, MIN_QUIET_RUN_MS);
    if (runs.length) {
      const r = runs[0];
      const timeUs = Math.min(r.endUs, r.startUs + SAFETY_PAD_US);
      return { timeUs, quality, floorDb, marginDb: add, shiftUs: timeUs - ke };
    }
  }
  const timeUs = Math.min(env.durationUs, ke + 30_000);
  return { timeUs, quality: "glued", floorDb, marginDb: Infinity, shiftUs: timeUs - ke };
}

/**
 * Snap the END of a cut (right before the next kept word) into measured silence.
 * Whisper word starts often run early, so a quiet run may extend past beforeWordStartUs
 * up to the real speech onset (bounded by beforeWordEndUs).
 */
export function snapCutEnd(
  env: AudioEnvelope,
  beforeWordStartUs: number,
  beforeWordEndUs: number,
): SnappedEdge {
  const floorDb = localNoiseFloor(env, beforeWordStartUs);
  const searchStart = Math.max(0, beforeWordStartUs - 600_000);
  const searchEnd = Math.min(env.durationUs, beforeWordStartUs + 150_000);
  const maxOnset = Math.min(beforeWordStartUs + 800_000, beforeWordEndUs);
  for (const [add, quality] of [
    [QUIET_MARGIN_DB, "clean"],
    [SOFT_MARGIN_DB, "soft"],
  ] as const) {
    const runs = findQuietRuns(env, searchStart, searchEnd, floorDb + add, MIN_QUIET_RUN_MS)
      .filter((r) => r.endUs <= maxOnset);
    if (runs.length) {
      const r = runs[runs.length - 1];
      const timeUs = Math.max(r.startUs, r.endUs - SAFETY_PAD_US);
      return { timeUs, quality, floorDb, marginDb: add, shiftUs: timeUs - beforeWordStartUs };
    }
  }
  const timeUs = Math.max(0, beforeWordStartUs - 30_000);
  return { timeUs, quality: "glued", floorDb, marginDb: Infinity, shiftUs: timeUs - beforeWordStartUs };
}

/**
 * Measure actual audio onset/offset drift relative to transcript word timestamps
 * across clear pauses (> 0.5 s). Positive onset drift means transcript starts early.
 */
export function measureTimingDrift(
  env: AudioEnvelope,
  words: { start: number; end: number; text: string }[],
): TimingDrift {
  const hopUs = env.hopMs * 1000;
  const halfWinUs = Math.round((env.windowMs * 1000) / 2);
  const onsets: number[] = [];
  const offsets: number[] = [];
  const sorted = [...words].sort((a, b) => a.start - b.start);
  for (let i = 0; i < sorted.length - 1; i++) {
    const a = sorted[i];
    const b = sorted[i + 1];
    if (b.start - a.end <= 500_000) continue;

    // Onset of b after a pause.
    const onFloor = localNoiseFloor(env, b.start, 3_000_000);
    const k0 = Math.max(0, Math.floor((b.start - 450_000) / hopUs));
    const k1 = Math.min(env.db.length, Math.ceil((b.start + 750_000) / hopUs));
    for (let k = k0; k < k1; k++) {
      if (env.db[k] > onFloor + 15) {
        onsets.push(k * hopUs + halfWinUs - b.start);
        break;
      }
    }

    // Offset of a before a pause (skip stretched words).
    if (a.end - a.start < STRETCHED_WORD_US) {
      const offFloor = localNoiseFloor(env, a.end, 3_000_000);
      const runs = findQuietRuns(env, a.end - 300_000, a.end + 900_000, offFloor + QUIET_MARGIN_DB, MIN_QUIET_RUN_MS);
      if (runs.length) offsets.push(runs[0].startUs - a.end);
    }
  }
  onsets.sort((x, y) => x - y);
  offsets.sort((x, y) => x - y);
  return {
    onsetMedianUs: onsets.length ? Math.round(percentileSorted(onsets, 0.5)) : 0,
    onsetP10Us: onsets.length ? Math.round(percentileSorted(onsets, 0.1)) : 0,
    onsetP90Us: onsets.length ? Math.round(percentileSorted(onsets, 0.9)) : 0,
    offsetMedianUs: offsets.length ? Math.round(percentileSorted(offsets, 0.5)) : 0,
    offsetP10Us: offsets.length ? Math.round(percentileSorted(offsets, 0.1)) : 0,
    offsetP90Us: offsets.length ? Math.round(percentileSorted(offsets, 0.9)) : 0,
    onsetSamples: onsets.length,
    offsetSamples: offsets.length,
  };
}

/**
 * Find interior pauses inside a kept take that exceed maxPauseUs (default 0.8 s)
 * and return cuts shrinking each pause to prePadUs + postPadUs (~0.5 s).
 */
export function findInteriorPauseCuts(
  env: AudioEnvelope,
  keepStartUs: number,
  keepEndUs: number,
  opts?: { maxPauseUs?: number; prePadUs?: number; postPadUs?: number },
): { startUs: number; endUs: number; pauseUs: number }[] {
  const maxPauseUs = opts?.maxPauseUs ?? DEFAULT_MAX_PAUSE_US;
  const prePadUs = opts?.prePadUs ?? DEFAULT_PAUSE_PRE_US;
  const postPadUs = opts?.postPadUs ?? DEFAULT_PAUSE_POST_US;
  if (keepEndUs - keepStartUs <= maxPauseUs) return [];
  const floorDb = localNoiseFloor(env, Math.round((keepStartUs + keepEndUs) / 2));
  const runs = findQuietRuns(env, keepStartUs + 50_000, keepEndUs - 50_000, floorDb + QUIET_MARGIN_DB, MIN_QUIET_RUN_MS);
  const out: { startUs: number; endUs: number; pauseUs: number }[] = [];
  for (const r of runs) {
    const start = Math.max(keepStartUs, r.startUs);
    const end = Math.min(keepEndUs, r.endUs);
    const pauseUs = end - start;
    if (pauseUs >= maxPauseUs) {
      const cs = start + prePadUs;
      const ce = end - postPadUs;
      if (ce - cs >= 50_000) out.push({ startUs: Math.round(cs), endUs: Math.round(ce), pauseUs });
    }
  }
  return out;
}

/**
 * Subtract protected ranges (such as intentional system-sound demo playback) from candidate cuts,
 * with an optional safety pad so demo sound is never clipped.
 */
export function subtractProtectedRanges<T extends { startUs: number; endUs: number }>(
  cuts: T[],
  protectedRanges: { startUs: number; endUs: number }[],
  padUs = 80_000,
): T[] {
  if (!protectedRanges.length) return cuts;
  const expanded = protectedRanges
    .filter((r) => r.endUs > r.startUs)
    .map((r) => ({ startUs: Math.max(0, r.startUs - padUs), endUs: r.endUs + padUs }))
    .sort((a, b) => a.startUs - b.startUs);
  const merged: { startUs: number; endUs: number }[] = [];
  for (const r of expanded) {
    const last = merged[merged.length - 1];
    if (last && r.startUs <= last.endUs) last.endUs = Math.max(last.endUs, r.endUs);
    else merged.push({ ...r });
  }
  const out: T[] = [];
  for (const cut of cuts) {
    let cur = cut.startUs;
    for (const p of merged) {
      if (p.endUs <= cur || p.startUs >= cut.endUs) continue;
      if (p.startUs > cur && p.startUs - cur >= 50_000) {
        out.push({ ...cut, startUs: cur, endUs: p.startUs });
      }
      cur = Math.max(cur, p.endUs);
      if (cur >= cut.endUs) break;
    }
    if (cur < cut.endUs && cut.endUs - cur >= 50_000) {
      out.push({ ...cut, startUs: cur, endUs: cut.endUs });
    }
  }
  return out;
}
