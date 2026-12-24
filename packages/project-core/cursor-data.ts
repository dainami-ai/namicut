// Cursor data from a NamiCut recording (cursor.json v2): validated, cleaned once, then evaluated
// at any source time by one pure function shared by the preview and the export.
// Times here are seconds of the screen file (cursor take time − the screen's start offset);
// positions are 0..1 of the recorded area (the screen picture), and may fall outside it.
import { SPRINGS, springStep, damping, STEP } from "./spring";

export type CursorStyle = {
  visible: boolean;
  /** Drawn size in points (the macOS pointer's box is 32). */
  size: number;
  smoothing: "off" | "smooth";
  click: "none" | "ring";
  hideWhenStill: boolean;
  removeShakes: boolean;
};
export const DEFAULT_CURSOR_STYLE: CursorStyle = {
  visible: true, size: 48, smoothing: "smooth", click: "ring", hideWhenStill: false, removeShakes: true,
};
export const CURSOR_SIZE_RANGE = [24, 128] as const;
export const cursorStyleOf = (p: { cursorStyle?: Partial<CursorStyle> }): CursorStyle => ({ ...DEFAULT_CURSOR_STYLE, ...p.cursorStyle });

export type CursorFileV2 = {
  version: 2;
  baked?: boolean;
  area: { x: number; y: number; width: number; height: number };
  moves: { t: number; x: number; y: number }[];
  clicks: { t: number; x: number; y: number; button?: string; type?: string }[];
  keys: { t: number }[];
  cursors?: { id: number; type: string; hotspot?: { x: number; y: number }; size?: { width: number; height: number }; image?: string }[];
  cursorChanges?: { t: number; id: number }[];
  /** NamiCut's own windows at the time of a click (normalized like positions). Optional. */
  ignoreRects?: { t: number; x: number; y: number; width: number; height: number }[];
  /** Take time (µs) sampling stopped. Optional. */
  end?: number;
};

const finite = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
/** Checks the shape of a parsed cursor.json; throws on anything that is not v2. */
export function parseCursorFile(v: any): CursorFileV2 {
  const ok = v && v.version === 2 && v.area && [v.area.width, v.area.height].every((n: unknown) => finite(n) && (n as number) > 0) &&
    Array.isArray(v.moves) && v.moves.length <= 5_000_000 && v.moves.every((m: any) => finite(m?.t) && finite(m.x) && finite(m.y)) &&
    Array.isArray(v.clicks) && v.clicks.length <= 200_000 && v.clicks.every((c: any) => finite(c?.t) && finite(c.x) && finite(c.y)) &&
    (v.keys === undefined || (Array.isArray(v.keys) && v.keys.length <= 2_000_000 && v.keys.every((k: any) => finite(k?.t)))) &&
    (v.cursors === undefined || (Array.isArray(v.cursors) && v.cursors.length <= 1000 && v.cursors.every((c: any) => Number.isInteger(c?.id) && typeof c.type === "string" &&
      (c.image === undefined || (typeof c.image === "string" && /^cursors\/[0-9]+\.png$/.test(c.image)))))) &&
    (v.cursorChanges === undefined || (Array.isArray(v.cursorChanges) && v.cursorChanges.every((c: any) => finite(c?.t) && Number.isInteger(c.id)))) &&
    (v.ignoreRects === undefined || (Array.isArray(v.ignoreRects) && v.ignoreRects.every((r: any) => [r?.t, r?.x, r?.y, r?.width, r?.height].every(finite)))) &&
    (v.end === undefined || finite(v.end));
  if (!ok) throw new Error("Unsupported cursor data");
  return { ...v, keys: v.keys || [] };
}

