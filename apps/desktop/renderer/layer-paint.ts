import { evaluateEffects } from "../../../packages/project-core/effects";
import { fullRect, type Clip, type Project, type Rect } from "../../../packages/project-core/index";
import { frameGeometry, isFullBleedBox, shapeStyle, transitionProgress, transitionStyle } from "../../../packages/project-core/visuals";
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

type Box = { x: number; y: number; width: number; height: number };

/**
 * A layer's look at one moment as numbers, in canvas pixels: the same math the page styles below and export use
 * (layerBox/frameGeometry, transitionStyle, punchScale, shapeStyle). The new player's compositor draws these.
 */
export type LayerGeometry = {
  /** The clip's box, moved by a slide transition. */
  box: Box;
  /** Where the picture may show inside the box (device frames and padding leave a border). */
  content: Box;
  /** The whole fitted source picture (before crop), punch-in applied. */
  image: Box;
  /** A wipe transition's visible part (x0, y0, x1, y1); null when no wipe runs. */
  clip: [number, number, number, number] | null;
  /** 0..1; 0 when hidden. */
  opacity: number;
  /** Corner radius in pixels (round corners, or top corners only), or a circle. */
  radius: number;
  topCorners: boolean;
  circle: boolean;
  /** Computed-layout soft shadow and stroke (× 1080p), the plain shadow amount, and its blur margin. */
  elevation: number;
  shadow: number;
  margin: number;
  /** Device frame or padding: the page draws the chrome (bezel, bars, shadow) above the picture. */
  chrome: boolean;
  /** For the page styles: the box before the slide, the source crop and fitted scale, punch. */
  base: ReturnType<typeof layerBox>;
  /** Blur sigma (canvas px) and weight; colour brightness, contrast, saturation and weight (effects.ts). */
  blur: [number, number];
  colour: [number, number, number, number];
  fx: ReturnType<typeof evaluateEffects>;
  punch: { scale: number; originX: number; originY: number };
  transition: ReturnType<typeof transitionStyle>;
  layoutOpacity: number;
};

export function layerFrame(frame: LayerFrame, asset: Project["assets"][number] | undefined, canvas: Project["canvas"], draft: Rect | null = null, cropping = false): LayerGeometry {
  const { clip, time, hidden } = frame;
  const base = layerBox(clip, asset, canvas, draft, cropping);
  const { rect, crop, aw, ah, rw, rh, geometry, scale } = base;
  const cw = geometry.content.width, ch = geometry.content.height;
  const layoutOpacity = (clip as Clip & { layoutOpacity?: number }).layoutOpacity ?? 1;
  const transition = transitionStyle(clip, time);
  const fx = evaluateEffects(clip, time);
  // Slides move the box by a share of its own size; wipes show part of it (visuals.ts, same progress).
  const t = clip.transition, progress = transitionProgress(clip, time), d = progress < 1 ? 1 - progress : 0;
  const dx = (t?.kind === "slide-left" ? d * rw : t?.kind === "slide-right" ? -d * rw : 0) + fx.slide.x * canvas.width,
    dy = (t?.kind === "slide-up" ? d * rh : t?.kind === "slide-down" ? -d * rh : 0) + fx.slide.y * canvas.height;
  const x = rect.x * canvas.width + dx, y = rect.y * canvas.height + dy;
  const box = { x, y, width: rw, height: rh };
  const clipBox: [number, number, number, number] | null = d && (t?.kind === "wipe-left" || t?.kind === "wipe-right") ? [x, y, x + rw, y + rh] : null;
  if (clipBox && t?.kind === "wipe-left") clipBox[0] = x + d * rw;
  if (clipBox && t?.kind === "wipe-right") clipBox[2] = x + rw - d * rw;
  // A crop effect trims the box's edges (a visible part, like a wipe).
  const cr = fx.crop, cropped = cr.left || cr.top || cr.right || cr.bottom;
  let visible = clipBox;
  if (cropped) {
    const c = [x + cr.left * rw, y + cr.top * rh, x + rw - cr.right * rw, y + rh - cr.bottom * rh];
    visible = clipBox ? [Math.max(clipBox[0], c[0]), Math.max(clipBox[1], c[1]), Math.min(clipBox[2], c[2]), Math.min(clipBox[3], c[3])] : c as [number, number, number, number];
  }
  const content = { x: x + geometry.content.x, y: y + geometry.content.y, width: cw, height: ch };
  const iw = aw * scale, ih = ah * scale;
  const ix = content.x + (cw - aw * crop.width * scale) / 2 - aw * crop.x * scale,
    iy = content.y + (ch - ah * crop.height * scale) / 2 - ah * crop.y * scale;
  const punch = { scale: fx.zoom.scale, originX: fx.zoom.originX, originY: fx.zoom.originY };
  // The punch scales the fitted picture about its origin (a point of the picture), like the page's transform.
  const ox = ix + punch.originX * iw, oy = iy + punch.originY * ih;
  const image = { x: ox + (ix - ox) * punch.scale, y: oy + (iy - oy) * punch.scale, width: iw * punch.scale, height: ih * punch.scale };
  const a = cropping ? {} : clip.appearance || {};
  const opacity = hidden ? 0 : layoutOpacity * (transition.opacity ?? 1) * fx.opacity;
  const px = canvas.height / 1080;
  return {
    box, content, image, clip: visible, opacity,
    radius: cropping || a.shape === "circle" ? 0 : geometry.radius,
    topCorners: a.corners === "top",
    circle: a.shape === "circle",
    elevation: a.elevation || 0,
    shadow: a.elevation ? 0 : a.shadow || 0,
    margin: geometry.margin,
    chrome: !cropping && ((a.shape !== "circle" && !!a.frame && a.frame !== "none") || !!a.padding),
    base, punch, transition, layoutOpacity,
    blur: fx.blur ? [fx.blur.amount * px, fx.blur.weight] : [0, 0],
    colour: fx.colour ? [fx.colour.brightness, fx.colour.contrast, fx.colour.saturation, fx.colour.weight] : [0, 1, 1, 0],
    fx,
  };
}

