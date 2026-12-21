import { withCompositionAudio } from "./composition-media";
import { fadeDurations, type ResolvedAudioClip } from "./audio-envelope";
import { duration, type Clip, type Project } from "./index";
import { evaluatedClip } from "./layouts";
import { maskFileOf } from "./effects";
import { layerFrame } from "../../apps/desktop/renderer/layer-paint";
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
  const layered = new Map<string, number>();
  for (const track of project.tracks) {
    if (hidden.has(track.id)) continue;
    // Clips on one lane can overlap (a speed change does not ripple): they stack as export draws them (see
    // `laneLayers`); the parts below go on lanes of their own (`<lane>~1`, `~2`…) under the lane. A hidden part is
    // cut off its run, so it is never decoded or held for nothing, and the run starts at the frame it shows.
    const layers = trackLayers(project, track.id);
    if (layers.length > 1) layered.set(track.id, layers.length - 1);
    layers.forEach((layer, depth) => {
    const laneId = subLane(track.id, depth);
    let last: VideoRun | undefined, lastMask: VideoRun | undefined;
    for (const seg of layer) {
      if (!seg.clip.assetId || !videoAssets.has(seg.clip.assetId)) { last = lastMask = undefined; continue; }
      const original = seg.clip, speed = original.speed ?? 1, mask = maskFileOf(original);
      const c = { ...original, start: seg.start, duration: seg.end - seg.start, in: original.in + Math.round((seg.start - original.start) * speed) };
      // Same rule as visualRunKeys: a split of one file that carries on where the last one stopped is one run.
      const continues = !!last && last.sourceId === c.assetId && last.speed === speed && last.end === c.start &&
        Math.abs(last.in + Math.round((last.end - last.start) * speed) - c.in) <= 1 && lastMask?.sourceId === mask;
      if (continues) { last!.end = c.start + c.duration; if (lastMask) lastMask.end = last!.end; continue; }
      if (!source(c.assetId!)) continue;
      last = { id: depth ? `${c.id}~${depth}` : c.id, laneId, sourceId: c.assetId!, start: c.start, end: c.start + c.duration, in: c.in, speed };
      videoRuns.push(last);
      // A mask file covers the whole source on the same clock: it plays on the lane's mask lane at the same source time.
      lastMask = mask && videoAssets.has(mask) && source(mask) ? { ...last, id: last.id + "#mask", laneId: laneId + "#mask", sourceId: mask } : undefined;
      if (lastMask) videoRuns.push(lastMask);
    }
    });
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
    // The lanes below a lane draw just under it, in the same band.
    bands: playbackBands(project).map((band) => band.flatMap((id) => [
      ...Array.from({ length: layered.get(id) ?? 0 }, (_, k) => subLane(id, (layered.get(id) ?? 0) - k)), id])),
  };
}

/** The lane drawing layer `depth` of track `trackId` (0 = the track's own lane, the top). */
export function subLane(trackId: string, depth: number) {
  return depth ? `${trackId}~${depth}` : trackId;
}
/** The track and depth of a lane id made by `subLane`. */
export function laneDepth(laneId: string) {
  const i = laneId.lastIndexOf("~"), depth = i < 0 ? 0 : Number(laneId.slice(i + 1));
  return Number.isInteger(depth) && depth > 0 ? { trackId: laneId.slice(0, i), depth } : { trackId: laneId, depth: 0 };
}

/** Clips the compositor draws: videos (not their sound-only halves) and images. */
export function canvasClip(project: Project, clip: Clip) {
  if (clip.adjust) return true;
  if (clip.motionId || !clip.assetId || clip.sourceStream === "audio") return false;
  const kind = project.assets.find((a) => a.id === clip.assetId)?.kind;
  return kind === "video" || kind === "image";
}

/** The layers of one track the compositor draws, top first (`laneLayers` of its videos and images). The player's runs
 * and its layer table both read this, so they always agree. */
export function trackLayers(project: Project, trackId: string) {
  const order = new Map(project.clips.map((c, i) => [c.id, i]));
  return laneLayers(project.clips.filter((c) => c.trackId === trackId && canvasClip(project, c)), (c) => order.get(c.id) ?? 0,
    (c, from, to) => coversPicture(project, c, from, to));
}

/**
 * Whether `clip` hides everything under it on every frame of [from, to): opaque video over the whole picture (no
 * smaller box, letterbox, round corners, wipe, fade or device frame). Checked on up to 120 frames of the stretch.
 * Images may be transparent, so they never count.
 */
export function coversPicture(project: Project, clip: Clip, from: number, to: number) {
  const asset = project.assets.find((a) => a.id === clip.assetId);
  if (asset?.kind !== "video") return false;
  const { width: W, height: H, fps } = project.canvas;
  const first = Math.ceil((from * fps) / 1e6 - 1e-6), last = Math.max(first, Math.ceil((to * fps) / 1e6 - 1e-6) - 1);
  const step = Math.max(1, Math.ceil((last - first + 1) / 120));
  const covers = (t: number) => {
    const c = evaluatedClip(project, clip, t);
    const g = layerFrame({ clip: c, time: t, hidden: c.layoutVisible === false, warm: false }, asset, project.canvas);
    if (g.opacity < 0.999 || g.circle || g.radius > 0 || g.clip || g.chrome || c.masks?.length) return false;
    // The picture shown: the cropped part of the fitted (and punched-in) source, inside the content box.
    const crop = g.base.crop,
      x0 = Math.max(g.content.x, g.image.x + crop.x * g.image.width), y0 = Math.max(g.content.y, g.image.y + crop.y * g.image.height),
      x1 = Math.min(g.content.x + g.content.width, g.image.x + (crop.x + crop.width) * g.image.width),
      y1 = Math.min(g.content.y + g.content.height, g.image.y + (crop.y + crop.height) * g.image.height);
    return x0 <= 0.5 && y0 <= 0.5 && x1 >= W - 0.5 && y1 >= H - 0.5;
  };
  for (let n = first; n <= last; n += step) if (!covers(Math.min(to - 1, Math.max(from, Math.round((n * 1e6) / fps))))) return false;
  return covers(Math.max(from, Math.min(to - 1, Math.round((last * 1e6) / fps))));
}

