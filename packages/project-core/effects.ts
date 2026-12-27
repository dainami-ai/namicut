import type { Clip, Project } from "./index";
import { checkMasks, type Mask } from "./masks";
import { customCodeProblem, customParams } from "./custom-effect";

/**
 * One Effects list per clip. An effect has a stable id, a time range pinned to the clip's SOURCE time (so cuts,
 * trims, speed changes and ripple carry it), parameters, optional keyframes and optional masks ("only here").
 * The preview (layer-paint.ts → compositor) and export (packages/motion/effect-filter.ts) both read
 * evaluateEffects() / the expressions below, so the two never drift. Old `punch` reads as a zoom effect.
 */
export type EffectParams = Record<string, number | string | boolean>;
export type ClipEffect = {
  gradeId?: string;
  id: string;
  type: string;
  /** Source µs of the clip's file, end exclusive. */
  from: number;
  to: number;
  params: EffectParams;
  /** Keyframes at source µs: easing on each key controls the next segment. */
  keys?: { at: number; ease?: "linear" | "smooth" | "hold" | "power3.out"; params: Record<string, number> }[];
  masks?: Mask[];
  /** Custom effects only: GLSL defining vec4 effect(vec2 uv) (custom-effect.ts). */
  code?: string;
};

type Range = { min: number; max: number; default: number };
const r = (min: number, max: number, d: number): Range => ({ min, max, default: d });
/** Built-in effects and their numeric parameters. Every built-in also takes rampIn, rampOut (µs) and easing. */
export const EFFECTS = {
  /** Scales the picture inside its box about (originX, originY) of the picture. */
  zoom: { scale: r(1, 4, 1.2), originX: r(0, 1, 0.5), originY: r(0, 1, 0.5) },
  /** Moves the clip's whole box by x, y (shares of the canvas). */
  slide: { x: r(-2, 2, 0), y: r(-2, 2, 0) },
  /** Trims the edges of the box (shares of the box). */
  crop: { left: r(0, 1, 0), top: r(0, 1, 0), right: r(0, 1, 0), bottom: r(0, 1, 0) },
  /** Gaussian blur; amount = sigma in pixels at 1080p canvas height. */
  blur: { amount: r(0, 100, 20) },
  /** Brightness (added), contrast (about mid grey) and saturation (1 = unchanged), on the picture's RGB. */
  colour: { brightness: r(-1, 1, 0), contrast: r(0, 4, 1), saturation: r(0, 4, 1) },
  /** Opacity the clip fades to. */
  fade: { opacity: r(0, 1, 0) },
} as const satisfies Record<string, Record<string, Range>>;
export type BuiltInEffect = keyof typeof EFFECTS;
export const EFFECT_TYPES = Object.keys(EFFECTS) as BuiltInEffect[];
export const isBuiltIn = (type: string): type is BuiltInEffect => Object.hasOwn(EFFECTS, type);
/** Effects that take masks ("only here"). */
export const MASKABLE: readonly string[] = ["blur", "colour"];
const COMMON = ["rampIn", "rampOut", "easing"];
/** Derived effects (old punch, screen zoom blocks) carry this param; they are never stored. */
export const LEGACY = "legacy";

type Easing = "linear" | "power3.out";
const ease: Record<Easing, { js: (t: number) => number; expr: (t: string) => string }> = {
  linear: { js: (t) => t, expr: (t) => t },
  "power3.out": { js: (t) => 1 - Math.pow(1 - t, 3), expr: (t) => `(1-pow(1-${t},3))` },
};
const easingOf = (e: ClipEffect): Easing =>
  e.params.easing === "linear" || e.params.easing === "power3.out" ? e.params.easing : e.type === "zoom" || e.type === "slide" ? "power3.out" : "linear";
const num = (e: ClipEffect, k: string, d = 0) => (typeof e.params[k] === "number" ? (e.params[k] as number) : d);
export const sourceAt = (clip: Clip, time: number) => clip.in + (time - clip.start) * (clip.speed ?? 1);

