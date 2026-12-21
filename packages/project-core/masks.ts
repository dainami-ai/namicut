import type { Rect } from "./index";

/**
 * Masks: "only here". A mask sits on a clip (which parts of the picture show) or on an effect (where the effect
 * applies). Keep or Cut; a shape (in the clip box, 0..1) or a mask file (any see-through or black-and-white video,
 * read through its alpha or brightness, aligned to the clip's source picture). What shows = everything kept minus
 * everything cut; with no Keep masks everything starts kept. The player shader and the export chain follow the same
 * math (maskAlpha, shapeDistance, maskCoverage); keep the GLSL in engine/compositor.ts in step with this file.
 */
export type MaskShape = { kind: "shape"; shape: "rect" | "rounded" | "circle" | "path"; box: Rect; radius?: number; path?: [number, number][] };
export type MaskFile = { kind: "file"; assetId: string; channel?: "alpha" | "luma" };
export type Mask = {
  id: string;
  mode: "keep" | "cut";
  /** Edge softness and grow (+) / shrink (−). Shapes: shares of the clip box's shorter side. Files: shares of the 0..1 value. */
  softness: number;
  grow: number;
  source: MaskShape | MaskFile;
};

export const MAX_MASKS = 8;
export const MAX_PATH_POINTS = 32;

/** Combines mask coverages (0..1, same order as `masks`): clamp(max(keep) − max(cut)), all kept when no Keep mask. */
export function maskAlpha(masks: Pick<Mask, "mode">[], coverage: number[]): number {
  let keep = 0, cut = 0, keeps = false;
  masks.forEach((m, i) => {
    if (m.mode === "keep") { keeps = true; keep = Math.max(keep, coverage[i]); }
    else cut = Math.max(cut, coverage[i]);
  });
  return Math.min(1, Math.max(0, (keeps ? keep : 1) - cut));
}

/**
 * Signed distance from point (u, v) (0..1 of a W×H clip box) to a shape's edge, in shares of the box's shorter
 * side; negative inside.
 */
export function shapeDistance(s: MaskShape, u: number, v: number, W: number, H: number): number {
  const short = Math.min(W, H), x = u * W, y = v * H;
  if (s.shape === "path") {
    const pts = (s.path ?? []).map(([a, b]) => [a * W, b * H] as const);
    if (pts.length < 3) return 1;
    // Polygon distance (inside by the even-odd rule).
    let d = Infinity, inside = false;
    for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
      const [ax, ay] = pts[i], [bx, by] = pts[j];
      const ex = bx - ax, ey = by - ay, wx = x - ax, wy = y - ay;
      const t = Math.max(0, Math.min(1, (wx * ex + wy * ey) / Math.max(1e-9, ex * ex + ey * ey)));
      d = Math.min(d, Math.hypot(wx - ex * t, wy - ey * t));
      if ((ay > y) !== (by > y) && x < ((bx - ax) * (y - ay)) / (by - ay) + ax) inside = !inside;
    }
    return (inside ? -d : d) / short;
  }
  const bw = s.box.width * W, bh = s.box.height * H, cx = s.box.x * W + bw / 2, cy = s.box.y * H + bh / 2;
  const qx = x - cx, qy = y - cy;
  if (s.shape === "circle") return (Math.hypot(qx, qy) - Math.min(bw, bh) / 2) / short;
  const r = s.shape === "rounded" ? Math.min(Math.max(0, s.radius ?? 0.1) * Math.min(bw, bh), Math.min(bw, bh) / 2) : 0;
  const dx = Math.abs(qx) - bw / 2 + r, dy = Math.abs(qy) - bh / 2 + r;
  return (Math.min(Math.max(dx, dy), 0) + Math.hypot(Math.max(dx, 0), Math.max(dy, 0)) - r) / short;
}

/** Coverage (0..1) of a shape at distance `d` (shape units); `px` = one pixel in the same units (edge smoothing). */
export function shapeCoverage(m: Pick<Mask, "softness" | "grow">, d: number, px: number) {
  return Math.min(1, Math.max(0, 0.5 - (d - m.grow) / Math.max(m.softness, px)));
}
/** Coverage (0..1) of a mask file value (alpha or brightness, 0..1). No softness and no grow = the value itself. */
export function fileCoverage(m: Pick<Mask, "softness" | "grow">, value: number) {
  if (!m.softness && !m.grow) return value;
  return Math.min(1, Math.max(0, 0.5 - (0.5 - value - m.grow) / Math.max(m.softness, 1 / 255)));
}

const fraction = (n: unknown, lo = 0, hi = 1) => typeof n === "number" && Number.isFinite(n) && n >= lo && n <= hi;

/** Throws with a plain message when a mask list is not valid. */
export function checkMasks(masks: unknown, fail: (message: string) => never, isFile: (assetId: string) => boolean) {
  if (masks === undefined) return;
  if (!Array.isArray(masks) || masks.length > MAX_MASKS) fail(`Up to ${MAX_MASKS} masks`);
  const ids = new Set<string>();
  for (const m of masks as Mask[]) {
    if (!m || typeof m.id !== "string" || !m.id || m.id.length > 128) fail("Each mask needs an id");
    if (ids.has(m.id)) fail("Mask ids must be different");
    ids.add(m.id);
    if (m.mode !== "keep" && m.mode !== "cut") fail("Mask mode is keep or cut");
    if (!fraction(m.softness, 0, 1) || !fraction(m.grow, -0.5, 0.5)) fail("Mask softness is 0..1 and grow −0.5..0.5");
    const s = m.source as MaskShape | MaskFile;
    if (s?.kind === "file") {
      if (typeof s.assetId !== "string" || !isFile(s.assetId)) fail("Mask file must be a video in this project");
      if (s.channel !== undefined && s.channel !== "alpha" && s.channel !== "luma") fail("Mask file channel is alpha or luma");
    } else if (s?.kind === "shape") {
      if (!["rect", "rounded", "circle", "path"].includes(s.shape)) fail("Mask shape is rect, rounded, circle or path");
      const b = s.box;
      if (!b || ![b.x, b.y].every((n) => fraction(n, -1, 2)) || ![b.width, b.height].every((n) => fraction(n, 0.001, 3)))
        fail("Mask box is x, y, width, height in shares of the clip box");
      if (s.radius !== undefined && !fraction(s.radius, 0, 0.5)) fail("Mask radius is 0..0.5");
      if (s.shape === "path" && (!Array.isArray(s.path) || s.path.length < 3 || s.path.length > MAX_PATH_POINTS ||
        !s.path.every((p) => Array.isArray(p) && p.length === 2 && fraction(p[0], -1, 2) && fraction(p[1], -1, 2))))
        fail(`A path mask needs 3–${MAX_PATH_POINTS} points [x, y] in shares of the clip box`);
    } else fail("Mask source is a shape or a file");
  }
}
