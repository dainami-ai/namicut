// Computed layouts: screen and camera boxes from a layout kind, a few options, the canvas size and
// the real source aspect ratios. Preview and export both read geometry from `layoutStateAt`, so a
// glide between two layouts is the same on screen and in the exported file, frame for frame.
import type { Clip, LayoutSegment, Project, Rect } from "./index";
import { springResponse } from "./spring";
import { cameraHideAt, screenClips, timelineCursor, zoomStateAt, zoomTargetAt, zoomStyleOf, zoomedCrop, cursorTrack } from "./zooms";

export type LayoutKind = "screen" | "bubble" | "side" | "camera";
export const layoutKinds: LayoutKind[] = ["screen", "bubble", "side", "camera"];
/** Project-wide look. `auto`: time not covered by a section uses the automatic layout. */
export type LayoutStyle = {
  /** Space around screen recordings, 0…0.25 of the canvas. Absent: read from `padded` (older projects). */
  padding?: number;
  /** Older on/off padding. Still written beside `padding` so older builds show roughly the right look. */
  padded?: boolean;
  cameraShape?: "rounded" | "circle";
  cameraSize?: number;
  /** Point of the camera picture (0..1) kept in frame when it is cropped: the face. */
  cameraFocus?: { x: number; y: number };
  auto?: boolean;
  /** Screen corner radius as a share of the canvas's long side (0..0.05). Absent: 0.0095. */
  screenRadius?: number;
  /** Rounded bubble corner radius as a share of its side (0..0.5). Absent: 0.22. */
  cameraRadius?: number;
  /** Where the bubble sits when a section does not say (0..1 across the free space). Absent: the default spot. */
  bubbleAt?: { x: number; y: number };
  /** Space between the bubble and the canvas edge, as a share of the width (0..0.1). Absent: 0.022 (portrait 0.05). */
  bubbleMargin?: number;
};
export const DEFAULT_CAMERA_FOCUS = { x: 0.5, y: 0.4 };
/** Per-section options. Absent means the default for the kind and canvas. */
export type LayoutOptions = {
  /** Bubble anchor, 0..1 across the free space of the canvas. */
  position?: { x: number; y: number };
  /** Side by side: camera on the left. Stacked: camera on top. */
  cameraFirst?: boolean;
  /** Side by side / stacked: the camera's share of the space. */
  split?: number;
};
/** Canvas pixels; r = corner radius in pixels; o = opacity; e = shadow strength (absent = full). */
export type Box = { x: number; y: number; w: number; h: number; r: number; o: number; e?: number };
export type LayoutFrame = { screen: Box; camera: Box };
export type Aspects = { screen?: number; camera?: number };

export const GLIDE_SECONDS = 0.8;
const GLIDE = Math.round(GLIDE_SECONDS * 1e6);
export const SIZE_RANGE = [0.6, 1.6] as const;
export const SPLIT_RANGE = [0.2, 0.75] as const;
export const PADDING_RANGE = [0, 0.25] as const;
/** Today's "Padded" look, pixel for pixel. */
export const DEFAULT_PADDING = 0.065;
/** The padding in effect: `padding`, else the older `padded` switch (absent = padded). Below 0.5 % is 0. */
export function paddingOf(style: LayoutStyle = {}) {
  const p = style.padding ?? (style.padded === false ? 0 : DEFAULT_PADDING);
  return p < 0.005 ? 0 : Math.min(PADDING_RANGE[1], p);
}
const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));

export function kindLabel(kind: LayoutKind, portrait = false) {
  return kind === "screen" ? "Screen" : kind === "bubble" ? "Screen + camera" : kind === "camera" ? "Camera" : portrait ? "Stacked" : "Side by side";
}
export const isPortrait = (c: { width: number; height: number }) => c.height > c.width;