/**
 * The clip's effects: its stored list, plus the old punch as a zoom (only when no stored zoom exists, so the two
 * never double). With a project, a screen recording's zoom blocks are listed too (read-only, drawn by the zoom
 * engine through the clip's crop, not by evaluateEffects). Nothing is written.
 */
export function effectsOf(clip: Clip, project?: Project): ClipEffect[] {
  const list = [...(clip.effects ?? [])];
  const p = clip.punch;
  if (p && !list.some((e) => e.type === "zoom"))
    list.push({
      id: "punch", type: "zoom", from: p.at, to: p.returnAt === undefined ? Number.MAX_SAFE_INTEGER : p.returnAt + p.duration,
      params: { scale: p.scale, originX: p.originX ?? 0.5, originY: p.originY ?? 0.5, rampIn: p.duration,
        rampOut: p.returnAt === undefined ? 0 : p.duration, easing: p.easing === "linear" ? "linear" : "power3.out", [LEGACY]: "punch" },
    });
  if (project && clip.trackId === "video")
    for (const z of project.zooms ?? [])
      if (z.assetId === clip.assetId)
        list.push({ id: "zoom:" + z.id, type: "zoom", from: z.start, to: z.end, params: { scale: z.level, [LEGACY]: "screen-zoom" } });
  return list.sort((a, b) => a.from - b.from);
}

/** Effects the picture math draws (stored + punch; not screen zoom blocks, which the zoom engine draws). */
const drawn = (clip: Clip) => effectsOf(clip).filter((e) => e.params[LEGACY] !== "screen-zoom");

/** 0..1: how much of an effect applies at source time `s` (ramps in after `from`, out before `to`). */
export function effectWeight(e: ClipEffect, s: number) {
  const c = ease[easingOf(e)].js, rin = num(e, "rampIn"), rout = num(e, "rampOut");
  const pin = rin > 0 ? c(Math.max(0, Math.min(1, (s - e.from) / rin))) : s >= e.from ? 1 : 0;
  const pout = rout > 0 ? c(Math.max(0, Math.min(1, (s - (e.to - rout)) / rout))) : s >= e.to ? 1 : 0;
  return pin * (1 - pout);
}
/** A numeric parameter at source time `s`: its keyframes (linear between, held outside), else its value, else the default. */
export function paramAt(e: ClipEffect, k: string, s: number): number {
  const d = isBuiltIn(e.type) ? (EFFECTS[e.type] as Record<string, Range>)[k]?.default ?? 0
    : e.type === "custom" && e.code ? customParams(e.code).find((p) => p.name === k)?.default ?? 0 : 0;
  const keys = (e.keys ?? []).filter((x) => typeof x.params[k] === "number").sort((a, b) => a.at - b.at);
  if (!keys.length) return num(e, k, d);
  if (s <= keys[0].at) return keys[0].params[k];
  for (let i = 1; i < keys.length; i++)
    if (s < keys[i].at) {
      const a = keys[i - 1], b = keys[i], t = (s - a.at) / (b.at - a.at);
      const f=a.ease==="hold"?0:a.ease==="smooth"?t*t*(3-2*t):a.ease==="power3.out"?ease["power3.out"].js(t):t;
      return a.params[k] + (b.params[k] - a.params[k]) * f;
    }
  return keys[keys.length - 1].params[k];
}

export type EffectFrame = {
  zoom: { scale: number; originX: number; originY: number };
  /** Box offset, shares of the canvas. */
  slide: { x: number; y: number };
  /** Box edges trimmed, shares of the box. */
  crop: { left: number; top: number; right: number; bottom: number };
  opacity: number;
  blur: { id: string; amount: number; weight: number; masks: Mask[] } | null;
  colour: { id: string; brightness: number; contrast: number; saturation: number; weight: number; masks: Mask[] } | null;
  /** Earlier passes, in order. A single pass stays in the packed layer record. */
  prior?: NonNullable<EffectFrame["custom"]>[];
  /** The final pass, with slider values in declared order and seconds since it started. */
  custom: { id: string; code: string; values: number[]; time: number; weight: number } | null;
};

