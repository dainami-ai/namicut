import sharp from "sharp";
import { createHash } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import type { Clip } from "../project-core/index";
import { drawnOf, paramExpr, sourceExpr, weightExpr, zoomExpressions, type ClipEffect } from "../project-core/effects";
import { maskAlpha, shapeCoverage, shapeDistance, type Mask, type MaskShape } from "../project-core/masks";
import { binary, run } from "../project-core/store";

/**
 * Export side of the Effects list and masks: FFmpeg filter text from the same math as the preview
 * (project-core/effects.ts, masks.ts). Zoom sits inside the fitted picture (like the old punch, same expression);
 * blur and colour mix a changed copy in by weight and masks; masks multiply the picture's alpha; crop and fade
 * act on the layer's alpha; slide moves the overlay.
 */

/** Zoom: the fitted picture grows to ceil(W × s) and is cropped back about the origin ("" when no zoom). */
export function zoomFilter(clip: Clip, width: number, height: number, elapsed: number): string {
  const z = zoomExpressions(clip, elapsed);
  if (!z) return "";
  const sw = `ceil(${width}*${z.scale})`, sh = `ceil(${height}*${z.scale})`;
  // The crop offset comes from the scaled size itself, never `iw/ih` (stale once the scale changes).
  return `,scale=w='${sw}':h='${sh}':eval=frame,crop=${width}:${height}:x='(${sw}-${width})*${z.originX}':y='(${sh}-${height})*${z.originY}'`;
}

const sum = (parts: string[]) => (parts.length ? parts.join("+") : "");
/** Slide offsets (canvas px expressions of overlay time `t`) to add to the overlay position, or "". */
export function slideOffset(clip: Clip, canvasW: number, canvasH: number, elapsed: number) {
  const src = sourceExpr(clip, elapsed);
  const part = (k: "x" | "y", size: number) => sum(drawnOf(clip, "slide").map((e) => `${size}*(${paramExpr(e, k, src)})*${weightExpr(e, src)}`));
  const x = part("x", canvasW), y = part("y", canvasH);
  return { x: x ? `+(${x})` : "", y: y ? `+(${y})` : "" };
}

/** Crop and fade effects on the layer's alpha (`m` = shadow margin around the rw×rh box), or "". */
export function effectAlphaFilter(clip: Clip, rw: number, rh: number, m: number, elapsed: number): string {
  const src = sourceExpr(clip, elapsed, "T");
  const edge = (k: string) => sum(drawnOf(clip, "crop").map((e) => `(${paramExpr(e, k, src)})*${weightExpr(e, src)}`)) || "0";
  const crops = drawnOf(clip, "crop").length
    ? `*gte(X,${m}+${rw}*(${edge("left")}))*lt(X,${m + rw}-${rw}*(${edge("right")}))*gte(Y,${m}+${rh}*(${edge("top")}))*lt(Y,${m + rh}-${rh}*(${edge("bottom")}))`
    : "";
  const fades = drawnOf(clip, "fade").map((e) => `*(1+(${paramExpr(e, "opacity", src)}-1)*${weightExpr(e, src)})`).join("");
  return crops || fades ? `,geq=r='r(X,Y)':g='g(X,Y)':b='b(X,Y)':a='alpha(X,Y)${crops}${fades}'` : "";
}

/** Whether a file has an alpha channel (VP9 alpha, ProRes 4444, PNG…). */
export async function fileHasAlpha(file: string) {
  const probe = JSON.parse(await run(binary("ffprobe"), ["-v", "error", "-select_streams", "v:0", "-show_streams", "-of", "json", file]));
  const s = probe.streams?.[0] || {};
  return s.tags?.alpha_mode === "1" || s.tags?.ALPHA_MODE === "1" || /^(yuva|rgba|argb|bgra|abgr|gbrap|ya)/.test(s.pix_fmt || "");
}

/** A gray PNG (w×h) of shape masks combined by maskAlpha(), or of their max (Keep or Cut part only). Cached by content. */
export async function shapePng(masks: Mask[], w: number, h: number, cache: string, combine: "alpha" | "max") {
  const file = path.join(cache, "mask-" + createHash("sha256").update(JSON.stringify([masks, w, h, combine])).digest("hex").slice(0, 32) + ".png");
  if (await fs.stat(file).then((v) => v.size > 0, () => false)) return file;
  const px = 1 / Math.min(w, h), pixels = Buffer.alloc(w * h), cov = new Array<number>(masks.length);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      for (let i = 0; i < masks.length; i++)
        cov[i] = shapeCoverage(masks[i], shapeDistance(masks[i].source as MaskShape, (x + 0.5) / w, (y + 0.5) / h, w, h), px);
      pixels[y * w + x] = Math.round(255 * (combine === "alpha" ? maskAlpha(masks, cov) : Math.max(0, ...cov)));
    }
  await sharp(pixels, { raw: { width: w, height: h, channels: 1 } }).png({ compressionLevel: 1 }).toFile(file);
  return file;
}

