import sharp from "sharp";
import { promises as fs } from "node:fs";
import path from "node:path";
import type { Clip } from "../project-core/index";
import { seconds, uid } from "../project-core/index";
import { frameGeometry } from "../project-core/visuals";
import { evaluateEffects, drawnOf } from "../project-core/effects";
import type { Mask } from "../project-core/masks";
import { shapePng } from "./effect-filter";
import { chromeFile, shapeAlpha } from "./export-visuals";

export type GlideClip = Clip & { layoutVisible?: boolean; layoutOpacity?: number };

/**
 * One layer for a clip while its layout glides, whatever the number of frames: the clip's own
 * stream is scaled and placed per frame by time expressions, and its shape mask and chrome
 * (shadow, stroke, opacity) come from one picture sequence each. Geometry per frame is the
 * same as a fixed piece at that frame: box at round(rect × canvas), shape/radius from
 * frameGeometry, cover-cropped source, punch, wipe/fade/slide, layout opacity and the zoom, slide,
 * crop and fade effects. Colour, blur and the clip's masks go on this layer in export.ts.
 */
export async function glideLayer(o: {
  frames: { at: number; clip: GlideClip }[];
  canvas: { width: number; height: number };
  fps: number;
  /** Timeline time (µs) of output frame 0. */
  offset: number;
  cache: string;
}) {
  const { width: w, height: h } = o.canvas,
    clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));
  const frames = o.frames.map(({ at, clip: c }) => {
    const rw = Math.max(2, Math.round(c.rect.width * w)),
      rh = Math.max(2, Math.round(c.rect.height * h)),
      geometry = frameGeometry(c, rw, rh),
      t = c.transition,
      d = t ? seconds(Math.min(t.duration, c.duration)) : 0,
      progress = d ? clamp(seconds(at - c.start) / d, 0, 1) : 1;
    let x = Math.round(c.rect.x * w),
      y = Math.round(c.rect.y * h);
    // Slide transitions move the whole picture, like overlayPosition().
    if (t?.kind === "slide-left") x += rw * (1 - progress);
    if (t?.kind === "slide-right") x -= rw * (1 - progress);
    if (t?.kind === "slide-up") y += rh * (1 - progress);
    if (t?.kind === "slide-down") y -= rh * (1 - progress);
    const fx = evaluateEffects(c, at);
    x = Math.round(x + fx.slide.x * w);
    y = Math.round(y + fx.slide.y * h);
    const opacity = (c.layoutOpacity ?? 1) * (t?.kind === "fade" ? progress : 1) * clamp(fx.opacity, 0, 1);
    return { at, c, trim: fx.crop, rw, rh, geometry, x, y, opacity, progress, visible: c.layoutVisible !== false && opacity > 0 };
  });
  const shown = frames.filter((f) => f.visible);
  if (!shown.length) return null;
  // The layer covers every box and shadow of the glide, inside the canvas.
  const left = clamp(Math.floor(Math.min(...shown.map((f) => f.x - f.geometry.margin))), 0, w - 2),
    top = clamp(Math.floor(Math.min(...shown.map((f) => f.y - f.geometry.margin))), 0, h - 2),
    right = clamp(Math.ceil(Math.max(...shown.map((f) => f.x + f.rw + f.geometry.margin))), left + 2, w),
    bottom = clamp(Math.ceil(Math.max(...shown.map((f) => f.y + f.rh + f.geometry.margin))), top + 2, h),
    bw = right - left,
    bh = bottom - top;
  // Read the source once, cropped to every frame's source region together.
  const crops = shown.map((f) => f.c.crop || { x: 0, y: 0, width: 1, height: 1 }),
    ux = Math.min(...crops.map((r) => r.x)),
    uy = Math.min(...crops.map((r) => r.y)),
    union = {
      x: ux,
      y: uy,
      width: Math.max(...crops.map((r) => r.x + r.width)) - ux,
      height: Math.max(...crops.map((r) => r.y + r.height)) - uy,
    };
  const dir = path.join(o.cache, "glide-" + uid());
  await fs.mkdir(dir, { recursive: true });
  // Per frame: the union picture is iw×ih; its scale and placement follow the frame's box.
  const values = { A: [] as number[], B: [] as number[], KX: [] as number[], KY: [] as number[], PX: [] as number[], PY: [] as number[], QX: [] as number[], QY: [] as number[] };
  let last = shown[0];
  for (let i = 0; i < frames.length; i++) {
    const f = frames[i].visible ? frames[i] : last;
    last = f;
    const { content: g } = f.geometry,
      crop = f.c.crop || { x: 0, y: 0, width: 1, height: 1 },
      // Zoom effect (or old punch): the fitted picture grows to ceil(g × s) and is cropped back about its origin.
      zoomed = drawnOf(f.c, "zoom").length > 0,
      z = evaluateEffects(f.c, f.at).zoom,
      sw = zoomed ? Math.ceil(g.width * z.scale) : g.width,
      sh = zoomed ? Math.ceil(g.height * z.scale) : g.height,
      ox = z.originX,
      oy = z.originY;
    // Scale factor f = max (cover) or min (contain) of A/iw and B/ih fits the frame's crop to g.
    values.A.push((g.width * union.width) / crop.width);
    values.B.push((g.height * union.height) / crop.height);
    values.KX.push(sw / g.width);
    values.KY.push(sh / g.height);
    // Left edge of the scaled union picture = PX + w × QX (w = its scaled width), relative to the layer.
    values.PX.push(f.x - left + g.x + (sw / g.width) * (g.width / 2) - (sw - g.width) * ox);
    values.PY.push(f.y - top + g.y + (sh / g.height) * (g.height / 2) - (sh - g.height) * oy);
    values.QX.push(-(crop.width / 2 + crop.x - union.x) / union.width);
    values.QY.push(-(crop.height / 2 + crop.y - union.y) / union.height);
  }
  // Mask (shape × content × wipe, adjusted for opacity under the chrome) and chrome per frame.
  // Each rasterizes a blurred shadow (most of a glide's preparation): four at a time.
  const chromes: (string | null)[] = new Array(frames.length).fill(null);
  for (let i = 0; i < frames.length; i += 4)
    await Promise.all(frames.slice(i, i + 4).map(async (f, k) => {
      if (f.visible) chromes[i + k] = await chromeFile(f.c, f.rw, f.rh, o.cache);
    }));
  const chromed = chromes.some(Boolean);
  for (let i = 0; i < frames.length; i++) {
    const f = frames[i],
      mask = Buffer.alloc(bw * bh * 2),
      chrome = Buffer.alloc(chromed ? bw * bh * 4 : 0);
    for (let p = 0; p < bw * bh; p++) mask[p * 2] = 255;
    if (f.visible) {
      const { content: g, margin: m } = f.geometry,
        shape = shapeAlpha(f.c, f.rw, f.rh),
        kind = f.c.transition?.kind,
        wipeLeft = kind === "wipe-left",
        wipe = !!kind?.startsWith("wipe"),
        trimmed = Object.values(f.trim).some(Boolean),
        mw = f.rw + 2 * m;
      let raw: Buffer | null = null,
        cw = 0;
      if (chromes[i]) {
        const image = await sharp(chromes[i]!).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
        raw = image.data;
        cw = image.info.width;
      }
      // Chrome covers the box plus its margin; the picture only the box.
      const x0 = f.x - m - left,
        y0 = f.y - m - top;
      for (let Y = Math.max(0, y0); Y < Math.min(bh, y0 + f.rh + 2 * m); Y++)
        for (let X = Math.max(0, x0); X < Math.min(bw, x0 + mw); X++) {
          const mx = X - x0,
            my = Y - y0,
            wiped = wipe && !(wipeLeft ? mx >= mw * (1 - f.progress) : mx < mw * f.progress),
            o2 = wiped ? 0 : f.opacity,
            q = Y * bw + X;
          let ac = 0;
          const bx = mx - m,
            by = my - m;
          if (trimmed && (bx < f.rw * f.trim.left || bx >= f.rw * (1 - f.trim.right) || by < f.rh * f.trim.top || by >= f.rh * (1 - f.trim.bottom))) continue;
          if (raw) {
            const k = (my * cw + mx) * 4;
            ac = raw[k + 3] / 255;
            chrome[q * 4] = raw[k];
            chrome[q * 4 + 1] = raw[k + 1];
            chrome[q * 4 + 2] = raw[k + 2];
            chrome[q * 4 + 3] = Math.round(raw[k + 3] * o2);
          }
          if (bx < g.x || by < g.y || bx >= g.x + g.width || by >= g.y + g.height) continue;
          if (shape && !shape[by * f.rw + bx]) continue;
          // Chrome drawn over the picture, then both faded by o: the picture's alpha under
          // chrome of alpha ac becomes o(1-ac)/(1-o·ac) so the result equals fading the composite.
          const under = 1 - o2 * ac;
          mask[q * 2 + 1] = under > 0 ? Math.round((255 * o2 * (1 - ac)) / under) : 0;
        }
    }
    await sharp(mask, { raw: { width: bw, height: bh, channels: 2 } })
      .png({ compressionLevel: 1, adaptiveFiltering: false })
      .toFile(path.join(dir, `mask-${String(i).padStart(5, "0")}.png`));
    if (chromed)
      await sharp(chrome, { raw: { width: bw, height: bh, channels: 4 } })
        .png({ compressionLevel: 1, adaptiveFiltering: false })
        .toFile(path.join(dir, `chrome-${String(i).padStart(5, "0")}.png`));
  }
  // Output frame index of each glide frame; switch values halfway between frames.
  const index = frames.map((f) => Math.round((seconds(f.at - o.offset) * o.fps))),
    lookup = (v: number[]): string => {
      const tree = (lo: number, hi: number): string => {
        if (lo === hi) return String(+v[lo].toFixed(6));
        const mid = (lo + hi + 1) >> 1;
        return `if(lt(t,${((index[mid] - 0.5) / o.fps).toFixed(6)}),${tree(lo, mid - 1)},${tree(mid, hi)})`;
      };
      return tree(0, v.length - 1);
    };
  const L = Object.fromEntries(Object.entries(values).map(([k, v]) => [k, lookup(v)])) as Record<keyof typeof values, string>,
    pattern = (name: string) => path.join(dir.replace(/%/g, "%%"), `${name}-%05d.png`);
  return {
    /** Where the layer sits on the canvas, and its size. */
    left,
    top,
    width: bw,
    height: bh,
    /** Output frame index of the first glide frame and the number of frames. */
    first: index[0],
    count: frames.length,
    crop: `crop=iw*${union.width}:ih*${union.height}:iw*${union.x}:ih*${union.y}:exact=1`,
    scale: `scale=w='ceil(iw*${frames[0].c.fit === "cover" ? "max" : "min"}((${L.A})/iw,(${L.B})/ih)*(${L.KX}))':h='ceil(ih*${frames[0].c.fit === "cover" ? "max" : "min"}((${L.A})/iw,(${L.B})/ih)*(${L.KY}))':eval=frame`,
    x: `floor(${L.PX}+w*(${L.QX})+0.5)`,
    y: `floor(${L.PY}+h*(${L.QY})+0.5)`,
    mask: pattern("mask"),
    chrome: chromed ? pattern("chrome") : undefined,
    /** Shape masks drawn on each frame's own box, as one gray picture sequence. */
    async shapes(masks: Mask[], combine: "alpha" | "max") {
      const name = `shapes-${uid()}`;
      for (let i = 0; i < frames.length; i++) {
        const f = frames[i], gray = Buffer.alloc(bw * bh);
        if (f.visible) {
          const box = await sharp(await shapePng(masks, f.rw, f.rh, o.cache, combine)).extractChannel(0).raw().toBuffer(), x0 = f.x - left, y0 = f.y - top;
          for (let y = Math.max(0, -y0); y < Math.min(f.rh, bh - y0); y++)
            for (let x = Math.max(0, -x0); x < Math.min(f.rw, bw - x0); x++) gray[(y + y0) * bw + x + x0] = box[y * f.rw + x];
        }
        await sharp(gray, { raw: { width: bw, height: bh, channels: 1 } }).png({ compressionLevel: 1 }).toFile(path.join(dir, `${name}-${String(i).padStart(5, "0")}.png`));
      }
      return pattern(name);
    },
  };
}
