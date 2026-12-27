import type { Project } from "./index";

export const wallpaperFormats = [
  "landscape",
  "portrait",
  "square",
  "social",
] as const;
export type WallpaperFormat = (typeof wallpaperFormats)[number];
export type WallpaperSelection = {
  id: string;
  version: number;
  assets: Record<WallpaperFormat, string>;
};
export type Gradient = {
  type: "linear" | "radial";
  angle: number;
  stops: { color: string; position: number }[];
  center?: { x: number; y: number };
};
export const backgroundFields = [
  "background",
  "backdrop",
  "backgroundAssetId",
  "wallpaperId",
  "gradient",
  "wallpaperSet",
] as const;
export function wallpaperFormat(
  width: number,
  height: number,
): WallpaperFormat {
  const ratios = {
    landscape: 16 / 9,
    portrait: 9 / 16,
    square: 1,
    social: 4 / 5,
  };
  return wallpaperFormats.reduce(
    (best, f) =>
      Math.abs(Math.log(width / height / ratios[f])) <
      Math.abs(Math.log(width / height / ratios[best]))
        ? f
        : best,
    "landscape",
  );
}
export function backgroundAsset(
  canvas: Project["canvas"],
): string | null | undefined {
  return (
    canvas.wallpaperSet?.assets[wallpaperFormat(canvas.width, canvas.height)] ||
    canvas.backgroundAssetId
  );
}
/** Both canvases draw the same background. */
export const sameBackground = (a: Project["canvas"], b: Project["canvas"]) =>
  backgroundFields.every((k) => a[k] === b[k] || JSON.stringify(a[k] ?? null) === JSON.stringify(b[k] ?? null));
export function validateGradient(g: Gradient): void {
  if (
    !g ||
    !["linear", "radial"].includes(g.type) ||
    !Number.isFinite(g.angle) ||
    g.angle < 0 ||
    g.angle > 360 ||
    !Array.isArray(g.stops) ||
    g.stops.length < 2 ||
    g.stops.length > 16
  )
    throw new Error("Invalid gradient");
  g.stops.forEach((s, i) => {
    if (
      !s ||
      !/^#[\da-f]{6}$/i.test(s.color) ||
      !Number.isFinite(s.position) ||
      s.position < 0 ||
      s.position > 1 ||
      (i > 0 && s.position < g.stops[i - 1].position)
    )
      throw new Error("Invalid gradient stop");
  });
  if (
    g.center &&
    ![g.center.x, g.center.y].every(
      (v) => Number.isFinite(v) && v >= 0 && v <= 1,
    )
  )
    throw new Error("Invalid gradient center");
}
export function validateBackground(
  v: { gradient?: Gradient | null; wallpaperSet?: WallpaperSelection | null },
  p: Project,
): void {
  if (v.gradient != null) validateGradient(v.gradient);
  const w = v.wallpaperSet;
  if (!w) return;
  if (
    typeof w.id !== "string" ||
    !/^\w[\w-]{0,79}$/.test(w.id) ||
    !Number.isSafeInteger(w.version) ||
    w.version < 1 ||
    !w.assets
  )
    throw new Error("Invalid wallpaper selection");
  for (const f of wallpaperFormats)
    if (!p.assets.some((a) => a.id === w.assets[f] && a.kind === "image"))
      throw new Error("Wallpaper image not found: " + f);
}
/** Identical SVG geometry/interpolation is used by Chromium and the export rasterizer. */
export function gradientSVG(g: Gradient, w: number, h: number): string {
  validateGradient(g);
  const t = (g.angle * Math.PI) / 180,
    dx = Math.sin(t),
    dy = -Math.cos(t),
    length = Math.abs(w * dx) + Math.abs(h * dy);
  const cx = (g.center?.x ?? 0.5) * w,
    cy = (g.center?.y ?? 0.5) * h;
  const r = Math.hypot(Math.max(cx, w - cx), Math.max(cy, h - cy));
  const tag = g.type === "linear" ? "linearGradient" : "radialGradient";
  const geometry =
    g.type === "linear"
      ? `x1="${w / 2 - (dx * length) / 2}" y1="${h / 2 - (dy * length) / 2}" x2="${w / 2 + (dx * length) / 2}" y2="${h / 2 + (dy * length) / 2}"`
      : `cx="${cx}" cy="${cy}" r="${r}"`;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}"><defs><${tag} id="g" gradientUnits="userSpaceOnUse" color-interpolation="sRGB" ${geometry}>${g.stops.map((s) => `<stop offset="${s.position}" stop-color="${s.color}"/>`).join("")}</${tag}></defs><rect width="${w}" height="${h}" fill="url(#g)"/></svg>`;
}
export function gradientStyle(g: Gradient, w: number, h: number) {
  return `url("data:image/svg+xml,${encodeURIComponent(gradientSVG(g, w, h))}")`;
}

