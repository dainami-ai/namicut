import test from "node:test";
import assert from "node:assert/strict";
import { WsolaStretcher } from "../apps/desktop/renderer/engine/time-stretch";

// The preview's pitch-kept time stretch (WSOLA): speech at 1.25×/1.5×/2× keeps its pitch, 1× is an exact copy,
// rate changes don't click, and latencyFrames tells the clock which source frame is heard next.

const SR = 48_000;
const BLOCK = 128;

const sine = (frames: number, hz: number, amp = 0.5, phase = 0) => {
  const out = new Float32Array(frames);
  for (let i = 0; i < frames; i++) out[i] = amp * Math.sin(phase + (2 * Math.PI * hz * i) / SR);
  return out;
};

/** Feeds `source` in 128-frame blocks the way the worklet will: push what pull needs, then pull one block. */
function run(s: WsolaStretcher, source: Float32Array[], rateAt: (outFrame: number) => number = () => 1, onBlock?: (outAt: number, nextSource: number) => void) {
  const total = source[0].length;
  const out: number[][] = source.map(() => []);
  const block = source.map(() => new Float32Array(BLOCK));
  let fed = 0;
  let produced = 0;
  for (;;) {
    s.setRate(rateAt(produced));
    const need = Math.min(s.inputNeeded(BLOCK), total - fed);
    if (need > 0) {
      s.push(source.map((ch) => ch.subarray(fed, fed + need)));
      fed += need;
    }
    onBlock?.(produced, fed - s.latencyFrames);
    const got = s.pull(block);
    for (let c = 0; c < source.length; c++) for (let i = 0; i < got; i++) out[c].push(block[c][i]);
    produced += got;
    if (got < BLOCK && fed >= total) break;
  }
  return { out: out.map((ch) => Float32Array.from(ch)), fed };
}

/** Frequency from interpolated rising zero crossings. */
function frequency(x: Float32Array, from: number, to: number) {
  const crossings: number[] = [];
  for (let i = from + 1; i < to; i++) {
    if (x[i - 1] < 0 && x[i] >= 0) crossings.push(i - 1 + -x[i - 1] / (x[i] - x[i - 1]));
  }
  return ((crossings.length - 1) * SR) / (crossings[crossings.length - 1] - crossings[0]);
}

test("rate 1 is a bit-exact straight copy with zero latency", () => {
  const s = new WsolaStretcher(2, SR);
  const l = sine(SR, 440), r = sine(SR, 660, 0.3);
  const outL = new Float32Array(BLOCK), outR = new Float32Array(BLOCK);
  for (let at = 0; at < SR; at += BLOCK) {
    s.push([l.subarray(at, at + BLOCK), r.subarray(at, at + BLOCK)]);
    assert.equal(s.pull([outL, outR]), BLOCK);
    assert.equal(s.latencyFrames, 0, "nothing held back");
    assert.deepEqual(outL, l.subarray(at, at + BLOCK));
    assert.deepEqual(outR, r.subarray(at, at + BLOCK));
  }
});

for (const rate of [1.25, 1.5, 2, 0.75, 0.5]) {
  test(`${rate}× keeps a 440 Hz tone at 440 Hz and takes 1/${rate} of the time`, () => {
    const s = new WsolaStretcher(1, SR);
    const src = sine(SR * 4, 440);
    const { out } = run(s, [src], () => rate);
    const expected = src.length / rate;
    assert.ok(Math.abs(out[0].length - expected) / expected < 0.01, `length ${out[0].length} vs ${expected}`);
    const hz = frequency(out[0], 4096, out[0].length - 4096);
    assert.ok(Math.abs(hz - 440) < 440 * 0.005, `pitch ${hz.toFixed(2)} Hz`);
  });
}

test("duration ratio follows the rate on 10 s of speech-like sound", () => {
  // Harmonic tone with a moving pitch and syllable-like loudness: closer to a voice than a plain sine.
  const frames = SR * 10;
  const src = new Float32Array(frames);
  let phase = 0;
  for (let i = 0; i < frames; i++) {
    const t = i / SR;
    phase += (2 * Math.PI * (130 + 30 * Math.sin(2 * Math.PI * 0.7 * t))) / SR;
    const env = 0.5 + 0.5 * Math.sin(2 * Math.PI * 4 * t);
    src[i] = env * 0.3 * (Math.sin(phase) + 0.5 * Math.sin(2 * phase) + 0.25 * Math.sin(3 * phase));
  }
  for (const rate of [1.25, 1.5, 2]) {
    const s = new WsolaStretcher(1, SR);
    const { out, fed } = run(s, [src], () => rate);
    const consumed = fed - s.latencyFrames;
    assert.ok(Math.abs(consumed / out[0].length - rate) / rate < 0.01, `${rate}×: ${consumed} source for ${out[0].length} out`);
    assert.ok(Math.abs(out[0].length - frames / rate) / (frames / rate) < 0.01);
  }
});