/** Bubble snap spots. Landscape: corners and edge midpoints. Portrait adds the spot under the screen. */
export function bubbleSpots(portrait: boolean) {
  const mid = portrait ? 0.55 : 0.5, spots: { x: number; y: number }[] = [];
  for (const y of [0, mid, 1]) for (const x of [0, 0.5, 1]) if (portrait || x !== 0.5 || y !== mid) spots.push({ x, y });
  return spots;
}
export const defaultBubble = (portrait: boolean) => (portrait ? { x: 0.5, y: 0.55 } : { x: 1, y: 1 });
/** The bubble's spot: the section's own, else the project look's, else the default. */
export const bubbleAnchor = (options: LayoutOptions, style: LayoutStyle | undefined, portrait: boolean) => options.position || style?.bubbleAt || defaultBubble(portrait);
/** The bubble's distance from the canvas edge in pixels. */
export const bubbleEdge = (style: LayoutStyle | undefined, W: number, portrait: boolean) => (style?.bubbleMargin ?? (portrait ? 0.05 : 0.022)) * W;

/** The geometry of one layout kind, never hard-coded rectangles. */
export function computeLayout(
  kind: LayoutKind,
  options: LayoutOptions,
  style: LayoutStyle,
  W: number,
  H: number,
  aspects: Aspects = {},
): LayoutFrame {
  const portrait = H > W,
    padding = paddingOf(style),
    pad = padding > 0,
    // t: padding relative to today's Padded; k: corners and shadow fade in over the first 2 %.
    t = padding / DEFAULT_PADDING,
    k = Math.min(1, padding / 0.02),
    // Shadow strength travels on the box only while it is fading in (absent = full).
    fade = k < 1 && padding > 0 ? { e: k } : {},
    sa = aspects.screen || 16 / 9,
    R = (style.screenRadius ?? 0.0095) * Math.max(W, H);
  const fitted = (aspect: number, r: number): Box => {
    let h = H - 2 * Math.round(padding * H), w = h * aspect;
    const maxW = W - 2 * Math.round((padding * W * 12) / 13);
    if (w > maxW) { w = maxW; h = w / aspect; }
    return { x: (W - w) / 2, y: (H - h) / 2, w, h, r, o: 1, ...fade };
  };
  const full = (): Box => ({ x: 0, y: 0, w: W, h: H, r: 0, o: 1 });
  // Edge to edge. A screen far from the canvas shape fits inside instead of losing its edges.
  const screenFull = (): Box => {
    const ratio = sa / (W / H);
    if (ratio > 0.88 && ratio < 1.14) return full();
    const w = Math.min(W, H * sa), h = w / sa;
    return { x: (W - w) / 2, y: (H - h) / 2, w, h, r: 0, o: 1 };
  };
  const screenBox = () => (pad ? fitted(sa, R * k) : screenFull());
  const bubble = (): Box => {
    const size = clamp(style.cameraSize ?? 1, SIZE_RANGE[0], SIZE_RANGE[1]);
    const s = Math.min(0.9 * Math.min(W, H), (portrait ? 0.42 * W : 0.27 * H) * size);
    const e = bubbleEdge(style, W, portrait);
    const a = bubbleAnchor(options, style, portrait);
    return {
      x: e + clamp(a.x, 0, 1) * (W - 2 * e - s),
      y: e + clamp(a.y, 0, 1) * (H - 2 * e - s),
      w: s, h: s, r: style.cameraShape === "circle" ? s / 2 : s * (style.cameraRadius ?? 0.22), o: 1,
    };
  };
  const hide = (b: Box): Box => ({ x: b.x + b.w * 0.2, y: b.y + b.h * 0.2, w: b.w * 0.6, h: b.h * 0.6, r: b.r * 0.6, o: 0 });
  if (kind === "screen") return { screen: screenBox(), camera: hide(bubble()) };
  // Camera-only always fills the canvas edge to edge; cover-cropped around the face.
  if (kind === "camera") return { screen: hide(screenBox()), camera: full() };
  if (kind === "bubble") {
    const screen = screenBox();
    if (portrait && screen.h < H - 1) screen.y = clamp(0.3 * H - screen.h / 2, 0, H - screen.h);
    return { screen, camera: bubble() };
  }
  // Side by side (landscape) or stacked (portrait): equal widths/heights, edges aligned.
  const g = pad ? 0.02 * Math.max(W, H) * Math.min(t, 1.5) : 0,
    m = pad ? Math.round(0.045 * Math.min(W, H) * t) : 0,
    rs = pad ? R * k : 0,
    rc = pad ? R * 1.6 * k : 0,
    split = options.split === undefined ? undefined : clamp(options.split, SPLIT_RANGE[0], SPLIT_RANGE[1]),
    first = !!options.cameraFirst;
  if (portrait) {
    const w = W - 2 * m, avail = H - 2 * m - g;
    let width = w, scrH = w / sa, camH = avail - scrH;
    if (split !== undefined) {
      if (pad) {
        width = Math.min(w, avail * (1 - split) * sa);
        scrH = width / sa;
        camH = (scrH * split) / (1 - split);
      } else {
        camH = avail * split;
        scrH = avail - camH;
      }
    }
    const top = (H - (scrH + camH + g)) / 2, x = (W - width) / 2;
    return {
      screen: { x, y: first ? top + camH + g : top, w: width, h: scrH, r: rs, o: 1, ...fade },
      camera: { x, y: first ? top : top + scrH + g, w: width, h: camH, r: rc, o: 1, ...fade },
    };
  }
  let h: number, y: number, scrW: number, camW: number;
  if (pad) {
    const camAspect = split === undefined ? 0.78 : (sa * split) / (1 - split);
    h = Math.min(0.8 * H, (W - 2 * m - g) / (sa + camAspect));
    scrW = h * sa;
    camW = h * camAspect;
    y = (H - h) / 2;
  } else {
    h = H;
    y = 0;
    camW = W * (split ?? 0.36);
    scrW = W - camW;
  }
  const x0 = (W - (scrW + camW + g)) / 2;
  return {
    screen: { x: first ? x0 + camW + g : x0, y, w: scrW, h, r: rs, o: 1, ...fade },
    camera: { x: first ? x0 : x0 + scrW + g, y, w: camW, h, r: rc, o: 1, ...fade },
  };
}

