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
  frameGeometry,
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
  return rasterSVG(
    frameSVG(clip, w, h),
    w + 2 * g.margin,
    h + 2 * g.margin,
    cache,
  );
}
export function alphaFilter(
  c: Clip,
  w: number,
  h: number,
  elapsed = 0,
  maskShape = true,
): string {
  const shape = c.appearance?.shape,
    rounded =
      shape === "rounded" ||
      !!c.appearance?.cornerRadius ||
      (!!c.appearance?.frame && c.appearance.frame !== "none");
  let mask = "1";
  if (maskShape && shape === "circle")
    mask = `lte(pow(X+0.5-W/2,2)+pow(Y+0.5-H/2,2),pow(min(W,H)/2,2))`;
  else if (maskShape && rounded) {
    const r = frameGeometry(c, w, h).radius;
    mask = `lte(pow(max(abs(X+0.5-W/2)-(W/2-${r}),0),2)+pow(max(abs(Y+0.5-H/2)-(H/2-${r}),0),2),${r * r})`;
    if(c.appearance?.corners==="top") mask=`if(gte(Y,${r}),1,${mask})`;
  }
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