test("rate changes mid-stream don't click, and 1× after a stretch is exact again", () => {
  const s = new WsolaStretcher(2, SR);
  const amp = 0.5, hz = 440;
  const src = sine(SR * 6, hz, amp);
  const rates = [1, 1.5, 2, 1, 0.75, 1.25, 1];
  const rateAt = (out: number) => rates[Math.min(rates.length - 1, Math.floor(out / (SR * 0.5)))];
  const sourceAt: number[] = [];
  const { out } = run(s, [src, src], rateAt, (_, next) => sourceAt.push(next));
  const natural = amp * 2 * Math.sin((Math.PI * hz) / SR); // biggest step a clean sine takes
  let worst = 0, low = Infinity, high = 0;
  for (let i = 1; i < out[0].length; i++) worst = Math.max(worst, Math.abs(out[0][i] - out[0][i - 1]));
  for (let i = 0; i + 109 < out[0].length; i += 109) {
    let peak = 0;
    for (let j = i; j < i + 109; j++) peak = Math.max(peak, Math.abs(out[0][j]));
    low = Math.min(low, peak);
    high = Math.max(high, peak);
  }
  assert.ok(worst < natural * 1.25, `largest step ${worst.toFixed(4)} vs clean ${natural.toFixed(4)}`);
  assert.ok(low > amp * 0.9 && high < amp * 1.05, `level stays steady (${low.toFixed(3)}..${high.toFixed(3)})`);
  // The last stretch: the 1× section after it (from 3.0 s output) is a straight copy of the source again.
  const outAt = SR * 3 + BLOCK * 8;
  const from = sourceAt[outAt / BLOCK];
  assert.equal(from, Math.round(from), "back on whole source frames");
  for (let i = 0; i < SR * 0.4; i++) assert.equal(out[1][outAt + i], src[from + i]);
});

test("latencyFrames points at the source frame heard next", (t) => {
  // Tone bursts with silence between: each burst's first loud output frame should land where the clock says.
  const frames = SR * 6, burst = 4800, every = SR / 2;
  const src = new Float32Array(frames);
  const onsets: number[] = [];
  for (let at = every; at + burst < frames; at += every) {
    for (let i = 0; i < burst; i++) src[at + i] = 0.5 * Math.sin((2 * Math.PI * 1000 * i) / SR);
    let loud = at;
    while (Math.abs(src[loud]) < 0.02) loud++;
    onsets.push(loud);
  }
  for (const rate of [1, 1.5, 2, 0.5]) {
    const s = new WsolaStretcher(1, SR);
    const blocks: [number, number][] = [];
    const { out } = run(s, [src], () => rate, (outAt, next) => blocks.push([outAt, next]));
    let worst = 0, k = 0;
    for (const onset of onsets) {
      while (k + 1 < blocks.length && blocks[k + 1][1] <= onset) k++;
      const [outAt, next] = blocks[k];
      const predicted = outAt + (onset - next) / rate;
      let heard = Math.floor(predicted) - 2000;
      while (heard < out[0].length && Math.abs(out[0][heard]) < 0.02) heard++;
      if (heard >= out[0].length) break;
      worst = Math.max(worst, Math.abs(heard - predicted));
    }
    // The Hann fade-in of the first frame that holds the burst decides the exact frame it becomes audible.
    const limit = rate === 1 ? 0 : 0.006 * SR;
    t.diagnostic(`${rate}×: worst onset off by ${worst.toFixed(0)} frames (${((worst / SR) * 1000).toFixed(2)} ms)`);
    assert.ok(worst <= limit, `${rate}×: off by ${worst.toFixed(0)} frames`);
  }
});

test("10 s of stereo at 2× runs far faster than real time", (t) => {
  const frames = SR * 10;
  const l = new Float32Array(frames), r = new Float32Array(frames);
  for (let i = 0; i < frames; i++) {
    l[i] = 0.3 * Math.sin((2 * Math.PI * 150 * i) / SR) + 0.1 * Math.sin((2 * Math.PI * 1234 * i) / SR);
    r[i] = 0.3 * Math.sin((2 * Math.PI * 190 * i) / SR);
  }
  const s = new WsolaStretcher(2, SR);
  s.setRate(2);
  const out = [new Float32Array(BLOCK), new Float32Array(BLOCK)];
  const inL = new Float32Array(4096), inR = new Float32Array(4096);
  const views = [inL, inR];
  let fed = 0, produced = 0;
  const started = performance.now();
  for (;;) {
    const need = Math.min(s.inputNeeded(BLOCK), frames - fed, 4096);
    if (need > 0) {
      for (let i = 0; i < need; i++) { inL[i] = l[fed + i]; inR[i] = r[fed + i]; }
      if (need < 4096) s.push([inL.subarray(0, need), inR.subarray(0, need)]);
      else s.push(views);
      fed += need;
    }
    const got = s.pull(out);
    produced += got;
    if (got < BLOCK && fed >= frames) break;
  }
  const ms = performance.now() - started;
  t.diagnostic(`10 s stereo 48 kHz at 2×: ${ms.toFixed(1)} ms (${(10_000 / ms).toFixed(0)}× real time), ${produced} frames out`);
  assert.ok(ms < 1000, `${ms.toFixed(0)} ms`);
  assert.ok(Math.abs(produced - frames / 2) < frames * 0.005);
});