/** Every built-in effect of `clip` at timeline `time`: the one evaluation preview and export share. */
export function evaluateEffects(clip: Clip, time: number): EffectFrame {
  const s = sourceAt(clip, time);
  const out: EffectFrame = { zoom: { scale: 1, originX: 0.5, originY: 0.5 }, slide: { x: 0, y: 0 }, crop: { left: 0, top: 0, right: 0, bottom: 0 }, opacity: 1, blur: null, colour: null, custom: null };
  for (const e of drawn(clip)) {
    if (e.type === "custom" && e.code) {
      const w = effectWeight(e, s);
      if (w > 0 && out.custom) (out.prior ??= []).push(out.custom);
      if (w > 0) out.custom = { id: e.id, code: e.code, values: customParams(e.code).map((p) => paramAt(e, p.name, s)), time: Math.max(0, s - e.from) / 1e6, weight: w };
      continue;
    }
    if (!isBuiltIn(e.type)) continue;
    const w = effectWeight(e, s);
    const active = s >= e.from && s < e.to;
    const at = (k: string) => paramAt(e, k, s);
    switch (e.type) {
      case "zoom":
        out.zoom.scale += (at("scale") - 1) * w;
        if (active) { out.zoom.originX = at("originX"); out.zoom.originY = at("originY"); }
        break;
      case "slide": out.slide.x += at("x") * w; out.slide.y += at("y") * w; break;
      case "crop":
        for (const k of ["left", "top", "right", "bottom"] as const) out.crop[k] += at(k) * w;
        break;
      case "fade": out.opacity *= 1 + (at("opacity") - 1) * w; break;
      case "blur": if (w > 0) out.blur = { id: e.id, amount: at("amount"), weight: w, masks: e.masks ?? [] }; break;
      case "colour": if (w > 0) out.colour = { id: e.id, brightness: at("brightness"), contrast: at("contrast"), saturation: at("saturation"), weight: w, masks: e.masks ?? [] }; break;
    }
  }
  return out;
}

/** The colour effect on one RGB value (0..1), before its weight: clamp after each step (the export does the same). */
export function colourAdjust(rgb: [number, number, number], c: { brightness: number; contrast: number; saturation: number }): [number, number, number] {
  const k = (v: number) => Math.min(1, Math.max(0, (v - 0.5) * c.contrast + 0.5 + c.brightness));
  const [r1, g1, b1] = rgb.map(k);
  const l = 0.2126 * r1 + 0.7152 * g1 + 0.0722 * b1;
  return [r1, g1, b1].map((v) => Math.min(1, Math.max(0, l + (v - l) * c.saturation))) as [number, number, number];
}

/** The masks that shape a clip at one moment: its own (target 0), the showing blur's (1) and colour's (2). */
export function masksShowing(clip: Clip, blurId?: string, colourId?: string) {
  const of = (id?: string) => (id ? clip.effects?.find((e) => e.id === id)?.masks ?? [] : []);
  return [
    ...(clip.masks ?? []).map((mask) => ({ target: 0 as const, mask })),
    ...of(blurId).map((mask) => ({ target: 1 as const, mask })),
    ...of(colourId).map((mask) => ({ target: 2 as const, mask })),
  ];
}
/** Every mask set a clip can show (its masks × each blur × each colour effect), keyed like `maskSetKey`. */
export function maskSetsOf(clip: Clip) {
  const blurs = [undefined, ...drawnOf(clip, "blur").map((e) => e.id)], colours = [undefined, ...drawnOf(clip, "colour").map((e) => e.id)];
  const out: { key: string; masks: ReturnType<typeof masksShowing> }[] = [];
  for (const b of blurs) for (const c of colours) {
    const masks = masksShowing(clip, b, c);
    if (masks.length) out.push({ key: maskSetKey(clip.id, b, c), masks });
  }
  return out;
}
export const maskSetKey = (clipId: string, blurId?: string, colourId?: string) => `${clipId}|${blurId ?? ""}|${colourId ?? ""}`;
/** The asset of the clip's mask file (one per clip), if any. */
export function maskFileOf(clip: Clip): string | undefined {
  for (const m of [...(clip.masks ?? []), ...(clip.effects ?? []).flatMap((e) => e.masks ?? [])]) if (m.source.kind === "file") return m.source.assetId;
}

