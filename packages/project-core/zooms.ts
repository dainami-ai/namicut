// Zooms: blocks pinned to a screen recording's own time, so cuts, trims, speed changes and
// reordering keep each zoom on the same recorded moment. One pure evaluator (zoomStateAt) gives
// the view at any timeline time for the preview and the export alike.
import type { Project, Rect, Clip } from "./index";
import { type CursorTrack, cleanPath, rawPosition, sampleBefore, cursorAt, cursorStyleOf } from "./cursor-data";
import { EditProblem } from "./edit-problem";
import { SPRINGS, SPRING_MEMORY, springTo, type FollowStyle } from "./spring";

export type ZoomFocus = { kind: "cursor" } | { kind: "point"; x: number; y: number };
export type Zoom = {
  id: string;
  /** The screen recording this zoom belongs to. */
  assetId: string;
  /** Microseconds of that recording's own (source) time. */
  start: number;
  end: number;
  level: number;
  focus: ZoomFocus;
  animation: "smooth" | "instant";
  origin: "auto" | "manual";
  /** Badge text only. */
  why?: { clicks: number; typing: boolean; adaptedFrom?: number; typingFrom?: number };
};
export type ZoomStyle = {
  follow: FollowStyle;
  shrinkCamera: boolean;
  hideCameraUnderCursor: boolean;
  autoNewRecordings: boolean;
  defaultLevel: number;
};
export const DEFAULT_ZOOM_STYLE: ZoomStyle = {
  follow: "balanced", shrinkCamera: true, hideCameraUnderCursor: true, autoNewRecordings: false, defaultLevel: 2,
};
export const zoomStyleOf = (p: Pick<Project, "zoomStyle">): ZoomStyle => ({ ...DEFAULT_ZOOM_STYLE, ...p.zoomStyle });
export const ZOOM_LEVEL_RANGE = [1.1, 4] as const;
export const MIN_ZOOM = 1_200_000;
/** Share of the zoomed view a click group may fill before the view pans. */
export const FOLLOW_SHARE: Record<FollowStyle, number> = { steady: 0.6, balanced: 0.5, snappy: 0.35 };

// ---- Cursor tracks (loaded per process: renderer over IPC, export from the files) ----
const tracks = new Map<string, CursorTrack>();
let tracksVersion = 0;
export function setCursorTrack(assetId: string, track: CursorTrack | undefined) {
  if (track) tracks.set(assetId, track);
  else tracks.delete(assetId);
  tracksVersion++;
}
export const cursorTrack = (assetId?: string) => (assetId ? tracks.get(assetId) : undefined);

// ---- Auto zoom rules (seconds of the recording) ----
export type AutoCandidate = Omit<Zoom, "id">;
/**
 * Zooms made from a recording's clicks and typing: each click → [t − 0.3 s, t + 2.5 s]; typing
 * that starts inside a zoom (or within 2.5 s of the previous key) holds it until 1 s after the
 * last key; zooms closer than 2.5 s merge; shorter than 1.2 s are dropped. The level is the
 * default (2×), lowered so every click of the zoom fits with a 10% margin (floor 1.4×, cap 2.5×).
 */