export type BackgroundPreset = {
  id: string;
  name: string;
  kind: "gradient" | "color";
  color?: string;
  gradient?: Gradient;
};
export type BackgroundLibrary = {
  revision: number;
  presets: BackgroundPreset[];
};
export type PresetOperation =
  | { type: "save"; preset: BackgroundPreset }
  | { type: "delete"; id: string }
  | { type: "move"; id: string; to: number };
export function validatePreset(p: BackgroundPreset) {
  if (
    !p ||
    typeof p.id !== "string" ||
    !p.id ||
    p.id.length > 100 ||
    typeof p.name !== "string" ||
    !p.name.trim() ||
    p.name.length > 80
  )
    throw new Error("Give the preset a name (up to 80 characters)");
  if (p.kind === "gradient") validateGradient(p.gradient!);
  else if (p.kind !== "color" || !/^#[\da-f]{6}$/i.test(p.color || ""))
    throw new Error("Invalid preset colour");
}
export function changePresets(
  library: BackgroundLibrary,
  op: PresetOperation,
): BackgroundLibrary {
  const next = structuredClone(library),
    i = next.presets.findIndex(
      (p) => p.id === ("preset" in op ? op.preset.id : op.id),
    );
  if (op.type === "save") {
    validatePreset(op.preset);
    if (i < 0) {
      if (next.presets.length >= 500) throw new Error("Preset library is full");
      next.presets.push(structuredClone(op.preset));
    } else next.presets[i] = structuredClone(op.preset);
  } else {
    if (i < 0) throw new Error("Preset no longer exists");
    const [p] = next.presets.splice(i, 1);
    if (op.type === "move") {
      if (!Number.isInteger(op.to) || op.to < 0 || op.to > next.presets.length)
        throw new Error("Invalid preset position");
      next.presets.splice(op.to, 0, p);
    } else if (op.type !== "delete") throw new Error("Unknown preset action");
  }
  next.revision++;
  return next;
}
const colors = [
  "#F44336",
  "#E91E63",
  "#9C27B0",
  "#673AB7",
  "#3F51B5",
  "#2196F3",
  "#03A9F4",
  "#00BCD4",
  "#009688",
  "#4CAF50",
  "#8BC34A",
  "#CDDC39",
  "#FFEB3B",
  "#FFC107",
  "#FF9800",
  "#FF5722",
  "#795548",
  "#9E9E9E",
  "#607D8B",
  "#111111",
  "#FFFFFF",
];
const palettes = [
  ["Ash", "#606C88", "#3F4C6B"],
  ["Orchid", "#CC2B5E", "#753A88"],
  ["Ocean", "#36D1DC", "#5B86E5"],
  ["Sunrise", "#FF512F", "#F09819"],
  ["Mint", "#134E5E", "#71B280"],
  ["Pearl", "#E8DFF5", "#BCEAE4"],
  ["Ember", "#6F0000", "#FF512F"],
  ["Midnight", "#232526", "#414345"],
  ["Peach", "#FFAFBD", "#FFC3A0"],
  ["Aurora", "#00C9FF", "#92FE9D"],
  ["Violet", "#8E2DE2", "#4A00E0"],
  ["Sand", "#D7C5AA", "#A88C78"],
];
export function starterBackgroundLibrary(): BackgroundLibrary {
  return {
    revision: 0,
    presets: [
      ...palettes.map(([name, a, b], i) => ({
        id: "gradient-" + i,
        name,
        kind: "gradient" as const,
        gradient: {
          type: "linear" as const,
          angle: 135,
          stops: [
            { color: a, position: 0 },
            { color: b, position: 1 },
          ],
        },
      })),
      ...colors.map((color, i) => ({
        id: "color-" + i,
        name: color,
        kind: "color" as const,
        color,
      })),
    ],
  };
}