// ---- FFmpeg expressions (same curves as above) ----
const sec = (us: number) => us / 1e6;
/** Source time (s) at filter time `t` where the stream's first frame is `elapsed` s of timeline after the clip starts. */
export const sourceExpr = (clip: Clip, elapsed: number, t = "t") => `(${sec(clip.in)}+(${t}+${elapsed})*${clip.speed ?? 1})`;
/** effectWeight() as an expression of source seconds `src`. */
export function weightExpr(e: ClipEffect, src: string) {
  const c = ease[easingOf(e)].expr, rin = num(e, "rampIn"), rout = num(e, "rampOut");
  const pin = rin > 0 ? c(`clip((${src}-${sec(e.from)})/${sec(rin)},0,1)`) : `gte(${src},${sec(e.from)})`;
  const pout = rout > 0 ? `*(1-${c(`clip((${src}-${sec(e.to - rout)})/${sec(rout)},0,1)`)})` : e.to >= Number.MAX_SAFE_INTEGER ? "" : `*(1-gte(${src},${sec(e.to)}))`;
  return `${pin}${pout}`;
}
/** paramAt() as an expression of source seconds `src`. */
export function paramExpr(e: ClipEffect, k: string, src: string): string {
  const keys = (e.keys ?? []).filter((x) => typeof x.params[k] === "number").sort((a, b) => a.at - b.at);
  if (!keys.length) return String(paramAt(e, k, 0));
  let expr = String(keys[keys.length - 1].params[k]);
  for (let i = keys.length - 1; i >= 1; i--) {
    const a = keys[i - 1], b = keys[i];
    if (a.at===b.at) continue;
    const t=`((${src}-${sec(a.at)})/${sec(b.at-a.at)})`;
    const f=a.ease==="hold"?"0":a.ease==="smooth"?`(${t}*${t}*(3-2*${t}))`:a.ease==="power3.out"?ease["power3.out"].expr(t):t;
    expr = `if(lt(${src},${sec(b.at)}),${a.params[k]}+(${b.params[k] - a.params[k]})*${f},${expr})`;
  }
  return `if(lt(${src},${sec(keys[0].at)}),${keys[0].params[k]},${expr})`;
}
/** Every effect of `type` the picture math draws. */
export const drawnOf = (clip: Clip, type: BuiltInEffect) => drawn(clip).filter((e) => e.type === type);

/**
 * Zoom scale and origin expressions (FFmpeg) for the clip's zoom effects. One old punch gives exactly the old
 * punch expression (same frames as before).
 */
export function zoomExpressions(clip: Clip, elapsed: number) {
  const zooms = drawnOf(clip, "zoom");
  if (!zooms.length) return null;
  const src = sourceExpr(clip, elapsed);
  const value = (e: ClipEffect, k: string) => paramExpr(e, k, src);
  const scale = `(1+${zooms.map((e) => `${e.keys?.length ? `(${value(e, "scale")}-1)` : paramAt(e, "scale", 0) - 1}*${weightExpr(e, src)}`).join("+")})`;
  const origin = (k: "originX" | "originY") => zooms.length === 1 && !zooms[0].keys?.length ? value(zooms[0], k)
    : `(0.5${zooms.map((e) => `+(${value(e, k)}-0.5)*between(${src},${sec(e.from)},${sec(e.to)}-0.000001)`).join("")})`;
  return { scale, originX: origin("originX"), originY: origin("originY") };
}

// ---- Validation and commands ----
const time = (n: unknown) => Number.isSafeInteger(n) && (n as number) >= 0;