/** The split currently in effect (camera share), for sliders. */
export function effectiveSplit(frame: LayoutFrame, portrait: boolean) {
  const { screen: s, camera: c } = frame;
  return portrait ? c.h / (c.h + s.h) : c.w / (c.w + s.w);
}

/** The shared (Balanced) spring from rest, rescaled so it lands exactly on 1 at the end of the glide. */
export function glideProgress(elapsed: number) {
  if (elapsed <= 0) return 0;
  if (elapsed >= GLIDE) return 1;
  return springResponse(elapsed / 1e6) / springResponse(GLIDE_SECONDS);
}
const mix = (a: Box, b: Box, p: number): Box => {
  const box: Box = {
    x: a.x + (b.x - a.x) * p, y: a.y + (b.y - a.y) * p, w: a.w + (b.w - a.w) * p,
    h: a.h + (b.h - a.h) * p, r: a.r + (b.r - a.r) * p, o: a.o + (b.o - a.o) * p,
  };
  const ea = a.e ?? 1, eb = b.e ?? 1;
  if (ea !== 1 || eb !== 1) box.e = ea + (eb - ea) * p;
  return box;
};

function trackClip(p: Project, role: "screen" | "camera", time: number) {
  const track = role === "screen" ? "video" : "camera";
  return p.clips.find((c) => c.trackId === track && time >= c.start && time < c.start + c.duration);
}
/** Picture aspect of a clip's source after its own crop. */
export function clipAspect(p: Project, c?: Clip) {
  const a = c && p.assets.find((a) => a.id === c.assetId);
  if (!a?.width || !a.height) return undefined;
  const crop = c!.crop || { width: 1, height: 1 };
  return (a.width * crop.width) / (a.height * crop.height);
}
/** A section with neither a kind nor its own rectangles inherits the default (a gap). */
export const inheritsDefault = (l?: LayoutSegment) => !l || (!l.kind && !l.screen && !l.camera);