export function autoZoomCandidates(track: CursorTrack, defaultLevel = 2): AutoCandidate[] {
  const end = Math.min(track.duration, track.end), px = track.px;
  const path = cleanPath(track, false);
  const clicks: CursorTrack["clicks"] = [];
  for (const c of track.clicks) {
    if (c.t >= end - (track.automated ? 0.4 : 1) || c.t < 0) continue; // the stop click
    const prev = clicks[clicks.length - 1];
    if (prev && c.t - prev.t < 0.4 && Math.hypot((c.x - prev.x) * px.w, (c.y - prev.y) * px.h) < 8) continue; // double-click
    // Shake: the cursor jumped more than 500 px in the 50 ms before the click.
    const from = Math.max(0, sampleBefore(path.t, c.t - 0.05));
    let shaken = false;
    for (let i = from + 1; i < path.t.length && path.t[i] <= c.t; i++)
      if (Math.abs((path.x[i] - path.x[i - 1]) * px.w) + Math.abs((path.y[i] - path.y[i - 1]) * px.h) > 500) shaken = true;
    if (shaken && !track.automated) continue;
    clicks.push(c);
  }
  const limit = track.automated ? end : end - 0.8;
  type R = { start: number; end: number; clicks: typeof clicks; typing: boolean; typingFrom?: number };
  const ranges: R[] = clicks.map((c) => ({ start: Math.max(0, Math.min(c.t - 0.3, track.automated ? end - 1.2 : end)), end: Math.min(limit, c.t + 2.5), clicks: [c], typing: false }))
    .filter((r) => r.end > r.start);
  for (const r of ranges) {
    let last: number | null = null;
    for (const k of track.keys) if (k >= r.start && (k <= r.end || (last !== null && k - last < 2.5))) last = k;
    if (last !== null && last + 1 > r.end) {
      r.typingFrom = r.end;
      r.end = Math.min(limit, last + 1);
      r.typing = true;
    }
  }
  const merged: R[] = [];
  for (const r of ranges.sort((a, b) => a.start - b.start)) {
    const l = merged[merged.length - 1];
    if (l && r.start - l.end < 2.5) {
      if (r.end >= l.end) l.typingFrom = r.typing ? r.typingFrom : undefined;
      l.end = Math.max(l.end, r.end);
      l.clicks.push(...r.clicks);
      l.typing ||= r.typing;
    } else merged.push({ ...r, clicks: [...r.clicks] });
  }
  const top = Math.min(defaultLevel, 2.5), floor = Math.min(1.4, top);
  return merged.filter((r) => r.end - r.start >= 1.2 - 1e-9).map((r) => {
    const xs = r.clicks.map((c) => c.x * px.w), ys = r.clicks.map((c) => c.y * px.h);
    const bw = Math.max(...xs) - Math.min(...xs), bh = Math.max(...ys) - Math.min(...ys);
    const fit = Math.min(bw > 0 ? (0.8 * px.w) / bw : Infinity, bh > 0 ? (0.8 * px.h) / bh : Infinity);
    const level = Math.round(Math.max(floor, Math.min(top, fit)) * 100) / 100;
    return {
      assetId: track.assetId,
      start: Math.round(r.start * 1e6),
      end: Math.round(r.end * 1e6),
      level,
      focus: { kind: "cursor" as const },
      animation: "smooth" as const,
      origin: "auto" as const,
      why: {
        clicks: r.clicks.length, typing: r.typing,
        ...(r.typingFrom !== undefined && r.typingFrom < r.end ? { typingFrom: Math.round(r.typingFrom * 1e6) } : {}),
        ...(level < top - 1e-9 ? { adaptedFrom: top } : {}),
      },
    };
  });
}

/** Badge text: why an Auto zoom exists. */
export function zoomBadge(z: Zoom) {
  if (z.origin === "manual") return "Manual";
  const w = z.why;
  if (!w) return "Auto";
  const clicks = w.clicks === 1 ? "click" : `${w.clicks} clicks`;
  return `Auto · ${w.typing ? (w.clicks === 1 ? "click + typing" : `${clicks} + typing`) : clicks}`;
}
export const levelLabel = (level: number) => `${Math.round(level * 10) / 10}×`;

