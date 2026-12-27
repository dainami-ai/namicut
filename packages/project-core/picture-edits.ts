// Edits described by what the viewer sees ("push in on this moment"). Each resolves to ordinary editable commands
// on the right lane, or refuses with what to do instead. Nothing here changes timing or sound.
import type { BatchableCommand, Clip, Command, Project } from "./index";
import { duration, uid } from "./index";
import { problem } from "./edit-problem";
import { sourceAt, type ClipEffect } from "./effects";
import { layoutBoundaries } from "./layouts";
import { layoutStateAt } from "./layout-kinds";
import { ineffectiveZooms, isFootage, laneRole, pictureStack, timeLabel } from "./picture-view";
import { MIN_ZOOM, ZOOM_LEVEL_RANGE, screenClips } from "./zooms";

const source = (c: Clip, t: number) => Math.round(sourceAt(c, t));
const clipById = (p: Project, id: string) => p.clips.find(c => c.id === id) ?? problem("Clip not found. Read editor_state for current clip IDs");

/** The one picture a viewer would call "the shot" at `time`: a full-frame insert, else the layout's main source. */
function mainPicture(p: Project, time: number): Clip | "side" | undefined {
  const seen = pictureStack(p, time).filter(l => l.visible && isFootage(p, clipById(p, l.clipId)));
  const insert = seen.find(l => l.role === "overlay" && l.fullFrame);
  if (insert) return clipById(p, insert.clipId);
  const kind = layoutStateAt(p, time)?.kind;
  if (kind === "side" && seen.some(l => l.role === "camera") && seen.some(l => l.role === "screen")) return "side";
  const role = kind === "camera" ? "camera" : "screen";
  const layer = seen.find(l => l.role === role) ?? seen.find(l => l.role !== "overlay");
  return layer && clipById(p, layer.clipId);
}

/** Pieces of one lane's picture that fill start–end, split where clips change. */
function pieces(p: Project, start: number, end: number, clipId?: string) {
  if (![start, end].every(Number.isSafeInteger) || start < 0 || end <= start || end > duration(p))
    problem("Choose start and end in timeline microseconds inside the video, which ends at " + duration(p));
  const lane = clipId === undefined ? undefined : clipById(p, clipId).trackId;
  const edges = [...new Set([...layoutBoundaries(p, start, end), ...p.clips.flatMap(c => [c.start, c.start + c.duration])])]
    .filter(t => t >= start && t <= end).sort((a, b) => a - b);
  const out: { clip: Clip; start: number; end: number }[] = [];
  for (let i = 1; i < edges.length; i++) {
    const from = edges[i - 1], to = edges[i], middle = Math.floor((from + to) / 2);
    let clip: Clip | "side" | undefined;
    if (lane === undefined) clip = mainPicture(p, middle);
    else {
      const layer = pictureStack(p, middle).find(l => l.trackId === lane && (l.role !== "overlay" || l.clipId === clipId));
      if (layer && !layer.visible) problem(`${layer.why} at ${timeLabel(from)}, so a zoom there would not be seen. Choose a range where clip ${layer.clipId} is visible`);
      clip = layer && clipById(p, layer.clipId);
    }
    if (clip === "side") problem(`Two pictures show side by side at ${timeLabel(from)}. Pass clipId of the camera or screen clip to zoom`);
    if (!clip || !isFootage(p, clip)) problem(`No footage is visible at ${timeLabel(from)}. Zooms work on camera, screen, video and image clips`);
    const last = out.at(-1);
    if (last && last.clip.trackId !== clip.trackId)
      problem(`The picture changes from ${laneRole(p, last.clip.trackId)} to ${laneRole(p, clip.trackId)} at ${timeLabel(from)}. Zoom each part on its own, or pass clipId`);
    if (last?.clip === clip) last.end = to;
    else out.push({ clip, start: from, end: to });
  }
  return out;
}

