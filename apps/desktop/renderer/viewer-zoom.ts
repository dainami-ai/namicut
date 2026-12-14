import { createElement, useEffect, useMemo, useRef, useSyncExternalStore } from "react";
import "./viewer-zoom.css";

/**
 * Pinch zoom in the preview. View only: the project, export and canvas never change.
 *
 * The stage keeps its fit size in the page; zoom is one GPU `transform: translate() scale()` on it, so everything
 * inside (layers, handles, crop, review marks, cursor, agent light) stays on the picture, and pointer maths that
 * reads `getBoundingClientRect()` / `getScreenCTM()` already sees the zoom.
 *
 * Scale is screen px per canvas px (1 = 100%), like ChatCut. `size: "fit"` follows the window.
 * `x`/`y` move the picture's centre left/up from the view's centre, in screen px.
 */
export type ViewerZoom = { size: "fit" | number; x: number; y: number };
export type Size = { width: number; height: number };

export const ZOOM_MIN = 0.05, ZOOM_MAX = 10;
/** Pinch speed and curve (ChatCut): position = (e/4)^(scale-1), moved 0.001 per wheel delta. */
const CURVE = Math.E / 4, SPEED = 0.001;
/** This much of the picture always stays in view when panning. */
const KEEP = 50;
export const FIT: ViewerZoom = { size: "fit", x: 0, y: 0 };

export function fitScale(view: Size, canvas: Size) {
  return Math.max(1e-6, Math.min(view.width / canvas.width, view.height / canvas.height));
}
export function scaleOf(z: ViewerZoom, view: Size, canvas: Size) {
  return z.size === "fit" ? fitScale(view, canvas) : z.size;
}
/** One pinch step on the log curve. Zooms faster the further in you are. */
export function pinchScale(scale: number, deltaY: number) {
  const position = CURVE ** (scale - 1) + deltaY * SPEED;
  if (position <= 0) return ZOOM_MAX;
  return Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, Math.log(position) / Math.log(CURVE) + 1));
}
export function clampPan(z: ViewerZoom, view: Size, canvas: Size): ViewerZoom {
  if (z.size === "fit") return FIT;
  const s = z.size, limit = (v: number, pic: number) => Math.max(0, v / 2 + pic / 2 - KEEP);
  const lx = limit(view.width, s * canvas.width), ly = limit(view.height, s * canvas.height);
  return { size: s, x: Math.max(-lx, Math.min(lx, z.x)), y: Math.max(-ly, Math.min(ly, z.y)) };
}
/** Zoom to `next` keeping the picture point under `anchor` (px from the view's centre) where it is. */
export function zoomAround(z: ViewerZoom, next: number, anchor: { x: number; y: number }, view: Size, canvas: Size): ViewerZoom {
  const s = scaleOf(z, view, canvas), n = Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, next));
  const on = (a: number, t: number, length: number) => Math.max(-length / 2, Math.min(length / 2, (a + t) / s));
  const u = on(anchor.x, z.x, canvas.width), v = on(anchor.y, z.y, canvas.height);
  return clampPan({ size: n, x: u * n - anchor.x, y: v * n - anchor.y }, view, canvas);
}
/** Within this many px of the centre, a dragged picture settles exactly on the centre. */
const SNAP = 8;
/**
 * Hand drag (black area, Space, middle button): the picture follows the pointer by (dx, dy) screen px from where
 * it was when the drag started. Works at fit too. Near the centre it snaps there; at fit size that is fit again.
 */
export function dragPan(start: ViewerZoom, dx: number, dy: number, view: Size, canvas: Size): ViewerZoom {
  const s = scaleOf(start, view, canvas), fit = fitScale(view, canvas);
  const from = start.size === "fit" ? { x: 0, y: 0 } : start;
  const z = clampPan({ size: s, x: from.x - dx, y: from.y - dy }, view, canvas) as { size: number; x: number; y: number };
  const x = Math.abs(z.x) < SNAP ? 0 : z.x, y = Math.abs(z.y) < SNAP ? 0 : z.y;
  return x === 0 && y === 0 && Math.abs(s - fit) <= fit * 1e-9 ? FIT : { size: s, x, y };
}
export function panBy(z: ViewerZoom, dx: number, dy: number, view: Size, canvas: Size): ViewerZoom {
  return z.size === "fit" ? z : clampPan({ ...z, x: z.x + dx, y: z.y + dy }, view, canvas);
}
/** The stage's CSS transform; "" at fit. */
export function stageTransform(z: ViewerZoom, view: Size, canvas: Size) {
  if (z.size === "fit") return "";
  const k = z.size / fitScale(view, canvas);
  return `translate(${-z.x}px, ${-z.y}px) scale(${k})`;
}
export function percent(z: ViewerZoom, view: Size, canvas: Size) {
  return Math.round(scaleOf(z, view, canvas) * 100);
}

