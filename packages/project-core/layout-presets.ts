import {
  fullRect,
  type Project,
  type LayoutSegment,
  type LayoutSource,
  type Clip,
} from "./index";
import { evaluatedClip } from "./layouts";

export const layoutPresets = [
  { id: "auto", name: "Auto" },
  { id: "camera", name: "Camera" },
  { id: "screen", name: "Screen · fill" },
  { id: "inset", name: "Screen · inset" },
  { id: "rectangle", name: "Corner · rectangle" },
  { id: "circle", name: "Corner · circle" },
  { id: "rounded", name: "Corner · rounded" },
  { id: "side", name: "Side by side" },
] as const;
export type LayoutPresetId = (typeof layoutPresets)[number]["id"];
export const backgroundKeys = [
  "background",
  "backdrop",
  "wallpaperId",
  "backgroundAssetId",
] as const;
export function hasBackgroundOverride(l?: Partial<LayoutSegment>) {
  return !!l && backgroundKeys.some((k) => l[k] !== undefined);
}
export function layoutGaps(p: Project, end: number) {
  let start = 0;
  const gaps: { start: number; duration: number }[] = [];
  for (const l of [...(p.layouts || [])].sort((a, b) => a.start - b.start)) {
    if (l.start > start && start < end)
      gaps.push({ start, duration: Math.min(l.start, end) - start });
    start = Math.max(start, l.start + l.duration);
  }
  if (start < end) gaps.push({ start, duration: end - start });
  return gaps;
}
/** Resolve the occurrence in this section, never an unrelated first take. */
export function layoutSourceClip(
  p: Project,
  source: "screen" | "camera",
  at: number,
  end = at + 1,
) {
  const track = source === "screen" ? "video" : "camera";
  const clips = p.clips.filter((c) => c.trackId === track);
  return (
    clips.find((c) => c.start <= at && c.start + c.duration > at) ||
    clips
      .filter((c) => c.start < end && c.start + c.duration > at)
      .sort((a, b) => a.start - b.start)[0]
  );
}
export function resolvedLayoutSource(
  p: Project,
  source: "screen" | "camera",
  at: number,
  end?: number,
): LayoutSource {
  const c = layoutSourceClip(p, source, at, end);
  const v = c ? evaluatedClip(p, c, Math.max(at, c.start)) : undefined;
  return {
    rect: v?.rect || fullRect(),
    crop: v?.crop,
    fit: v?.fit || "cover",
    appearance: v?.appearance,
    visible: v?.layoutVisible !== false,
  };
}
const plain: Clip["appearance"] = {
  shape: "rectangle",
  frame: "none",
  padding: 0,
  shadow: 0,
  cornerRadius: 0,
};
export function makeLayoutPreset(
  p: Project,
  requested: LayoutPresetId,
  at: number,
  end: number,
): Partial<LayoutSegment> {
  const hasScreen = !!layoutSourceClip(p, "screen", at, end),
    hasCamera = !!layoutSourceClip(p, "camera", at, end);
  const id =
    requested === "auto"
      ? hasScreen && hasCamera
        ? "circle"
        : hasScreen
          ? "screen"
          : "camera"
      : requested;
  if (
    (id !== "camera" && !hasScreen) ||
    (!["screen", "inset"].includes(id) && !hasCamera)
  )
    throw new Error(
      id === "camera"
        ? "No camera in this section"
        : "This layout needs its screen and camera sources in this section",
    );
  const screen: LayoutSource = {
    ...resolvedLayoutSource(p, "screen", at, end),
    rect: fullRect(),
    fit: "cover",
    visible: id !== "camera",
    appearance: { ...plain },
  };
  const camera: LayoutSource = {
    ...resolvedLayoutSource(p, "camera", at, end),
    rect: fullRect(),
    fit: "cover",
    visible: !["screen", "inset"].includes(id),
    appearance: { ...plain },
  };
  if (!["screen", "camera"].includes(id)) {
    screen.rect = { x: 0.06, y: 0.06, width: 0.88, height: 0.88 };
    screen.fit = "contain";
    screen.appearance = {
      ...plain,
      shape: "rounded",
      cornerRadius: 0.02,
      shadow: 0.35,
    };
  }
  if (["rectangle", "circle", "rounded"].includes(id)) {
    const aspect = p.canvas.width / p.canvas.height,
      width = Math.min(0.26, 0.32 / aspect),
      height = width * aspect;
    camera.rect = { x: 0.96 - width, y: 0.94 - height, width, height };
    camera.appearance = {
      ...plain,
      shape: id as "rectangle" | "circle" | "rounded",
      cornerRadius: id === "rounded" ? 0.18 : 0,
      shadow: 0.3,
    };
  }
  if (id === "side") {
    screen.rect = { x: 0.04, y: 0.08, width: 0.59, height: 0.84 };
    camera.rect = { x: 0.67, y: 0.08, width: 0.29, height: 0.84 };
    camera.appearance = { ...plain, shape: "rounded", cornerRadius: 0.03 };
  }
  return {
    name: layoutPresets.find((v) => v.id === requested)!.name,
    screen,
    camera,
  };
}
export function squareSource(
  source: LayoutSource,
  aspect: number,
): LayoutSource {
  const r = source.rect,
    size = Math.min(r.width, r.height / aspect);
  return {
    ...source,
    rect: {
      x: r.x + (r.width - size) / 2,
      y: r.y + (r.height - size * aspect) / 2,
      width: size,
      height: size * aspect,
    },
  };
}
/** Snap to a real project frame; reject edges instead of emitting zero-length cuts. */
export function bladeTime(
  start: number,
  duration: number,
  offsetPixels: number,
  zoom: number,
  fps: number,
): number | null {
  if (!(zoom > 0 && fps > 0) || !Number.isFinite(offsetPixels)) return null;
  const at = Math.round(
    (Math.round(((start + (offsetPixels / zoom) * 1e6) * fps) / 1e6) * 1e6) /
      fps,
  );
  return at > start && at < start + duration ? at : null;
}
export function timelineToolShortcut(
  e: {
    key: string;
    ctrlKey: boolean;
    metaKey: boolean;
    altKey: boolean;
    shiftKey: boolean;
  },
  timelineFocused: boolean,
) {
  if (e.altKey || e.shiftKey) return null;
  if (e.key === "Escape") return "select";
  if (!timelineFocused) return null;
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "b") return "blade";
  if (e.ctrlKey && !e.metaKey && e.key.toLowerCase() === "a") return "select";
  return null;
}
