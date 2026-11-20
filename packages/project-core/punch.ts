import type { Clip } from "./index";

/**
 * One punch-in model for preview and export. A punch scales the fitted picture about
 * (originX, originY): that point stays fixed while everything else grows around it.
 * Preview applies it as a CSS transform; export applies the same curve and window in FFmpeg.
 */
type Punch = NonNullable<Clip["punch"]>;
const origin = (p: Punch) => ({ x: p.originX ?? 0.5, y: p.originY ?? 0.5 });

/** Easing curves, each written once for JavaScript and once for FFmpeg expressions. */
const ease = {
  linear: { js: (t: number) => t, expr: (t: string) => t },
  "power3.out": {
    js: (t: number) => 1 - Math.pow(1 - t, 3),
    expr: (t: string) => `(1-pow(1-${t},3))`,
  },
} as const;
const curve = (p: Punch) => ease[p.easing === "linear" ? "linear" : "power3.out"];

/** Scale of the punch at timeline time (µs). Ramps in at `at`, out at `returnAt`, in clip source time. */
export function punchScale(clip: Clip, time: number): number {
  const p = clip.punch;
  if (!p) return 1;
  const source = clip.in + (time - clip.start) * (clip.speed ?? 1);
  const progress = (at: number) =>
    curve(p).js(Math.max(0, Math.min(1, (source - at) / p.duration)));
  return (
    1 +
    (p.scale - 1) *
      progress(p.at) *
      (p.returnAt === undefined ? 1 : 1 - progress(p.returnAt))
  );
}

/** The part of the fitted picture visible at `time`, as fractions of its width/height. */
export function punchViewport(clip: Clip, time: number) {
  const scale = punchScale(clip, time),
    o = clip.punch ? origin(clip.punch) : { x: 0.5, y: 0.5 };
  return {
    scale,
    x: o.x * (1 - 1 / scale),
    y: o.y * (1 - 1 / scale),
    width: 1 / scale,
    height: 1 / scale,
  };
}

/**
 * FFmpeg expression for punchScale() at filter time `t`, where the stream's first frame sits
 * `elapsedSeconds` of timeline time after the clip starts. Same curve definition as punchScale().
 */
export function punchScaleExpression(clip: Clip, elapsedSeconds: number): string {
  const p = clip.punch;
  if (!p) return "1";
  const s = (us: number) => us / 1e6;
  const source = `(${s(clip.in)}+(t+${elapsedSeconds})*${clip.speed ?? 1})`;
  const progress = (at: number) =>
    curve(p).expr(`clip((${source}-${s(at)})/${s(p.duration)},0,1)`);
  return `(1+${p.scale - 1}*${progress(p.at)}${p.returnAt === undefined ? "" : `*(1-${progress(p.returnAt)})`})`;
}

/**
 * FFmpeg filter fragment applying the punch to a width×height picture. The crop offset is computed
 * from the scaled size itself, never from `iw/ih`: FFmpeg's crop keeps the input size of the first
 * frame it saw, so `iw` is stale once the scale changes and depends on where a render block began.
 */
export function punchFilterChain(
  clip: Clip,
  width: number,
  height: number,
  elapsedSeconds: number,
): string {
  if (!clip.punch) return "";
  const scale = punchScaleExpression(clip, elapsedSeconds),
    o = origin(clip.punch),
    sw = `ceil(${width}*${scale})`,
    sh = `ceil(${height}*${scale})`;
  return `scale=w='${sw}':h='${sh}':eval=frame,crop=${width}:${height}:x='(${sw}-${width})*${o.x}':y='(${sh}-${height})*${o.y}'`;
}
