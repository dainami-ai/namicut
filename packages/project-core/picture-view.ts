// What a viewer sees and which lane it comes from. Agents read this before choosing a clip to edit.
import type { Clip, Project } from "./index";
import { activeClips, duration, lanesFrontToBack } from "./index";
import { problem } from "./edit-problem";
import { evaluateEffects, sourceAt } from "./effects";
import { evaluatedClip, layoutBoundaries } from "./layouts";
import { layoutStateAt } from "./layout-kinds";
import { zoomPieces, zoomStateAt } from "./zooms";
import { transitionProgress } from "./visuals";

export type LaneRole = "screen" | "camera" | "overlay" | "sound";
export const laneRole = (p: Project, trackId: string): LaneRole => trackId === "video" ? "screen" : trackId === "camera" ? "camera"
  : p.tracks.find(t => t.id === trackId)?.kind === "audio" ? "sound" : "overlay";
const kindOf = (p: Project, c: Clip) => c.adjust ? "adjust" as const : c.motionId ? "graphic" as const
  : p.assets.find(a => a.id === c.assetId)?.kind;
export const isFootage = (p: Project, c: Clip) => c.sourceStream !== "audio" && ["video", "image"].includes(kindOf(p, c) ?? "");
const at = (us: number) => Math.round(us / 1e4) / 100 + "s";
const near = (n: number) => Math.round(n * 1e4) / 1e4;

export type Layer = {
  clipId: string; trackId: string; role: LaneRole; kind: string; visible: boolean; why?: string;
  rect: { x: number; y: number; width: number; height: number }; sourceTime: number; zoom?: number; fullFrame: boolean;
};
/** Every picture at `time`, front first. `why` says what hides a layer that cannot be seen. */
export function pictureStack(p: Project, time: number): Layer[] {
  const layers: Layer[] = [];
  let cover = "";
  for (const c of activeClips(p, time).reverse()) {
    const kind = kindOf(p, c), role = laneRole(p, c.trackId);
    if (role === "sound" || c.sourceStream === "audio" || !kind || kind === "audio") continue;
    const shown = evaluatedClip(p, c, time), effects = evaluateEffects(c, time);
    const opacity = (shown.layoutOpacity ?? 1) * effects.opacity * (c.transition?.kind === "fade" ? transitionProgress(c, time) : 1);
    const r = shown.rect, fullFrame = r.x <= 0.01 && r.y <= 0.01 && r.x + r.width >= 0.99 && r.y + r.height >= 0.99;
    const why = p.tracks.find(t => t.id === c.trackId)?.hidden ? "Its lane is hidden"
      : shown.layoutVisible === false ? "The layout here does not show the " + role
      : opacity <= 0.002 ? "It is faded out"
      : cover ? "Covered by clip " + cover : undefined;
    const zoom = role === "screen" && p.zooms?.length ? zoomStateAt(p, time).level : effects.zoom.scale;
    layers.push({ clipId: c.id, trackId: c.trackId, role, kind, visible: !why, ...(why && { why }),
      rect: { x: near(r.x), y: near(r.y), width: near(r.width), height: near(r.height) },
      sourceTime: Math.round(sourceAt(c, time)), ...(zoom !== 1 && { zoom: near(zoom) }), fullFrame });
    // Only plain full-frame footage certainly hides what is below. Graphics, images and cut-outs may be see-through.
    const asset = p.assets.find(a => a.id === c.assetId);
    if (!why && fullFrame && kind === "video" && opacity > 0.998 && !asset?.cutoutFor && !c.masks?.length && !effects.custom &&
        !["circle", "rounded"].includes(c.appearance?.shape ?? "") && (c.transition ? transitionProgress(c, time) >= 1 : true)) cover = c.id;
  }
  return layers;
}
/** Zoom blocks saved on footage that is not on the Screen lane. They are never drawn. */
export function ineffectiveZooms(p: Project) {
  const screens = new Set(zoomPieces(p).map(piece => piece.zoom.id));
  return (p.zooms ?? []).filter(z => !screens.has(z.id) && p.clips.some(c => c.assetId === z.assetId && isFootage(p, c)));
}

