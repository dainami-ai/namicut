import { withCompositionAudio } from "../../../packages/project-core/composition-media";
import { fadeDurations, envelopeGain, resolvedGain, type GainEnvelope, type ResolvedAudioClip } from "../../../packages/project-core/audio-envelope";
import { seconds, type Project } from "../../../packages/project-core/index";

export type AudioRun = { id: string; assetId: string; trackId: string; start: number; end: number; source: number; speed: number; volume: number; fadeIn?:number; fadeOut?:number; gainEnvelopes?:GainEnvelope[] };
/** Adjacent edits with identical source mapping can share one decoder, without changing the project. */
export function audioRuns(project: Project): AudioRun[] {
  project=withCompositionAudio(project);
  const runs: AudioRun[] = [];
  for (const clip of [...project.clips].sort((a, b) => a.start - b.start)) {
    const asset = project.assets.find(a => a.id === clip.assetId);
    if (clip.sourceStream === "picture" || !asset?.hasAudio || clip.muted || clip.volume <= 0 || project.tracks.find(t => t.id === clip.trackId)?.muted) continue;
    const next: AudioRun = { id: clip.id, assetId: asset.id, trackId: clip.trackId, start: seconds(clip.start), end: seconds(clip.start + clip.duration), source: seconds(clip.in), speed: clip.speed ?? 1, volume: clip.volume, ...(clip.fadeIn || clip.fadeOut ? fadeDurations(clip) : {}), ...((clip as ResolvedAudioClip).gainEnvelopes ? {gainEnvelopes:(clip as ResolvedAudioClip).gainEnvelopes} : {}) };
    const previous = runs.findLast(r => r.trackId === next.trackId && r.assetId === next.assetId);
    if (previous && !previous.gainEnvelopes && !next.gainEnvelopes && !previous.fadeIn && !previous.fadeOut && !next.fadeIn && !next.fadeOut && Math.abs(previous.end - next.start) < 0.000002 && previous.speed === next.speed && previous.volume === next.volume &&
        Math.abs(previous.source + (previous.end - previous.start) * previous.speed - next.source) < 0.000002) previous.end = next.end;
    else runs.push(next);
  }
  return runs;
}

export interface AudioMedia {
  currentTime: number; playbackRate: number; volume: number;
  /** Off while a source is steered silently: with it on, each change away from normal speed stalls the element about 27 ms. */
  preservesPitch?: boolean;
  setGain?(value:number):void;
  readonly readyState: number; readonly seeking: boolean; readonly ended: boolean;
  readonly error: { message: string } | null;
  play(): Promise<void>; pause(): void;
}
type Entry = { media: AudioMedia; run: AudioRun; positioned: boolean; started: boolean; origin: number; begun: boolean;
  /** Stopped exactly at its out-point; the timeline treats it as finished. */ done?: boolean; stop?: unknown;
  /** Running silently ahead of its start, kept in step with the timeline, so it is already at speed at the cut. */ rolling?: boolean;
  /** A rolling source that reached its in-point and was made audible. */ opened?: boolean; open?: unknown;
  /** Not on its in-point: waiting at its roll start, or rolling. */ parked?: boolean;
  /** Its roll could not get in step in time; it starts at the cut the old way. */ gaveUp?: boolean };
export type Timers = { set(fn: () => void, ms: number): unknown; clear(handle: unknown): void };
const realTimers: Timers = { set: (fn, ms) => setTimeout(fn, ms), clear: handle => clearTimeout(handle as ReturnType<typeof setTimeout>) };
/** How close to a cut (wall seconds) the exact stop is scheduled; a frame tick can be later than that. */
const STOP_AHEAD = 0.3;
/** A source starts this long (wall seconds) before its cut, silent: `play()` from standstill takes 40–100 ms to
 * really move, which was a gap in the sound and a frozen first frame at every cut. */
export const PREROLL = 0.8;
/** Head start given at the roll start for that slow start, so little is left to correct. */
export const ROLL_STALL = 0.06;
/** Volume while rolling: 60 dB down, under the playing sound. Not 0: an element at volume 0 stalls about 30 ms when
 * it is turned up (measured), which was a hole in the sound right at the cut. */