const pct = (value: number) => value * 100 + "%";

/**
 * The time-dependent styles of a layer, as page style values ("" = none): the page adapter of layerFrame().
 */
export function paintLayer(frame: LayerFrame, asset: Project["assets"][number] | undefined, canvas: Project["canvas"], draft: Rect | null, cropping: boolean, imageByTransform = false) {
  const { clip, hidden, warm } = frame;
  const g = layerFrame(frame, asset, canvas, draft, cropping);
  const { rect, crop, aw, ah, rw, rh, geometry, scale } = g.base;
  const cw = geometry.content.width, ch = geometry.content.height;
  const { layoutOpacity, transition } = g;
  const fullBleed = !draft && !cropping && isFullBleedBox(rect, clip, geometry.radius);
  const opacity = warm ? (warm === "paint" ? 0.002 : 0) : layoutOpacity < 1 ? layoutOpacity * (transition.opacity ?? 1) : transition.opacity;
  const shape = cropping ? {} : shapeStyle(clip, rw, rh);
  // HTML overlays move in element units. The track is expressed in canvas units.
  const { x, y } = g.fx.slide;
  const slide = clip.motionId && (x || y) ? `translate(${pct(x / rect.width)}, ${pct(y / rect.height)})` : "";
  return {
    outer: {
      left: fullBleed ? "-1px" : pct(rect.x),
      top: fullBleed ? "-1px" : pct(rect.y),
      width: fullBleed ? "calc(100% + 2px)" : pct(rect.width),
      height: fullBleed ? "calc(100% + 2px)" : pct(rect.height),
      pointerEvents: hidden || asset?.kind === "audio" ? "none" : "",
      transform: slide && transition.transform ? slide + " " + transition.transform : slide || transition.transform || "",
      clipPath: transition.clipPath ?? "",
      opacity: opacity === undefined ? "" : String(opacity),
      visibility: hidden && !warm ? "hidden" : "",
    },
    frame: { clipPath: shape.clipPath ?? "", borderRadius: shape.borderRadius ?? "" },
    content: { left: pct(geometry.content.x / rw), top: pct(geometry.content.y / rh), width: pct(cw / rw), height: pct(ch / rh) },
    image: imageByTransform ? imageTransform(clip.fit, aw, ah, cw, ch, crop, scale) : {
      width: pct((aw * scale) / cw),
      height: pct((ah * scale) / ch),
      left: pct(((cw - aw * crop.width * scale) / 2 - aw * crop.x * scale) / cw),
      top: pct(((ch - ah * crop.height * scale) / 2 - ah * crop.y * scale) / ch),
      transform: "",
    },
    punch: {
      transform: `scale(${g.punch.scale})`,
      transformOrigin: `${g.punch.originX * 100}% ${g.punch.originY * 100}%`,
    },
  };
}

/**
 * The fitted picture's box as a fixed box (the whole uncropped picture fitted in the content) moved by a transform.
 * A zoom (a crop that changes every frame) then changes only the transform: no layout, no repaint of what is inside.
 */
function imageTransform(fit: Clip["fit"], aw: number, ah: number, cw: number, ch: number, crop: Rect, scale: number) {
  const base = (fit === "cover" ? Math.max : Math.min)(cw / aw, ch / ah);
  const bw = (aw * base) / cw, bh = (ah * base) / ch, bl = (1 - bw) / 2, bt = (1 - bh) / 2;
  const left = ((cw - aw * crop.width * scale) / 2 - aw * crop.x * scale) / cw,
    top = ((ch - ah * crop.height * scale) / 2 - ah * crop.y * scale) / ch;
  return {
    width: pct(bw), height: pct(bh), left: pct(bl), top: pct(bt),
    transform: `translate(${((left - bl) / bw) * 100}%, ${((top - bt) / bh) * 100}%) scale(${scale / base})`,
    transformOrigin: "0 0",
  };
}
