import { punchScale } from "../../../packages/project-core/punch";
import { fullRect, type Clip, type Project, type Rect } from "../../../packages/project-core/index";
import { frameGeometry, isFullBleedBox, shapeStyle, transitionStyle } from "../../../packages/project-core/visuals";
/** A layer at one moment: the clip as evaluated then, its own time, and whether it shows. */
export type LayerFrame = { clip: Clip; time: number; hidden: boolean; warm: boolean | "paint" };

/** Where the clip's box and its fitted picture sit, in canvas pixels. */
export function layerBox(clip: Clip, asset: Project["assets"][number] | undefined, canvas: Project["canvas"], draft: Rect | null, cropping: boolean) {
  const rect = draft || clip.rect,
    crop = cropping ? fullRect() : clip.crop || fullRect();
  const aw = asset?.width || canvas.width,
    ah = asset?.height || canvas.height;
  const rw = rect.width * canvas.width,
    rh = rect.height * canvas.height,
    geometry = cropping
      ? { content: { x: 0, y: 0, width: rw, height: rh }, margin: 0, radius: 0 }
      : frameGeometry(clip, rw, rh),
    scale = (clip.fit === "cover" ? Math.max : Math.min)(
      geometry.content.width / (aw * crop.width),
      geometry.content.height / (ah * crop.height),
    );
  return { rect, crop, aw, ah, rw, rh, geometry, scale };
}

const pct = (value: number) => value * 100 + "%";

/**
 * The time-dependent styles of a layer, as page style values ("" = none). Same math as before it moved here:
 * transitionStyle and punchScale, which export shares.
 */
export function paintLayer(frame: LayerFrame, asset: Project["assets"][number] | undefined, canvas: Project["canvas"], draft: Rect | null, cropping: boolean) {
  const { clip, time, hidden, warm } = frame;
  const { rect, crop, aw, ah, rw, rh, geometry, scale } = layerBox(clip, asset, canvas, draft, cropping);
  const cw = geometry.content.width, ch = geometry.content.height;
  const layoutOpacity = (clip as Clip & { layoutOpacity?: number }).layoutOpacity ?? 1;
  const transition = transitionStyle(clip, time);
  const fullBleed = !draft && !cropping && isFullBleedBox(rect, clip, geometry.radius);
  const opacity = warm ? (warm === "paint" ? 0.002 : 0) : layoutOpacity < 1 ? layoutOpacity * (transition.opacity ?? 1) : transition.opacity;
  const shape = cropping ? {} : shapeStyle(clip, rw, rh);
  return {
    outer: {
      left: fullBleed ? "-1px" : pct(rect.x),
      top: fullBleed ? "-1px" : pct(rect.y),
      width: fullBleed ? "calc(100% + 2px)" : pct(rect.width),
      height: fullBleed ? "calc(100% + 2px)" : pct(rect.height),
      pointerEvents: hidden || asset?.kind === "audio" ? "none" : "",
      transform: transition.transform ?? "",
      clipPath: transition.clipPath ?? "",
      opacity: opacity === undefined ? "" : String(opacity),
      visibility: hidden && !warm ? "hidden" : "",
    },
    frame: { clipPath: shape.clipPath ?? "", borderRadius: shape.borderRadius ?? "" },
    content: { left: pct(geometry.content.x / rw), top: pct(geometry.content.y / rh), width: pct(cw / rw), height: pct(ch / rh) },
    image: {
      width: pct((aw * scale) / cw),
      height: pct((ah * scale) / ch),
      left: pct(((cw - aw * crop.width * scale) / 2 - aw * crop.x * scale) / cw),
      top: pct(((ch - ah * crop.height * scale) / 2 - ah * crop.y * scale) / ch),
    },
    punch: {
      transform: `scale(${punchScale(clip, time)})`,
      transformOrigin: `${(clip.punch?.originX ?? 0.5) * 100}% ${(clip.punch?.originY ?? 0.5) * 100}%`,
    },
  };
}