// ---- Timeline mapping ----
const sourceSpeed = (c: Clip) => c.speed ?? 1;
/** Screen clips (track "video") showing a video asset, in timeline order. */
export function screenClips(p: Project) {
  return p.clips
    .filter((c) => c.trackId === "video" && c.assetId && p.assets.some((a) => a.id === c.assetId && a.kind === "video"))
    .sort((a, b) => a.start - b.start);
}
export const clipSourceEnd = (c: Clip) => c.in + Math.round(c.duration * sourceSpeed(c));
export const toTimeline = (c: Clip, s: number) => c.start + Math.round((s - c.in) / sourceSpeed(c));
export const toSource = (c: Clip, t: number) => c.in + Math.round((t - c.start) * sourceSpeed(c));
export type ZoomPiece = { zoom: Zoom; clip: Clip; start: number; end: number; first: boolean; last: boolean };
/** Where each zoom shows on the timeline: one piece per screen clip that shows part of it. */
export function zoomPieces(p: Project): ZoomPiece[] {
  const out: ZoomPiece[] = [];
  for (const c of screenClips(p)) {
    const a = c.in, b = clipSourceEnd(c);
    for (const z of p.zooms || []) {
      if (z.assetId !== c.assetId || z.end <= a || z.start >= b) continue;
      const s0 = Math.max(a, z.start), s1 = Math.min(b, z.end);
      const start = Math.max(c.start, toTimeline(c, s0)), end = Math.min(c.start + c.duration, toTimeline(c, s1));
      if (end > start) out.push({ zoom: z, clip: c, start, end, first: s0 === z.start, last: s1 === z.end });
    }
  }
  return out.sort((x, y) => x.start - y.start);
}
/** The screen clip at a timeline time. */
export const screenClipAt = (p: Project, t: number) => screenClips(p).find((c) => t >= c.start && t < c.start + c.duration);

// ---- Follow (calm): click groups ----
type Target = { t: number; x: number; y: number };
const followMemo = new WeakMap<Zoom, { key: string; targets: Target[] }>();
/** Where the view points inside one zoom, in recording seconds: one target per click group. */
export function followTargets(z: Zoom, track: CursorTrack | undefined, follow: FollowStyle): Target[] {
  const start = z.start / 1e6, end = z.end / 1e6;
  if (z.focus.kind === "point") return [{ t: start, x: z.focus.x, y: z.focus.y }];
  if (!track || !track.moves.t.length) return [{ t: start, x: 0.5, y: 0.5 }];
  const key = `${follow}:${z.level}:${z.start}:${z.end}:${tracksVersion}`;
  const memo = followMemo.get(z);
  if (memo?.key === key) return memo.targets;
  const path = cleanPath(track, true), px = track.px, f = FOLLOW_SHARE[follow];
  const vw = (f / z.level) * px.w, vh = (f / z.level) * px.h;
  const click = track.clicks.find((c) => c.t >= start && c.t < end);
  const seed = click ? { x: click.x, y: click.y } : rawPosition(path, start);
  // Groups are known in full (the recording is finished): each one's target is the centre of
  // everything it ends up holding, set from the moment it starts. One pan per group.
  type Group = { t: number; x0: number; x1: number; y0: number; y1: number };
  let g: Group = { t: start, x0: seed.x * px.w, x1: seed.x * px.w, y0: seed.y * px.h, y1: seed.y * px.h };
  const groups: Group[] = [g];
  let lx = NaN, ly = NaN;
  for (let i = Math.max(0, sampleBefore(path.t, click ? click.t : start) + 1); i < path.t.length && path.t[i] < end; i++) {
    const x = path.x[i] * px.w, y = path.y[i] * px.h;
    if (Math.hypot(x - lx, y - ly) < 10) continue;
    lx = x;
    ly = y;
    const n = { t: g.t, x0: Math.min(g.x0, x), x1: Math.max(g.x1, x), y0: Math.min(g.y0, y), y1: Math.max(g.y1, y) };
    if (n.x1 - n.x0 <= vw && n.y1 - n.y0 <= vh) Object.assign(g, n);
    else groups.push((g = { t: path.t[i], x0: x, x1: x, y0: y, y1: y }));
  }
  const targets: Target[] = groups.map((v) => ({ t: v.t, x: (v.x0 + v.x1) / 2 / px.w, y: (v.y0 + v.y1) / 2 / px.h }));
  followMemo.set(z, { key, targets });
  return targets;
}

