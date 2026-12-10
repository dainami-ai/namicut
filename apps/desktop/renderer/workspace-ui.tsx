import React, { useEffect, useRef, useState } from "react";
import { Motion } from "../../../packages/project-core/index";

export function Splitter({
  label,
  value,
  min,
  max,
  onChange,
  vertical = false,
  reverse = false,
  snap,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  onChange: (v: number) => void;
  vertical?: boolean;
  reverse?: boolean;
  /** Drag past the minimum to snap the box shut (or compact). `drag` maps (start, delta) to the result. */
  snap?: { closed: boolean; drag: (start: number, delta: number, startClosed: boolean) => { closed: boolean; value: number; warn: boolean }; onSnap: (closed: boolean) => void };
}) {
  const cleanup = useRef<(() => void) | null>(null);
  const [dragging, setDragging] = useState<"" | "dragging" | "will-snap">("");
  const adjust = (v: number) => onChange(Math.max(min, Math.min(max, v)));
  useEffect(() => () => cleanup.current?.(), []);
  function start(e: React.MouseEvent<HTMLDivElement>) {
    if (e.button !== 0) return;
    // No focus on a mouse drag: the coral focus line is for keyboard focus only.
    e.preventDefault();
    cleanup.current?.();
    const origin = vertical ? e.clientY : e.clientX;
    const startClosed = !!snap?.closed;
    let closed = startClosed;
    document.body.classList.add(vertical ? "drag-row" : "drag-col");
    setDragging("dragging");
    function update(event: MouseEvent) {
      const delta = ((vertical ? event.clientY : event.clientX) - origin) * (reverse ? -1 : 1);
      if (!snap) return adjust(value + delta);
      const r = snap.drag(value, delta, startClosed);
      if (!r.closed) onChange(r.value);
      // Snapping shut keeps the size from before the drag (not the minimum it passed on the way).
      else if (!startClosed && !closed) onChange(value);
      if (r.closed !== closed) { closed = r.closed; snap.onSnap(r.closed); }
      setDragging(r.warn ? "will-snap" : "dragging");
    }
    function clear() {
      window.removeEventListener("mousemove", update, true);
      window.removeEventListener("mouseup", finish, true);
      window.removeEventListener("blur", clear);
      document.body.classList.remove("drag-row", "drag-col");
      setDragging("");
      cleanup.current = null;
    }
    function finish(event: MouseEvent) {
      update(event);
      clear();
    }
    cleanup.current = clear;
    window.addEventListener("mousemove", update, true);
    window.addEventListener("mouseup", finish, true);
    window.addEventListener("blur", clear);
  }
  return (
    <div
      role="separator"
      aria-label={label}
      aria-orientation={vertical ? "horizontal" : "vertical"}
      aria-valuenow={value}
      aria-valuemin={min}
      aria-valuemax={max}
      tabIndex={0}
      className={`panel-splitter ${vertical ? "horizontal" : ""} ${dragging}${dragging === "will-snap" ? " dragging" : ""}`}
      onMouseDown={start}
      onKeyDown={(e) => {
        if (
          ["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(e.key)
        ) {
          e.preventDefault();
          adjust(
            value +
              (["ArrowLeft", "ArrowUp"].includes(e.key) ? -10 : 10) *
                (reverse ? -1 : 1),
          );
        }
      }}
    />
  );
}
const peaksCache = new Map<string, Promise<number[]>>();
const MAX_WAVEFORM_CANVAS_PX = 4096;
/** Peak indexes under the 2 px column at x. */
export function waveformSpan(x: number, width: number, start: number, duration: number, sourceDuration: number, count: number): [number, number] {
  const from = Math.max(0, Math.floor(((start + (duration * x) / width) / sourceDuration) * count));
  const to = Math.min(count, Math.ceil(((start + (duration * (x + 2)) / width) / sourceDuration) * count));
  return [from, Math.max(from + (from < count ? 1 : 0), to)];
}
/** Visible horizontal slice of a clip inside the timeline viewport, capped below Chromium's Retina canvas limit. */
export function waveformVisibleSlice(
  clipLeft: number,
  clipWidth: number,
  scrollLeft?: number,
  viewportWidth?: number,
  pad = 160,
): { offset: number; width: number } {
  const total = Math.max(0, Math.ceil(clipWidth));
  if (!total) return { offset: 0, width: 0 };
  if (scrollLeft === undefined || viewportWidth === undefined) {
    return { offset: 0, width: Math.min(total, MAX_WAVEFORM_CANVAS_PX) };
  }
  const visStart = Math.max(0, scrollLeft - pad);
  const visEnd = scrollLeft + Math.max(200, viewportWidth) + pad;
  const start = Math.max(0, Math.floor(visStart - clipLeft));
  const end = Math.min(total, Math.ceil(visEnd - clipLeft));
  const width = Math.max(0, Math.min(end - start, MAX_WAVEFORM_CANVAS_PX));
  return { offset: start, width };
}
/** Bar height: loud speech fills the lane, quiet noise stays a flat line (below ~4% of the loudest peak draws nothing). */
export function waveformHeight(peak: number, maximum: number, room: number) {
  const level = peak / Math.max(maximum, 0.001);
  return level < 0.04 ? 0 : Math.max(1, Math.pow(level, 0.6) * room);
}
export function Waveform({
  assetId,
  sourceDuration,
  start,
  duration,
  clipLeft,
  clipWidth,
  scrollLeft,
  viewportWidth,
}: {
  assetId: string;
  sourceDuration: number;
  start: number;
  duration: number;
  clipLeft?: number;
  clipWidth?: number;
  scrollLeft?: number;
  viewportWidth?: number;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [peaks, setPeaks] = useState<number[]>([]);
  const [box, setBox] = useState({ width: 0, height: 0 });
  const totalWidth = clipWidth ?? box.width;
  const slice = waveformVisibleSlice(clipLeft ?? 0, totalWidth, scrollLeft, viewportWidth);
  const [failure, setFailure] = useState("");
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let active = true;
    if (!peaksCache.has(assetId))
      peaksCache.set(assetId, window.nami.call("waveform", { assetId }));
    setFailure("");
    peaksCache
      .get(assetId)!
      .then((v) => {
        if (active) setPeaks(v);
      })
      .catch((e) => {
        peaksCache.delete(assetId);
        if (active) setFailure(String(e));
      });
    return () => {
      active = false;
    };
  }, [assetId, attempt]);
  useEffect(() => {
    if (!canvas.current) return;
    const o = new ResizeObserver(([v]) => setBox({ width: v.contentRect.width, height: v.contentRect.height }));
    o.observe(canvas.current);
    return () => o.disconnect();
  }, []);
  useEffect(() => {
    const c = canvas.current;
    if (!c || !totalWidth || !slice.width) {
      if (c && !slice.width) c.width = 0;
      return;
    }
    // Draw only the visible slice at the size the lane shows (no squashing, never exceeding Retina canvas limits).
    // A hairline marks the middle so silence reads as obviously flat.
    const height = Math.max(8, box.height || 38), ratio = devicePixelRatio || 1;
    c.width = Math.ceil(slice.width * ratio);
    c.height = Math.ceil(height * ratio);
    const ctx = c.getContext("2d")!;
    ctx.scale(ratio, ratio);
    ctx.clearRect(0, 0, slice.width, height);
    ctx.fillStyle = getComputedStyle(c).color || "#f0e4d7";
    const mid = height / 2, room = height - 2;
    if (peaks.length) { ctx.globalAlpha = 0.45; ctx.fillRect(0, mid - 0.5, slice.width, 1); ctx.globalAlpha = 1; }
    const maximum = peaks.reduce((m, p) => Math.max(m, p), 0.001);
    const firstBar = slice.offset % 2 === 0 ? 0 : 1;
    for (let x = firstBar; x < slice.width; x += 2) {
      const [from, to] = waveformSpan(slice.offset + x, totalWidth, start, duration, sourceDuration, peaks.length);
      let peak = 0;
      for (let i = from; i < to; i++) peak = Math.max(peak, peaks[i]);
      const h = waveformHeight(peak, maximum, room);
      if (h > 0) ctx.fillRect(x, mid - h / 2, 1.5, h);
    }
  }, [totalWidth, slice.offset, slice.width, box.height, peaks, start, duration, sourceDuration]);
  return (
    <>
      <canvas
        ref={canvas}
        className="real-waveform"
        style={clipWidth !== undefined ? { left: slice.offset, width: Math.max(1, slice.width), visibility: slice.width ? "visible" : "hidden" } : undefined}
        aria-label={
          failure
            ? "Waveform unavailable"
            : peaks.length
              ? "Audio waveform"
              : "Analysing audio"
        }
      />
      {failure && (
        <button
          className="waveform-retry"
          title={failure}
          onMouseDown={(e) => e.stopPropagation()}
          onClick={() => setAttempt((v) => v + 1)}
        >
          Retry waveform
        </button>
      )}
      {!peaks.length && !failure && (
        <small className="waveform-status">Reading audio…</small>
      )}
    </>
  );
}
export function TemplateCard({
  template,
  disabled,
  onAdd,
}: {
  template: { id: string; name: string; description: string };
  disabled: boolean;
  onAdd: () => void;
}) {
  const [motion, setMotion] = useState<Motion | null>(null),
    [error, setError] = useState("");
  const ref = useRef<HTMLIFrameElement>(null);
  const host = useRef<HTMLDivElement>(null);
  const [hover, setHover] = useState(false);
  const [ready, setReady] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [natural, setNatural] = useState<{width:number;height:number} | null>(null);
  const [box, setBox] = useState({width:0,height:0});
  useEffect(() => {
    const observer = new ResizeObserver(([entry]) => setBox({width:entry.contentRect.width,height:entry.contentRect.height}));
    observer.observe(host.current!);
    const message = (event:MessageEvent) => {
      if (event.source !== ref.current?.contentWindow) return;
      if (event.data?.kind === "nami:ready") {
        const {width,height}=event.data;
        if (Number.isFinite(width) && width > 0 && Number.isFinite(height) && height > 0) setNatural({width,height});
        setReady(true);
      }
      if (event.data?.kind === "nami:motion-error") setError("Preview could not play. Check the graphic source, then retry.");
    };
    window.addEventListener("message",message);
    return () => { observer.disconnect(); window.removeEventListener("message",message); };
  }, []);
  useEffect(() => {
    let active = true;
    setReady(false); setNatural(null); setError(""); setMotion(null);
    window.nami
      .call("templatePreview", { id: template.id })
      .then((m) => { if (active) setMotion(m); })
      .catch((cause) => {
        if (active) setError(cause instanceof Error
          ? cause.message.replace(/^Error invoking remote method 'nami:call': (?:Error: )?/, "")
          : "Preview could not load. Check the graphic files, then retry.");
      });
    return () => { active = false; };
  }, [template.id, attempt]);
  useEffect(() => {
    if (!motion || !ready) return;
    const start = performance.now();
    const seek = () => ref.current?.contentWindow?.postMessage({
      kind: "nami:seek",
      time: hover ? ((performance.now() - start) / 1000) % (motion.duration / 1e6)
        : Math.min(1, Math.max(0, motion.duration / 1e6 - 1 / 30)),
      parameters: motion.parameters,
    }, "*");
    seek();
    if (!hover) return;
    const timer = setInterval(seek, 33);
    return () => clearInterval(timer);
  }, [motion, ready, hover]);
  const scale = natural ? Math.min(box.width / natural.width, box.height / natural.height) : 1;
  return (
    <article className="template-card real-template" onMouseEnter={() => setHover(true)} onMouseLeave={() => setHover(false)}>
      <div className="template-visual" ref={host}>
        {motion && !error ? (
          <iframe ref={ref} src={`nami-motion://composition/${motion.id}?revision=1`} sandbox="allow-scripts"
            title={`${template.name} preview`}
            style={natural ? {position:"absolute",width:natural.width,height:natural.height,left:(box.width-natural.width*scale)/2,top:(box.height-natural.height*scale)/2,transform:`scale(${scale})`,transformOrigin:"0 0"} : {position:"absolute",inset:0}}
          />
        ) : error ? (
          <div className="template-preview-error">
            <p role="alert">{error}</p>
            <button onClick={() => setAttempt(v => v + 1)}>Retry preview</button>
          </div>
        ) : <span>Loading preview…</span>}
      </div>
      <div className="template-caption">
        <strong title={template.name}>{template.name}</strong>
        <button aria-label={`Add ${template.name}`} disabled={disabled || !!error || !motion || !ready} onClick={onAdd}>Add</button>
      </div>
    </article>
  );
}
