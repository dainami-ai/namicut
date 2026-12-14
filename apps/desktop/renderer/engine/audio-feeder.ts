import { ALL_FORMATS, AudioSampleSink, Input, UrlSource, type AudioSample } from "mediabunny";
import type { AudioRunModel, TimeStretcher } from "./contract";
import { RING, toSample, type AudioRings } from "./audio-ring";
import { LinearResampler } from "./resample";
import { WsolaStretcher } from "./time-stretch";

/** One readable sound file (demuxer + sink), shared by its runs. */
class AudioFile {
  readonly sink: Promise<AudioSampleSink | null>;
  private input: Input;
  constructor(url: string) {
    this.input = new Input({ source: new UrlSource(url), formats: ALL_FORMATS });
    this.sink = this.input.getPrimaryAudioTrack().then((t) => (t ? new AudioSampleSink(t) : null)).catch(() => null);
  }
  dispose() { this.input.dispose(); }
}

/** A run being written into its ring slot. */
type Feed = {
  run: AudioRunModel;
  index: number;
  slot: number;
  /** Next timeline sample to write. */
  write: number;
  end: number;
  samples?: AsyncGenerator<AudioSample, void, unknown>;
  rateFix?: TimeStretcher;
  stretch?: TimeStretcher;
  busy: boolean;
  done: boolean;
  /** No sound in the file (or it failed): written as silence, a window at a time. */
  silent?: boolean;
  /** Source frames still to skip before the in-point (first chunk). */
  skip: number;
};

/**
 * Decodes the sound runs near the playhead into the rings, already at the output rate and the run's speed, so the
 * worklet only mixes. Keeps about `ahead` µs written past the playhead.
 */