/** What the effect chain needs from the export graph builder. */
export type FxGraph = {
  opaque?: boolean;
  args: string[];
  filters: string[];
  nextInput: () => number;
  cache: string;
  /** Shared mask file of this clip (one per clip): a gray stream per use, placed exactly like the picture. */
  maskFile?: () => Promise<string>;
  /** Input options of a gray picture sequence of shape masks that move with the box (a glide), and its first output frame. */
  movingShapes?: (masks: Mask[], combine: "alpha" | "max") => Promise<{ args: string[]; first: number }>;
};

/** Multiplies stream `x`'s alpha by gray stream `gray`; returns the new label. */
function multiplyAlpha(g: FxGraph, x: string, gray: string, tag: string) {
  g.filters.push(`[${x}]split[${tag}x1][${tag}x2]`, `[${tag}x2]alphaextract[${tag}xa]`, `[${tag}xa][${gray}]blend=all_mode=multiply[${tag}na]`,
    `[${tag}x1][${tag}na]alphamerge[${tag}m]`);
  return `${tag}m`;
}

/** A gray stream of the masks' combined value (maskAlpha) at rw×rh: one still for shapes, a stream with a mask file. */
async function maskGray(g: FxGraph, masks: Mask[], rw: number, rh: number, tag: string): Promise<string> {
  const shapes = masks.filter((m) => m.source.kind === "shape"), files = masks.filter((m) => m.source.kind === "file");
  const drawn = async (list: Mask[], combine: "alpha" | "max", label: string) => {
    const moving = await g.movingShapes?.(list, combine), v = g.nextInput();
    g.args.push(...(moving?.args ?? ["-i", await shapePng(list, rw, rh, g.cache, combine)]));
    g.filters.push(`[${v}:v]format=gray${moving ? `,setpts=PTS+${moving.first}` : ""}[${label}]`);
    return label;
  };
  if (!files.length || !g.maskFile) return drawn(shapes, "alpha", `${tag}g`);
  // Keep part = max(keep files, keep shapes); cut part likewise; value = (keep part, or all if no Keep) − cut part.
  const part = async (mode: Mask["mode"]) => {
    const labels: string[] = [];
    const sh = shapes.filter((m) => m.mode === mode);
    if (sh.length) labels.push(await drawn(sh, "max", `${tag}${mode}s`));
    for (const [i, m] of files.filter((m) => m.mode === mode).entries()) {
      const v = await g.maskFile!(), out = `${tag}${mode}f${i}`;
      // masks.ts fileCoverage(): no softness and no grow = the value itself; else a threshold ramp.
      const lut = m.softness || m.grow ? `,lut=c0='clip(255*(0.5-(0.5-val/255-${m.grow})/${Math.max(m.softness, 1 / 255)}),0,255)'` : "";
      g.filters.push(`[${v}]null${lut}[${out}]`);
      labels.push(out);
    }
    return labels.reduce((a, b, i) => { const o = `${tag}${mode}x${i}`; g.filters.push(`[${a}][${b}]blend=all_mode=lighten[${o}]`); return o; });
  };
  const keeps = masks.some((m) => m.mode === "keep"), cuts = masks.some((m) => m.mode === "cut");
  const keep = keeps ? await part("keep") : null, cut = cuts ? await part("cut") : null;
  if (keep && cut) { g.filters.push(`[${keep}][${cut}]blend=all_mode=subtract[${tag}g]`); return `${tag}g`; }
  if (keep) return keep;
  g.filters.push(`[${cut}]negate[${tag}g]`);
  return `${tag}g`;
}

/** The colour effect as lutrgb (brightness, contrast; clamped) then a saturation matrix (clamped): colourAdjust(). */
function colourFilter(e: ClipEffect) {
  const b = paramExpr(e, "brightness", "0"), c = paramExpr(e, "contrast", "0"), s = Number(paramExpr(e, "saturation", "0"));
  const ch = `clip((val/255-0.5)*${c}+0.5+${b},0,1)*255`;
  const w = [0.2126, 0.7152, 0.0722], row = (k: number) => w.map((v, j) => (j === k ? s : 0) + v * (1 - s)).map((v) => v.toFixed(6));
  const [r, g, bb] = [row(0), row(1), row(2)];
  return `lutrgb=r='${ch}':g='${ch}':b='${ch}',colorchannelmixer=rr=${r[0]}:rg=${r[1]}:rb=${r[2]}:gr=${g[0]}:gg=${g[1]}:gb=${g[2]}:br=${bb[0]}:bg=${bb[1]}:bb=${bb[2]}`;
}