type Segment = { start: number; kind: LayoutKind; options: LayoutOptions & Pick<LayoutSegment, "recordingStyle">; glide: boolean };
function segmentAt(p: Project, time: number, aspects: Aspects): Segment | undefined {
  const layouts = [...(p.layouts || [])].sort((a, b) => a.start - b.start);
  const l = layouts.find((l) => time >= l.start && time < l.start + l.duration);
  if (l?.kind) return { start: l.start, kind: l.kind, options: l, glide: l.transitionIn !== "cut" };
  if (!inheritsDefault(l) || !p.layoutStyle?.auto) return undefined;
  const kind: LayoutKind | undefined = aspects.screen !== undefined
    ? aspects.camera !== undefined ? "bubble" : "screen"
    : aspects.camera !== undefined ? "camera" : undefined;
  if (!kind) return undefined;
  // A gap starts where the previous section ends (an empty section starts where it starts).
  const start = l ? l.start : layouts.filter((v) => v.start + v.duration <= time).reduce((n, v) => Math.max(n, v.start + v.duration), 0);
  return { start, kind, options: {}, glide: true };
}

export type LayoutState = { frame: LayoutFrame; kind: LayoutKind; options: LayoutOptions; start: number; gliding: boolean };
/**
 * The computed layout at `time`, or undefined where rectangles from an older version (Custom
 * sections, or uncovered time in older projects) decide placement. During the first
 * GLIDE_SECONDS of a section the boxes move from the previous layout with a spring.
 */
export function layoutStateAt(p: Project, time: number, depth = 0, effects = true): LayoutState | undefined {
  const state = baseLayoutStateAt(p, time, depth);
  return state && effects && state.kind === "bubble" && p.zooms?.length ? withCameraEffects(p, time, state) : state;
}
/**
 * Screen + camera while zoomed: the bubble shrinks to 80% (anchored at its snap spot's outer
 * corner) and fades out while the drawn cursor is over it, both with the shared spring.
 */
function withCameraEffects(p: Project, time: number, state: LayoutState): LayoutState {
  const style = zoomStyleOf(p);
  const zoomed = style.shrinkCamera ? zoomStateAt(p, time).zoomed : 0;
  const hide = cameraHideAt(p, time, hideSampler(p));
  if (zoomed <= 1e-4 && hide >= 1 - 1e-4) return state;
  const b = state.frame.camera, a = bubbleAnchor(state.options, p.layoutStyle, isPortrait(p.canvas)), k = 1 - 0.2 * zoomed;
  const ax = b.x + a.x * b.w, ay = b.y + a.y * b.h;
  const camera = { x: ax - a.x * b.w * k, y: ay - a.y * b.h * k, w: b.w * k, h: b.h * k, r: b.r * k, o: b.o * hide };
  return { ...state, frame: { ...state.frame, camera }, gliding: state.gliding };
}
/** Where the drawn cursor and the bubble are (canvas px) at a timeline time, for hiding the camera. While the boxes
 * glide nothing is under the cursor yet: a full-screen face on its way to the corner must stay on screen. */