/** Throws with a plain message when a clip's effects or masks are not valid. Unknown effect types are kept as they are. */
export function checkEffects(p: Project, c: Clip, fail: (m: string) => never) {
  const isFile = (id: string) => p.assets.some((a) => a.id === id && a.kind === "video");
  checkMasks(c.masks, fail, isFile);
  if (c.effects !== undefined && (!Array.isArray(c.effects) || c.effects.length > 200)) fail("Up to 200 effects per clip");
  const list = c.effects ?? [];
  const ids = new Set<string>();
  for (const e of list) {
    if (!e || typeof e.id !== "string" || !e.id || e.id.length > 128 || typeof e.type !== "string" || !e.type || e.type.length > 64)
      fail("Each effect needs an id and a type");
    if (ids.has(e.id)) fail("Effect ids on one clip must be different");
    ids.add(e.id);
    if (!time(e.from) || !time(e.to) || e.to <= e.from) fail("Effect from/to are source microseconds, to after from");
    if (!e.params || typeof e.params !== "object" || Array.isArray(e.params)) fail("Effect params is an object");
    checkMasks(e.masks, fail, isFile);
    if (e.keys !== undefined && (!Array.isArray(e.keys) || e.keys.length > 200 || !e.keys.every((k) => time(k?.at) && (k.ease===undefined || ["linear","smooth","hold","power3.out"].includes(k.ease)) && k.params && typeof k.params === "object")))
      fail("Effect keys are [{at: source µs, params}]");
    if (c.adjust && e.type !== "custom") fail("Adjust items take custom effects");
    if (e.type === "custom") {
      const problem = customCodeProblem(e.code);
      if (problem) fail(problem);
    } else if (e.code !== undefined) fail("Only custom effects have code");
    if (!isBuiltIn(e.type) && e.type !== "custom") continue;
    const spec = isBuiltIn(e.type) ? EFFECTS[e.type] as Record<string, Range>
      : Object.fromEntries(customParams(e.code!).map((p) => [p.name, r(p.min, p.max, p.default)]));
    for (const [k, v] of Object.entries(e.params)) {
      if (k === "easing") { if (v !== "linear" && v !== "power3.out") fail("Effect easing is linear or power3.out"); continue; }
      if (k === "rampIn" || k === "rampOut") { if (!time(v)) fail("rampIn and rampOut are microseconds"); continue; }
      const range = spec[k];
      if (!range) fail(`${e.type} has no "${k}" (it takes ${[...Object.keys(spec), ...COMMON].join(", ")})`);
      if (typeof v !== "number" || !Number.isFinite(v) || v < range.min || v > range.max) fail(`${e.type} ${k} is ${range.min}..${range.max}`);
    }
    for (const key of e.keys ?? [])
      for (const [k, v] of Object.entries(key.params)) {
        const range = spec[k];
        if (!range || !Number.isFinite(v) || typeof v !== "number" || v < range.min || v > range.max) fail(`Key ${k} of ${e.type} must be ${range ? `${range.min}..${range.max}` : "one of its params"}`);
      }
    if (num(e, "rampIn") + num(e, "rampOut") > e.to - e.from) fail("rampIn + rampOut must fit inside the effect");
    if (e.masks?.length && e.type === "custom") fail("Custom effects take no masks yet");
    if (e.keys?.length && MASKABLE.includes(e.type)) fail(`Keys work on zoom, slide, crop and fade; ${e.type} uses rampIn and rampOut`);
    if (e.masks?.length && !MASKABLE.includes(e.type)) fail(`Only here (masks) works on ${MASKABLE.join(" and ")} effects`);
    if (e.type === "zoom" && c.trackId === "video" && p.zooms?.some((z) => z.assetId === c.assetId))
      fail("This screen recording zooms with zoom blocks: use zoomAdd");
  }
  for (const type of EFFECT_TYPES) {
    const same = list.filter((e) => e.type === type).sort((a, b) => a.from - b.from);
    for (let i = 1; i < same.length; i++) if (same[i].from < same[i - 1].to) fail(`Two ${type} effects on one clip can't overlap; end the first one earlier`);
  }
  // One mask file per clip (its effects may use the same file): the player reads one mask picture per clip.
  const files = new Set([...(c.masks ?? []), ...list.flatMap((e) => e.masks ?? [])].flatMap((m) => (m.source.kind === "file" ? [m.source.assetId] : [])));
  if (files.size > 1) fail("Use one mask file per clip (its effects can use the same file)");
  const all = [...(c.masks ?? []), ...list.flatMap((e) => e.masks ?? [])];
  if (all.filter((m) => m.source.kind === "shape" && m.source.shape === "path").length > 1) fail("Use one path mask per clip");
  const most = (type: string) => Math.max(0, ...list.filter((e) => e.type === type).map((e) => e.masks?.length ?? 0));
  if ((c.masks?.length ?? 0) + most("blur") + most("colour") > 12) fail("Up to 12 masks per clip, counting its blur and colour masks");
}

