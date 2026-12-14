import { gradientStyle } from "./backgrounds";
import type { Clip, Project, Rect } from "./index";
export type Backdrop = "solid" | "dusk" | "sand" | "forest" | "graphite";
export const backdropColors: Record<
  Exclude<Backdrop, "solid">,
  [string, string]
> = {
  dusk: ["#493c56", "#c37a73"],
  sand: ["#d7c5aa", "#a88c78"],
  forest: ["#193e36", "#728375"],
  graphite: ["#171a20", "#535964"],
};
export function backdropStyle(canvas: Project["canvas"]): string {
  if (canvas.gradient) return gradientStyle(canvas.gradient, canvas.width, canvas.height);
  const mode = canvas.backdrop || "solid";
  return mode === "solid"
    ? canvas.background
    : `linear-gradient(90deg, ${backdropColors[mode][0]}, ${backdropColors[mode][1]})`;
}
export function transitionProgress(clip: Clip, time: number): number {
  return clip.transition
    ? Math.max(
        0,
        Math.min(
          1,
          (time - clip.start) /
            Math.min(clip.transition.duration, clip.duration),
        ),
      )
    : 1;
}
export function transitionStyle(
  clip: Clip,
  time: number,
): { opacity?: number; transform?: string; clipPath?: string } {
  const t = clip.transition,
    progress = transitionProgress(clip, time);
  if (!t || progress >= 1) return {};
  if (t.kind === "fade") return { opacity: progress };
  const distance = (1 - progress) * 100;
  if (t.kind === "slide-left") return { transform: `translateX(${distance}%)` };
  if (t.kind === "slide-right")
    return { transform: `translateX(${-distance}%)` };
  if (t.kind === "slide-up") return { transform: `translateY(${distance}%)` };
  if (t.kind === "slide-down")
    return { transform: `translateY(${-distance}%)` };
  return {
    clipPath:
      t.kind === "wipe-left"
        ? `inset(0 0 0 ${distance}%)`
        : `inset(0 ${distance}% 0 0)`,
  };
}
export function frameGeometry(clip: Clip, width: number, height: number) {
  const a = clip.appearance || {},
    frame = a.shape === "circle" ? "none" : a.frame || "none",
    padding = Math.round(Math.min(width, height) * (a.padding || 0));
  let x = 0,
    y = 0,
    right = 0,
    bottom = 0;
  if (frame === "window")
    y = Math.max(1, Math.round(Math.min(32, height * 0.12)));
  if (frame === "browser")
    y = Math.max(1, Math.round(Math.min(48, height * 0.17)));
  if (frame === "macbook") {
    x = right = Math.round(width * 0.06);
    y = Math.round(height * 0.045);
    bottom = Math.round(height * 0.13);
  }
  if (frame === "iphone" || frame === "android") {
    x = right = Math.round(width * 0.045);
    y = bottom = Math.round(height * 0.035);
  }
  if (frame === "ipad") {
    x = right = Math.round(width * 0.05);
    y = bottom = Math.round(height * 0.045);
  }
  // A computed layout's soft shadow reaches ~3 blur deviations below its 28 px offset.
  const margin = a.elevation
    ? Math.ceil(150 * a.elevation)
    : Math.ceil(Math.min(width, height) * 0.12 * (a.shadow || 0));
  const radius =
    Math.min(width, height) *
    (a.cornerRadius ??
      (frame === "iphone" || frame === "android"
        ? 0.13
        : frame === "ipad"
          ? 0.09
          : frame !== "none" || a.shape === "rounded"
            ? 0.08
            : 0));
  return {
    content: {
      x: x + padding,
      y: y + padding,
      width: Math.max(1, width - x - right - 2 * padding),
      height: Math.max(1, height - y - bottom - 2 * padding),
    },
    margin,
    radius,
  };
}
export function frameHeightPx(
  clip: Clip,
  width: number,
  height: number,
): number {
  return frameGeometry(clip, width, height).content.y;
}
/** Preview-only: edge-to-edge unframed boxes overscan by 1 px so stage background never peeks at fractional sizes. */
export function isFullBleedBox(rect: Rect, clip: Clip, radius: number): boolean {
  return (
    Math.abs(rect.x) < 1e-4 &&
    Math.abs(rect.y) < 1e-4 &&
    Math.abs(rect.width - 1) < 1e-4 &&
    Math.abs(rect.height - 1) < 1e-4 &&
    !radius &&
    clip.appearance?.shape !== "circle" &&
    (!clip.appearance?.frame || clip.appearance.frame === "none") &&
    !clip.appearance?.padding
  );
}
export function shapeStyle(
  clip: Clip,
  width: number,
  height: number,
): { clipPath?: string; borderRadius?: string } {
  if (clip.appearance?.shape === "circle")
    return { clipPath: "circle(closest-side at 50% 50%)" };
  const r = frameGeometry(clip, width, height).radius;
  return r
    ? { borderRadius: clip.appearance?.corners === "top" ? `${r/width*100}% ${r/width*100}% 0 0 / ${r/height*100}% ${r/height*100}% 0 0` : `${(r / width) * 100}% / ${(r / height) * 100}%` }
    : {};
}
/** Two soft layers, like `0 28px 80px rgba(0,0,0,.42), 0 6px 18px rgba(0,0,0,.28)` at 1080p (× elevation). */
export const ELEVATION_SHADOWS = [
  { offset: 28, blur: 40, opacity: 0.42 },
  { offset: 6, blur: 9, opacity: 0.28 },
] as const;
/** The picture's outline inside its chrome image (margin included), as SVG markup. */
export function frameShape(clip: Clip, w: number, h: number): string {
  const { margin: m, radius: r } = frameGeometry(clip, w, h);
  if (clip.appearance?.shape === "circle") return `<circle cx="${m + w / 2}" cy="${m + h / 2}" r="${Math.min(w, h) / 2}"/>`;
  // Top corners only: the bottom stays square, so the shadow (and its mask) does not cut into the picture there.
  if (clip.appearance?.corners === "top" && r > 0)
    return `<path d="M ${m + r} ${m} H ${m + w - r} A ${r} ${r} 0 0 1 ${m + w} ${m + r} V ${m + h} H ${m} V ${m + r} A ${r} ${r} 0 0 1 ${m + r} ${m} Z"/>`;
  return `<rect x="${m}" y="${m}" width="${w}" height="${h}" rx="${r}"/>`;
}
/** Chrome around a picture: shadow, bezel, device details, stroke. `elevationShadow: false` leaves
 * out the elevation shadow so the export can blur it faster itself. */