/**
 * Sound runs in integer µs: adjacent edits with the same source mapping merge into one run (one decoder).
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
 * Lanes the compositor draws (videos and images), grouped bottom to top so HTML graphics keep their place. Band 0's
 * canvas sits under everything; every other band sits just above the graphics lane under its first lane. A graphics
 * lane starts a new band when the band below it has media, or when it is under every media lane (band 0 stays empty
 * then, so the speaker is drawn over a background graphic). Usually one band.
 */
export function playbackBands(project: Project): string[][] {
  const kinds = new Map(project.assets.map((a) => [a.id, a.kind]));
  const bands: string[][] = [[]];
  for (const track of project.tracks) {
    if (track.hidden) continue;
    const clips = project.clips.filter((c: Clip) => c.trackId === track.id);
    const media = clips.some((c) => c.adjust || !c.motionId && c.assetId && c.sourceStream !== "audio" && (kinds.get(c.assetId) === "video" || kinds.get(c.assetId) === "image"));
    const graphics = clips.some((c) => c.motionId);
    if (media) bands.at(-1)!.push(track.id);
    if (graphics && (bands.at(-1)!.length || bands.length === 1)) bands.push([]);
  }
  if (!bands.at(-1)!.length && bands.length > 1) bands.pop();
  return bands;
}

/** The band and the place in it of lane `lane`, counted in `bands.flat()` (as the engine numbers its layers). */
export function bandOfLane(bands: string[][], lane: number): { band: number; index: number } | undefined {
  if (lane < 0) return undefined;
  for (let band = 0, first = 0; band < bands.length; first += bands[band].length, band++)
    if (lane < first + bands[band].length) return { band, index: lane - first };
  return undefined;
}

/**
 * Which clip shows when on one lane, as export draws it: clips are overlaid in project order, so where clips
 * overlap (a slowed clip runs into the next one) the one later in the project's clip list is on top. Returns
 * non-overlapping pieces in time order; a clip that comes back after a covering clip ends gets a second piece.
 */
export function laneSegments<C extends { start: number; duration: number }>(clips: C[], order: (c: C) => number) {
  return laneLayers(clips, order, () => true)[0] ?? [];
}

/**
 * Every layer of one lane, top first, as export stacks it: layer 0 is `laneSegments`; layer k holds the clip k-th
 * from the top, only where no clip above it `covers` the picture (export then shows it around them).
 */
export function laneLayers<C extends { start: number; duration: number }>(clips: C[], order: (c: C) => number, covers: (c: C, from: number, to: number) => boolean) {
  const times = [...new Set(clips.flatMap((c) => [c.start, c.start + c.duration]))].sort((a, b) => a - b);
  const byStart = [...clips].sort((a, b) => a.start - b.start);
  const layers: { clip: C; start: number; end: number }[][] = [];
  let active: C[] = [], next = 0;
  for (let i = 0; i + 1 < times.length; i++) {
    const from = times[i], to = times[i + 1];
    active = active.filter((c) => c.start + c.duration > from);
    while (next < byStart.length && byStart[next].start <= from) { if (byStart[next].start + byStart[next].duration > from) active.push(byStart[next]); next++; }
    const stack = [...active].sort((a, b) => order(b) - order(a));
    for (let k = 0; k < stack.length; k++) {
      const out = (layers[k] ??= []), prev = out[out.length - 1];
      if (prev && prev.clip === stack[k] && prev.end === from) prev.end = to;
      else out.push({ clip: stack[k], start: from, end: to });
      if (k + 1 < stack.length && covers(stack[k], from, to)) break;
    }
  }
  return layers;
}

/** The run showing on `laneId` at timeline `time`, and the source time it shows. */
export function runAt(runs: VideoRun[], time: number) {
  return runs.find((r) => time >= r.start && time < r.end);
}
export function sourceTime(run: { start: number; in: number; speed: number }, time: number) {
  return run.in + Math.round((time - run.start) * run.speed);
}

/** DOM graphics split WebGL into separate canvases, even between two graphics on the same lane.
 * Only those adjustment spans need the export compositor in the editor. */
export function compositeSpans(p: Project) {
  if (!p.clips.some(c => c.adjust)) return [];
  const visible = new Set(p.tracks.filter(t => !t.hidden).map(t => t.id));
  const bands = playbackBands(p);
  const ranges = p.clips.filter(c => c.adjust && visible.has(c.trackId) &&
    (bands.slice(1).some(b => b.includes(c.trackId)) ||
     p.clips.some(g => g.motionId && g.trackId === c.trackId && p.clips.indexOf(g) < p.clips.indexOf(c) &&
       g.start < c.start + c.duration && g.start + g.duration > c.start)))
    .map(c => ({ start: c.start, end: c.start + c.duration })).sort((a, b) => a.start - b.start);
  const merged: typeof ranges = [];
  for (const span of ranges) {
    const prev = merged.at(-1);
    if (prev && prev.end >= span.start) prev.end = Math.max(prev.end, span.end);
    else merged.push(span);
  }
  const spans: typeof ranges = [];
  for (const r of merged) for (let start = r.start; start < r.end; start += 6_000_000)
    spans.push({ start, end: Math.min(start + 6_000_000, r.end) });
  return spans;
}
