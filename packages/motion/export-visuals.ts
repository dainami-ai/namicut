import { gradientSVG } from "../project-core/backgrounds";
import sharp from "sharp";
import { createHash } from "node:crypto";
import { wallpaperSVG } from "../project-core/wallpapers";
import { promises as fs } from "node:fs";
import path from "node:path";
import type { Clip, Project } from "../project-core/index";
import { seconds } from "../project-core/index";
import {
  backdropColors,
  ELEVATION_SHADOWS,
  frameGeometry,
  frameShape,
  frameSVG,
} from "../project-core/visuals";
import { binary, run } from "../project-core/store";
export async function backdropFile(
  canvas: Project["canvas"],
  cache: string,
): Promise<string | null> {
  if (canvas.gradient) return rasterSVG(gradientSVG(canvas.gradient, canvas.width, canvas.height), canvas.width, canvas.height, cache);
  if (canvas.wallpaperId)
    return rasterSVG(
      wallpaperSVG(canvas.wallpaperId, canvas.width, canvas.height),
      canvas.width,
      canvas.height,
      cache,
    );
  const mode = canvas.backdrop || "solid";
  if (mode === "solid") return null;
  const { width: w, height: h } = canvas,
    [a, b] = backdropColors[mode].map((hex) =>
      [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)),
    );
  const pixels = Buffer.alloc(w * h * 3);
  for (let x = 0; x < w; x++) {
    const t = (x + 0.5) / w;
    const color = a.map((v, k) => Math.round(v + (b[k] - v) * t));
    const i = x * 3;
    pixels[i] = color[0];
    pixels[i + 1] = color[1];
    pixels[i + 2] = color[2];
  }
  for (let y = 1; y < h; y++) pixels.copy(pixels, y * w * 3, 0, w * 3);
  const file = path.join(cache, `backdrop-${mode}-${w}-${h}.ppm`);
  await fs.writeFile(
    file,
    Buffer.concat([Buffer.from(`P6\n${w} ${h}\n255\n`), pixels]),
  );
  return file;
}
export async function rasterSVG(
  svg: string,
  width: number,
  height: number,
  cache: string,
): Promise<string> {
  const file = path.join(
    cache,
    createHash("sha256").update(svg).digest("hex") + ".png",
  );
  if (
    await fs.stat(file).then(
      (v) => v.size > 0,
      () => false,
    )
  )
    return file;
  await sharp(Buffer.from(svg)).resize(width, height).png().toFile(file);
  return file;
}

export async function chromeFile(
  clip: Clip,
  w: number,
  h: number,
  cache: string,
): Promise<string | null> {
  const a = clip.appearance;
  if (!a || ((!a.frame || a.frame === "none") && !a.shadow && !a.padding && !a.elevation))
    return null;
  const g = frameGeometry(clip, w, h);
  if (!a.elevation)
    return rasterSVG(frameSVG(clip, w, h), w + 2 * g.margin, h + 2 * g.margin, cache);
  return elevatedChrome(clip, w, h, cache);
}
/**
 * Chrome with an elevation shadow. The SVG renderer's two large blurs cost ~100 ms per 1080p
 * picture (and a glide needs one per frame), so the sharp parts come from the SVG and the two
 * shadow layers are blurred here: the same layers, offsets, opacities and outside-only mask.
 */
async function elevatedChrome(clip: Clip, w: number, h: number, cache: string): Promise<string> {
  const g = frameGeometry(clip, w, h),
    W = w + 2 * g.margin,
    H = h + 2 * g.margin,
    e = clip.appearance!.elevation!,
    svg = frameSVG(clip, w, h, { elevationShadow: false }),
    file = path.join(cache, createHash("sha256").update("elevated-1" + svg + e).digest("hex") + ".png");
  if (await fs.stat(file).then((v) => v.size > 0, () => false)) return file;
  const shape = frameShape(clip, w, h),
    alpha = (dy: number) =>
      sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}"><g fill="white" transform="translate(0 ${dy})">${shape}</g></svg>`))
        .extractChannel(3).raw().toBuffer(),
    blurred = async (dy: number, sigma: number) =>
      sharp(await alpha(dy), { raw: { width: W, height: H, channels: 1 } }).blur(Math.max(0.3, sigma)).extractChannel(0).raw().toBuffer();
  const [soft, near] = ELEVATION_SHADOWS;
  const [rest, inside, a1, a2] = await Promise.all([
    sharp(Buffer.from(svg)).ensureAlpha().raw().toBuffer(),
    alpha(0),
    blurred(soft.offset * e, soft.blur * e),
    blurred(near.offset * e, near.blur * e),
  ]);
  const out = Buffer.alloc(W * H * 4);
  for (let i = 0; i < W * H; i++) {
    // Near layer over soft layer, kept outside the picture, then the SVG's own chrome on top.
    const s1 = (soft.opacity * a1[i]) / 255,
      s2 = (near.opacity * a2[i]) / 255,
      s = (s2 + s1 * (1 - s2)) * (1 - inside[i] / 255),
      ra = rest[i * 4 + 3] / 255,
      oa = ra + s * (1 - ra);
    out[i * 4 + 3] = Math.round(oa * 255);
    if (oa) for (let k = 0; k < 3; k++) out[i * 4 + k] = Math.round((rest[i * 4 + k] * ra) / oa);
  }
  await sharp(out, { raw: { width: W, height: H, channels: 4 } }).png({ compressionLevel: 1 }).toFile(file);
  return file;
}
/**
 * The picture's shape (circle, or rounded corners) on a w×h box as alpha 0/255 per pixel, or null
 * when the picture is square. Drawn once per size: evaluating it per pixel in FFmpeg on every
 * frame cost most of a layout export's time.
 */