// ---- Evaluation ----
type Event = { t: number; v: number[]; snap: boolean };
type Plan = { events: Event[]; times: number[]; snaps: number[] };
const IDENTITY = [1, 0.5, 0.5, 0];
const plans = new WeakMap<Project, { version: number; plan: Plan }>();
/** Target changes over the timeline (seconds): [level, x, y, zoomed]. */
function plan(p: Project): Plan {
  const memo = plans.get(p);
  if (memo && memo.version === tracksVersion) return memo.plan;
  const style = zoomStyleOf(p), events: Event[] = [];
  const clips = screenClips(p);
  let previous: Clip | undefined, last = IDENTITY;
  const push = (t: number, v: number[], snap: boolean) => { events.push({ t: t / 1e6, v, snap }); last = v; };
  for (const c of clips) {
    const continuous = previous && previous.assetId === c.assetId && previous.start + previous.duration === c.start &&
      Math.abs(clipSourceEnd(previous) - c.in) <= 2000 && sourceSpeed(previous) === sourceSpeed(c);
    if (previous && !continuous && previous.start + previous.duration < c.start)
      push(previous.start + previous.duration, IDENTITY, true);
    // A replacement inside a continuous browser page changes the asset, but the
    // camera may still be settling. Only bridge the original matching source edges.
    const join = previous && previous.start + previous.duration === c.start && (
      (c.demoJoin && c.in === 0 && c.demoJoin.assetId === previous.assetId && c.demoJoin.start === clipSourceEnd(previous)) ||
      (previous.demoJoin && previous.demoJoin.assetId === c.assetId && previous.demoJoin.end === c.in &&
        clipSourceEnd(previous) === p.assets.find(a => a.id === previous!.assetId)?.duration)
    );
    const zooms = (p.zooms || []).filter((z) => z.assetId === c.assetId && z.end > c.in && z.start < clipSourceEnd(c))
      .sort((a, b) => a.start - b.start);
    const at = zooms.find((z) => z.start <= c.in);
    if (!continuous) {
      const t = at ? followTargets(at, cursorTrack(at.assetId), style.follow).filter((g) => g.t * 1e6 <= c.in).at(-1) : undefined;
      push(c.start, at && t ? [at.level, t.x, t.y, 1] : at ? [at.level, 0.5, 0.5, 1] :
        join ? [1, last[1], last[2], 0] : IDENTITY, c.start > 0 && !join);
    }
    for (const z of zooms) {
      const targets = followTargets(z, cursorTrack(z.assetId), style.follow);
      const s0 = Math.max(z.start, c.in), s1 = Math.min(z.end, clipSourceEnd(c));
      const first = targets.filter((g) => g.t * 1e6 <= s0).at(-1) ?? targets[0];
      if (z.start >= c.in) push(toTimeline(c, s0), [z.level, first.x, first.y, 1], z.animation === "instant");
      for (const g of targets) {
        const s = Math.round(g.t * 1e6);
        if (s > s0 && s < s1) push(toTimeline(c, s), [z.level, g.x, g.y, 1], false);
      }
      if (z.end <= clipSourceEnd(c)) push(toTimeline(c, s1), [1, last[1], last[2], 0], z.animation === "instant");
    }
    previous = c;
  }
  if (previous) push(previous.start + previous.duration, IDENTITY, true);
  events.sort((a, b) => a.t - b.t);
  const result = { events, times: events.map((e) => e.t), snaps: events.filter((e) => e.snap).map((e) => e.t) };
  plans.set(p, { version: tracksVersion, plan: result });
  return result;
}
export type ZoomState = { level: number; x: number; y: number; zoomed: number };
/** The view at timeline time `time` (µs): level ≥ 1 and centre (0..1 of the screen picture). */
export function zoomStateAt(p: Project, time: number): ZoomState {
  if (!p.zooms?.length) return { level: 1, x: 0.5, y: 0.5, zoomed: 0 };
  const { events, times, snaps } = plan(p), t = time / 1e6;
  const targetAt = (s: number) => {
    const i = sampleBefore(times, s + 1e-9);
    return i >= 0 ? events[i].v : IDENTITY;
  };
  const snapIndex = sampleBefore(snaps, t + 1e-9);
  const snap = snapIndex >= 0 ? snaps[snapIndex] : -Infinity;
  const from = Math.max(snap, t - SPRING_MEMORY, 0);
  const spring = SPRINGS[zoomStyleOf(p).follow];
  // Nothing new to follow in the spring's memory: it is at rest there. Most of a long video is, on every frame.
  const start = targetAt(from), first = sampleBefore(times, from + 1e-9);
  let next = first + 1;
  while (next < events.length && events[next].t <= t && events[next].v.every((v, j) => v === start[j])) next++;
  const [level, x, y, zoomed] = next >= events.length || events[next].t > t ? start : springTo(from, t, start, targetAt, spring);
  return { level: Math.max(1, level), x, y, zoomed: Math.min(1, Math.max(0, zoomed)) };
}
/** Where the view is heading at `time` (no spring): cheap, for coarse checks like hiding the camera. */
export function zoomTargetAt(p: Project, time: number): ZoomState {
  if (!p.zooms?.length) return { level: 1, x: 0.5, y: 0.5, zoomed: 0 };
  const { events, times } = plan(p), i = sampleBefore(times, time / 1e6 + 1e-9);
  const [level, x, y, zoomed] = i >= 0 ? events[i].v : IDENTITY;
  return { level, x, y, zoomed };
}
/** True when nothing zooms at any time (fast path). */
export const hasZooms = (p: Project) => !!p.zooms?.length;
/** The part of `base` (0..1 of the source) shown at this zoom state, kept inside `base`. */
export function zoomedCrop(base: Rect, s: ZoomState): Rect {
  if (s.level <= 1 + 1e-6) return base;
  const w = base.width / s.level, h = base.height / s.level;
  const cx = Math.min(base.x + base.width - w / 2, Math.max(base.x + w / 2, s.x)),
    cy = Math.min(base.y + base.height - h / 2, Math.max(base.y + h / 2, s.y));
  return { x: cx - w / 2, y: cy - h / 2, width: w, height: h };
}
// ---- Camera bubble while zoomed ----
const hides = new WeakMap<Project, { version: number; events: Event[]; times: number[] }>();
/**
 * Hide camera under cursor: 0 while the drawn cursor is over the bubble (+12 px) and for 0.5 s
 * after it leaves, else 1. Sampled at 20 Hz in timeline time; the bubble then fades with the spring.
 */
