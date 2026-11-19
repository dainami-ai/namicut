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
    if (!asset?.hasAudio || clip.muted || clip.volume <= 0 || project.tracks.find(t => t.id === clip.trackId)?.muted) continue;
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
  setGain?(value:number):void;
  readonly readyState: number; readonly seeking: boolean; readonly ended: boolean;
  readonly error: { message: string } | null;
  play(): Promise<void>; pause(): void;
}
type Entry = { media: AudioMedia; run: AudioRun; positioned: boolean; started: boolean; origin: number; begun: boolean };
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
  private generation = 0;
  private entries = new Map<string, Entry>();
  constructor(private runs: AudioRun[], private create: (assetId: string) => AudioMedia, private release: (media: AudioMedia) => void) {}

  start(time: number, rate: number, now: number) {
    this.pause();
    this.position = time; this.rate = rate; this.lastNow = now;
    this.running = true; this.state = time > 0 ? "seeking" : "preparing"; this.error = "";
    for (const entry of this.entries.values()) entry.positioned = false;
  }
  pause() {
    this.generation++;
    this.running = false; this.leader = ""; this.state = "paused";
    for (const entry of this.entries.values()) { entry.media.pause(); entry.started = false; entry.begun = false; }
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
    const active = this.runs.filter(r => r.start <= this.position + 0.000001 && r.end > this.position + 0.000001);
    const upcoming = this.runs.filter(r => r.start > this.position && r.start < this.position + 2).slice(0, 2);
    const retained = new Set([...active, ...upcoming].map(r => r.id));
    for (const [id, entry] of this.entries) {
      if (!retained.has(id)) { entry.media.pause(); this.release(entry.media); this.entries.delete(id); }
    }
    const entries = active.map(r => this.entry(r));
    const warm = upcoming.map(run => this.entry(run));
    // Seek upcoming sources while they are silent, so a cut does not wait for a fresh seek.
    for (const entry of [...entries, ...warm]) {
      const { media, run } = entry;
      if (media.error) { this.fail(media.error.message || "Audio could not load."); return this.position; }
      if (media.readyState < 1) continue;
      const gain=Math.max(0,run.volume*envelopeGain(this.position-run.start,run.end-run.start,run.fadeIn,run.fadeOut)*resolvedGain(this.position-run.start,run.gainEnvelopes));
      if(media.setGain)media.setGain(gain);else media.volume=Math.min(1,gain);
      if (!entry.positioned) {
        media.playbackRate = run.speed * this.rate;
        const target = run.source + Math.max(0, this.position - run.start) * run.speed;
        if (Math.abs(media.currentTime - target) > 0.001) media.currentTime = target;
        entry.origin = target; entry.begun = false; entry.positioned = true;
      }
    }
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
    leader.begun ||= leader.media.currentTime > leader.origin + 0.001 || leader.media.ended;
    this.state = leader.begun ? "playing" : "preparing";
    const source = leader.media.ended ? leader.run.end : leader.run.start + (leader.media.currentTime - leader.run.source) / leader.run.speed;
    this.position = Math.max(this.position, Math.min(leader.run.end, source));
    return this.position;
  }
  private fail(message: string) { this.pause(); this.state = "error"; this.error = message; }
}