export type CursorType = { type: string; hotspot?: { x: number; y: number }; size?: { width: number; height: number }; image?: string };
export type CursorTrack = {
  automated?: boolean;
  assetId: string;
  /** The cursor is part of the recorded pixels. */
  baked: boolean;
  /** Source pixels of the full screen picture, and the recorded area in points. */
  px: { w: number; h: number };
  pt: { w: number; h: number };
  /** Screen file length (s). Nothing is drawn after `end`. */
  duration: number;
  end: number;
  moves: { t: Float64Array; x: Float64Array; y: Float64Array };
  /** Button-down clicks inside the recorded area, not on NamiCut's own windows. */
  clicks: { t: number; x: number; y: number; button: string }[];
  keys: number[];
  types: { t: number; cursor: CursorType }[];
};

/** Clean a parsed file into a track for one screen asset. */
export function buildTrack(file: CursorFileV2, o: {
  assetId: string; automated?: boolean; startOffset: number; duration: number; width?: number; height?: number; baked?: boolean; lost?: boolean;
}): CursorTrack {
  const shift = o.startOffset / 1e6, sec = (t: number) => t / 1e6 - shift;
  const pt = { w: file.area.width, h: file.area.height };
  const px = { w: o.width || pt.w * 2, h: o.height || pt.h * 2 };
  const moves = [...file.moves].sort((a, b) => a.t - b.t);
  const n = moves.length;
  const track = {
    t: new Float64Array(n), x: new Float64Array(n), y: new Float64Array(n),
  };
  moves.forEach((m, i) => { track.t[i] = sec(m.t); track.x[i] = m.x; track.y[i] = m.y; });
  const ignored = (c: { t: number; x: number; y: number }) => (file.ignoreRects || []).some((r) =>
    Math.abs(r.t - c.t) <= 100_000 && c.x >= r.x && c.x <= r.x + r.width && c.y >= r.y && c.y <= r.y + r.height);
  const clicks = file.clicks
    .filter((c) => (c.type ?? "down") === "down" && c.x >= 0 && c.x <= 1 && c.y >= 0 && c.y <= 1 && !ignored(c))
    .map((c) => ({ t: sec(c.t), x: c.x, y: c.y, button: c.button || "left" }))
    .sort((a, b) => a.t - b.t);
  // Cursor image changes shorter than 120 ms are flicker (e.g. passing over a link).
  const table = new Map((file.cursors || []).map((c) => [c.id, c] as const));
  const changes = [...(file.cursorChanges || [])].sort((a, b) => a.t - b.t);
  const types: CursorTrack["types"] = [];
  changes.forEach((c, i) => {
    const next = changes[i + 1];
    if (next && next.t - c.t < 120_000 && i > 0) return;
    const row = table.get(c.id);
    const cursor: CursorType = row ? { type: row.type, hotspot: row.hotspot, size: row.size, image: row.image } : { type: "arrow" };
    if (types.length && types[types.length - 1].cursor.type === cursor.type && types[types.length - 1].cursor.image === cursor.image) return;
    types.push({ t: sec(c.t), cursor });
  });
  const lastSample = n ? track.t[n - 1] : 0;
  const end = file.end !== undefined ? sec(file.end) : o.lost ? lastSample : Infinity;
  return {
    assetId: o.assetId, ...(o.automated ? { automated: true } : {}), baked: o.baked ?? file.baked !== false, px, pt, duration: o.duration / 1e6, end,
    moves: track, clicks, keys: file.keys.map((k) => sec(k.t)).sort((a, b) => a - b), types,
  };
}

/** Index of the last sample at or before t (−1 if none). */
export function sampleBefore(times: Float64Array | number[], t: number) {
  let lo = 0, hi = times.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (times[mid] <= t) lo = mid + 1;
    else hi = mid;
  }
  return lo - 1;
}

type Path = { t: Float64Array; x: Float64Array; y: Float64Array };
const cleaned = new WeakMap<CursorTrack, Path>();
/**
 * Moves with shakes removed: a jump of more than 500 px that comes back within 50 ms is dropped,
 * and movement under 3 px from the last kept point is held still.
 */