export function cameraHideAt(
  p: Project,
  time: number,
  sample: (t: number) => { cursor?: { x: number; y: number }; bubble?: { x: number; y: number; w: number; h: number } } | undefined,
) {
  if (!zoomStyleOf(p).hideCameraUnderCursor || cursorStyleOf(p).visible === false) return 1;
  let memo = hides.get(p);
  if (!memo || memo.version !== tracksVersion) {
    const events: Event[] = [];
    const drawn = screenClips(p).some((c) => cursorTrack(c.assetId) && !cursorTrack(c.assetId)!.baked);
    const total = drawn ? p.clips.reduce((end, c) => Math.max(end, c.start + c.duration), 0) : -1;
    const step = 50_000, margin = 12;
    let state = 1, lastInside = -Infinity;
    for (let t = 0; t <= total; t += step) {
      const s = sample(t);
      const inside = !!(s?.cursor && s.bubble &&
        s.cursor.x >= s.bubble.x - margin && s.cursor.x <= s.bubble.x + s.bubble.w + margin &&
        s.cursor.y >= s.bubble.y - margin && s.cursor.y <= s.bubble.y + s.bubble.h + margin);
      if (inside) lastInside = t;
      const target = t - lastInside < 500_000 ? 0 : 1;
      if (target !== state) {
        events.push({ t: t / 1e6, v: [target], snap: false });
        state = target;
      }
    }
    memo = { version: tracksVersion, events, times: events.map((e) => e.t) };
    hides.set(p, memo);
  }
  if (!memo.events.length) return 1;
  const t = time / 1e6, { events, times } = memo;
  const targetAt = (s: number) => {
    const i = sampleBefore(times, s + 1e-9);
    return i >= 0 ? events[i].v : [1];
  };
  const from = Math.max(0, t - SPRING_MEMORY);
  return Math.min(1, Math.max(0, springTo(from, t, targetAt(from), targetAt, SPRINGS.balanced)[0]));
}

// ---- Cursor for a timeline time ----
/** The cursor to draw over the screen clip at timeline `time`, in that clip's source picture. */
export function timelineCursor(p: Project, clip: Clip, time: number, raw = false) {
  const track = cursorTrack(clip.assetId);
  if (!track) return null;
  const s = (clip.in + (time - clip.start) * sourceSpeed(clip)) / 1e6, style = cursorStyleOf(p);
  return cursorAt(track, raw ? { ...style, smoothing: "off" } : style, s);
}