type Options = {
  /** The black preview area. */
  well: { current: HTMLElement | null };
  /** The stage's fit size (the well's inner box). */
  view: Size;
  canvas: Size | undefined;
  projectId: string | undefined;
  /** Off in full screen, on Home/overview/Record and with no picture. */
  enabled: boolean;
};

/**
 * Wires pinch, pan, keys and double-click to the well and applies the transform to the stage straight in the DOM
 * (one write per animation frame, no React render of the editor). Returns the pill.
 */
export function useViewerZoom({ well, view, canvas, projectId, enabled }: Options) {
  // The zoom lives outside React: a pan or pinch frame redraws only the pill, never the editor.
  const store = useMemo(() => {
    let value: ViewerZoom = FIT;
    const subs = new Set<() => void>();
    return {
      get: () => value,
      set: (next: ViewerZoom) => { if (next !== value) { value = next; subs.forEach((f) => f()); } },
      subscribe: (f: () => void) => { subs.add(f); return () => { subs.delete(f); }; },
    };
  }, []);
  const live = useRef({ zoom: FIT, view, canvas, enabled });
  live.current.view = view;
  live.current.canvas = canvas;
  live.current.enabled = enabled;
  const stageRef = useRef<HTMLElement | null>(null);
  /** Writes the transform; React re-renders only the pill. */
  const apply = (z: ViewerZoom) => {
    const { view, canvas } = live.current;
    const next = canvas ? clampPan(z, view, canvas) : FIT;
    live.current.zoom = next;
    paint();
    const old = store.get();
    if (old.size !== next.size || old.x !== next.x || old.y !== next.y) store.set(next);
  };
  const paint = () => {
    const stage = well.current?.querySelector<HTMLElement>(":scope > .stage") ?? null;
    stageRef.current = stage;
    well.current?.classList.toggle("viewer-can-pan", !!stage && live.current.enabled);
    if (!stage) return;
    const { zoom, view, canvas, enabled } = live.current;
    const t = enabled && canvas ? stageTransform(zoom, view, canvas) : "";
    if (stage.style.transform !== t) stage.style.transform = t;
    const k = t && canvas ? (zoom.size as number) / fitScale(view, canvas) : 1;
    stage.style.setProperty("--viewer-zoom", String(k));
    stage.style.setProperty("--viewer-unzoom", String(1 / k));
    stage.dataset.viewerScale = canvas ? String(scaleOf(t ? zoom : FIT, view, canvas)) : "";
  };
  const applyRef = useRef(apply);
  applyRef.current = apply;
  const paintRef = useRef(paint);
  paintRef.current = paint;

  // A new project starts at fit.
  useEffect(() => { applyRef.current(FIT); }, [projectId]);
  // Window or canvas size changes: keep the scale, pull the picture back into view.
  useEffect(() => { applyRef.current(live.current.zoom); }, [view.width, view.height, canvas?.width, canvas?.height, enabled]);
  // The stage remounts (project opens, LiveTime re-keys): put the transform back on.
  useEffect(() => {
    const el = well.current;
    if (!el) return;
    const watch = new MutationObserver(() => {
      if (el.querySelector(":scope > .stage") !== stageRef.current) paintRef.current();
    });
    watch.observe(el, { childList: true });
    paintRef.current();
    return () => watch.disconnect();
  });

  useEffect(() => {
    const el = well.current;
    if (!el) return;
    /** Pointer position from the view's centre (the stage's untransformed centre). */
    const anchorAt = (clientX: number, clientY: number) => {
      const stage = stageRef.current, z = live.current.zoom;
      if (!stage) return { x: 0, y: 0 };
      const r = stage.getBoundingClientRect(), shift = z.size === "fit" ? { x: 0, y: 0 } : z;
      return { x: clientX - (r.left + r.width / 2 + shift.x), y: clientY - (r.top + r.height / 2 + shift.y) };
    };
    type Pending = { kind: "zoom"; deltaY: number; clientX: number; clientY: number } | { kind: "pan"; dx: number; dy: number };
    let frame = 0, pending: Pending | null = null;
    const run = (p: Pending) => {
      const { zoom: z, view, canvas } = live.current;
      if (!canvas) return;
      if (p.kind === "zoom") applyRef.current(zoomAround(z, pinchScale(scaleOf(z, view, canvas), p.deltaY), anchorAt(p.clientX, p.clientY), view, canvas));
      else applyRef.current(panBy(z, p.dx, p.dy, view, canvas));
    };
    const tick = () => {
      frame = 0;
      const p = pending;
      pending = null;
      if (p) { run(p); frame = requestAnimationFrame(tick); }
    };
    const wheel = (e: WheelEvent) => {
      if (!live.current.enabled || !stageRef.current) return;
      const pinch = e.ctrlKey || e.metaKey;
      if (!pinch && live.current.zoom.size === "fit") return;
      e.preventDefault();
      const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? 400 : 1;
      const next: Pending = pinch
        ? { kind: "zoom", deltaY: e.deltaY * unit, clientX: e.clientX, clientY: e.clientY }
        : e.shiftKey && e.deltaX === 0
          ? { kind: "pan", dx: e.deltaY * unit, dy: 0 }
          : { kind: "pan", dx: e.deltaX * unit, dy: e.deltaY * unit };
      // The first event moves at once; the rest of the frame's events add up and land on the next frame.
      if (!frame) { run(next); frame = requestAnimationFrame(tick); return; }
      if (pending && pending.kind !== next.kind) { run(pending); pending = next; return; }
      if (pending?.kind === "zoom" && next.kind === "zoom") Object.assign(pending, { deltaY: pending.deltaY + next.deltaY, clientX: next.clientX, clientY: next.clientY });
      else if (pending?.kind === "pan" && next.kind === "pan") { pending.dx += next.dx; pending.dy += next.dy; }
      else pending = next;
    };
    // Hand drag: the middle button anywhere, the left button on the black area (after a few px, so a click stays a
    // click), or the left button anywhere while Space is held. The picture follows the pointer; transform only.
    let space = false, spaceUsed = false, replaying = false;
    const hand = (e: PointerEvent, threshold: number) => {
      const start = { x: e.clientX, y: e.clientY, z: live.current.zoom };
      let raf = 0, last = e, moving = threshold === 0;
      if (moving) el.classList.add("viewer-panning");
      const move = (ev: PointerEvent) => {
        last = ev;
        if (!moving) {
          if (Math.hypot(ev.clientX - start.x, ev.clientY - start.y) < threshold) return;
          moving = true;
          el.classList.add("viewer-panning");
        }
        if (raf) return;
        raf = requestAnimationFrame(() => {
          raf = 0;
          const { view, canvas } = live.current;
          if (canvas) applyRef.current(dragPan(start.z, last.clientX - start.x, last.clientY - start.y, view, canvas));
        });
      };
      const up = () => {
        el.classList.remove("viewer-panning");
        cancelAnimationFrame(raf);
        if (moving) {
          const { view, canvas } = live.current;
          if (canvas) applyRef.current(dragPan(start.z, last.clientX - start.x, last.clientY - start.y, view, canvas));
        }
        window.removeEventListener("pointermove", move);
        window.removeEventListener("pointerup", up);
        window.removeEventListener("pointercancel", up);
      };
      window.addEventListener("pointermove", move);
      window.addEventListener("pointerup", up);
      window.addEventListener("pointercancel", up);
    };
    const down = (e: PointerEvent) => {
      if (!live.current.enabled || !stageRef.current) return;
      if (e.button === 1) { e.preventDefault(); hand(e, 0); return; }
      if (e.button !== 0) return;
      // Space held: the picture's own tools never see this press.
      if (space) { e.preventDefault(); e.stopPropagation(); spaceUsed = true; hand(e, 0); return; }
      if (e.target === el) hand(e, 3);
    };
    const block = (e: MouseEvent) => { if (space && e.button === 0) { e.preventDefault(); e.stopPropagation(); } };
    // Space over the preview is held for the hand; a tap with no drag still plays / pauses (on release).
    const spaceDown = (e: KeyboardEvent) => {
      if (e.code !== "Space" || replaying || e.ctrlKey || e.metaKey || e.altKey) return;
      if (!space) {
        if (!live.current.enabled || !stageRef.current || !el.matches(":hover")) return;
        const t = e.target as HTMLElement;
        if (t.closest?.("input, textarea, select, [contenteditable=true], [role=switch], [role=checkbox], .modal, [role=dialog], [data-review-ui]")) return;
        if (e.repeat) return;
        space = true; spaceUsed = false;
        el.classList.add("viewer-space");
      }
      e.preventDefault();
    };
    const release = () => { space = false; el.classList.remove("viewer-space"); };
    const spaceUp = (e: KeyboardEvent) => {
      if (e.code !== "Space" || !space) return;
      release();
      if (spaceUsed) return;
      replaying = true;
      try { (document.activeElement || document.body).dispatchEvent(new KeyboardEvent("keydown", { key: " ", code: "Space", bubbles: true, cancelable: true })); }
      finally { replaying = false; }
    };
    // No autoscroll circle on a middle click.
    const middle = (e: MouseEvent) => { if (e.button === 1 && live.current.enabled) e.preventDefault(); };
    // Double-click the black area (not the picture) goes back to fit.
    const dbl = (e: MouseEvent) => { if (live.current.enabled && e.target === el) applyRef.current(FIT); };
    el.addEventListener("wheel", wheel, { passive: false });
    el.addEventListener("pointerdown", down, true);
    el.addEventListener("mousedown", block, true);
    el.addEventListener("click", block, true);
    window.addEventListener("keydown", spaceDown, true);
    window.addEventListener("keyup", spaceUp, true);
    window.addEventListener("blur", release);
    el.addEventListener("mousedown", middle);
    el.addEventListener("auxclick", middle);
    el.addEventListener("dblclick", dbl);
    return () => {
      cancelAnimationFrame(frame);
      el.removeEventListener("wheel", wheel);
      el.removeEventListener("pointerdown", down, true);
      el.removeEventListener("mousedown", block, true);
      el.removeEventListener("click", block, true);
      window.removeEventListener("keydown", spaceDown, true);
      window.removeEventListener("keyup", spaceUp, true);
      window.removeEventListener("blur", release);
      release();
      el.removeEventListener("mousedown", middle);
      el.removeEventListener("auxclick", middle);
      el.removeEventListener("dblclick", dbl);
    };
  }, [well.current]);

  // + / - double or halve around the view's centre; 0 fits.
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      const { zoom: z, view, canvas, enabled } = live.current;
      if (!enabled || !canvas || e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey || !stageRef.current) return;
      if (e.key !== "+" && e.key !== "=" && e.key !== "-" && e.key !== "0") return;
      const t = e.target as HTMLElement;
      if (t.closest?.("input, textarea, select, [contenteditable=true], .modal, [role=dialog], [data-review-ui]")) return;
      e.preventDefault();
      if (e.key === "0") return applyRef.current(FIT);
      const s = scaleOf(z, view, canvas);
      applyRef.current(zoomAround(z, e.key === "-" ? s / 2 : s * 2, { x: 0, y: 0 }, view, canvas));
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, []);

  const pill = createElement(ViewerZoomPill, { store, view, canvas, enabled, onFit: () => applyRef.current(FIT) });
  return { pill };
}
/** "NN% · Fit" while not at fit. Redraws on its own when the zoom moves. */
function ViewerZoomPill({ store, view, canvas, enabled, onFit }: {
  store: { get: () => ViewerZoom; subscribe: (f: () => void) => () => void }; view: Size; canvas: Size | undefined; enabled: boolean; onFit: () => void;
}) {
  const zoom = useSyncExternalStore(store.subscribe, store.get);
  if (!enabled || !canvas || zoom.size === "fit") return null;
  return createElement("div", { className: "viewer-zoom-pill" },
    createElement("span", null, `${percent(zoom, view, canvas)}%`),
    createElement("button", { type: "button", onClick: onFit }, "Fit"));
}
