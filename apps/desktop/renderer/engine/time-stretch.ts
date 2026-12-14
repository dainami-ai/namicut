/**
 * Pitch-kept time stretch for clip speed and preview rates (WSOLA: waveform-similarity overlap-add).
 * Pure TypeScript with no DOM or Node imports, so it runs inside the audio worklet's process().
 *
 * How it works: output is built from overlapping Hann-windowed frames (about 21 ms, half overlap, so the windows
 * add up to exactly 1). Frame k is read from the source near k × hop × rate; within ±seek frames we pick the spot
 * whose waveform best matches what would naturally follow the previous frame, so pitch periods line up and
 * nothing clicks. The rate can change at any hop (~10.7 ms); each hop just moves the source on by hop × rate.
 *
 * At rate 1 there is no stretching at all: pull() copies pushed samples straight through (bit-exact, no added
 * latency). Going 1 → other rate starts from a virtual previous frame equal to the straight copy, and going back
 * resumes the straight copy exactly where the last frame's tail continues, so both switches are seamless.
 *
 * Clock: `latencyFrames` = source frames pushed − the source position of the next frame pull() will return.
 * The source position heard next is therefore `pushedFrames - latencyFrames` (before output latency).
 *
 * Allocation: only the constructor and a push() that outgrows the buffer allocate. pull() never allocates.
 */
import type { TimeStretcher } from "./contract";

export const MIN_STRETCH_RATE = 0.25;
export const MAX_STRETCH_RATE = 4;

const COARSE_STEP = 4;

function copy(src: Float32Array, from: number, dst: Float32Array, at: number, n: number): void {
  for (let i = 0; i < n; i++) dst[at + i] = src[from + i];
}

export class WsolaStretcher implements TimeStretcher {
  readonly channels: number;
  readonly sampleRate: number;
  /** Output frames per hop (half a window). */
  readonly hop: number;
  /** Search range in source frames on each side of the nominal position. */
  readonly seek: number;

  private rate = 1;
  private readonly size: number;
  private readonly window: Float32Array;

  // Source buffer: linear per channel plus a mono mix for the similarity search. buf[0] holds absolute frame `base`.
  private buf: Float32Array[];
  private mono: Float32Array;
  private base = 0;
  private end = 0;

  private stretching = false;
  /** Straight copy: absolute source frame pull() returns next. */
  private readPos = 0;
  /** Stretching: start of the last frame added, and its nominal (unsearched) start. */
  private prevPos = 0;
  private nominal = 0;
  private readonly tail: Float32Array[];
  private readonly queue: Float32Array[];
  private queueLen = 0;
  private queuePos = 0;
  private queueSrc = 0;
  private queueStep = 1;
  /** Tail frames already written when a stretch began before enough samples were pushed. */
  private tailFilled = 0;

  constructor(channels: number, sampleRate: number, capacity = 1 << 16) {
    this.channels = Math.max(1, Math.floor(channels));
    this.sampleRate = sampleRate;
    this.hop = Math.max(64, Math.round((512 * sampleRate) / 48_000));
    this.seek = this.hop;
    this.size = this.hop * 2;
    this.window = new Float32Array(this.size);
    for (let n = 0; n < this.size; n++) this.window[n] = 0.5 - 0.5 * Math.cos((2 * Math.PI * n) / this.size);
    const cap = Math.max(capacity, this.size * 8);
    this.buf = Array.from({ length: this.channels }, () => new Float32Array(cap));
    this.mono = new Float32Array(cap);
    this.tail = Array.from({ length: this.channels }, () => new Float32Array(this.hop));
    this.queue = Array.from({ length: this.channels }, () => new Float32Array(this.hop));
  }

  setRate(rate: number): void {
    if (!Number.isFinite(rate) || rate <= 0) return;
    const r = Math.min(MAX_STRETCH_RATE, Math.max(MIN_STRETCH_RATE, rate));
    this.rate = Math.abs(r - 1) < 1e-9 ? 1 : r;
  }

  get latencyFrames(): number {
    return this.end - this.nextSource();
  }