const ROLL_GAIN = 0.001;
/** A rolling source further than this (timeline seconds) from its place at the cut starts the old way instead. */
const ROLL_TOLERANCE = 0.04;
/** Speed change that brings a running source `error` seconds (ahead > 0) back in step: gentle, at most 10 %. */
export function rollNudge(error: number) {
  return Math.abs(error) < 0.002 ? 1 : 1 - Math.max(-0.1, Math.min(0.1, error / 0.25));
}
export type PlaybackState = "paused" | "preparing" | "playing" | "seeking" | "error";

/** Audio is the clock while audible media is active. Wall time only drives gaps.
 * Never seek sound in response to ordinary device/startup latency. */
export class PlaybackTransport {
  state: PlaybackState = "paused";
  error = "";
  position = 0;
  private rate = 1;
  private running = false;
  private lastNow = 0;
  private leader = "";
  /** The position now: `position` is from the last tick, one frame old by the time the next tick reads it. */
  private live = 0;
  private generation = 0;
  private entries = new Map<string, Entry>();
  constructor(private runs: AudioRun[], private create: (assetId: string) => AudioMedia, private release: (media: AudioMedia) => void, private timers: Timers = realTimers) {}
  /** Silence a source at its out-point. A frame tick can come 20–80 ms late (more at 1.5×), which let the
   * next word in the source (cut from the edit) play before the cut. */
  private finish(entry: Entry) {
    if (entry.stop !== undefined) { this.timers.clear(entry.stop); entry.stop = undefined; }
    if (entry.done) return;
    entry.done = true;
    if (entry.media.setGain) entry.media.setGain(0); else entry.media.volume = 0;
    entry.media.pause();
  }
  /** Seconds of wall time until `entry` reaches its out-point, from where its audio is now. */
  private left(entry: Entry) {
    const out = entry.run.source + (entry.run.end - entry.run.start) * entry.run.speed;
    return (out - entry.media.currentTime) / Math.max(0.01, entry.run.speed * this.rate);
  }
  /** Stop at the out-point. The timer re-checks the audio position when it fires: a source that started late
   * (its play() was still pending when the timer was set) gets the rest of its time, never a clipped word. */
  private arm(entry: Entry, generation: number) {
    const left = this.left(entry);
    if (left <= 0.002) { this.finish(entry); return; }
    if (left >= STOP_AHEAD) return;
    entry.stop = this.timers.set(() => {
      entry.stop = undefined;
      if (generation === this.generation && this.running && !entry.done) this.arm(entry, generation);
    }, Math.max(0, left * 1000 - 2));
  }
  private settle(entry: Entry) {
    if (entry.stop !== undefined) this.timers.clear(entry.stop);
    if (entry.open !== undefined) this.timers.clear(entry.open);
    if (entry.rolling) entry.media.preservesPitch = true;
    entry.stop = undefined; entry.open = undefined; entry.done = false; entry.rolling = false; entry.opened = false; entry.gaveUp = false;
  }
  private hush(entry: Entry) { if (entry.media.setGain) entry.media.setGain(ROLL_GAIN); else entry.media.volume = ROLL_GAIN; }
  /** A rolled source at its in-point: normal speed, pitch kept again, audible. */
  private unveil(entry: Entry) {
    entry.media.playbackRate = entry.run.speed * this.rate;
    entry.media.preservesPitch = true;
  }
  private gain(entry: Entry, elapsed: number) {
    const { run, media } = entry;
    const value = Math.max(0, run.volume * envelopeGain(elapsed, run.end - run.start, run.fadeIn, run.fadeOut) * resolvedGain(elapsed, run.gainEnvelopes));
    if (media.setGain) media.setGain(value); else media.volume = Math.min(1, value);
  }
  /** Where a source should be (its own seconds) for the timeline to be at `position`; before its start this is
   * material before the in-point, which only ever plays silent. */
  private place(run: AudioRun, position: number) { return run.source + (position - run.start) * run.speed; }
  /** Make a rolling source audible at its own in-point: by its own clock, like the exact stop of the one before. */
  private armOpen(entry: Entry, generation: number) {
    const left = (entry.run.source - entry.media.currentTime) / Math.max(0.01, entry.run.speed * this.rate);
    if (left <= 0.002) { entry.opened = true; this.unveil(entry); this.gain(entry, 0); return; }
    if (left >= STOP_AHEAD) return;
    entry.open = this.timers.set(() => {
      entry.open = undefined;
      if (generation === this.generation && this.running && entry.rolling && !entry.opened) this.armOpen(entry, generation);
    }, Math.max(0, left * 1000 - 2));
  }
  /** Where a source far from its start waits (its own seconds): at its roll start. A seek in a large file can take
   * 0.4 s (measured, 4K); done only when the roll starts, the source was still far behind at the cut. A file with
   * too little before the in-point waits on the in-point. */
  private park(run: AudioRun) {
    const at = run.source - (PREROLL - ROLL_STALL) * run.speed * this.rate;
    return at >= 0 ? at : run.source;
  }
  /** Start an upcoming source early and silent, then steer it so it reaches its in-point exactly at its start. */
  private roll(entry: Entry) {
    const { media, run } = entry, base = run.speed * this.rate;
    if (entry.opened || entry.gaveUp) return;
    if (!entry.rolling) {
      const lead = (run.start - this.live) / this.rate; // wall seconds until the cut
      const from = this.place(run, this.live);
      if (lead > PREROLL || lead < 0.15 || from < 0 || media.readyState < 3 || media.seeking) return;
      entry.rolling = true; entry.parked = true;
      this.hush(entry);
      // At normal speed pitch keeping is switched off for the roll, so steering is free; at other speeds the
      // element is already stretching sound and small changes cost nothing.
      if (Math.abs(base - 1) < 0.001) media.preservesPitch = false;
      media.playbackRate = base;
      // Waiting at its roll start it needs no seek here; one frame's distance is left to the steering.
      const want = from + ROLL_STALL * base;
      if (Math.abs(media.currentTime - want) > 0.05 * base) media.currentTime = want;
      const generation = this.generation;
      void media.play().catch(() => { if (generation === this.generation) { entry.rolling = false; media.preservesPitch = true; } });
      return;
    }
    this.hush(entry);
    const error = (media.currentTime - this.place(run, this.live)) / run.speed;
    // Steering closes at most 10 %. Too far off to be in step by the cut: stop now and go back to the in-point
    // while that costs nothing, instead of a seek at the cut itself.
    if (Math.abs(error) > ROLL_TOLERANCE + 0.1 * Math.max(0, run.start - this.live)) {
      if (entry.open !== undefined) { this.timers.clear(entry.open); entry.open = undefined; }
      media.pause(); media.playbackRate = base; media.preservesPitch = true;
      entry.rolling = false; entry.gaveUp = true; entry.positioned = false;
      return;
    }
    const left = (run.source - media.currentTime) / Math.max(0.01, base);
    // Close to the in-point the speed is left alone, so the timed opening lands where it was aimed.
    if (left > 0.05) media.playbackRate = base * rollNudge(error);
    if (entry.open === undefined) this.armOpen(entry, this.generation);
  }

