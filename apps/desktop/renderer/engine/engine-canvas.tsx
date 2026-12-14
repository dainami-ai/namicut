import { useLayoutEffect, useRef } from "react";
import type { EnginePlayer } from "./engine-player";

/**
 * Backing size of the player's canvas: its CSS size × devicePixelRatio × the viewer zoom (the stage's
 * data-viewer-scale is screen px per canvas px; the stage's own CSS size is the fit), capped at the project canvas
 * size × devicePixelRatio.
 */
export function backingSize(css: { width: number; height: number }, dpr: number, viewerScale: number, canvas: { width: number; height: number }) {
  const fit = css.width / canvas.width;
  const zoom = viewerScale > 0 && fit > 0 ? viewerScale / fit : 1;
  const k = Math.min(dpr * zoom, (canvas.width * dpr) / Math.max(1, css.width));
  return { width: Math.max(2, Math.round(css.width * k)), height: Math.max(2, Math.round(css.height * k)) };
}

/**
 * One band of the new player's picture: a canvas drawn by the engine worker. Band 0 sits under everything;
 * a higher band sits above the graphics lane below it. Re-sized on stage resize and pinch zoom, without
 * restarting playback (only the backing store changes).
 */
export function EngineCanvas({ engine, band = 0, canvas }: { engine: EnginePlayer; band?: number; canvas: { width: number; height: number } }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    engine.attach(el, band);
    // Only band 0 sizes the canvases: they all share the stage's size.
    if (band) return;
    const stage = el.closest<HTMLElement>(".stage");
    let last = "";
    const fit = () => {
      const size = backingSize({ width: el.clientWidth, height: el.clientHeight }, window.devicePixelRatio || 1, Number(stage?.dataset.viewerScale) || 0, canvas);
      const key = size.width + "x" + size.height;
      if (key === last) return;
      last = key;
      engine.setSize(size.width, size.height);
    };
    fit();
    const watch = new ResizeObserver(fit);
    watch.observe(el);
    const zoom = new MutationObserver(fit);
    if (stage) zoom.observe(stage, { attributes: true, attributeFilter: ["data-viewer-scale"] });
    const dpr = matchMedia(`(resolution: ${window.devicePixelRatio || 1}dppx)`);
    dpr.addEventListener("change", fit);
    return () => { watch.disconnect(); zoom.disconnect(); dpr.removeEventListener("change", fit); };
    // A new project canvas size moves the cap.
  }, [engine, band, canvas.width, canvas.height]);
  return <canvas ref={ref} className="engine-canvas" data-band={band} style={{ position: "absolute", inset: 0, width: "100%", height: "100%", pointerEvents: "none" }} />;
}