export function shapeAlpha(c: Clip, w: number, h: number): Uint8Array | null {
  const shape = c.appearance?.shape,
    rounded =
      shape === "rounded" ||
      !!c.appearance?.cornerRadius ||
      (!!c.appearance?.frame && c.appearance.frame !== "none"),
    r = frameGeometry(c, w, h).radius,
    top = c.appearance?.corners === "top";
  if (shape !== "circle" && !(rounded && r > 0)) return null;
  const alpha = new Uint8Array(w * h);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      let inside: boolean;
      if (shape === "circle") inside = (x + 0.5 - w / 2) ** 2 + (y + 0.5 - h / 2) ** 2 <= (Math.min(w, h) / 2) ** 2;
      else if (top && y >= r) inside = true;
      else {
        const dx = Math.max(Math.abs(x + 0.5 - w / 2) - (w / 2 - r), 0),
          dy = Math.max(Math.abs(y + 0.5 - h / 2) - (h / 2 - r), 0);
        inside = dx * dx + dy * dy <= r * r;
      }
      alpha[y * w + x] = inside ? 255 : 0;
    }
  return alpha;
}
/** shapeAlpha() as a gray+alpha PNG to multiply into the picture's alpha, or null if square. */
export async function shapeMaskFile(c: Clip, w: number, h: number, cache: string): Promise<string | null> {
  const alpha = shapeAlpha(c, w, h);
  if (!alpha) return null;
  const a = c.appearance,
    file = path.join(cache, `shape-${a?.shape}-${a?.corners}-${w}x${h}-${frameGeometry(c, w, h).radius}.png`);
  if (await fs.stat(file).then((v) => v.size > 0, () => false)) return file;
  const pixels = Buffer.alloc(w * h * 2, 255);
  for (let i = 0; i < w * h; i++) pixels[i * 2 + 1] = alpha[i];
  await sharp(pixels, { raw: { width: w, height: h, channels: 2 } }).png({ compressionLevel: 1 }).toFile(file);
  return file;
}
/** Alpha of a wipe transition (the shape is applied by shapeMaskFile()). */
export function alphaFilter(
  c: Clip,
  w: number,
  h: number,
  elapsed = 0,
): string {
  let mask = "1";
  const t = c.transition;
  if (t?.kind.startsWith("wipe")) {
    const d = seconds(Math.min(t.duration, c.duration)),
      p = `min(1,max(0,(T+${elapsed})/${d}))`;
    mask += t.kind === "wipe-left" ? `*gte(X,W*(1-${p}))` : `*lt(X,W*${p})`;
  }
  return mask === "1"
    ? ""
    : `,geq=r='r(X,Y)':g='g(X,Y)':b='b(X,Y)':a='alpha(X,Y)*(${mask})'`;
}
/** Opacity of a layer fading in or out during a layout glide. */
export function opacityFilter(c: Clip & { layoutOpacity?: number }): string {
  const o = c.layoutOpacity ?? 1;
  return o < 0.999 ? `,colorchannelmixer=aa=${Math.max(0, o).toFixed(4)}` : "";
}
export function transitionFilter(c: Clip, elapsed = 0): string {
  if (c.transition?.kind !== "fade") return "";
  const d = seconds(Math.min(c.transition.duration, c.duration));
  return `,geq=r='r(X,Y)':g='g(X,Y)':b='b(X,Y)':a='alpha(X,Y)*min(1,max(0,(T+${elapsed})/${d}))'`;
}
export function overlayPosition(
  c: Clip,
  w: number,
  h: number,
  rw: number,
  rh: number,
): { x: string; y: string } {
  let x = String(Math.round(c.rect.x * w)),
    y = String(Math.round(c.rect.y * h));
  const tr = c.transition;
  if (tr?.kind.startsWith("slide")) {
    const d = seconds(Math.min(tr.duration, c.duration)),
      remaining = `(1-min(1,max(0,(t-${seconds(c.start)})/${d})))`;
    if (tr.kind === "slide-left") x += `+${rw}*${remaining}`;
    if (tr.kind === "slide-right") x += `-${rw}*${remaining}`;
    if (tr.kind === "slide-up") y += `+${rh}*${remaining}`;
    if (tr.kind === "slide-down") y += `-${rh}*${remaining}`;
  }
  return { x, y };
}
