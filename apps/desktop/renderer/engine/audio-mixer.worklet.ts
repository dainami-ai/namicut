/// <reference lib="webworker" />
import { CLOCK } from "./contract";
import { RING, mixGain, toMicros, toSample, type AudioRings, type MixRun, type MixerCommand } from "./audio-ring";
import { WsolaStretcher } from "./time-stretch";

declare const sampleRate: number;
declare const currentTime: number;
declare function registerProcessor(name: string, ctor: unknown): void;
declare class AudioWorkletProcessor { readonly port: MessagePort; }

const QUANTUM = 128;
/** Source frames kept in the stretcher at rates ≠ 1 (WsolaStretcher needs ~1500 to never return short). */
const AHEAD = 1536;

/**
 * The mixer and the clock. Sums the sound runs the worker decoded into the rings, with the same gain math as
 * export, sample-exact at cuts. The clock is the samples played: it runs through silent gaps, and waits (underrun)
 * only when a run that should sound has no data yet.
 */
class Mixer extends AudioWorkletProcessor {
  private rings?: AudioRings;
  private meta?: Int32Array;
  private data: Float32Array[] = [];
  private clock?: Float64Array;
  private runs: MixRun[] = [];
  private key = -1;
  private running = false;
  /** Timeline sample of the next sample to mix. */
  private pos = 0;
  private rate = 1;
  private stretcher?: WsolaStretcher;
  private mixL = new Float32Array(QUANTUM);
  private mixR = new Float32Array(QUANTUM);
  private probe = false;
  private loud = false;
  constructor() {
    super();
    this.port.onmessage = (e: MessageEvent<MixerCommand>) => this.command(e.data);
  }
  private command(m: MixerCommand) {
    if (m.type === "init") {
      this.rings = m.rings;
      this.meta = new Int32Array(m.rings.meta);
      this.data = m.rings.data.map((d) => new Float32Array(d));
      this.clock = new Float64Array(m.clock);
      this.stretcher = new WsolaStretcher(2, sampleRate);
    } else if (m.type === "runs") {
      this.key = m.key;
      this.runs = m.runs;
    } else if (m.type === "start") {
      this.pos = toSample(m.time, sampleRate);
      this.rate = m.rate;
      this.stretcher?.reset();
      this.stretcher?.setRate(m.rate);
      this.running = true;
      this.writeClock(2);
    } else if (m.type === "pause") {
      this.running = false;
      this.writeClock(0);
    } else if (m.type === "probe") this.probe = m.on;
  }
  private latency() { return this.clock ? this.clock[CLOCK.latency] || 0 : 0; }
  private writeClock(state: number) {
    const c = this.clock;
    if (!c) return;
    // At rates ≠ 1 this jitters by up to a hop (~10 ms); the readers (worker, EnginePlayer) smooth it.
    const buffered = this.stretcher && this.rate !== 1 ? this.stretcher.latencyFrames : 0;
    // The sample heard now was rendered `latency` seconds ago: that many output seconds of timeline back.
    const render = toMicros(this.pos - buffered, sampleRate);
    c[CLOCK.render] = render;
    // `render` is output when this block ends (process() has written it; currentTime is its start).
    c[CLOCK.renderContext] = currentTime + QUANTUM / sampleRate;
    c[CLOCK.position] = Math.max(0, render - Math.round(this.latency() * this.rate * 1e6));
    c[CLOCK.rate] = state === 2 ? this.rate * 1e6 : 0;
    c[CLOCK.previewRate] = this.rate;
    c[CLOCK.state] = state;
  }
  /** The ring slot holding run `index` of the current model, or -1. */
  private slotOf(index: number) {
    const meta = this.meta!;
    for (let s = 0; s < RING.slots; s++) {
      const o = s * RING.fields;
      if (Atomics.load(meta, o + RING.runIndex) === index && Atomics.load(meta, o + RING.key) === this.key) return s;
    }
    return -1;
  }
  /** Mixes timeline samples [pos, pos+n) into mixL/mixR. False when a sounding run has no data yet. */
  private mix(n: number): boolean {
    const L = this.mixL, R = this.mixR, meta = this.meta!, cap = this.rings!.capacity;
    L.fill(0, 0, n); R.fill(0, 0, n);
    const from = this.pos, to = this.pos + n;
    // Check first, so a missing run never plays half a quantum.
    const sounding: { run: MixRun; slot: number }[] = [];
    for (const run of this.runs) {
      if (run.end <= from || run.start >= to) continue;
      const slot = this.slotOf(run.index);
      const need = Math.min(to, run.end), first = Math.max(from, run.start);
      if (slot < 0) return false;
      const o = slot * RING.fields;
      if (Atomics.load(meta, o + RING.validTo) < need || Atomics.load(meta, o + RING.validFrom) > first) return false;
      sounding.push({ run, slot });
    }
    for (const { run, slot } of sounding) {
      const d = this.data[slot];
      const a = Math.max(from, run.start), b = Math.min(to, run.end);
      // Gain at both ends of this piece, interpolated between (2.7 ms: smooth and cheap).
      const g0 = mixGain(run, a, sampleRate), g1 = mixGain(run, b, sampleRate), span = Math.max(1, b - a);
      for (let s = a; s < b; s++) {
        const k = (s % cap) * 2, gain = g0 + ((g1 - g0) * (s - a)) / span, i = s - from;
        L[i] += d[k] * gain;
        R[i] += d[k + 1] * gain;
      }
    }
    return true;
  }
  process(_inputs: Float32Array[][], outputs: Float32Array[][]) {
    const out = outputs[0];
    const oL = out[0], oR = out[1] ?? out[0];
    if (!this.running || !this.rings) return true;
    if (this.rate === 1) {
      if (!this.mix(QUANTUM)) return this.underrun();
      oL.set(this.mixL); oR.set(this.mixR);
      this.pos += QUANTUM;
    } else {
      // Preview rate: mix timeline samples, stretch them to output time with pitch kept. The mix is one continuous
      // stream (cuts are already in it), so the stretcher never needs a flush; keep ~1500 source frames ahead.
      const st = this.stretcher!;
      let guard = 0;
      while ((st.inputNeeded(QUANTUM) > 0 || st.latencyFrames < AHEAD) && guard++ < 32) {
        if (!this.mix(QUANTUM)) { if (st.inputNeeded(QUANTUM) > 0) return this.underrun(); break; }
        st.push([this.mixL, this.mixR]);
        this.pos += QUANTUM;
      }
      st.pull([oL, oR]);
    }
    if (this.probe) this.detectBeep(oL);
    this.writeClock(2);
    return true;
  }
  private underrun() {
    const c = this.clock!;
    c[CLOCK.underruns] = (c[CLOCK.underruns] || 0) + 1;
    this.writeClock(3);
    return true;
  }
  /** QA: the test clip beeps loud once a second; report when each beep reaches the speakers. */
  private detectBeep(o: Float32Array) {
    let peak = 0, at = -1;
    for (let i = 0; i < o.length; i++) { const v = Math.abs(o[i]); if (v > peak) peak = v; if (at < 0 && v > 0.35) at = i; }
    if (!this.loud && at >= 0) {
      this.port.postMessage({ type: "beep", contextTime: currentTime + at / sampleRate, timeline: toMicros(this.pos - QUANTUM + at, sampleRate) });
      this.pitch = { quanta: 0, crossings: 0, last: 0 };
    } else if (this.pitch && this.pitch.quanta < 4) {
      // The beep's pitch at the speakers: 1000 Hz when pitch is kept, 1000 × rate when it is not.
      for (let i = 0; i < o.length; i++) { const v = o[i]; if ((v >= 0) !== (this.pitch.last >= 0)) this.pitch.crossings++; this.pitch.last = v; }
      if (++this.pitch.quanta === 4) this.port.postMessage({ type: "pitch", hz: (this.pitch.crossings / 2) / ((4 * QUANTUM) / sampleRate) });
    }
    this.loud = peak > 0.25;
  }
  private pitch?: { quanta: number; crossings: number; last: number };
}

registerProcessor("nami-mixer", Mixer);
