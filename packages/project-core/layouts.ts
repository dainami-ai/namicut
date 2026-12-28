import { newId } from "./ids";
import { backgroundFields, sameBackground, validateBackground } from "./backgrounds";
import { WALLPAPERS } from "./wallpapers";
import type { Clip, Project, LayoutSegment, LayoutSource } from "./index";
import { layoutKinds, layoutStateAt, placeClip, glideWindows, rectGlideAt, coverCrop, clipAspect, GLIDE_SECONDS, SIZE_RANGE, SPLIT_RANGE, PADDING_RANGE } from "./layout-kinds";
import { frameGeometry } from "./visuals";
import { zoomStateAt, zoomedCrop } from "./zooms";
const clone = <T>(v: T): T => structuredClone(v);
export function layoutGaps(p: Project, end: number) {
  let start = 0;
  const gaps: { start: number; duration: number }[] = [];
  for (const l of [...(p.layouts || [])].sort((a, b) => a.start - b.start)) {
    if (l.start > start && start < end)
      gaps.push({ start, duration: Math.min(l.start, end) - start });
    start = Math.max(start, l.start + l.duration);
  }
  if (start < end) gaps.push({ start, duration: end - start });
  return gaps;
}
export function evaluateLayout(
  p: Project,
  time: number,
): LayoutSegment | undefined {
  return p.layouts?.find((l) => time >= l.start && time < l.start + l.duration);
}
export function evaluatedCanvas(p: Project, time: number): Project["canvas"] {
  const layout = evaluateLayout(p, time);
  if (!layout) return p.canvas;
  const canvas = { ...p.canvas };
  // Sections saved before structured backgrounds must retain their explicit override.
  if (
    layout.gradient === undefined &&
    layout.wallpaperSet === undefined &&
    ["background", "backdrop", "backgroundAssetId", "wallpaperId"].some(
      (k) => (layout as any)[k] !== undefined,
    )
  ) {
    canvas.gradient = null;
    canvas.wallpaperSet = null;
  }
  for (const k of backgroundFields)
    if (layout[k] !== undefined) (canvas as any)[k] = layout[k];
  return canvas;
}
/** What an agent should hear when the boxes it just sent will not be used: a kind places the pictures itself. */
export function unusedBoxes(p: Project, command: any): string[] {
  if (command?.type === "batch") return (command.commands ?? []).flatMap((c: any) => unusedBoxes(p, c));
  const sent = command?.type === "layoutAdd" ? command.layout : command?.type === "layoutUpdate" ? command.value : undefined;
  if (!sent?.screen && !sent?.camera) return [];
  const l = p.layouts?.find((l) => command.id ? l.id === command.id : l.start === sent.start);
  return l?.kind ? [`The section at ${l.start} has kind "${l.kind}", so the screen and camera boxes you sent are not used. Send kind:null with layoutUpdate to use them.`] : [];
}
/** A section that glides in fades its background in over the same time: `from` is the background before it, `progress`
 * (0..1) how much of the new one shows. Null when nothing fades (a cut, the same background, or the glide is over). */
export function canvasFade(p: Project, time: number): { from: Project["canvas"]; start: number; end: number; progress: number } | null {
  const state = layoutStateAt(p, time, 0, false);
  const start = state?.gliding ? state.start : rectGlideAt(p, time)?.start;
  if (start === undefined) return null;
  const from = evaluatedCanvas(p, start - 1);
  if (sameBackground(from, evaluatedCanvas(p, time))) return null;
  const length = Math.round(GLIDE_SECONDS * 1e6);
  return { from, start, end: start + length, progress: (time - start) / length };
}
/**
 * With `zoom` (default), a screen clip shows the zoomed part of its picture at `time`; with
 * `effects` (default), the camera bubble shrinks/fades for zooms. Export turns either off where
 * it applies them per frame itself.
 */