export function cleanPath(track: CursorTrack, removeShakes: boolean): Path {
  if (!removeShakes || track.automated) return track.moves;
  let path = cleaned.get(track);
  if (path) return path;
  const { t, x, y } = track.moves, n = t.length, keep: number[] = [];
  const dist = (i: number, j: number) => Math.abs((x[i] - x[j]) * track.px.w) + Math.abs((y[i] - y[j]) * track.px.h);
  for (let i = 0; i < n; i++) {
    const last = keep[keep.length - 1];
    if (last !== undefined && dist(last, i) > 500) {
      let back = -1;
      for (let j = i + 1; j < n && t[j] - t[i] <= 0.05; j++) if (dist(last, j) < 50) { back = j; break; }
      if (back > 0) { i = back - 1; continue; }
    }
    if (last !== undefined && Math.hypot((x[i] - x[last]) * track.px.w, (y[i] - y[last]) * track.px.h) < 3) continue;
    keep.push(i);
  }
  path = { t: Float64Array.from(keep, (i) => t[i]), x: Float64Array.from(keep, (i) => x[i]), y: Float64Array.from(keep, (i) => y[i]) };
  cleaned.set(track, path);
  return path;
}

/** Recorded position at s, linearly interpolated between samples (held before/after). */
export function rawPosition(path: Path, s: number) {
  const n = path.t.length;
  if (!n) return { x: 0.5, y: 0.5 };
  const i = sampleBefore(path.t, s);
  if (i < 0) return { x: path.x[0], y: path.y[0] };
  if (i >= n - 1) return { x: path.x[n - 1], y: path.y[n - 1] };
  const u = (s - path.t[i]) / Math.max(1e-9, path.t[i + 1] - path.t[i]);
  // Samples are taken on change only: hold the previous position until the next sample's tick.
  const hold = path.t[i + 1] - path.t[i] > 0.05 ? Math.max(0, 1 - (path.t[i + 1] - s) / 0.0167) : u;
  return { x: path.x[i] + (path.x[i + 1] - path.x[i]) * hold, y: path.y[i] + (path.y[i + 1] - path.y[i]) * hold };
}

const LOOK_AHEAD = 0.22, CLICK_BEFORE = 0.1, CLICK_AFTER = 0.12, ON_CLICK = [0.03, 0.08] as const;
export const RING_SECONDS = 0.45, PRESS_SECONDS = 0.14, PRESS_SCALE = 0.86;
const clickTimes = new WeakMap<CursorTrack, number[]>();
function clicksIn(track: CursorTrack, from: number, to: number) {
  let times = clickTimes.get(track);
  if (!times) clickTimes.set(track, (times = track.clicks.map((c) => c.t)));
  const out = [];
  for (let i = Math.max(0, sampleBefore(times, from)); i < times.length && times[i] <= to; i++) if (times[i] >= from) out.push(track.clicks[i]);
  return out;
}
function nearClick(track: CursorTrack, s: number, before: number, after: number) {
  let times = clickTimes.get(track);
  if (!times) clickTimes.set(track, (times = track.clicks.map((c) => c.t)));
  const i = sampleBefore(times, s + before);
  return i >= 0 && s - times[i] < after ? track.clicks[i] : undefined;
}

/**
 * Smoothed position: the Balanced spring chasing the path 0.22 s ahead (its lag), so it glides
 * but arrives on time; around a click the target is the click point, and on the click itself
 * the cursor sits exactly on it. Computed from the last second only (the spring's memory).
 */
