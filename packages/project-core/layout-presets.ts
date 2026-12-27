import { backgroundFields } from "./backgrounds";
import {
  fullRect,
  type Project,
  type LayoutSegment,
  type LayoutSource,
} from "./index";
import { evaluatedClip } from "./layouts";
import { kindLabel, isPortrait, type LayoutKind } from "./layout-kinds";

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
export const backgroundKeys = backgroundFields;
export function hasBackgroundOverride(l?: Partial<LayoutSegment>) {
  return !!l && backgroundKeys.some((k) => l[k] !== undefined);
}
export { layoutGaps } from "./layouts";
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
/** Older preset IDs map onto the four computed kinds. */
const presetKinds: Record<LayoutPresetId, LayoutKind | "auto"> = {
  auto: "auto",
  camera: "camera",
  screen: "screen",
  inset: "screen",
  rectangle: "bubble",
  circle: "bubble",
  rounded: "bubble",
  side: "side",
};
/** Which kinds this time range can show, by the sources present. */
export function availableKinds(p: Project, at: number, end: number) {
  const screen = !!layoutSourceClip(p, "screen", at, end),
    camera = !!layoutSourceClip(p, "camera", at, end);
  return {
    screen,
    bubble: screen && camera,
    side: screen && camera,
    camera,
  } satisfies Record<LayoutKind, boolean>;
}
export function makeLayoutPreset(
  p: Project,
  requested: LayoutPresetId | LayoutKind,
  at: number,
  end: number,
): Partial<LayoutSegment> {
  const can = availableKinds(p, at, end);
  const mapped = requested in presetKinds ? presetKinds[requested as LayoutPresetId] : (requested as LayoutKind);
  const kind: LayoutKind =
    mapped === "auto" ? (can.bubble ? "bubble" : can.screen ? "screen" : "camera") : mapped;
  if (!can[kind])
    throw new Error(
      kind === "camera"
        ? "No camera in this section"
        : kind === "screen"
          ? "No screen in this section"
          : "This layout needs its screen and camera sources in this section",
    );
  return { name: kindLabel(kind, isPortrait(p.canvas)), kind };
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
/** Mac: Ctrl+A = Select, Ctrl+S = Split (blade). Elsewhere V and B, because Ctrl+A and Ctrl+S mean Select all and Save.
 * Esc = Select everywhere. They work anywhere in the editor; the caller skips text
 * fields. Cmd+A stays "select all" (transcript words). */
export function timelineToolShortcut(e: {
  key: string;
  ctrlKey: boolean;
  metaKey: boolean;
  altKey: boolean;
  shiftKey: boolean;
}, mac = true) {
  if (e.altKey || e.shiftKey) return null;
  if (e.key === "Escape" && !e.ctrlKey && !e.metaKey) return "select";
  if (e.metaKey || e.ctrlKey !== mac) return null;
  if (!mac) return e.key.toLowerCase() === "v" ? "select" : e.key.toLowerCase() === "b" ? "blade" : null;
  if (e.key.toLowerCase() === "a") return "select";
  if (e.key.toLowerCase() === "s") return "blade";
  return null;
}