/** Adds or refreshes one effect over a source range, so repeating a request never stacks. */
function place(p: Project, clip: Clip, effect: Omit<ClipEffect, "id">): BatchableCommand {
  const clash = clip.effects?.find(e => e.type === effect.type && e.from < effect.to && e.to > effect.from);
  if (!clash) return { type: "effectAdd", clipId: clip.id, effect: { ...effect, id: uid() } };
  if (clash.from !== effect.from || clash.to !== effect.to || p.clips.some(c => c !== clip && c.effects?.some(e => e.id === clash.id)))
    problem(`Clip ${clip.id} already has a ${effect.type} here (effect ${clash.id}). Change it with effectUpdate or remove it with effectRemove first`);
  return { type: "effectUpdate", id: clash.id, value: { params: effect.params, keys: effect.keys } };
}

const RELEASE = 400_000;
/** One continuous push across `parts`, carried over cuts. Eases back only when the same shot goes on after it. */
function pushIn(p: Project, parts: ReturnType<typeof pieces>, level: number, focus: { x: number; y: number }): BatchableCommand[] {
  const first = parts[0].start, last = parts.at(-1)!, goesOn = last.end < last.clip.start + last.clip.duration &&
    pictureStack(p, last.end).some(l => l.clipId === last.clip.id && l.visible);
  const release = goesOn ? Math.min(RELEASE, Math.floor((last.end - first) / 4)) : 0, peak = last.end - release;
  const scale = (t: number) => t <= peak ? 1 + (level - 1) * (t - first) / (peak - first) : 1 + (level - 1) * (last.end - t) / release;
  return parts.map(({ clip, start, end }) => {
    const times = [start, ...(peak > start && peak < end ? [peak] : []), end];
    return place(p, clip, { type: "zoom", from: source(clip, start), to: source(clip, end), params: { scale: level, originX: focus.x, originY: focus.y },
      keys: times.map(t => ({ at: source(clip, t), ease: t === peak ? "smooth" as const : "linear" as const, params: { scale: scale(t) } })) });
  });
}
const checkFocus = (focus: { x: number; y: number }) => {
  if (![focus?.x, focus?.y].every(n => Number.isFinite(n) && n >= 0 && n <= 1)) problem("Focus is {x,y} from 0 to 1 across the picture");
  return focus;
};

export type SlowZoom = { type: "slowZoom"; start: number; end: number; level?: number; focus?: { x: number; y: number }; clipId?: string };
/** Zooms whatever the viewer sees. Speaker and inserts get a gradual push, screen recordings get a zoom block. */
export function slowZoom(p: Project, r: SlowZoom): Command {
  const parts = pieces(p, r.start, r.end, r.clipId), screen = parts[0].clip.trackId === "video" && p.assets.find(a => a.id === parts[0].clip.assetId)?.kind === "video";
  const level = r.level ?? (screen ? 1.5 : 1.15), [low, high] = screen ? ZOOM_LEVEL_RANGE : [1.01, 4];
  if (!Number.isFinite(level) || level < low || level > high) problem(`Zoom level is ${low} to ${high} here`);
  if (!screen) return { type: "batch", commands: pushIn(p, parts, level, checkFocus(r.focus ?? p.layoutStyle?.cameraFocus ?? { x: 0.5, y: 0.4 })) };
  const assetId = parts[0].clip.assetId!, from = source(parts[0].clip, r.start), to = source(parts.at(-1)!.clip, r.end);
  if (parts.some(v => v.clip.assetId !== assetId))
    problem("This range joins different screen recordings. Zoom each one on its own");
  // A zoom is stored in source time. Even partially reused frames would
  // replay the push, including frames outside a selected clip's trimmed part.
  if (parts.some((v, i) => i > 0 && v.clip.in < source(parts[i - 1].clip, parts[i - 1].end)))
    problem("These screen cuts repeat source frames. Choose a range used once");
  if (to - from < MIN_ZOOM) problem(`Screen zooms need at least ${MIN_ZOOM} microseconds of the recording`);
  const repeat = screenClips(p).find(c => c.assetId === assetId && !parts.some(v => v.clip === c) && c.in < to && source(c, c.start + c.duration) > from);
  if (repeat) problem(`This part of the recording also plays at ${timeLabel(repeat.start)}, where the zoom would repeat. Choose a range used once`);
  const focus = r.focus ? { kind: "point" as const, ...checkFocus(r.focus) } : { kind: "cursor" as const };
  const same = p.zooms?.find(z => z.assetId === assetId && z.start === from && z.end === to);
  return same ? { type: "zoomUpdate", id: same.id, value: { level, focus } }
    : { type: "zoomAdd", zoom: { assetId, start: from, end: to, level, focus, animation: "smooth" } };
}