const hideSampler = (p: Project) => {
  // Sampled in time order over the whole video after every edit: the clips are listed once and walked along.
  let clips: Clip[] | undefined, i = 0;
  return (t: number) => {
    clips ??= screenClips(p);
    while (i < clips.length && clips[i].start + clips[i].duration <= t) i++;
    const clip = clips[i]?.start <= t ? clips[i] : undefined;
    if (!clip || !cursorTrack(clip.assetId)) return undefined;
    const cursor = timelineCursor(p, clip, t, true);
    if (!cursor) return undefined;
    const s = baseLayoutStateAt(p, t);
    if (s?.kind !== "bubble" || s.gliding) return undefined;
    const box = s.frame.screen;
    // 20 Hz and a 12 px margin: the view's target is close enough here (the spring is ~0.3 s behind it).
    const crop = zoomedCrop(placeClip(p, clip, box, "screen").crop || { x: 0, y: 0, width: 1, height: 1 }, zoomTargetAt(p, t));
    return {
      bubble: s.frame.camera,
      cursor: { x: box.x + ((cursor.x - crop.x) / crop.width) * box.w, y: box.y + ((cursor.y - crop.y) / crop.height) * box.h },
    };
  };
};
function baseLayoutStateAt(p: Project, time: number, depth = 0): LayoutState | undefined {
  const screenClip = trackClip(p, "screen", time), cameraClip = trackClip(p, "camera", time);
  const aspects: Aspects = {
    screen: screenClip ? clipAspect(p, screenClip) ?? 16 / 9 : undefined,
    camera: cameraClip ? clipAspect(p, cameraClip) ?? 16 / 9 : undefined,
  };
  const s = segmentAt(p, time, aspects);
  if (!s) return undefined;
  const frame = computeLayout(s.kind, s.options, { ...p.layoutStyle, ...s.options.recordingStyle }, p.canvas.width, p.canvas.height, aspects);
  const elapsed = time - s.start;
  if (s.glide && s.start > 0 && elapsed < GLIDE && depth < 8) {
    const before = baseLayoutStateAt(p, s.start - 1, depth + 1);
    // A finished insert cannot supply the outgoing picture. Interpolating
    // from its layout would start the remaining lane at zero opacity.
    if (before && ((before.frame.screen.o > 0 && trackClip(p, "screen", s.start)) ||
                   (before.frame.camera.o > 0 && trackClip(p, "camera", s.start)))) {
      const k = glideProgress(elapsed);
      return {
        ...s,
        frame: { screen: mix(before.frame.screen, frame.screen, k), camera: mix(before.frame.camera, frame.camera, k) },
        gliding: true,
      };
    }
  }
  return { ...s, frame, gliding: false };
}

const ownRects = (l?: LayoutSegment) => !!l && !l.kind && !!(l.screen || l.camera);
/**
 * A section asked to glide where it, or the section before it, places its pictures by its own
 * rectangles. Only an explicit "glide" counts: Custom sections saved without one keep cutting.
 */
export function rectGlideAt(p: Project, time: number): { start: number; progress: number } | undefined {
  const at = (t: number) => p.layouts?.find((l) => t >= l.start && t < l.start + l.duration);
  const l = at(time);
  if (!l || l.transitionIn !== "glide" || l.start <= 0 || time - l.start >= GLIDE) return undefined;
  const before = at(l.start - 1);
  if (!ownRects(l) && !ownRects(before)) return undefined;
  // As for computed layouts: a picture that was showing must carry on through the change.
  const state = ownRects(before) ? undefined : baseLayoutStateAt(p, l.start - 1);
  const carries = (["screen", "camera"] as const).some((role) =>
    trackClip(p, role, l.start - 1) && trackClip(p, role, l.start) &&
    (state ? state.frame[role].o > 0 : before?.[role]?.visible !== false));
  return carries ? { start: l.start, progress: glideProgress(time - l.start) } : undefined;
}

/** How a section comes in: what was saved, else a glide between computed layouts and a cut beside its own rectangles. */
export function sectionMove(p: Project, l: LayoutSegment): "glide" | "cut" {
  const before = p.layouts?.find((x) => l.start > x.start && l.start - 1 < x.start + x.duration);
  return l.transitionIn ?? (l.kind && !ownRects(before) ? "glide" : "cut");
}

const glidesFrom = (p: Project, t: number) => {
  if (rectGlideAt(p, t)?.start === t) return true;
  const s = layoutStateAt(p, t, 0, false);
  return !!s?.gliding && s.start === t;
};

/** Times where a glide starts, for timeline markers. */
export function glideStarts(p: Project, end: number) {
  const starts = new Set<number>();
  for (const l of p.layouts || []) {
    for (const t of [l.start, l.start + l.duration])
      if (t > 0 && t < end && glidesFrom(p, t)) starts.add(t);
  }
  return [...starts].sort((a, b) => a - b);
}

