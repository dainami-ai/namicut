import { promises as fs } from "node:fs";
import path from "node:path";
import type { Clip, Project } from "../project-core/index";
import { seconds } from "../project-core/index";
import { backdropColors, frameHeightPx } from "../project-core/visuals";
import { binary, run } from "../project-core/store";
export async function backdropFile(
  canvas: Project["canvas"],
  cache: string,
): Promise<string | null> {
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
  const file = path.join(cache, "backdrop.ppm");
  await fs.writeFile(
    file,
    Buffer.concat([Buffer.from(`P6\n${w} ${h}\n255\n`), pixels]),
  );
  return file;
}
export async function chromeFile(
  clip: Clip,
  w: number,
  h: number,
  cache: string,
): Promise<string | null> {
  const bar = frameHeightPx(clip, w, h);
  if (!bar) return null;
  const raw = path.join(cache, `chrome-${w}-${h}.rgba`),
    file = path.join(cache, `chrome-${w}-${h}.png`);
  if (
    await fs.stat(file).then(
      (s) => s.size > 0,
      () => false,
    )
  )
    return file;
  const pixels = Buffer.alloc(w * h * 4),
    colors = [
      [232, 123, 112],
      [217, 187, 115],
      [129, 179, 138],
    ];
  for (let y = 0; y < bar; y++)
    for (let x = 0; x < w; x++) {
      let color = [41, 41, 41];
      for (let k = 0; k < 3; k++)
        if (
          Math.hypot(
            x + 0.5 - (bar * 0.7 + k * bar * 0.65),
            y + 0.5 - bar * 0.5,
          ) <=
          bar * 0.2
        )
          color = colors[k];
      const i = (y * w + x) * 4;
      pixels[i] = color[0];
      pixels[i + 1] = color[1];
      pixels[i + 2] = color[2];
      pixels[i + 3] = 255;
    }
  await fs.writeFile(raw, pixels);
  await run(binary("ffmpeg"), [
    "-hide_banner",
    "-loglevel",
    "error",
    "-y",
    "-f",
    "rawvideo",
    "-pixel_format",
    "rgba",
    "-video_size",
    `${w}x${h}`,
    "-i",
    raw,
    "-frames:v",
    "1",
    file,
  ]);
  return file;
}
export function alphaFilter(c: Clip, w: number, h: number): string {
  const shape = c.appearance?.shape,
    rounded = shape === "rounded" || c.appearance?.frame === "window";
  let mask = "1";
  if (shape === "circle")
    mask = `lte(pow(X+0.5-W/2,2)+pow(Y+0.5-H/2,2),pow(min(W,H)/2,2))`;
  else if (rounded) {
    const r = Math.min(w, h) * 0.08;
    mask = `lte(pow(max(abs(X+0.5-W/2)-(W/2-${r}),0),2)+pow(max(abs(Y+0.5-H/2)-(H/2-${r}),0),2),${r * r})`;
  }
  const t = c.transition;
  if (t?.kind.startsWith("wipe")) {
    const d = seconds(Math.min(t.duration, c.duration)),
      p = `min(1,max(0,T/${d}))`;
    mask += t.kind === "wipe-left" ? `*gte(X,W*(1-${p}))` : `*lt(X,W*${p})`;
  }
  return mask === "1"
    ? ""
    : `,geq=r='r(X,Y)':g='g(X,Y)':b='b(X,Y)':a='alpha(X,Y)*(${mask})'`;
}
export function transitionFilter(c: Clip): string {
  return c.transition?.kind === "fade"
    ? `,fade=t=in:st=0:d=${seconds(Math.min(c.transition.duration, c.duration))}:alpha=1`
    : "";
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