/** Turns zoom blocks that never show into pushes on the camera or insert they were meant for. One undo step. */
export function zoomRepair(p: Project): Command {
  const dead = ineffectiveZooms(p);
  if (!dead.length) problem("Every zoom is on the Screen lane. Nothing to repair");
  const commands: BatchableCommand[] = [];
  for (const z of dead) {
    const before = commands.length;
    for (const clip of p.clips.filter(c => c.trackId !== "video" && c.assetId === z.assetId && isFootage(p, c))) {
      const time = (s: number) => clip.start + Math.round((s - clip.in) / (clip.speed ?? 1));
      const start = Math.max(clip.start, time(z.start)), end = Math.min(clip.start + clip.duration, time(z.end));
      if (end - start < 100_000) continue;
      commands.push(...pushIn(p, [{ clip, start, end }], z.level, z.focus.kind === "point" ? { x: z.focus.x, y: z.focus.y } : { x: 0.5, y: 0.4 }));
    }
    if (commands.length > before) commands.push({ type: "zoomRemove", id: z.id });
  }
  if (!commands.length) problem("No eligible footage remains in these zoom ranges. Check the trim before repairing");
  return { type: "batch", commands };
}

export type LayerBlend = { type: "layerBlend"; clipId: string; edge: "in" | "out" | "both"; duration?: number };
/** Dissolves an overlay clip to or from what is under it. Sound and timing stay as they are. */
export function layerBlend(p: Project, r: LayerBlend): Command {
  const clip = clipById(p, r.clipId), length = r.duration ?? 400_000;
  if (laneRole(p, clip.trackId) !== "overlay")
    problem("The camera and screen are placed by layouts. To move between them use layoutAdd or layoutUpdate with transitionIn \"glide\" or \"cut\". For two shots on one lane use cutTransition");
  if (!["in", "out", "both"].includes(r.edge)) problem("Choose edge in, out or both");
  if (!Number.isSafeInteger(length) || length < 2e6 / p.canvas.fps || length * (r.edge === "both" ? 2 : 1) > clip.duration)
    problem(`Choose a duration in microseconds that fits inside the clip (${clip.duration})`);
  const end = clip.start + clip.duration, commands: BatchableCommand[] = [];
  const under = (t: number) => {
    const stack = pictureStack(p, t), i = stack.findIndex(l => l.clipId === clip.id);
    if (!stack.slice(i + 1).some(l => l.visible || l.why === "Covered by clip " + clip.id))
      problem(`Nothing is under this clip at ${timeLabel(t)}, so there is no picture to blend with. Overlap it with another picture first`);
  };
  if (r.edge !== "out") {
    under(clip.start);
    commands.push({ type: "patch", id: clip.id, value: { transition: { kind: "fade", duration: length } } });
  }
  if (r.edge !== "in") {
    if (!isFootage(p, clip)) problem("Graphics fade out inside their own animation. Use edge \"in\", or edit the graphic's exit");
    under(end - 1);
    const from = source(clip, end - length), to = source(clip, end);
    commands.push(place(p, clip, { type: "fade", from, to, params: { opacity: 0, rampIn: to - from, easing: "linear" } }));
  }
  return { type: "batch", commands };
}
