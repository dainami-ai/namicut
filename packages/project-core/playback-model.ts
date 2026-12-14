import { withCompositionAudio } from "./composition-media";
import { fadeDurations, type ResolvedAudioClip } from "./audio-envelope";
import { duration, type Clip, type Project } from "./index";
import type { AudioRunModel, PlaybackModel, PlaybackSource, VideoRun } from "../../apps/desktop/renderer/engine/contract";

/** What the preview reads for an asset: `nami-media://preview/<id>` (Fast) or `nami-media://asset/<id>`. */
export type SourceUrl = (assetId: string) => { url: string; stillUrl?: string };

let keys = 0;

/**
 * The whole timeline as the new player needs it: one source per file, merged video runs per lane, sound runs and
 * bands. Pure: built on the main thread on load and on every edit, sent to the engine worker.
 * Timeline and source times are integer µs.
 */
export function playbackModel(project: Project, sourceUrl: SourceUrl): PlaybackModel {
  const sources = new Map<string, PlaybackSource>();
  const source = (assetId: string) => {
    let s = sources.get(assetId);
    if (s) return s;
    const a = project.assets.find((a) => a.id === assetId);
    if (!a) return undefined;
    s = { id: assetId, assetId, kind: a.kind, ...sourceUrl(assetId), width: a.width, height: a.height, hasAudio: a.hasAudio };
    sources.set(assetId, s);
    return s;
  };
  const videoAssets = new Set(project.assets.filter((a) => a.kind === "video").map((a) => a.id));
  const hidden = new Set(project.tracks.filter((t) => t.hidden).map((t) => t.id));
  const videoRuns: VideoRun[] = [];
  for (const track of project.tracks) {
    if (hidden.has(track.id)) continue;
    const clips = project.clips
      .filter((c) => c.trackId === track.id && c.assetId && videoAssets.has(c.assetId) && c.sourceStream !== "audio")
      .sort((a, b) => a.start - b.start);
    let last: VideoRun | undefined;
    // Clips on one lane can overlap (a speed change does not ripple): the earlier one shows, as in the layer table
    // and `runAt`. A covered part is cut off its run, so it is never decoded or held for nothing, and the run starts
    // at the frame it shows when it appears.
    let covered = -Infinity;
    for (const original of clips) {
      const end = original.start + original.duration;
      if (end <= covered) continue;
      const cut = Math.max(0, covered - original.start);
      const c = cut ? { ...original, start: covered, duration: end - covered, in: original.in + Math.round(cut * (original.speed ?? 1)) } : original;
      covered = Math.max(covered, end);
      const speed = c.speed ?? 1;
      // Same rule as visualRunKeys: a split of one file that carries on where the last one stopped is one run.
      const continues = !!last && last.sourceId === c.assetId && last.speed === speed && last.end === c.start &&
        Math.abs(last.in + Math.round((last.end - last.start) * speed) - c.in) <= 1;
      if (continues) { last!.end = c.start + c.duration; continue; }
      if (!source(c.assetId!)) continue;
      last = { id: c.id, laneId: track.id, sourceId: c.assetId!, start: c.start, end: c.start + c.duration, in: c.in, speed };
      videoRuns.push(last);
    }
  }
  const audioRuns = playbackAudioRuns(project);
  for (const r of audioRuns) source(r.sourceId);
  // Sound of graphics (motion media) is not a project asset: give it a source of its own.
  const withMotion = withCompositionAudio(project);
  for (const r of audioRuns) if (!sources.has(r.sourceId)) {
    const a = withMotion.assets.find((a) => a.id === r.sourceId);
    if (a) sources.set(a.id, { id: a.id, assetId: a.id, kind: "audio", ...sourceUrl(a.id), hasAudio: true });
  }
  return {
    revision: project.revision,
    key: ++keys,
    fps: project.canvas.fps,
    width: project.canvas.width,
    height: project.canvas.height,
    duration: duration(project),
    sources: [...sources.values()],
    videoRuns,
    audioRuns: audioRuns.filter((r) => sources.has(r.sourceId)),
    bands: playbackBands(project),
  };
}

/**
 * Sound runs in integer µs: the same choice and merging as the old player's `audioRuns` (playback-transport.ts).
 * `fadeIn`, `fadeOut` and `gainEnvelopes` stay in output seconds, as audio-envelope.ts resolves them.
 */
export function playbackAudioRuns(project: Project): AudioRunModel[] {
  const p = withCompositionAudio(project);
  const runs: AudioRunModel[] = [];
  for (const clip of [...p.clips].sort((a, b) => a.start - b.start)) {
    const asset = p.assets.find((a) => a.id === clip.assetId);
    if (clip.sourceStream === "picture" || !asset?.hasAudio || clip.muted || clip.volume <= 0 || p.tracks.find((t) => t.id === clip.trackId)?.muted) continue;
    const envelopes = (clip as ResolvedAudioClip).gainEnvelopes;
    const next: AudioRunModel = {
      id: clip.id, sourceId: asset.id, laneId: clip.trackId, start: clip.start, end: clip.start + clip.duration, in: clip.in,
      speed: clip.speed ?? 1, volume: clip.volume, ...(clip.fadeIn || clip.fadeOut ? fadeDurations(clip) : {}), ...(envelopes ? { gainEnvelopes: envelopes } : {}),
    };
    const prev = runs.findLast((r) => r.laneId === next.laneId && r.sourceId === next.sourceId);
    if (prev && !prev.gainEnvelopes && !next.gainEnvelopes && !prev.fadeIn && !prev.fadeOut && !next.fadeIn && !next.fadeOut &&
        prev.end === next.start && prev.speed === next.speed && prev.volume === next.volume &&
        Math.abs(prev.in + Math.round((prev.end - prev.start) * prev.speed) - next.in) <= 1) prev.end = next.end;
    else runs.push(next);
  }
  return runs;
}

/**
 * Lanes the compositor draws (videos and images), grouped bottom to top so HTML graphics keep their place: a lane
 * with graphics below a media lane starts a new band (a canvas of its own above that graphics lane). Usually one band.
 */
export function playbackBands(project: Project): string[][] {
  const kinds = new Map(project.assets.map((a) => [a.id, a.kind]));
  const bands: string[][] = [[]];
  for (const track of project.tracks) {
    if (track.hidden) continue;
    const clips = project.clips.filter((c: Clip) => c.trackId === track.id);
    const media = clips.some((c) => !c.motionId && c.assetId && c.sourceStream !== "audio" && (kinds.get(c.assetId) === "video" || kinds.get(c.assetId) === "image"));
    const graphics = clips.some((c) => c.motionId);
    if (media) bands.at(-1)!.push(track.id);
    if (graphics && bands.at(-1)!.length) bands.push([]);
  }
  if (!bands.at(-1)!.length && bands.length > 1) bands.pop();
  return bands;
}

/** The run showing on `laneId` at timeline `time`, and the source time it shows. */
export function runAt(runs: VideoRun[], time: number) {
  return runs.find((r) => time >= r.start && time < r.end);
}
export function sourceTime(run: { start: number; in: number; speed: number }, time: number) {
  return run.in + Math.round((time - run.start) * run.speed);
}