export function evaluatedClip(
  p: Project,
  clip: Clip,
  time: number,
  options: { zoom?: boolean; effects?: boolean } = {},
): EvaluatedClip {
  const role = clip.trackId === "camera" ? "camera" : clip.trackId === "video" ? "screen" : undefined;
  if (!role) return legacyClip(p, clip, time);
  const placed = clip.freePlacement ? clip : placedClip(p, clip, time, role, options.effects !== false);
  if (role !== "screen" || options.zoom === false || !p.zooms?.length ||
    (!clip.freePlacement && layoutStateAt(p, time, 0, false)?.kind === "camera")) return placed;
  return { ...placed, crop: zoomedCrop(placed.crop || FULL, zoomStateAt(p, time)) };
}
type EvaluatedClip = Clip & { layoutVisible?: boolean; layoutOpacity?: number };
const FULL = { x: 0, y: 0, width: 1, height: 1 };
/** Where the layout puts a screen or camera clip at `time`, before screen zooms. */
function placedClip(p: Project, clip: Clip, time: number, role: "screen" | "camera", effects: boolean, depth = 0): EvaluatedClip {
  const state = layoutStateAt(p, time, 0, effects);
  const to: EvaluatedClip = state ? placeClip(p, clip, state.frame[role], role) : legacyClip(p, clip, time);
  const glide = depth < 8 ? rectGlideAt(p, time) : undefined;
  if (!glide) return to;
  const lane = p.clips.find((c) => c.trackId === clip.trackId && glide.start > c.start && glide.start - 1 < c.start + c.duration);
  // A picture that was not there before has nowhere to come from: it fades in beside the one that moves.
  const from = lane ? placedClip(p, clip, glide.start - 1, role, effects, depth + 1) : { ...to, layoutVisible: false };
  return mixPlacement(p, clip, from, to, glide.progress);
}
/** The placement as a box whose crop fills it exactly. A contained picture shrinks its box to the part it really fills,
 * unless the box itself shows (corners, shadow, padding, frame): that box stays, and the picture stays contained in it. */
function filledBox(p: Project, clip: Clip, c: EvaluatedClip) {
  const W = p.canvas.width, H = p.canvas.height, crop = c.crop || FULL, a = c.appearance;
  const aspect = clipAspect(p, { ...clip, crop });
  let { x, y, width, height } = c.rect;
  const { content, radius } = frameGeometry(c, width * W, height * H), box = content.width / content.height;
  if (!aspect) return { rect: c.rect, crop, contain: c.fit !== "cover" };
  if (c.fit === "cover") return { rect: c.rect, crop: coverCrop(crop, aspect, box, { x: 0.5, y: 0.5 }), contain: false };
  if (radius || a?.shape === "circle" || a?.padding || a?.shadow || a?.elevation || (a?.frame && a.frame !== "none"))
    return { rect: c.rect, crop, contain: true };
  if (box > aspect) { const w = (height * H * aspect) / W; x += (width - w) / 2; width = w; }
  else { const h = (width * W) / aspect / H; y += (height - h) / 2; height = h; }
  return { rect: { x, y, width, height }, crop, contain: false };
}
/** Between two placements of one clip: box, crop, corners, shadow and opacity move together. */
function mixPlacement(p: Project, clip: Clip, from: EvaluatedClip, to: EvaluatedClip, k: number): EvaluatedClip {
  const opacity = (c: EvaluatedClip) => c.layoutVisible === false ? 0 : c.layoutOpacity ?? 1;
  const oa = opacity(from), ob = opacity(to), mix = (a: number, b: number) => a + (b - a) * k;
  // A picture that appears or leaves fades where it stands.
  if (oa <= 0.002) from = to;
  else if (ob <= 0.002) to = from;
  const a = filledBox(p, clip, from), b = filledBox(p, clip, to);
  const between = (u: typeof a.rect, v: typeof a.rect) =>
    ({ x: mix(u.x, v.x), y: mix(u.y, v.y), width: mix(u.width, v.width), height: mix(u.height, v.height) });
  const rect = between(a.rect, b.rect), W = p.canvas.width, H = p.canvas.height;
  const side = (r: typeof rect) => Math.min(r.width * W, r.height * H);
  const radius = (c: EvaluatedClip, r: typeof rect) =>
    c.appearance?.shape === "circle" ? side(r) * 0.5 : frameGeometry(c, r.width * W, r.height * H).radius;
  const number = (key: "shadow" | "elevation" | "padding") => mix(from.appearance?.[key] ?? 0, to.appearance?.[key] ?? 0);
  const circle = from.appearance?.shape === "circle" && to.appearance?.shape === "circle";
  const elevation = number("elevation"), o = mix(oa, ob);
  return {
    ...to,
    rect,
    crop: between(a.crop, b.crop),
    fit: a.contain || b.contain ? "contain" : "cover",
    appearance: {
      ...to.appearance,
      shape: circle ? "circle" : "rounded",
      cornerRadius: Math.min(0.5, mix(radius(from, a.rect), radius(to, b.rect)) / Math.max(1e-6, side(rect))),
      shadow: number("shadow"),
      padding: number("padding"),
      ...(elevation > 0 ? { elevation } : { elevation: undefined }),
    },
    layoutVisible: o > 0.002,
    layoutOpacity: Math.min(1, Math.max(0, o)),
  };
}
function legacyClip(p: Project, clip: Clip, time: number): Clip & { layoutVisible?: boolean } {
  if (clip.freePlacement) return clip;
  const layout = evaluateLayout(p, time),
    source =
      clip.trackId === "camera"
        ? layout?.camera
        : clip.trackId === "video"
          ? layout?.screen
          : undefined;
  if (!source) return clip;
  return {
    ...clip,
    rect: source.rect || clip.rect,
    crop: source.crop === undefined ? clip.crop : source.crop,
    fit: source.fit || clip.fit,
    appearance:
      source.appearance === undefined
        ? clip.appearance
        : { ...clip.appearance, ...source.appearance },
    layoutVisible: source.visible !== false,
  };
}
export function layoutBoundaries(
  p: Project,
  start: number,
  end: number,
): number[] {
  return [
    ...new Set([
      start,
      end,
      // Automatic placement depends on which screen and camera sources
      // are live, even when the timeline has no explicit layout sections.
      ...(p.layoutStyle?.auto ? p.clips
        .filter(c => c.trackId === "video" || c.trackId === "camera")
        .flatMap(c => [c.start, c.start + c.duration])
        .filter(t => t > start && t < end) : []),
      ...(p.layouts || [])
        .flatMap((l) => [l.start, l.start + l.duration])
        .filter((t) => t > start && t < end),
    ]),
  ].sort((a, b) => a - b);
}
/**
 * Pieces of [start, end) with fixed geometry, each with the time to evaluate it at. Inside a
 * glide there is one piece per output frame (frames at `grid.origin + i / fps`), so the export
 * draws the same geometry as the preview at that frame time. Export draws each glide as one
 * layer with per-frame geometry (`glide` pieces), never as one layer per frame.
 */
