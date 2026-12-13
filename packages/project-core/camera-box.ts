/**
 * The camera box shown while recording: a rounded square with the live camera, sized S / M / L.
 * Its prefs (shown, size, where it was left) are app-wide and survive restarts.
 */
export type CameraBoxSize = "S" | "M" | "L";
export type CameraBoxPrefs = { shown: boolean; size: CameraBoxSize; x?: number; y?: number };
type Rect = { x: number; y: number; width: number; height: number };

export const CAMERA_BOX_SIZES: Record<CameraBoxSize, number> = { S: 160, M: 220, L: 300 };
export const CAMERA_BOX_RADIUS: Record<CameraBoxSize, number> = { S: 18, M: 22, L: 26 };
/** Room around the square for its shadow (part of the window, not the picture). */
export const CAMERA_BOX_PAD = 16;
const MARGIN = 40;

export const defaultCameraBox = (): CameraBoxPrefs => ({ shown: true, size: "M" });

export function validCameraBox(v: any): CameraBoxPrefs {
  const out = defaultCameraBox();
  if (!v || typeof v !== "object") return out;
  if (typeof v.shown === "boolean") out.shown = v.shown;
  if (v.size === "S" || v.size === "M" || v.size === "L") out.size = v.size;
  if (Number.isFinite(v.x) && Number.isFinite(v.y) && Math.abs(v.x) < 1e5 && Math.abs(v.y) < 1e5) {
    out.x = Math.round(v.x);
    out.y = Math.round(v.y);
  }
  return out;
}

const inside = (x: number, y: number, a: Rect) => x >= a.x && y >= a.y && x < a.x + a.width && y < a.y + a.height;
const clamp = (v: number, lo: number, hi: number) => Math.min(Math.max(v, lo), Math.max(lo, hi));

/**
 * The window bounds for the box. `x`/`y` in prefs are the square's top-left in screen points. A remembered spot is
 * kept when its centre is still on a display; otherwise (first time, display gone) it starts bottom-left of `area`.
 */
export function cameraBoxBounds(prefs: CameraBoxPrefs, area: Rect, displays: Rect[]): Rect {
  const side = CAMERA_BOX_SIZES[prefs.size];
  let x = area.x + MARGIN, y = area.y + area.height - MARGIN - side;
  if (prefs.x !== undefined && prefs.y !== undefined) {
    const on = displays.find((d) => inside(prefs.x! + side / 2, prefs.y! + side / 2, d));
    if (on) {
      x = clamp(prefs.x, on.x, on.x + on.width - side);
      y = clamp(prefs.y, on.y, on.y + on.height - side);
    }
  }
  return { x: x - CAMERA_BOX_PAD, y: y - CAMERA_BOX_PAD, width: side + CAMERA_BOX_PAD * 2, height: side + CAMERA_BOX_PAD * 2 };
}

/**
 * New bounds after a size change: the corner nearest the display's closest corner stays put (a box in the bottom-left
 * grows up and right), kept on the display.
 */
export function resizeCameraBox(bounds: Rect, size: CameraBoxSize, display: Rect): Rect {
  const side = CAMERA_BOX_SIZES[size], full = side + CAMERA_BOX_PAD * 2;
  const right = bounds.x + bounds.width / 2 > display.x + display.width / 2;
  const bottom = bounds.y + bounds.height / 2 > display.y + display.height / 2;
  const x = right ? bounds.x + bounds.width - full : bounds.x;
  const y = bottom ? bounds.y + bounds.height - full : bounds.y;
  return {
    x: clamp(x, display.x - CAMERA_BOX_PAD, display.x + display.width - full + CAMERA_BOX_PAD),
    y: clamp(y, display.y - CAMERA_BOX_PAD, display.y + display.height - full + CAMERA_BOX_PAD),
    width: full, height: full,
  };
}

/** The square's top-left (what prefs remember) from the window bounds. */
export const cameraBoxSpot = (bounds: Rect) => ({ x: bounds.x + CAMERA_BOX_PAD, y: bounds.y + CAMERA_BOX_PAD });

export type CameraFrame = { sequence: number; image: string };
/**
 * The recorder's camera frames on their way to the box, one in flight: the recorder sends the next frame only after
 * the last one is acknowledged. A frame that can't be shown (box loading or hidden) is held, not acknowledged, so
 * nothing more is encoded until the box shows again; showing it sends the held frame and the flow restarts.
 */
export class CameraBoxFeed {
  private held: CameraFrame | null = null;
  private sent = 0;
  private visible = false;
  constructor(private send: (f: CameraFrame) => void) {}
  frame(f: CameraFrame) {
    if (!Number.isSafeInteger(f.sequence) || f.sequence < 1 || typeof f.image !== "string") return;
    if (!this.visible) { this.held = f; return; }
    this.sent = f.sequence;
    this.send(f);
  }
  setVisible(v: boolean) {
    this.visible = v;
    if (!v || !this.held) return;
    const f = this.held;
    this.held = null;
    this.frame(f);
  }
  /** The box drew (or failed to draw) a frame: true when the recorder should now be told, so it sends the next. */
  ack(sequence: unknown): boolean {
    if (!this.sent || sequence !== this.sent) return false;
    this.sent = 0;
    return true;
  }
}