  /** Source frames still to push before pull() can return `frames` output frames at the current rate. */
  inputNeeded(frames: number): number {
    if (!this.stretching) {
      if (this.rate === 1) return Math.max(0, frames - (this.end - this.readPos));
      return this.hopsNeed(frames, this.readPos - this.hop);
    }
    const have = this.queueLen - this.queuePos;
    if (have >= frames) return 0;
    if (this.rate === 1) return Math.max(0, this.prevPos + this.hop + frames - have - this.end);
    return this.hopsNeed(frames - have, this.nominal);
  }

  push(input: Float32Array[]): void {
    const n = input.length ? input[0].length : 0;
    if (!n) return;
    this.makeRoom(n);
    const at = this.end - this.base;
    const m = this.mono;
    const scale = 1 / this.channels;
    for (let c = 0; c < this.channels; c++) {
      const src = input[Math.min(c, input.length - 1)];
      const dst = this.buf[c];
      for (let i = 0; i < n; i++) dst[at + i] = src[i];
      if (c === 0) for (let i = 0; i < n; i++) m[at + i] = src[i] * scale;
      else for (let i = 0; i < n; i++) m[at + i] += src[i] * scale;
    }
    this.end += n;
  }

  pull(output: Float32Array[]): number {
    const want = output.length ? output[0].length : 0;
    const outs = Math.min(output.length, this.channels);
    let w = 0;
    while (w < want) {
      if (!this.stretching) {
        if (this.rate !== 1) {
          this.startStretch();
          continue;
        }
        const n = Math.min(want - w, this.end - this.readPos);
        if (n <= 0) break;
        const from = this.readPos - this.base;
        for (let c = 0; c < outs; c++) copy(this.buf[c], from, output[c], w, n);
        this.readPos += n;
        w += n;
        continue;
      }
      if (this.queuePos < this.queueLen) {
        const n = Math.min(want - w, this.queueLen - this.queuePos);
        for (let c = 0; c < outs; c++) copy(this.queue[c], this.queuePos, output[c], w, n);
        this.queuePos += n;
        w += n;
        continue;
      }
      if (this.rate === 1) {
        // The last frame's tail continues exactly at prevPos + hop: resume the straight copy there.
        this.stretching = false;
        this.readPos = this.prevPos + this.hop;
        continue;
      }
      if (!this.addFrame()) break;
    }
    // Channels the stretcher doesn't have (more outputs than channels) repeat the last one.
    for (let c = outs; c < output.length; c++) copy(output[outs - 1], 0, output[c], 0, w);
    return w;
  }

  reset(): void {
    this.base = 0;
    this.end = 0;
    this.stretching = false;
    this.readPos = 0;
    this.prevPos = 0;
    this.nominal = 0;
    this.queueLen = 0;
    this.queuePos = 0;
  }

  private nextSource(): number {
    if (!this.stretching) return this.readPos;
    if (this.queuePos < this.queueLen) return this.queueSrc + this.queuePos * this.queueStep;
    return this.prevPos + this.hop;
  }

  private hopsNeed(frames: number, nominal: number): number {
    const hops = Math.ceil(frames / this.hop);
    const center = Math.round(nominal + hops * this.hop * this.rate);
    return Math.max(0, center + this.seek + this.size + 1 - this.end);
  }

  /** Previous frame = the straight copy so far, so the first stretched hop continues it seamlessly. */
  private startStretch(): void {
    const hop = this.hop;
    this.stretching = true;
    this.prevPos = this.readPos - hop;
    this.nominal = this.readPos - hop;
    this.queueLen = 0;
    this.queuePos = 0;
    const avail = Math.max(0, Math.min(hop, this.end - this.readPos));
    const from = this.readPos - this.base;
    for (let c = 0; c < this.channels; c++) {
      const x = this.buf[c], t = this.tail[c];
      for (let j = 0; j < avail; j++) t[j] = x[from + j] * this.window[hop + j];
      // Not pushed yet: these get rewritten from the same samples once they arrive (see addFrame).
      for (let j = avail; j < hop; j++) t[j] = 0;
    }
    this.tailFilled = avail;
  }

