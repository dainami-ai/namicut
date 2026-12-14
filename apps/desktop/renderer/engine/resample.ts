import type { TimeStretcher } from "./contract";

/**
 * Sample-rate conversion (e.g. a 44.1 kHz file into a 48 kHz mix): plain linear resampling. `setRate(in / out)`.
 * Not for speed: clip speed and preview rates keep pitch with WsolaStretcher (time-stretch.ts).
 */
export class LinearResampler implements TimeStretcher {
  private rate = 1;
  /** Buffered input per channel. */
  private buf: Float32Array[];
  private length = 0;
  /** Read position into `buf`, in input frames (fractional). */
  private pos = 0;
  constructor(readonly channels: number, readonly sampleRate: number) {
    this.buf = Array.from({ length: channels }, () => new Float32Array(4096));
  }
  setRate(rate: number) { this.rate = Math.max(0.05, rate); }
  get latencyFrames() { return Math.max(0, this.length - this.pos); }
  reset() { this.length = 0; this.pos = 0; }
  push(input: Float32Array[]) {
    const n = input[0]?.length ?? 0;
    if (!n) return;
    // Drop what has been read, keeping the frame under the read position for interpolation.
    const keep = Math.floor(this.pos);
    if (keep > 0) {
      for (const b of this.buf) b.copyWithin(0, keep, this.length);
      this.length -= keep; this.pos -= keep;
    }
    if (this.length + n > this.buf[0].length) {
      const size = Math.max(this.length + n, this.buf[0].length * 2);
      this.buf = this.buf.map((b) => { const next = new Float32Array(size); next.set(b.subarray(0, this.length)); return next; });
    }
    for (let c = 0; c < this.channels; c++) this.buf[c].set(input[Math.min(c, input.length - 1)], this.length);
    this.length += n;
  }
  pull(output: Float32Array[]) {
    const want = output[0]?.length ?? 0;
    let i = 0;
    for (; i < want; i++) {
      const p = this.pos, k = Math.floor(p);
      if (k + 1 >= this.length) break;
      const f = p - k;
      for (let c = 0; c < this.channels; c++) {
        const b = this.buf[c];
        output[c][i] = b[k] + (b[k + 1] - b[k]) * f;
      }
      this.pos += this.rate;
    }
    return i;
  }
}