export function frameSVG(clip: Clip, w: number, h: number, options: { elevationShadow?: boolean } = {}): string {
  const { content: c, margin: m, radius: r } = frameGeometry(clip, w, h),
    a = clip.appearance || {},
    frame = a.shape === "circle" ? "none" : a.frame || "none",
    sw = w + 2 * m,
    sh = h + 2 * m;
  const shape = frameShape(clip, w, h);
  const bounds = `<rect x="${m + c.x}" y="${m + c.y}" width="${c.width}" height="${c.height}" rx="${frame === "iphone" || frame === "android" || frame === "ipad" ? Math.max(0, r - c.x) : 0}" fill="black"/>`;
  let chrome = "";
  if (frame === "window" || frame === "browser") {
    const bar = frame === "window" ? c.y : Math.min(c.y * 0.45, 20),
      cy = m + bar * 0.5;
    chrome = ["#e87b70", "#d9bb73", "#81b38a"]
      .map(
        (color, i) =>
          `<circle cx="${m + bar * (0.7 + i * 0.65)}" cy="${cy}" r="${bar * 0.2}" fill="${color}"/>`,
      )
      .join("");
    if (frame === "browser")
      chrome += `<rect x="${m + w * 0.13}" y="${m + c.y * 0.48}" width="${w * 0.74}" height="${c.y * 0.36}" rx="${c.y * 0.12}" fill="#44474b"/>`;
  }
  if (frame === "macbook")
    chrome = `<path d="M ${m} ${m + h * 0.9} H ${m + w} L ${m + w * 0.95} ${m + h} H ${m + w * 0.05} Z" fill="#aaaeb3"/><rect x="${m + w * 0.39}" y="${m + h * 0.9}" width="${w * 0.22}" height="${h * 0.025}" rx="${h * 0.01}" fill="#73777d"/><circle cx="${m + w * 0.5}" cy="${m + c.y * 0.5}" r="${Math.max(1, h * 0.006)}" fill="#383e45"/>`;
  if (frame === "iphone")
    chrome = `<rect x="${m + w * 0.33}" y="${m + c.y + 3}" width="${w * 0.34}" height="${Math.max(3, h * 0.024)}" rx="${h * 0.012}" fill="#111216"/>`;
  if (frame === "android")
    chrome = `<circle cx="${m + w * 0.5}" cy="${m + c.y + Math.max(3, h * 0.016)}" r="${Math.max(2, w * 0.015)}" fill="#111216"/>`;
  if (frame === "ipad")
    chrome = `<circle cx="${m + w * 0.5}" cy="${m + c.y * 0.5}" r="${Math.max(1, w * 0.006)}" fill="#44474b"/>`;
  const e = a.elevation || 0,
    [soft, near] = ELEVATION_SHADOWS;
  const shadow = e
    ? options.elevationShadow === false
      ? ""
      : `<g fill="black" opacity="${soft.opacity}" filter="url(#soft)" transform="translate(0 ${soft.offset * e})">${shape}</g><g fill="black" opacity="${near.opacity}" filter="url(#near)" transform="translate(0 ${near.offset * e})">${shape}</g>`
    : a.shadow
      ? `<g fill="black" opacity="${a.shadow * 0.55}" filter="url(#shadow)">${shape}</g>`
      : "";
  // Thin 14% white line just inside the picture edge.
  const lw = Math.max(1, 1.5 * e),
    stroke = !e
      ? ""
      : a.shape === "circle"
        ? `<circle cx="${m + w / 2}" cy="${m + h / 2}" r="${Math.max(0, Math.min(w, h) / 2 - lw / 2)}" fill="none" stroke="white" stroke-opacity="0.14" stroke-width="${lw}"/>`
        : `<rect x="${m + lw / 2}" y="${m + lw / 2}" width="${Math.max(0, w - lw)}" height="${Math.max(0, h - lw)}" rx="${Math.max(0, r - lw / 2)}" fill="none" stroke="white" stroke-opacity="0.14" stroke-width="${lw}"/>`;
  const bezel =
    frame !== "none" || a.padding
      ? `<g fill="${frame === "window" || frame === "browser" ? "#292929" : "#151619"}" mask="url(#hole)">${shape}</g>`
      : "";
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${sw}" height="${sh}" viewBox="0 0 ${sw} ${sh}"><defs><filter id="shadow" x="-100%" y="-100%" width="300%" height="300%"><feGaussianBlur stdDeviation="${Math.max(0.1, m * 0.32)}"/></filter><filter id="soft" x="-100%" y="-100%" width="300%" height="300%"><feGaussianBlur stdDeviation="${Math.max(0.1, soft.blur * e)}"/></filter><filter id="near" x="-100%" y="-100%" width="300%" height="300%"><feGaussianBlur stdDeviation="${Math.max(0.1, near.blur * e)}"/></filter><mask id="hole"><rect width="100%" height="100%" fill="white"/>${bounds}</mask><mask id="outside"><rect width="100%" height="100%" fill="white"/><g fill="black">${shape}</g></mask><clipPath id="outer">${shape}</clipPath></defs><g mask="url(#outside)">${shadow}</g>${bezel}<g clip-path="url(#outer)">${chrome}</g>${stroke}</svg>`;
}
