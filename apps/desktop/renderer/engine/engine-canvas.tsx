import { useLayoutEffect, useRef } from "react";
import type { EnginePlayer } from "./engine-player";

/** The new player's picture: one canvas under the graphics, drawn by the engine worker at on-screen size. */
export function EngineCanvas({ engine }: { engine: EnginePlayer }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useLayoutEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    engine.attach(canvas);
    const fit = () => {
      const r = canvas.getBoundingClientRect(), dpr = window.devicePixelRatio || 1;
      engine.setSize(r.width * dpr, r.height * dpr);
    };
    fit();
    const watch = new ResizeObserver(fit);
    watch.observe(canvas);
    return () => watch.disconnect();
  }, [engine]);
  return <canvas ref={ref} className="engine-canvas" style={{ position: "absolute", inset: 0, width: "100%", height: "100%", pointerEvents: "none" }} />;
}