// ---- Validation, migration ----
export function validateZooms(p: Project) {
  const fail = (m: string) => { throw new Error(m); };
  if (p.zoomStyle !== undefined) {
    const s = p.zoomStyle;
    if (!s || typeof s !== "object" ||
      (s.follow !== undefined && !["steady", "balanced", "snappy"].includes(s.follow)) ||
      [s.shrinkCamera, s.hideCameraUnderCursor, s.autoNewRecordings].some((v) => v !== undefined && typeof v !== "boolean") ||
      (s.defaultLevel !== undefined && !(Number.isFinite(s.defaultLevel) && s.defaultLevel >= ZOOM_LEVEL_RANGE[0] && s.defaultLevel <= ZOOM_LEVEL_RANGE[1])))
      fail("Invalid zoom settings");
  }
  if (p.cursorStyle !== undefined) {
    const s = p.cursorStyle;
    if (!s || typeof s !== "object" ||
      [s.visible, s.hideWhenStill, s.removeShakes].some((v) => v !== undefined && typeof v !== "boolean") ||
      (s.size !== undefined && !(Number.isFinite(s.size) && s.size >= 24 && s.size <= 128)) ||
      (s.smoothing !== undefined && !["off", "smooth"].includes(s.smoothing)) ||
      (s.click !== undefined && !["none", "ring"].includes(s.click)))
      fail("Invalid cursor settings");
  }
  if (p.zooms === undefined) return;
  if (!Array.isArray(p.zooms) || p.zooms.length > 5000) fail("Invalid zooms");
  const ids = new Set<string>();
  for (const z of p.zooms) {
    if (!z || typeof z.id !== "string" || !/^[a-zA-Z0-9_-]{1,128}$/.test(z.id) || ids.has(z.id)) fail("Invalid zoom ID");
    ids.add(z.id);
    const a = p.assets.find((a) => a.id === z.assetId);
    if (!a || a.kind !== "video") fail("A zoom needs a screen recording");
    if (!Number.isSafeInteger(z.start) || !Number.isSafeInteger(z.end) || z.start < 0 || z.end <= z.start || z.end > a!.duration + 1)
      fail("Invalid zoom timing");
    if (!(Number.isFinite(z.level) && z.level >= ZOOM_LEVEL_RANGE[0] - 1e-9 && z.level <= ZOOM_LEVEL_RANGE[1] + 1e-9)) fail("Zoom level must be 1.1× to 4×");
    const f = z.focus;
    if (!f || !(f.kind === "cursor" || (f.kind === "point" && [f.x, f.y].every((v) => Number.isFinite(v) && v >= 0 && v <= 1))))
      fail("Invalid zoom focus");
    if (!["smooth", "instant"].includes(z.animation) || !["auto", "manual"].includes(z.origin)) fail("Invalid zoom options");
    if (z.why !== undefined && !(z.why && Number.isInteger(z.why.clicks) && typeof z.why.typing === "boolean" &&
      (z.why.adaptedFrom === undefined || Number.isFinite(z.why.adaptedFrom)) && (z.why.typingFrom === undefined || Number.isSafeInteger(z.why.typingFrom))))
      fail("Invalid zoom details");
  }
  const byAsset = new Map<string, Zoom[]>();
  for (const z of p.zooms) byAsset.set(z.assetId, [...(byAsset.get(z.assetId) || []), z]);
  for (const list of byAsset.values()) {
    list.sort((a, b) => a.start - b.start);
    for (let i = 1; i < list.length; i++) if (list[i].start < list[i - 1].end) fail("Zooms on the same recording cannot overlap");
  }
}
/**
 * Older projects: each Punch in on a screen clip becomes a Manual zoom with the same settled
 * framing. Punches on other clips keep rendering through the old path.
 */