/** Time ranges [start, start + GLIDE) during which geometry moves, inside [from, to). */
export function glideWindows(p: Project, from: number, to: number) {
  const windows: { start: number; end: number }[] = [];
  const candidates = new Set<number>();
  for (const l of p.layouts || []) candidates.add(l.start), candidates.add(l.start + l.duration);
  for (const t of candidates) {
    if (t <= 0 || t + GLIDE <= from || t >= to || !glidesFrom(p, t)) continue;
    const next = [...candidates].filter((v) => v > t).reduce((n, v) => Math.min(n, v), Infinity);
    windows.push({ start: t, end: Math.min(t + GLIDE, next) });
  }
  return windows.sort((a, b) => a.start - b.start);
}

/** Source region (0..1) of `base` with the box's aspect, kept around a focus point. */
export function coverCrop(base: Rect, sourceAspect: number, boxAspect: number, focus: { x: number; y: number }): Rect {
  let width = base.width, height = base.height;
  if (sourceAspect > boxAspect) width = (base.width * boxAspect) / sourceAspect;
  else height = (base.height * sourceAspect) / boxAspect;
  return {
    x: base.x + clamp(focus.x * base.width - width / 2, 0, base.width - width),
    y: base.y + clamp(focus.y * base.height - height / 2, 0, base.height - height),
    width,
    height,
  };
}

/** A clip drawn at a computed box: cover fit with an exact crop, corner radius and soft shadow. */
export function placeClip(p: Project, clip: Clip, box: Box, role: "screen" | "camera") {
  const W = p.canvas.width, H = p.canvas.height;
  const base = clip.crop || { x: 0, y: 0, width: 1, height: 1 };
  const aspect = clipAspect(p, clip);
  // Edge-to-edge pictures carry no shadow or stroke.
  const edge = box.r < 0.5 && (box.w >= W - 1 || box.h >= H - 1);
  // Cameras keep the face in frame: the project's face point, else the upper middle.
  const crop = aspect
    ? coverCrop(base, aspect, box.w / box.h, role === "camera" ? p.layoutStyle?.cameraFocus ?? DEFAULT_CAMERA_FOCUS : { x: 0.5, y: 0.5 })
    : clip.crop;
  return {
    ...clip,
    rect: { x: box.x / W, y: box.y / H, width: box.w / W, height: box.h / H },
    crop,
    fit: "cover" as const,
    appearance: {
      shape: "rounded" as const,
      frame: "none" as const,
      padding: 0,
      shadow: 0,
      cornerRadius: Math.min(0.5, box.r / Math.max(1e-6, Math.min(box.w, box.h))),
      ...(edge || box.e === 0 ? {} : { elevation: (Math.max(W, H) / 1920) * (box.e ?? 1) }),
    },
    layoutVisible: box.o > 0.002,
    layoutOpacity: Math.min(1, Math.max(0, box.o)),
  };
}

/** Where a dragged bubble lands: the nearest snap spot, and a new size if it was resized. */
export function snapBubble(p: Project, state: LayoutState, rect: Rect) {
  const W = p.canvas.width, H = p.canvas.height, portrait = H > W;
  const current = computeLayout("bubble", state.options, p.layoutStyle || {}, W, H).camera;
  const ratio = (rect.width * W) / current.w;
  const size = Math.abs(ratio - 1) > 0.03
    ? Math.round(clamp((p.layoutStyle?.cameraSize ?? 1) * ratio, SIZE_RANGE[0], SIZE_RANGE[1]) * 100) / 100
    : undefined;
  const s = current.w * (ratio > 0 && size !== undefined ? size / (p.layoutStyle?.cameraSize ?? 1) : 1);
  const e = bubbleEdge(p.layoutStyle, W, portrait);
  const cx = (rect.x + rect.width / 2) * W, cy = (rect.y + rect.height / 2) * H;
  const centre = (a: { x: number; y: number }) => ({ x: e + a.x * (W - 2 * e - s) + s / 2, y: e + a.y * (H - 2 * e - s) + s / 2 });
  const position = bubbleSpots(portrait).reduce((best, a) => {
    const c = centre(a), d = Math.hypot(c.x - cx, c.y - cy);
    return d < best.d ? { a, d } : best;
  }, { a: defaultBubble(portrait), d: Infinity }).a;
  return { position, size };
}
