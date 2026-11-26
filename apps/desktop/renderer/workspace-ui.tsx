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
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  onChange: (v: number) => void;
  vertical?: boolean;
  reverse?: boolean;
}) {
  const cleanup = useRef<(() => void) | null>(null);
  const adjust = (v: number) => onChange(Math.max(min, Math.min(max, v)));
  useEffect(() => () => cleanup.current?.(), []);
  function start(e: React.MouseEvent<HTMLDivElement>) {
    if (e.button !== 0) return;
    e.preventDefault();
    e.currentTarget.focus();
    cleanup.current?.();
    const origin = vertical ? e.clientY : e.clientX;
    function update(event: MouseEvent) {
      adjust(
        value +
          ((vertical ? event.clientY : event.clientX) - origin) *
            (reverse ? -1 : 1),
      );
    }
    function clear() {
      window.removeEventListener("mousemove", update, true);
      window.removeEventListener("mouseup", finish, true);
      window.removeEventListener("blur", clear);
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
      className={`panel-splitter ${vertical ? "horizontal" : ""}`}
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
export function Waveform({
  assetId,
  sourceDuration,
  start,
  duration,
}: {
  assetId: string;
  sourceDuration: number;
  start: number;
  duration: number;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [peaks, setPeaks] = useState<number[]>([]);
  const [width, setWidth] = useState(0);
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
    const o = new ResizeObserver(([v]) => setWidth(v.contentRect.width));
    o.observe(canvas.current);
    return () => o.disconnect();
  }, []);
  useEffect(() => {
    const c = canvas.current;
    if (!c || !width) return;
    const ratio = devicePixelRatio || 1;
    c.width = Math.ceil(width * ratio);
    c.height = 38 * ratio;
    const ctx = c.getContext("2d")!;
    ctx.scale(ratio, ratio);
    ctx.clearRect(0, 0, width, 38);
    ctx.fillStyle = "#f0e4d7";
    const maximum = peaks.reduce((m, p) => Math.max(m, p), 0.001);
    for (let x = 0; x < width; x += 2) {
      const from = Math.max(
        0,
        Math.floor(
          ((start + (duration * x) / width) / sourceDuration) * peaks.length,
        ),
      );
      const to = Math.min(
        peaks.length,
        Math.ceil(
          ((start + (duration * (x + 2)) / width) / sourceDuration) *
            peaks.length,
        ),
      );
      let peak = 0;
      for (let i = from; i < to; i++) peak = Math.max(peak, peaks[i]);
      const h = Math.pow(peak / maximum, 0.65) * 35;
      ctx.fillRect(x, 19 - h / 2, 1.4, Math.max(peaks.length ? 0.5 : 0, h));
    }
  }, [width, peaks, start, duration, sourceDuration]);
  return (
    <>
      <canvas
        ref={canvas}
        className="real-waveform"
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