  start(time: number, rate: number, now: number) {
    this.pause();
    this.position = time; this.rate = rate; this.lastNow = now;
    this.running = true; this.state = time > 0 ? "seeking" : "preparing"; this.error = "";
    for (const entry of this.entries.values()) entry.positioned = false;
  }
  pause() {
    this.generation++;
    this.running = false; this.leader = ""; this.state = "paused";
    for (const entry of this.entries.values()) { entry.media.pause(); entry.started = false; entry.begun = false; if (entry.rolling || entry.parked) entry.positioned = false; this.settle(entry); }
  }
  dispose() { this.pause(); for (const e of this.entries.values()) this.release(e.media); this.entries.clear(); }
  private entry(run: AudioRun) {
    let entry = this.entries.get(run.id);
    if (!entry) {
      entry = { run, media: this.create(run.assetId), positioned: false, started: false, origin: 0, begun: false };
      this.entries.set(run.id, entry);
    }
    return entry;
  }
  tick(now: number): number {
    if (!this.running) return this.position;
    const elapsed = Math.max(0, now - this.lastNow) / 1000;
    this.lastNow = now;
    this.live = this.state === "playing" ? this.position + Math.min(0.1, elapsed) * this.rate : this.position;
    const active = this.runs.filter(r => r.start <= this.position + 0.000001 && r.end > this.position + 0.000001);
    const upcoming = this.runs.filter(r => r.start > this.position && r.start < this.position + 2).slice(0, 2);
    const retained = new Set([...active, ...upcoming].map(r => r.id));
    for (const [id, entry] of this.entries) {
      if (!retained.has(id)) { this.settle(entry); entry.media.pause(); this.release(entry.media); this.entries.delete(id); }
    }
    const entries = active.map(r => this.entry(r));
    const warm = upcoming.map(run => this.entry(run));
    // A source that rolled in silently takes over without a restart, if it is where the cut needs it.
    for (const entry of entries) {
      // Still waiting at its roll start (it never got to roll): its in-point first.
      if (!entry.rolling) { if (entry.parked) { entry.parked = false; entry.positioned = false; } continue; }
      const error = (entry.media.currentTime - this.place(entry.run, this.live)) / entry.run.speed;
      const fits = Math.abs(error) <= ROLL_TOLERANCE && entry.media.readyState >= 3 && !entry.media.seeking && !entry.media.error;
      if (entry.open !== undefined) { this.timers.clear(entry.open); entry.open = undefined; }
      entry.rolling = false; entry.opened = false; entry.parked = false;
      this.unveil(entry);
      if (fits) {
        entry.positioned = true; entry.started = true; entry.begun = true; entry.origin = entry.media.currentTime;
      } else { entry.media.pause(); entry.positioned = false; entry.started = false; entry.begun = false; }
    }
    // Seek upcoming sources while they are silent, so a cut does not wait for a fresh seek.
    for (const entry of [...entries, ...warm]) {
      const { media, run } = entry;
      if (media.error) { this.fail(media.error.message || "Audio could not load."); return this.position; }
      if (media.readyState < 1 || entry.done) continue;
      if (entry.rolling) continue;
      this.gain(entry, this.position - run.start);
      if (!entry.positioned) {
        media.playbackRate = run.speed * this.rate;
        const far = (run.start - this.position) / this.rate > PREROLL && !entry.gaveUp;
        const target = far ? this.park(run) : run.source + Math.max(0, this.position - run.start) * run.speed;
        if (Math.abs(media.currentTime - target) > 0.001) media.currentTime = target;
        entry.origin = target; entry.begun = false; entry.positioned = true; entry.parked = far && target !== run.source;
      }
    }
    for (const entry of warm) if (entry.positioned && !entry.done) this.roll(entry);
    if (!entries.length) {
      this.leader = ""; this.state = "playing";
      const boundary = this.runs.find(r => r.start > this.position)?.start ?? Infinity;
      this.position = Math.min(boundary, this.position + elapsed * this.rate);
      return this.position;
    }
    let leader = entries.find(e => e.run.id === this.leader);
    if (!leader) leader = [...entries].sort((a, b) => b.run.end - a.run.end)[0];
    this.leader = leader.run.id;
    // A new leading source must be ready before its picture/timeline advances.
    const unready = (entry: Entry) => !entry.positioned || entry.media.seeking || entry.media.readyState < 3;
    if (unready(leader) || (!entries.some(entry => entry.started) && entries.some(unready))) {
      if (entries.some(entry => entry.started)) {
        this.generation++;
        for (const entry of entries) {
          entry.media.pause(); entry.started = false; entry.positioned = false; entry.begun = false;
        }
      }
      this.state = "preparing";
      return this.position;
    }
    for (const entry of entries) {
      if (!entry.positioned || entry.media.seeking || entry.media.readyState < 3 || entry.started) continue;
      entry.started = true;
      const generation = this.generation;
      void entry.media.play().catch(error => {
        if (this.running && generation === this.generation && this.entries.get(entry.run.id) === entry)
          this.fail(`Audio playback failed: ${String(error)}`);
      });
    }
    for (const entry of entries) if (entry.started && !entry.done && entry.stop === undefined) this.arm(entry, this.generation);
    leader.begun ||= leader.media.currentTime > leader.origin + 0.001 || leader.media.ended || !!leader.done;
    this.state = leader.begun ? "playing" : "preparing";
    const source = leader.media.ended || leader.done ? leader.run.end : leader.run.start + (leader.media.currentTime - leader.run.source) / leader.run.speed;
    this.position = Math.max(this.position, Math.min(leader.run.end, source));
    return this.position;
  }
  private fail(message: string) { this.pause(); this.state = "error"; this.error = message; }
}
