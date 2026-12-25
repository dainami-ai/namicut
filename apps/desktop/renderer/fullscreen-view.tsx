// Full screen video: the preview's own box (`.preview-well`) goes full screen, so the stage (video, graphics,
// captions, layouts, zooms) is the same one the editor paints. These are only the controls on top. The time, the
// scrub bar and the knob are written straight to the page on the clock's paint: no React render per frame.
import React, { useEffect, useRef, useState } from "react";
import { type PlaybackClock } from "./playback-clock";

const svg = (d: React.ReactNode, size = 18) => (
  <svg aria-hidden="true" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">{d}</svg>
);
export const fullScreenIcon = (size = 16) => svg(<path d="M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5" />, size);
const exitIcon = svg(<path d="M9 4v5H4M20 9h-5V4M15 20v-5h5M4 15h5v5" />, 16);
const playIcon = svg(<path d="m8 5 11 7-11 7Z" />);
const pauseIcon = svg(<path d="M8 5v14M16 5v14" />);
const startIcon = svg(<><path d="M6 5v14" /><path d="m18 5-9 7 9 7Z" /></>);

/** Controls hide this long after the last mouse move while playing. */
export const IDLE_MS = 2000;
export const SPEEDS = [0.25, 0.5, 0.75, 1, 1.25, 1.5, 2, 3, 4];

export function FullscreenControls({ host, clock, total, playing, rate, timecode, onPlay, onStart, onSeek, onRelease, onRate, onExit }: {
  host: HTMLElement | null; clock: PlaybackClock; total: number; playing: boolean; rate: number;
  timecode: (t: number) => string;
  onPlay: () => void; onStart: () => void; onSeek: (t: number, kind?: "pointer") => void; onRelease: () => void; onRate: (r: number) => void; onExit: () => void;
}) {
  const [idle, setIdle] = useState(false);
  const [pill, setPill] = useState(true);
  const hover = useRef(false);
  const fill = useRef<HTMLDivElement>(null), knob = useRef<HTMLDivElement>(null), time = useRef<HTMLSpanElement>(null);
  const bar = useRef<HTMLDivElement>(null);
  const totalRef = useRef(total);
  totalRef.current = total;

  // Time, fill and knob follow the picture: on every paint while playing, and on every stored-time change.
  useEffect(() => {
    let last = "";
    const write = () => {
      const t = clock.shown(), pct = totalRef.current ? Math.max(0, Math.min(100, (t / totalRef.current) * 100)) : 0;
      const w = pct.toFixed(3) + "%";
      if (fill.current) fill.current.style.width = w;
      if (knob.current) knob.current.style.left = w;
      const text = timecode(t);
      if (time.current && text !== last) { last = text; time.current.firstChild!.textContent = text; }
    };
    write();
    const a = clock.onPaint(write), b = clock.subscribe(write);
    return () => { a(); b(); };
  }, [clock, timecode]);

  // "Press Esc to exit full screen" for 2 s on entry.
  useEffect(() => { const t = setTimeout(() => setPill(false), 2000); return () => clearTimeout(t); }, []);

  // Fade the controls 2 s after the last mouse move while playing; they stay while paused or hovered.
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const wake = () => {
      setIdle(false);
      clearTimeout(timer);
      if (playing) timer = setTimeout(() => { if (!hover.current) setIdle(true); }, IDLE_MS);
    };
    wake();
    document.addEventListener("mousemove", wake);
    document.addEventListener("keydown", wake);
    return () => { clearTimeout(timer); document.removeEventListener("mousemove", wake); document.removeEventListener("keydown", wake); };
  }, [playing]);
  useEffect(() => { host?.classList.toggle("fs-idle", idle); return () => host?.classList.remove("fs-idle"); }, [host, idle]);

  const stopDrag = useRef<(() => void) | null>(null);
  useEffect(() => () => stopDrag.current?.(), []);
  const seekAt = (x: number, kind?: "pointer") => {
    const r = bar.current!.getBoundingClientRect();
    onSeek(Math.round(Math.max(0, Math.min(1, (x - r.left) / r.width)) * total), kind);
  };
  return (
    <div className={"fs-chrome" + (idle ? " idle" : "")}>
      <div className="fs-fade" aria-hidden="true" />
      <div className={"fs-pill" + (pill ? "" : " gone")} aria-hidden={!pill}>Press <kbd>Esc</kbd> to exit full screen</div>
      <div className="fs-controls" onMouseEnter={() => { hover.current = true; setIdle(false); }} onMouseLeave={() => { hover.current = false; }}>
        <div className="fs-scrub" ref={bar} role="slider" aria-label="Position" aria-valuemin={0} aria-valuemax={total}
          onMouseDown={(e) => {
            if (e.button !== 0) return;
            e.preventDefault();
            stopDrag.current?.();
            seekAt(e.clientX);
            const move = (ev: MouseEvent) => seekAt(ev.clientX, "pointer");
            const up = () => {
              window.removeEventListener("mousemove", move);
              window.removeEventListener("mouseup", up);
              window.removeEventListener("blur", up);
              stopDrag.current = null;
              onRelease();
            };
            stopDrag.current = up;
            window.addEventListener("mousemove", move);
            window.addEventListener("mouseup", up);
            window.addEventListener("blur", up);
          }}>
          <div className="fs-track" /><div className="fs-fill" ref={fill} /><div className="fs-knob" ref={knob} />
        </div>
        <div className="fs-row">
          <button className="fs-btn" aria-label="Back to start" onClick={onStart}>{startIcon}</button>
          <button className="fs-btn" aria-label={playing ? "Pause" : "Play"} onClick={onPlay}>{playing ? pauseIcon : playIcon}</button>
          <span className="fs-time" ref={time}><span /> <i>/ {timecode(total)}</i></span>
          <span className="fs-grow" />
          <select className="preview-speed" aria-label="Preview playback speed" value={rate} onChange={(e) => onRate(Number(e.target.value))}>
            {SPEEDS.map((v) => <option key={v} value={v}>Playback {v}×</option>)}
          </select>
          <button className="fs-btn" aria-label="Exit full screen" onClick={onExit}>{exitIcon}</button>
        </div>
      </div>
    </div>
  );
}