export function migratePunches(p: Project) {
  for (const c of p.clips) {
    const v = c.punch, a = p.assets.find((a) => a.id === c.assetId);
    if (!v || c.trackId !== "video" || a?.kind !== "video") continue;
    const s = Math.min(ZOOM_LEVEL_RANGE[1], Math.max(ZOOM_LEVEL_RANGE[0], v.scale));
    const base = c.crop || { x: 0, y: 0, width: 1, height: 1 };
    const focus = (o: number) => o * (1 - 1 / v.scale) + 1 / (2 * v.scale);
    const start = Math.max(0, v.at), end = Math.min(a.duration, v.returnAt !== undefined ? v.returnAt + v.duration : clipSourceEnd(c));
    delete c.punch;
    if (end - start < 100_000 || v.scale < ZOOM_LEVEL_RANGE[0]) continue;
    const zooms = (p.zooms ||= []);
    if (zooms.some((z) => z.assetId === a.id && z.start < end && start < z.end)) continue;
    zooms.push({
      id: ("punch-" + c.id).slice(0, 128).replace(/[^a-zA-Z0-9_-]/g, "-"),
      assetId: a.id, start, end, level: Math.round(s * 1000) / 1000,
      focus: { kind: "point", x: base.x + base.width * focus(v.originX), y: base.y + base.height * focus(v.originY) },
      animation: "smooth", origin: "manual",
    });
  }
}

// ---- Commands ----
const overlaps = (list: Zoom[], assetId: string, start: number, end: number, except?: string) =>
  list.some((z) => z.id !== except && z.assetId === assetId && z.start < end && start < z.end);
/** Subtracts the given intervals from [start, end). */
function subtract(start: number, end: number, cuts: { start: number; end: number }[]) {
  let parts = [{ start, end }];
  for (const c of cuts)
    parts = parts.flatMap((r) => (c.end <= r.start || c.start >= r.end ? [r] : [
      ...(c.start > r.start ? [{ start: r.start, end: c.start }] : []),
      ...(c.end < r.end ? [{ start: c.end, end: r.end }] : []),
    ]));
  return parts;
}
/**
 * Auto zoom over the whole video or a timeline range: replaces only untouched Auto zooms there;
 * Manual zooms stay byte-identical and new zooms are trimmed so they never overlap them.
 */
export function applyAutoZooms(p: Project, candidates: AutoCandidate[], uid: () => string, range?: { start: number; end: number }) {
  // Source ranges per recording covered by the request.
  const spans: { assetId: string; start: number; end: number }[] = [];
  for (const c of screenClips(p)) {
    const a = range ? Math.max(range.start, c.start) : c.start, b = range ? Math.min(range.end, c.start + c.duration) : c.start + c.duration;
    if (b <= a) continue;
    spans.push(range ? { assetId: c.assetId!, start: toSource(c, a), end: toSource(c, b) } : { assetId: c.assetId!, start: 0, end: Infinity });
  }
  const inSpan = (z: { assetId: string; start: number; end: number }) =>
    spans.some((s) => s.assetId === z.assetId && z.start < s.end && s.start < z.end);
  p.zooms = (p.zooms || []).filter((z) => !(z.origin === "auto" && inSpan(z)));
  for (const cand of candidates.sort((a, b) => a.start - b.start)) {
    for (const s of spans.filter((s) => s.assetId === cand.assetId)) {
      const a = Math.max(cand.start, s.start), b = Math.min(cand.end, s.end);
      if (b - a < MIN_ZOOM) continue;
      const kept = p.zooms.filter((z) => z.assetId === cand.assetId);
      const omitted = p.takes.find(t => t.capture?.browser && t.assetIds.includes(cand.assetId))?.capture?.browser?.omitted ?? [];
      for (const part of subtract(a, b, [...kept, ...omitted])) {
        if (part.end - part.start < MIN_ZOOM) continue;
        p.zooms.push({ ...structuredClone(cand), id: uid(), start: part.start, end: part.end });
      }
    }
  }
  p.zooms.sort((a, b) => a.start - b.start);
}
export function checkZoomChange(p: Project, z: Zoom) {
  if (overlaps(p.zooms || [], z.assetId, z.start, z.end, z.id)) throw new EditProblem("Zooms on the same recording cannot overlap");
}