export type ViewQuery = { at?: number; start?: number; end?: number };
/** A bounded description of one moment or a range. Holds IDs and settings only, never sources, paths or notes. */
export function describeView(p: Project, query: ViewQuery) {
  const total = duration(p);
  const lanes = lanesFrontToBack(p).map(t => ({ id: t.id, name: t.name, role: laneRole(p, t.id), ...(t.hidden && { hidden: true }), ...(t.muted && { muted: true }) }));
  const layoutAt = (time: number) => {
    const s = layoutStateAt(p, time), l = p.layouts?.find(v => time >= v.start && time < v.start + v.duration);
    return { id: l?.id ?? null, kind: s?.kind ?? (l?.screen || l?.camera ? "custom" : null), ...(l?.transitionIn && { transitionIn: l.transitionIn }) };
  };
  if (query?.at !== undefined) {
    if (query.start !== undefined || query.end !== undefined) problem("Send view {at} for one moment or view {start,end} for a range");
    if (!Number.isSafeInteger(query.at) || query.at < 0 || query.at >= total) problem("Choose a time in microseconds inside the video, before " + total);
    return { at: query.at, lanes, layout: layoutAt(query.at), layersFrontFirst: pictureStack(p, query.at) };
  }
  const start = query?.start ?? -1, end = Math.min(query?.end ?? -1, total);
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || end <= start) problem("Choose start and end in microseconds inside the video, which ends at " + total);
  const clips = p.clips.filter(c => c.start < end && c.start + c.duration > start);
  const cuts = layoutBoundaries(p, start, end).sort((a, b) => a - b);
  if (clips.length > 150 || cuts.length > 150) problem("Choose a shorter range. This one holds " + clips.length + " clips");
  const timeline = (c: Clip, s: number) => Math.min(c.start + c.duration, Math.max(c.start, c.start + Math.round((s - c.in) / (c.speed ?? 1))));
  const dead = ineffectiveZooms(p);
  // Include both sides of a dissolve. The middle alone can be fully opaque.
  const fades = clips.flatMap(c => {
    const times = c.transition ? [c.start + c.transition.duration] : [];
    for (const e of c.effects ?? []) {
      if (e.type !== "fade") continue;
      times.push(timeline(c,e.from), timeline(c,e.to));
      if (typeof e.params.rampIn === "number") times.push(timeline(c,e.from + e.params.rampIn));
      if (typeof e.params.rampOut === "number") times.push(timeline(c,e.to - e.params.rampOut));
      for (const key of e.keys ?? []) times.push(timeline(c,key.at));
    }
    return times;
  });
  const edges = [...new Set([...cuts, ...fades, ...clips.flatMap(c => [c.start, c.start + c.duration])])].filter(t => t >= start && t <= end).sort((a, b) => a - b);
  const hidden = new Map<string, { start: number; end: number; why: string }[]>(), shown = new Set<string>();
  for (let i = 1; i < edges.length; i++)
    for (const l of pictureStack(p, Math.floor((edges[i - 1] + edges[i]) / 2))) {
      if (l.visible) { shown.add(l.clipId); continue; }
      const spans = hidden.get(l.clipId) ?? [], last = spans.at(-1);
      if (last?.end === edges[i - 1] && last.why === l.why) last.end = edges[i];
      else spans.push({ start: edges[i - 1], end: edges[i], why: l.why! });
      hidden.set(l.clipId, spans);
    }
  return {
    start, end, lanes,
    layouts: cuts.slice(0, -1).map((from, i) => ({ start: from, end: cuts[i + 1], ...layoutAt(Math.floor((from + cuts[i + 1]) / 2)) })),
    clips: clips.map(c => {
      const spans = hidden.get(c.id);
      return { id: c.id, trackId: c.trackId, role: laneRole(p, c.trackId), kind: laneRole(p, c.trackId) === "sound" ? "audio" : kindOf(p, c), start: c.start, end: c.start + c.duration,
        in: c.in, ...(c.speed && c.speed !== 1 && { speed: c.speed }), ...(c.assetId && { assetId: c.assetId }), ...(c.motionId && { motionId: c.motionId }),
        ...(c.linkId && { linkId: c.linkId }), ...(c.muted && { muted: true }), ...(c.transition && { transition: { kind: c.transition.kind, duration: c.transition.duration } }),
        ...((spans || shown.has(c.id)) && { visible: !spans ? "all" : shown.has(c.id) ? "part" : "none", ...(spans && { hidden: spans.slice(0, 10) }) }),
        ...(c.effects?.length && { effects: c.effects.slice(0, 20).map(e => ({ id: e.id, type: e.type, start: timeline(c, e.from), end: timeline(c, e.to) })) }) };
    }),
    screenZooms: zoomPieces(p).filter(z => z.start < end && z.end > start).map(z => ({ id: z.zoom.id, clipId: z.clip.id, start: z.start, end: z.end, level: z.zoom.level })),
    ...(dead.length && { ineffectiveZooms: dead.map(z => z.id), fix: "These zoom blocks are not on the Screen lane, so they never show. Send editor_edit {type:\"zoomRepair\"}." }),
  };
}
export { at as timeLabel };