/**
 * Blur and colour effects, then the clip's own masks, on the boxed picture (rw×rh, rgba). `elapsed`: timeline
 * seconds from the clip start to this stream's t = 0. Returns the label to carry on with.
 */
export async function pictureEffects(g: FxGraph, clip: Clip, input: string, rw: number, rh: number, canvasH: number, elapsed: number, tag: string): Promise<string> {
  let cur = input, n = 0;
  const src = sourceExpr(clip, elapsed);
  for (const e of [...drawnOf(clip, "blur"), ...drawnOf(clip, "colour")]) {
    const t = `${tag}e${n++}`;
    const fx = e.type === "blur" ? `gblur=sigma=${Math.max(0.01, Number(paramExpr(e, "amount", "0")) * canvasH / 1080)}:steps=3` : colourFilter(e);
    // A constant full-clip grade on an opaque picture needs no second RGBA
    // copy or alpha blend. Retain the normal graph for transparency and ramps.
    if (g.opaque && e.type === "colour" && !e.masks?.length && !e.params.rampIn && !e.params.rampOut &&
        e.from <= clip.in && e.to >= clip.in + clip.duration * (clip.speed ?? 1)) {
      g.filters.push(`[${cur}]${fx},format=rgba[${t}d]`);
      cur = `${t}d`;
      continue;
    }
    g.filters.push(`[${cur}]split[${t}o][${t}f]`, `[${t}f]${fx},format=rgba[${t}c]`);
    let changed = `${t}c`;
    if (e.masks?.length) changed = multiplyAlpha(g, changed, await maskGray(g, e.masks, rw, rh, `${t}k`), `${t}k`);
    // The weight: linear ramps with fade (fast); eased ramps per pixel.
    const rin = Number(e.params.rampIn) || 0, rout = Number(e.params.rampOut) || 0;
    const at = (us: number) => ((us - clip.in) / 1e6) / (clip.speed ?? 1) - elapsed;
    let ramp = "";
    if ((rin || rout) && e.params.easing === "power3.out")
      ramp = `,geq=r='r(X,Y)':g='g(X,Y)':b='b(X,Y)':a='alpha(X,Y)*${weightExpr(e, sourceExpr(clip, elapsed, "T"))}'`;
    else {
      // fade takes no start before t = 0 (an effect that began before this piece): shift the clock while it fades.
      const sIn = at(e.from), sOut = at(e.to - rout), shift = Math.max(0, -(rin ? sIn : 0), -(rout ? sOut : 0));
      if (rin) ramp += `,fade=t=in:st=${sIn + shift}:d=${rin / 1e6 / (clip.speed ?? 1)}:alpha=1`;
      if (rout) ramp += `,fade=t=out:st=${sOut + shift}:d=${rout / 1e6 / (clip.speed ?? 1)}:alpha=1`;
      if (ramp && shift) ramp = `,setpts=PTS+${shift}/TB${ramp},setpts=PTS-${shift}/TB`;
    }
    g.filters.push(`[${changed}]null${ramp}[${t}w]`,
      `[${t}o][${t}w]overlay=format=rgb:eof_action=pass:enable='gte(${src},${e.from / 1e6})*lt(${src},${e.to / 1e6})',format=rgba[${t}d]`);
    cur = `${t}d`;
  }
  if (clip.masks?.length) cur = multiplyAlpha(g, cur, await maskGray(g, clip.masks, rw, rh, `${tag}cm`), `${tag}cm`);
  return cur;
}

/** Every mask of the clip that reads a file, and that file (one per clip). */
export const clipMaskFile = (clip: Clip) =>
  [...(clip.masks ?? []), ...drawnOf(clip, "blur").flatMap((e) => e.masks ?? []), ...drawnOf(clip, "colour").flatMap((e) => e.masks ?? [])]
    .map((m) => (m.source.kind === "file" ? m.source.assetId : null)).find(Boolean) ?? undefined;
/** How many gray streams of the mask file the chain reads (one per file mask). */
export const maskFileUses = (clip: Clip) =>
  [...(clip.masks ?? []), ...drawnOf(clip, "blur").flatMap((e) => e.masks ?? []), ...drawnOf(clip, "colour").flatMap((e) => e.masks ?? [])]
    .filter((m) => m.source.kind === "file").length;