export class AudioFeeder {
  private files = new Map<string, AudioFile>();
  private feeds: Feed[] = [];
  private meta: Int32Array;
  private data: Float32Array[];
  private runs: AudioRunModel[] = [];
  private urls = new Map<string, string>();
  private key = 0;
  private epoch = 0;
  constructor(private rings: AudioRings, readonly ahead = 1_500_000) {
    this.meta = new Int32Array(rings.meta);
    this.data = rings.data.map((d) => new Float32Array(d));
  }
  get rate() { return this.rings.sampleRate; }
  setModel(key: number, runs: AudioRunModel[], urls: Map<string, string>) {
    this.key = key;
    this.runs = runs;
    for (const [id, f] of this.files) if (urls.get(id) !== this.urls.get(id)) { f.dispose(); this.files.delete(id); }
    this.urls = urls;
    this.clear();
  }
  /** Forget all written sound (a seek or a new model). */
  clear() {
    this.epoch++;
    for (const f of this.feeds) void f.samples?.return(undefined);
    this.feeds = [];
    for (let s = 0; s < RING.slots; s++) this.setMeta(s, -1, 0, 0);
  }
  private setMeta(slot: number, index: number, from: number, to: number) {
    const o = slot * RING.fields;
    Atomics.store(this.meta, o + RING.runIndex, -1);
    Atomics.store(this.meta, o + RING.validFrom, from);
    Atomics.store(this.meta, o + RING.validTo, to);
    Atomics.store(this.meta, o + RING.key, this.key);
    Atomics.store(this.meta, o + RING.runIndex, index);
  }
  /** Is every run sounding in [time, time + span) written that far? */
  filled(time: number, span: number) {
    const a = toSample(time, this.rate), b = toSample(time + span, this.rate);
    return this.runs.every((r, i) => {
      const rs = toSample(r.start, this.rate), re = toSample(r.end, this.rate);
      if (re <= a || rs >= b) return true;
      const f = this.feeds.find((f) => f.index === i);
      return !!f && f.write >= Math.min(b, re);
    });
  }
  /** Called often: start runs entering the window, retire finished ones, write more. `time` = playhead µs. */
  service(time: number) {
    const now = toSample(time, this.rate), until = toSample(time + this.ahead, this.rate);
    // Retire runs that are over.
    for (const f of [...this.feeds]) if (f.end <= now) {
      void f.samples?.return(undefined);
      this.setMeta(f.slot, -1, 0, 0);
      this.feeds.splice(this.feeds.indexOf(f), 1);
    }
    this.runs.forEach((run, index) => {
      const rs = toSample(run.start, this.rate), re = toSample(run.end, this.rate);
      if (re <= now || rs >= until || this.feeds.some((f) => f.index === index)) return;
      const used = new Set(this.feeds.map((f) => f.slot));
      let slot = -1;
      for (let s = 0; s < RING.slots; s++) if (!used.has(s)) { slot = s; break; }
      if (slot < 0) return;
      const write = Math.max(rs, now);
      this.setMeta(slot, index, write, write);
      this.feeds.push({ run, index, slot, write, end: re, busy: false, done: false, skip: 0 });
    });
    for (const f of this.feeds) if (!f.busy && !f.done && f.write < Math.min(f.end, until)) void this.fill(f, until);
  }
  private file(id: string) {
    let f = this.files.get(id);
    if (!f) { f = new AudioFile(this.urls.get(id) ?? ""); this.files.set(id, f); }
    return f;
  }
  private async fill(f: Feed, until: number) {
    f.busy = true;
    const epoch = this.epoch;
    try {
      if (f.silent) { this.silence(f, Math.min(f.end, until)); return; }
      if (!f.samples) {
        const sink = await this.file(f.run.sourceId).sink;
        if (epoch !== this.epoch) return;
        if (!sink) { f.silent = true; this.silence(f, Math.min(f.end, until)); return; }
        const timelineFrom = (f.write * 1e6) / this.rate;
        const srcFrom = (f.run.in + (timelineFrom - f.run.start) * f.run.speed) / 1e6;
        f.samples = sink.samples(Math.max(0, srcFrom - 0.05));
        f.skip = srcFrom;
      }
      while (epoch === this.epoch && f.write < Math.min(f.end, until)) {
        const next = await f.samples.next();
        if (epoch !== this.epoch) { next.value?.close(); return; }
        if (next.done || !next.value) { f.silent = true; this.silence(f, Math.min(f.end, until)); break; }
        this.push(f, next.value);
        next.value.close();
      }
    } catch {
      if (epoch === this.epoch) { f.silent = true; this.silence(f, Math.min(f.end, until)); }
    } finally {
      f.busy = false;
    }
  }
  /** Source sample → output rate → run speed → ring. */
  private push(f: Feed, sample: AudioSample) {
    const ch = sample.numberOfChannels, n = sample.numberOfFrames;
    let planes: Float32Array[] = [];
    for (let c = 0; c < Math.min(2, ch); c++) {
      const p = new Float32Array(n);
      sample.copyTo(p, { planeIndex: c, format: "f32-planar" });
      planes.push(p);
    }
    if (planes.length === 1) planes.push(planes[0]);
    // Cut what comes before the in-point (seconds in f.skip, then 0). Decoding starts 50 ms early, so whole chunks
    // can lie before it: keep cutting until the chunk holding the in-point (stopping after the first chunk wrote the
    // 30–50 ms before the in-point too, and every clip's sound came that late).
    if (f.skip > 0) {
      const drop = Math.round((f.skip - sample.timestamp) * sample.sampleRate);
      if (drop >= n) return;
      f.skip = 0;
      if (drop > 0) planes = planes.map((p) => p.subarray(drop));
    }
    if (sample.sampleRate !== this.rate) {
      f.rateFix ??= new LinearResampler(2, sample.sampleRate);
      f.rateFix.setRate(sample.sampleRate / this.rate);
      planes = this.through(f.rateFix, planes, (planes[0].length * this.rate) / sample.sampleRate);
    }
    if (f.run.speed !== 1) {
      // Pitch kept. Decoding runs on past the out-point, so the stretcher's tail comes out before `end`.
      f.stretch ??= new WsolaStretcher(2, this.rate);
      f.stretch.setRate(f.run.speed);
      planes = this.through(f.stretch, planes, planes[0].length / f.run.speed);
    }
    this.write(f, planes[0], planes[1]);
  }
  private through(st: TimeStretcher, planes: Float32Array[], expect: number) {
    st.push(planes);
    const out = [new Float32Array(Math.ceil(expect) + 64), new Float32Array(Math.ceil(expect) + 64)];
    const got = st.pull(out);
    return out.map((o) => o.subarray(0, got));
  }
  private write(f: Feed, L: Float32Array, R: Float32Array) {
    const cap = this.rings.capacity, d = this.data[f.slot], o = f.slot * RING.fields;
    const n = Math.min(L.length, f.end - f.write);
    if (n <= 0) return;
    const to = f.write + n;
    if (to - Atomics.load(this.meta, o + RING.validFrom) > cap) Atomics.store(this.meta, o + RING.validFrom, to - cap);
    for (let i = 0; i < n; i++) {
      const k = ((f.write + i) % cap) * 2;
      d[k] = L[i];
      d[k + 1] = R[i];
    }
    f.write = to;
    Atomics.store(this.meta, o + RING.validTo, to);
  }
  private silence(f: Feed, until: number) {
    const n = Math.max(0, until - f.write);
    if (n) this.write(f, new Float32Array(n), new Float32Array(n));
  }
  dispose() {
    this.clear();
    for (const f of this.files.values()) f.dispose();
    this.files.clear();
  }
}