export type EffectCommand =
  | { type: "effectAdd"; clipId: string; effect: Omit<ClipEffect, "id"> & { id?: string } }
  /** An Adjust item on a graphics lane (default: the top one) from `start` for `duration` µs, with its effects. */
  | { type: "adjustAdd"; id?: string; trackId?: string; start: number; duration: number; effects?: (Omit<ClipEffect, "id"> & { id?: string })[] }
  | { type: "effectUpdate"; id: string; value: Partial<Omit<ClipEffect, "id">> & { key?: { at: number; params: Record<string, number> } } }
  | { type: "effectRemove"; id: string }
  /** `target`: a clip id (what shows) or an effect id (where it applies). */
  | { type: "maskAdd"; target: string; mask: Omit<Mask, "id"> & { id?: string } }
  | { type: "maskUpdate"; id: string; value: Partial<Omit<Mask, "id">> }
  | { type: "maskRemove"; id: string };
const EFFECT_FIELDS = ["id", "gradeId", "type", "from", "to", "params", "keys", "masks", "code"];
export const EFFECT_COMMANDS = ["adjustAdd", "effectAdd", "effectUpdate", "effectRemove", "maskAdd", "maskUpdate", "maskRemove"] as const;

/**
 * Applies an effect or mask command to `p` (already a copy). Ids are found on every clip holding them: a split
 * keeps the same effect on both halves, so one edit changes it on both.
 */
