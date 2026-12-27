import React, { useEffect, useRef, useState } from "react";
import type { WaveWindow } from "../../../packages/project-core/waveform";
import { envelopeGain } from "../../../packages/project-core/audio-envelope";
import { Motion, type Clip } from "../../../packages/project-core/index";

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
const MAX_WAVEFORM_CANVAS_PX = 4096;
/** Map one visible column on the actual sample clock. */
export function waveformSpan(start: number, end: number, data: Pick<WaveWindow,"start"|"step"|"peaks">): [number,number] {
  return [Math.max(0,Math.floor((start-data.start)/data.step)),
    Math.min(data.peaks.length/2,Math.ceil((end-data.start)/data.step))];
}
/** Visible horizontal slice of a clip inside the timeline viewport, split into Retina-safe tiles by Waveform. */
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
  const width = Math.max(0, end - start);
  return { offset: start, width };
}
/** The sound read for a tile while an edge is dragged: whole blocks and one more on each side, so most steps reuse what
 * is already here. At rest the exact range is read, so a cut-off sound never shows at the edge. */
export function waveformRead(range: { start: number; end: number; step: number }) {
  const step = Math.round(range.step), block = step * 512;
  return { start: Math.max(0, (Math.floor(range.start / block) - 1) * block), end: (Math.ceil(range.end / block) + 1) * block, step };
}
/** Keep quiet speech visible and reserve the hairline for digital silence. */
export function waveformHeight(peak: number, maximum: number, room: number) {
  const level = peak / Math.max(maximum, 0.001);
  return level <= 0 ? 0 : Math.max(1.5, Math.pow(Math.min(1,level), 0.6) * room);
}
type WaveProps = {
  assetId: string; start: number; duration: number;
  clipLeft: number; clipWidth: number; scrollLeft?: number; viewportWidth?: number;
  audio: Clip; muted: boolean;
  /** An edge is being dragged: read ahead in blocks instead of once per step. */
  trimming?: boolean;
};

/** Map the actual edited sound occurrence into a visible picture tile. */
export function waveformRange(start: number, duration: number, width: number, offset: number, pixels: number, audio: Clip) {
  const perPixel = duration / width;
  const end = audio.in + Math.round(audio.duration * (audio.speed ?? 1));
  const from = Math.max(start + offset * perPixel, audio.in);
  return {start: from, end: Math.max(from, Math.min(end,start + (offset + pixels) * perPixel)),
    step: Math.max(250,perPixel / 2)};
}

export function Waveform(props: WaveProps) {
  const {clipLeft,clipWidth,scrollLeft,viewportWidth} = props;
  const slice = waveformVisibleSlice(clipLeft,clipWidth,scrollLeft,viewportWidth);
  if (!slice.width) return null;
  const tiles = [];
  // Fixed tile boundaries avoid repeated IPC and canvas allocation on each scroll.
  const size = 1024;
  for (let offset = Math.floor(slice.offset / size) * size; offset < slice.offset + slice.width; offset += size) {
    const pixels = Math.min(size, clipWidth - offset);
    const range = waveformRange(props.start, props.duration, clipWidth, offset, pixels, props.audio);
    if (range.end <= range.start) continue;
    // Not keyed by range: a trimmed edge moves the range a little every frame, and a new tile would start empty.
    tiles.push(<WaveTile key={JSON.stringify([props.assetId,offset])} {...props} offset={offset} pixels={pixels} range={range}/>);
  }
  return <>{tiles}</>;
}

function WaveTile({assetId, start, duration, clipWidth, audio, muted, trimming, offset, pixels, range}: WaveProps & {
  offset:number; pixels:number; range:ReturnType<typeof waveformRange>;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [data, setData] = useState<WaveWindow>();
  const [failed, setFailed] = useState(false);
  const [attempt, retry] = useState(0);
  const [height,setHeight] = useState(20);
  const read = trimming ? waveformRead(range) : range;
  useEffect(() => {
    let active = true;
    setFailed(false);
    window.nami.call("waveform",{assetId,range:read}).then((w: WaveWindow) => {
      if (!w?.peaks) throw Error("Source unavailable");
      if (active) setData(w);
    }).catch(() => { if (active) setFailed(true); });
    return () => { active = false; };
  }, [assetId,read.start,read.end,read.step,attempt]);
  useEffect(() => {
    const o = new ResizeObserver(([v]) => setHeight(Math.max(4,v.contentRect.height)));
    o.observe(canvas.current!);
    return () => o.disconnect();
  }, []);
  useEffect(() => {
    const c = canvas.current!;
    const ratio = devicePixelRatio || 1;
    c.width = Math.ceil(pixels * ratio);
    c.height = Math.ceil(height * ratio);
    if (!data) return;
    const ctx = c.getContext("2d")!;
    ctx.scale(ratio, ratio);
    ctx.fillStyle = getComputedStyle(c).color;
    const mid = height / 2, perPixel = duration / clipWidth;
    ctx.globalAlpha = muted ? 0.15 : 0.35;
    ctx.fillRect((range.start-start)/perPixel-offset,mid-0.5,(range.end-range.start)/perPixel,1);
    ctx.globalAlpha = muted ? 0.32 : 1;
    const speed = audio.speed ?? 1;
    for (let x = 0; x < pixels; x += 2) {
      const t = start + (offset + x) * perPixel;
      const a = Math.max(range.start,t), b = Math.min(range.end,t + 2 * perPixel);
      if (b <= a) continue;
      const [from,to] = waveformSpan(a,b,data);
      let peak = 0;
      for (let i = from; i < to; i++) peak = Math.max(peak, -data.peaks[i*2], data.peaks[i*2+1]);
      const gain = envelopeGain(((a+b)/2-audio.in)/speed, audio.duration,audio.fadeIn,audio.fadeOut);
      const h = waveformHeight(peak * gain * (muted ? 1 : audio.volume),data.maximum,height-2);
      if (h > 0) ctx.fillRect(x+(a-t)/perPixel,mid-h/2,Math.min(1.5,(b-a)/perPixel),h);
    }
  }, [pixels,height,data,offset,start,duration,clipWidth,audio,muted,range.start,range.end]);
  return <>
    <canvas ref={canvas} className="real-waveform" style={{left:offset,width:pixels}}
      aria-label={failed ? "Waveform unavailable" : data ? "Audio waveform" : "Analysing audio"} />
    {failed && <button className="waveform-retry" style={{left:offset+8}} onMouseDown={e=>e.stopPropagation()}
      onClick={()=>retry(v=>v+1)}>Retry waveform</button>}
    {!failed && !data && pixels > 110 && <small style={{left:offset+8}} className="waveform-status">Reading audio…</small>}
  </>;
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