export function smoothPosition(track: CursorTrack, path: Path, s: number) {
  const on = nearClick(track, s, ON_CLICK[0], ON_CLICK[1]);
  if (on) return { x: on.x, y: on.y };
  const spring = SPRINGS.balanced, c = damping(spring), first = path.t.length ? path.t[0] : 0;
  const from = Math.max(first, s - 1);
  const target = (t: number) => {
    const click = nearClick(track, t, CLICK_BEFORE, CLICK_AFTER);
    return click ? { x: click.x, y: click.y } : rawPosition(path, Math.min(t + LOOK_AHEAD, track.end, track.duration));
  };
  const start = target(from), X = { x: start.x, v: 0 }, Y = { x: start.y, v: 0 };
  const steps = Math.max(0, Math.round((s - from) / STEP));
  for (let i = 0; i < steps; i++) {
    const g = target(from + i * STEP);
    springStep(X, g.x, spring, c);
    springStep(Y, g.y, spring, c);
  }
  return { x: X.x, y: Y.x };
}

const marks = new WeakMap<Path, Float64Array>();
/** Times the cursor moved at least 2 px from where it last rested. */
function moveMarks(track: CursorTrack, path: Path) {
  let m = marks.get(path);
  if (m) return m;
  const out: number[] = [];
  let ax = NaN, ay = NaN;
  for (let i = 0; i < path.t.length; i++) {
    if (Number.isNaN(ax) || Math.hypot((path.x[i] - ax) * track.px.w, (path.y[i] - ay) * track.px.h) >= 2) {
      out.push(path.t[i]);
      ax = path.x[i];
      ay = path.y[i];
    }
  }
  marks.set(path, (m = Float64Array.from(out)));
  return m;
}

const typeTimesOf = new WeakMap<CursorTrack, number[]>();
export type CursorFrame = {
  /** Hotspot position, 0..1 of the screen picture. */
  x: number;
  y: number;
  cursor: CursorType;
  /** 1, or 0.86 just after a click. */
  scale: number;
  opacity: number;
  /** The newest click ring only (a new click replaces the previous ring). */
  rings: { x: number; y: number; u: number }[];
};
/** What to draw at source time `s` (seconds), or null when nothing is drawn. */
export function cursorAt(track: CursorTrack | undefined, style: CursorStyle, s: number): CursorFrame | null {
  if (!track || track.baked || !style.visible || s < 0 || s >= track.end || !track.moves.t.length) return null;
  const path = cleanPath(track, style.removeShakes);
  const pos = style.smoothing === "smooth" ? smoothPosition(track, path, s) : rawPosition(path, s);
  let typeTimes = typeTimesOf.get(track);
  if (!typeTimes) typeTimesOf.set(track, (typeTimes = track.types.map((v) => v.t)));
  const ti = sampleBefore(typeTimes, s);
  const cursor = (track.types[Math.max(0, ti)]?.cursor) ?? { type: "arrow" };
  const pressed = nearClick(track, s, 0, PRESS_SECONDS);
  let opacity = 1;
  if (style.hideWhenStill && !nearClick(track, s, 0.5, 0.5)) {
    const m = moveMarks(track, path), i = sampleBefore(m, s);
    const idleFrom = (i >= 0 ? m[i] : 0) + 1.5;
    if (s > idleFrom) opacity = Math.max(0, 1 - (s - idleFrom) / 0.3);
  }
  const rings = style.click === "ring"
    ? clicksIn(track, s - RING_SECONDS, s).filter((c) => s >= c.t && s < c.t + RING_SECONDS).map((c) => ({ x: c.x, y: c.y, u: (s - c.t) / RING_SECONDS })).slice(-1)
    : [];
  if (opacity <= 0 && !rings.length) return null;
  return { x: pos.x, y: pos.y, cursor, scale: pressed ? PRESS_SCALE : 1, opacity, rings };
}
/** Ring radius (fraction of the cursor size) and opacity at progress u. */
export function ringShape(u: number) {
  const e = 1 - Math.pow(1 - u, 3);
  return { radius: (0.35 + 0.65 * e) * 0.62, opacity: Math.max(0, 1 - u) * 0.95 };
}
/** Source pixels per point of the recorded area (2 on a Retina screen). */
export const pixelsPerPoint = (track: CursorTrack) => track.px.w / track.pt.w;