export function applyEffectCommand(p: Project, command: EffectCommand, uid: () => string, fail: (m: string) => never) {
  const copy = <T>(v: T): T => structuredClone(v);
  const withEffect = (id: string) => p.clips.filter((c) => c.effects?.some((e) => e.id === id));
  const masksHolding = (id: string) => {
    const lists: Mask[][] = [];
    for (const c of p.clips) {
      if (c.masks?.some((m) => m.id === id)) lists.push(c.masks);
      for (const e of c.effects ?? []) if (e.masks?.some((m) => m.id === id)) lists.push(e.masks);
    }
    return lists;
  };
  switch (command.type) {
    case "adjustAdd": {
      const lanes = p.tracks.filter((t) => t.kind === "motion");
      const track = command.trackId ? lanes.find((t) => t.id === command.trackId) : lanes[lanes.length - 1];
      if (!track) fail(command.trackId ? "Adjust items go on a graphics lane" : "Add a graphics lane first (overlayTrack)");
      if (!time(command.start) || !time(command.duration) || command.duration <= 0) fail("Adjust start and duration are microseconds");
      const id = command.id || uid();
      if (p.clips.some((c) => c.id === id)) fail("A clip with this id exists");
      p.clips.push({ id, name: "Adjust", trackId: track.id, start: command.start, in: 0, duration: command.duration, speed: 1, adjust: true,
        rect: { x: 0, y: 0, width: 1, height: 1 }, fit: "cover", volume: 0, muted: true });
      for (const effect of command.effects ?? []) applyEffectCommand(p, { type: "effectAdd", clipId: id, effect }, uid, fail);
      break;
    }
    case "effectAdd": {
      const c = p.clips.find((c) => c.id === command.clipId);
      if (!c) fail("Clip not found");
      if (c.adjust) { if (command.effect?.type !== "custom") fail("Adjust items take custom effects"); }
      else if (c.motionId) {
        if (command.effect?.type !== "slide") fail("Motion graphics support slide effects only");
      } else if (!c.assetId || c.sourceStream === "audio" || !p.assets.some((a) => a.id === c.assetId && (a.kind === "video" || a.kind === "image")))
        fail("Effects go on picture clips (camera, screen, image)");
      const e = command.effect;
      if (!e || (!isBuiltIn(e.type) && e.type !== "custom")) fail(`Effect type is one of ${EFFECT_TYPES.join(", ")}, custom`);
      const stray = Object.keys(e).filter((k) => !EFFECT_FIELDS.includes(k));
      if (stray.length) fail(`${stray.join(", ")} ${stray.length > 1 ? "are not effect fields" : "is not an effect field"}. Settings such as rampIn, rampOut and easing go inside params`);
      const effect: ClipEffect = { id: e.id || uid(), type: e.type, from: e.from, to: e.to, params: copy(e.params ?? {}), ...(e.type === "custom" ? { code: e.code } : {}),
        ...(e.keys ? { keys: copy(e.keys) } : {}), ...(e.masks ? { masks: copy(e.masks).map((m) => ({ ...m, id: m.id || uid() })) } : {}) };
      if (p.clips.some((x) => x.effects?.some((y) => y.id === effect.id))) fail("An effect with this id exists");
      (c.effects ||= []).push(effect);
      c.effects.sort((a, b) => a.from - b.from);
      // A stored zoom replaces an old punch (effectsOf would no longer draw it).
      if (effect.type === "zoom") delete c.punch;
      break;
    }
    case "effectUpdate": {
      const clips = withEffect(command.id);
      if (!clips.length) fail("Effect not found");
      for (const k of Object.keys(command.value ?? {}))
        if (!["from", "to", "params", "key", "keys", "masks", "code"].includes(k)) fail("Effects change from, to, params, key, keys, masks or code");
      for (const c of clips) {
        const e = c.effects!.find((e) => e.id === command.id)!;
        const v = copy(command.value);
        if (v.params) e.params = { ...e.params, ...v.params };
        if (v.from !== undefined) e.from = v.from;
        if (v.code !== undefined) e.code = v.code;
        if (v.to !== undefined) e.to = v.to;
        if (v.key !== undefined) {
          const key = v.key;
          if (v.keys !== undefined || !time(key?.at) || !key.params || typeof key.params !== "object" ||
              Array.isArray(key.params) || !Object.keys(key.params).length)
            fail("Send one key with at and params, or a replacement keys list");
          const matches = e.keys?.filter(k => k.at === key.at) ?? [];
          if (matches.length !== 1) fail("Choose one existing key by its exact source time");
          matches[0].params = { ...matches[0].params, ...key.params };
        }
        if (v.keys !== undefined) { if (v.keys === null || !v.keys.length) delete e.keys; else e.keys = v.keys; }
        if (v.masks !== undefined) { if (v.masks === null || !v.masks.length) delete e.masks; else e.masks = v.masks.map((m) => ({ ...m, id: m.id || uid() })); }
        c.effects!.sort((a, b) => a.from - b.from);
      }
      break;
    }
    case "effectRemove": {
      const clips = withEffect(command.id);
      if (!clips.length) fail("Effect not found");
      for (const c of clips) {
        c.effects = c.effects!.filter((e) => e.id !== command.id);
        if (!c.effects.length) delete c.effects;
      }
      break;
    }
    case "maskAdd": {
      const m = command.mask;
      if (!m || typeof m !== "object") fail("Give a mask");
      const mask: Mask = { id: m.id || uid(), mode: m.mode, softness: m.softness ?? 0, grow: m.grow ?? 0, source: copy(m.source) };
      if (masksHolding(mask.id).length) fail("A mask with this id exists");
      const clip = p.clips.find((c) => c.id === command.target);
      const lists: { masks?: Mask[] }[] = clip ? [clip] : p.clips.flatMap((c) => (c.effects ?? []).filter((e) => e.id === command.target));
      if (!lists.length) fail("Mask target not found: give a clip id or an effect id");
      for (const t of new Set(lists)) (t.masks ||= []).push(copy(mask));
      break;
    }
    case "maskUpdate": {
      const lists = masksHolding(command.id);
      if (!lists.length) fail("Mask not found");
      for (const k of Object.keys(command.value ?? {}))
        if (!["mode", "softness", "grow", "source"].includes(k)) fail("Masks change mode, softness, grow or source");
      for (const list of new Set(lists)) Object.assign(list.find((m) => m.id === command.id)!, copy(command.value));
      break;
    }
    case "maskRemove": {
      const lists = masksHolding(command.id);
      if (!lists.length) fail("Mask not found");
      for (const c of p.clips) {
        if (c.masks) { c.masks = c.masks.filter((m) => m.id !== command.id); if (!c.masks.length) delete c.masks; }
        for (const e of c.effects ?? []) if (e.masks) { e.masks = e.masks.filter((m) => m.id !== command.id); if (!e.masks.length) delete e.masks; }
      }
      break;
    }
  }
}