export function layoutPieces(
  p: Project,
  start: number,
  end: number,
  grid: { origin: number; fps: number },
): { start: number; end: number; at: number; glide: boolean }[] {
  const cuts = new Set(layoutBoundaries(p, start, end)),
    step = 1e6 / grid.fps,
    frameAt = (i: number) => grid.origin + Math.round(i * step);
  const windows = glideWindows(p, start, end);
  for (const w of windows) {
    for (const t of [w.start, w.end]) if (t > start && t < end) cuts.add(t);
    // Cut halfway between frames so each frame sits inside its own piece.
    for (let i = Math.ceil((Math.max(w.start, start) - grid.origin) / step - 0.5); ; i++) {
      const cut = Math.round(frameAt(i) - step / 2);
      if (cut >= Math.min(w.end, end)) break;
      if (cut > Math.max(w.start, start)) cuts.add(cut);
    }
  }
  const sorted = [...cuts].sort((a, b) => a - b);
  return sorted.slice(0, -1).map((a, i) => {
    const b = sorted[i + 1],
      gliding = windows.some((w) => a >= w.start && a < w.end),
      first = frameAt(Math.ceil((a - grid.origin) / step - 1e-6));
    return { start: a, end: b, at: gliding && first < b ? first : a, glide: gliding };
  });
}
export function cutLayouts(
  p: Project,
  start: number,
  end: number,
  ripple: boolean,
) {
  const shift = ripple ? end - start : 0,
    result: LayoutSegment[] = [];
  for (const l of p.layouts || []) {
    const stop = l.start + l.duration;
    if (stop <= start) result.push(l);
    else if (l.start >= end) result.push({ ...l, start: l.start - shift });
    else {
      if (l.start < start)
        result.push({ ...clone(l), duration: start - l.start });
      if (stop > end)
        result.push({
          ...clone(l),
          id: l.start < start ? newId() : l.id,
          start: end - shift,
          duration: stop - end,
        });
    }
  }
  p.layouts = result;
}
export function validateLayouts(p: Project) {
  const ok = (v: unknown, msg: string) => {
    if (!v) throw new Error(msg);
  };
  const time = (v: number) => Number.isSafeInteger(v) && v >= 0;
  const appearance = (v: Clip["appearance"]) => {
    if (!v) return;
    ok([undefined,"all","top"].includes(v.corners),"Invalid corner mask");
    ok(
      [
        undefined,
        "none",
        "window",
        "browser",
        "macbook",
        "iphone",
        "ipad",
        "android",
      ].includes(v.frame),
      "Invalid frame",
    );
    ok(
      [undefined, "rectangle", "circle", "rounded"].includes(v.shape),
      "Invalid clip shape",
    );
    for (const [k, max] of [
      ["shadow", 1],
      ["cornerRadius", 0.5],
      ["padding", 0.2],
    ] as const)
      ok(
        v[k] === undefined ||
          (Number.isFinite(v[k]) && v[k]! >= 0 && v[k]! <= max),
        `Invalid ${k}`,
      );
  };
  const rect = (r: LayoutSource["rect"]) =>
    ok(
      r &&
        Object.values(r).every(Number.isFinite) &&
        r.width > 0 &&
        r.height > 0 &&
        r.width <= 4 &&
        r.height <= 4 &&
        Math.abs(r.x) <= 4 &&
        Math.abs(r.y) <= 4,
      "Invalid layout rectangle",
    );
  const background = (
    v:
      | Pick<
          Project["canvas"],
          | "background"
          | "backdrop"
          | "backgroundAssetId"
          | "wallpaperId"
          | "gradient"
          | "wallpaperSet"
        >
      | LayoutSegment,
  ) => {
    validateBackground(v, p);
    if (v.background !== undefined)
      ok(/^#[0-9a-f]{6}$/i.test(v.background), "Invalid canvas colour");
    ok(
      [undefined, "solid", "dusk", "sand", "forest", "graphite"].includes(
        v.backdrop,
      ),
      "Invalid backdrop",
    );
    if (v.backgroundAssetId != null)
      ok(
        p.assets.some(
          (a) => a.id === v.backgroundAssetId && a.kind === "image",
        ),
        "Background image not found",
      );
    if (v.wallpaperId != null)
      ok(
        typeof v.wallpaperId === "string" &&
          WALLPAPERS.some((w) => w.id === v.wallpaperId),
        "Invalid wallpaper ID",
      );
  };
  background(p.canvas);
  for (const c of p.clips) appearance(c.appearance);
  const validateStyle = (style: Project["layoutStyle"]) => {
  if (style !== undefined)
    ok(
      style && typeof style === "object" &&
        Object.keys(style).every((k) => ["padding", "padded", "auto", "cameraShape", "cameraSize", "cameraFocus", "screenRadius", "cameraRadius", "bubbleAt", "bubbleMargin"].includes(k)) &&
        (style.screenRadius === undefined || (Number.isFinite(style.screenRadius) && style.screenRadius >= 0 && style.screenRadius <= 0.05)) &&
        (style.cameraRadius === undefined || (Number.isFinite(style.cameraRadius) && style.cameraRadius >= 0 && style.cameraRadius <= 0.5)) &&
        (style.bubbleMargin === undefined || (Number.isFinite(style.bubbleMargin) && style.bubbleMargin >= 0 && style.bubbleMargin <= 0.1)) &&
        (style.bubbleAt === undefined ||
          (!!style.bubbleAt && Object.keys(style.bubbleAt).every((k) => k === "x" || k === "y") && [style.bubbleAt.x, style.bubbleAt.y].every((v) => Number.isFinite(v) && v >= 0 && v <= 1))) &&
        (style.padding === undefined || (Number.isFinite(style.padding) && style.padding >= PADDING_RANGE[0] && style.padding <= PADDING_RANGE[1])) &&
        (style.cameraFocus === undefined ||
          (!!style.cameraFocus && [style.cameraFocus.x, style.cameraFocus.y].every((v) => Number.isFinite(v) && v >= 0 && v <= 1))) &&
        [undefined, true, false].includes(style.padded) &&
        [undefined, true, false].includes(style.auto) &&
        [undefined, "rounded", "circle"].includes(style.cameraShape) &&
        (style.cameraSize === undefined ||
          (Number.isFinite(style.cameraSize) && style.cameraSize >= SIZE_RANGE[0] && style.cameraSize <= SIZE_RANGE[1])),
      "Invalid layout style",
    );
  };
  validateStyle(p.layoutStyle);
  const recordingStyle = (style:LayoutSegment["recordingStyle"]) => {
    ok(style && Object.keys(style).every(k=>["padding","cameraSize","cameraShape"].includes(k)), "Invalid recording style");
    validateStyle(style);
  };
  const templates=p.recordingTemplates ?? [];
  ok(Array.isArray(templates) && templates.length<=500, "Invalid recording templates");
  const ids=new Set<string>(["auto",...layoutKinds]);
  const custom = p.recordingCustom ?? [];
  ok(Array.isArray(custom) && custom.length <= 10000
    && custom.every(t=>t?.name==="Custom"), "Invalid recording defaults");
  for (const t of [...templates, ...custom]) {
    ok(t && t.version===1 && typeof t.id==="string" && /^[a-zA-Z0-9_-]{1,80}$/.test(t.id) && !ids.has(t.id)
      && typeof t.name==="string" && t.name.trim() && t.name.length<=80 && layoutKinds.includes(t.kind)
      && Object.keys(t).every(k=>["version","id","name","kind","style","background","split","cameraFirst","position"].includes(k)), "Invalid recording template");
    ids.add(t.id);
    recordingStyle(t.style);
    ok(t.background && typeof t.background==="object" && Object.keys(t.background).every(k=>backgroundFields.some(f=>f===k)), "Invalid template background");
    background({...t.background,id:t.id,start:0,duration:1});
    ok(t.split===undefined || Number.isFinite(t.split) && t.split>=SPLIT_RANGE[0] && t.split<=SPLIT_RANGE[1], "Invalid template split");
    ok(t.cameraFirst===undefined || typeof t.cameraFirst==="boolean","Invalid template side");
    ok(t.position===undefined || t.position && [t.position.x,t.position.y].every(v=>Number.isFinite(v)&&v>=0&&v<=1),"Invalid template position");
  }
  for (const id of [p.recordingDefault,...p.takes.map(t=>t.recordingLayoutId),...p.assets.map(a=>a.recordingLayoutId)])
    ok(id===undefined || ids.has(id),"Unknown recording layout");
  const layouts = [...(p.layouts || [])].sort((a, b) => a.start - b.start);
  for (let i = 0; i < layouts.length; i++) {
    const l = layouts[i];
    ok(
      time(l.start) &&
        time(l.duration) &&
        l.duration > 0 &&
        Number.isSafeInteger(l.start + l.duration),
      "Invalid layout timing",
    );
    ok(
      l.name === undefined ||
        (typeof l.name === "string" && l.name.length <= 200),
      "Invalid layout name",
    );
    if (i)
      ok(
        layouts[i - 1].start + layouts[i - 1].duration <= l.start,
        "Layout segments cannot overlap",
      );
    background(l);
    if (l.recordingStyle!==undefined) recordingStyle(l.recordingStyle);
    if (l.recordingLayoutId!==undefined) ok(ids.has(l.recordingLayoutId),"Unknown recording layout");
    ok(l.kind === undefined || layoutKinds.includes(l.kind), "Invalid layout kind");
    ok([undefined, "glide", "cut"].includes(l.transitionIn), "Invalid layout transition");
    ok(
      l.position === undefined ||
        (l.position && [l.position.x, l.position.y].every((v) => Number.isFinite(v) && v >= 0 && v <= 1)),
      "Invalid camera position",
    );
    ok([undefined, true, false].includes(l.cameraFirst), "Invalid camera side");
    ok(
      l.split === undefined || (Number.isFinite(l.split) && l.split >= SPLIT_RANGE[0] && l.split <= SPLIT_RANGE[1]),
      "Invalid layout split",
    );
    for (const s of [l.screen, l.camera])
      if (s) {
        rect(s.rect);
        ok(
          s.visible === undefined || typeof s.visible === "boolean",
          "Invalid layout visibility",
        );
        ok(
          s.fit === undefined || ["cover", "contain"].includes(s.fit),
          "Invalid layout fit",
        );
        if (s.crop)
          ok(
            Object.values(s.crop).every(Number.isFinite) &&
              s.crop.x >= 0 &&
              s.crop.y >= 0 &&
              s.crop.width >= 0.02 &&
              s.crop.height >= 0.02 &&
              s.crop.x + s.crop.width <= 1.000001 &&
              s.crop.y + s.crop.height <= 1.000001,
            "Invalid source crop",
          );
        appearance(s.appearance);
      }
  }
}
