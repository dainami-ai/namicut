// A style's screen look: the settings a pack gives screen recordings (background, window, camera bubble, zoom).
// Applying one is a single undoable command; the look file itself never edits workspace layouts.
import type { Gradient } from "./backgrounds";
import type { LayoutStyle } from "./layout-kinds";
import type { ZoomStyle } from "./zooms";

export type ScreenLookValue = { layoutStyle?: Partial<LayoutStyle>; gradient?: Gradient; zoomStyle?: Partial<ZoomStyle> };
export type ScreenLookSource = { styleId: string; version: string };

/** Turn a `namicut.screen-look/1` file into the command that applies it. */
export function screenLookCommand(look: any, source?: ScreenLookSource) {
  const a = look?.apply;
  if (!look || look.schema !== "namicut.screen-look/1" || !a || typeof a !== "object" || !(a.layoutStyle || a.gradient || a.zoomStyle))
    throw new Error("This screen look has no settings to apply");
  const value: ScreenLookValue = {};
  if (a.layoutStyle) value.layoutStyle = structuredClone(a.layoutStyle);
  if (a.gradient) value.gradient = structuredClone(a.gradient);
  if (a.zoomStyle) value.zoomStyle = structuredClone(a.zoomStyle);
  return { type: "screenLook" as const, value, ...(source ? { source } : {}) };
}