  /** One WSOLA hop: pick the best-matching frame near the nominal position and overlap-add it. */
  private addFrame(): boolean {
    const hop = this.hop;
    const nominal = this.nominal + hop * this.rate;
    const center = Math.round(nominal);
    if (center + this.seek + this.size > this.end) return false;
    if (this.tailFilled < hop) {
      // Straight copy stopped short of a full tail when the stretch began; finish it now the samples exist.
      const from = this.prevPos + hop - this.base;
      for (let c = 0; c < this.channels; c++) {
        const x = this.buf[c], t = this.tail[c];
        for (let j = this.tailFilled; j < hop; j++) t[j] = x[from + j] * this.window[hop + j];
      }
      this.tailFilled = hop;
    }
    const pos = this.search(this.prevPos + hop, Math.max(center - this.seek, this.base), center + this.seek, center);
    const from = pos - this.base;
    const win = this.window;
    for (let c = 0; c < this.channels; c++) {
      const x = this.buf[c], t = this.tail[c], q = this.queue[c];
      for (let j = 0; j < hop; j++) {
        q[j] = t[j] + x[from + j] * win[j];
        t[j] = x[from + hop + j] * win[hop + j];
      }
    }
    this.queueSrc = this.prevPos + hop;
    this.queueStep = (pos - this.prevPos) / hop;
    this.queueLen = hop;
    this.queuePos = 0;
    this.prevPos = pos;
    this.nominal = nominal;
    return true;
  }

  /** Best start in [lo, hi] whose first half matches the natural continuation at `target` (mono, normalized). */
  private search(target: number, lo: number, hi: number, center: number): number {
    const m = this.mono, b = this.base, len = this.hop;
    const to = target - b;
    let tt = 0;
    for (let n = 0; n < len; n += 2) tt += m[to + n] * m[to + n];
    const fallback = Math.min(hi, Math.max(lo, center));
    if (tt < 1e-10 * len) return fallback;
    const eps = 1e-9 * len;
    let best = fallback, bestScore = -Infinity;
    for (let c = lo; c <= hi; c += COARSE_STEP) {
      const co = c - b;
      let xy = 0, yy = 0;
      for (let n = 0; n < len; n += 2) {
        const y = m[co + n];
        xy += m[to + n] * y;
        yy += y * y;
      }
      const score = (xy * Math.abs(xy)) / (yy + eps);
      if (score > bestScore) { bestScore = score; best = c; }
    }
    const rlo = Math.max(lo, best - COARSE_STEP + 1), rhi = Math.min(hi, best + COARSE_STEP - 1);
    bestScore = -Infinity;
    for (let c = rlo; c <= rhi; c++) {
      const co = c - b;
      let xy = 0, yy = 0;
      for (let n = 0; n < len; n++) {
        const y = m[co + n];
        xy += m[to + n] * y;
        yy += y * y;
      }
      const score = (xy * Math.abs(xy)) / (yy + eps);
      if (score > bestScore) { bestScore = score; best = c; }
    }
    return best;
  }

  /** Oldest absolute frame still needed (history for the search and for starting a stretch). */
  private keepFrom(): number {
    if (!this.stretching) return this.readPos - 2 * this.hop - this.seek - 2;
    return Math.floor(Math.min(this.prevPos + this.hop, this.nominal - this.seek)) - 2;
  }

  private makeRoom(n: number): void {
    const cap = this.mono.length;
    if (this.end + n - this.base <= cap) return;
    const keep = Math.min(this.end, Math.max(this.base, this.keepFrom()));
    const used = this.end - keep;
    const shift = keep - this.base;
    if (used + n <= cap && shift > 0) {
      for (let c = 0; c < this.channels; c++) this.buf[c].copyWithin(0, shift, this.end - this.base);
      this.mono.copyWithin(0, shift, this.end - this.base);
      this.base = keep;
      return;
    }
    // Outgrown: allocate (warm-up only, when one push is bigger than the buffer has room for).
    let next = cap;
    while (next < used + n) next *= 2;
    const start = shift, stop = this.end - this.base;
    this.buf = this.buf.map((old) => {
      const fresh = new Float32Array(next);
      fresh.set(old.subarray(start, stop));
      return fresh;
    });
    const mono = new Float32Array(next);
    mono.set(this.mono.subarray(start, stop));
    this.mono = mono;
    this.base = keep;
  }
}