/** Agent guide: the effect schema in one line per type. */
export function effectsGuide() {
  const types = EFFECT_TYPES.map((t) => `${t} {${Object.entries(EFFECTS[t] as Record<string, Range>).map(([k, v]) => `${k}:${v.min}..${v.max}=${v.default}`).join(",")}}`).join("; ");
  return "Add effects; never split or copy a clip to animate it. Every picture clip has one Effects list: effectAdd {clipId,effect:{type,from,to,params,keys?,masks?}} " +
    "(from/to = the clip's SOURCE µs, so cuts and trims carry it); effectUpdate {id,value:{from?,to?,params?,keys?,masks?}}; effectRemove {id}. " +
    `Types: ${types}. Every type also takes rampIn, rampOut (µs) and easing (linear|power3.out). keys [{at: source µs, params, ease?:linear|smooth|hold|power3.out}] animate numbers. ` +
    "Two effects of the same type on one clip never overlap. Masks (\"only here\"): maskAdd {target: clipId (what shows) or effectId (where a blur/colour applies), " +
    "mask:{mode:keep|cut,softness:0..1,grow:-0.5..0.5,source:{kind:shape,shape:rect|rounded|circle|path,box:{x,y,width,height} 0..1 of the clip box,radius?,path?:[[x,y]…]}|{kind:file,assetId,channel?:alpha|luma}}}; " +
    "maskUpdate {id,value}; maskRemove {id}. What shows = everything kept minus everything cut; no Keep mask = all kept. One mask file per clip. " +
    "A person cut-out: editor_cutout {assetId} makes '<name> · cut-out.webm' (see-through) once per source; use it as a file mask (Keep = the person). " +
    "Speaker popping out of a box: one clip, masks [cut-out file Keep, rounded box Keep]. " +
    "Shader effects: type custom with code = GLSL ES 3.0 that defines vec4 effect(vec2 uv) and may read image (sampler2D, the picture), resolution (px) and time (s since the effect started); " +
    "declare each slider as `uniform float name; // @param min..max = default` (up to 8) and set them in params like any effect (keys, rampIn/rampOut work). Active shaders run in list order, each reading the previous result. Use clip masks, not masks on a custom effect. " +
    "Example heat ripple: uniform float amount; // @param 0..0.05 = 0.01\\nuniform float speed; // @param 0..10 = 3\\nvec4 effect(vec2 uv){ return texture(image, uv + vec2(sin(uv.y*40.0+time*speed)*amount, 0.0)); } " +
    "Adjust item: adjustAdd {trackId? (a graphics lane, default the top one),start,duration,effects:[{type:custom,from,to (µs from the item's start),params,code}]} changes the layers below it. HTML graphics may show linked video using <video data-nami-clip=\"CLIP_ID\"></video> without src. The picture follows the source trim and speed. Sound stays on the timeline. " +
    "Code that does not compile shows the clip unchanged with one error on the effect. All of these batch.";
}
