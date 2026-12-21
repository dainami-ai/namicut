import React, { useEffect, useRef, useState } from "react";
import "./post-player.css";

/** "0:08", or with frames like the editor's timecode, "00:08:12" (frame picker). */
export function clockText(s: number, fps?: number) {
  const whole = Math.floor(s + 1e-6), two = (n: number) => String(n).padStart(2, "0");
  if (!fps) return `${Math.floor(whole / 60)}:${two(whole % 60)}`;
  return `${two(Math.floor(whole / 60))}:${two(whole % 60)}:${two(Math.min(Math.round((s - whole) * fps), Math.round(fps) - 1))}`;
}

const PlayIcon = ({ playing }: { playing: boolean }) => playing
  ? <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><rect x="6" y="4.5" width="4" height="15" rx="1" /><rect x="14" y="4.5" width="4" height="15" rx="1" /></svg>
  : <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M7 4.5v15l12.5-7.5z" /></svg>;
const Step = ({ back }: { back?: boolean }) => (
  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={back ? "m14.5 6-6 6 6 6" : "m9.5 6 6 6-6 6"} /></svg>
);

/**
 * The Post tab's video player: the picture plus one control bar (play, time, scrubber). Used by the Post tab, the
 * frame picker and the Posts review sheet. `fps` turns on frame stepping (‹ › buttons, ← → keys, drag snaps to frames)
 * and puts the bar under the picture so it never covers the frame being picked.
 */
export function Player({ src, poster, videoStyle, fps, onTime, onShape, className = "" }: {
  src: string; poster?: string; videoStyle?: React.CSSProperties; fps?: number; onTime?: (seconds: number) => void;
  /** The video's real picture size, once known. */
  onShape?: (width: number, height: number) => void; className?: string;
}) {
  const ref = useRef<HTMLVideoElement>(null);
  const bar = useRef<HTMLSpanElement>(null);
  const [playing, setPlaying] = useState(false);
  const [time, setTime] = useState(0);
  const [length, setLength] = useState(0);
  useEffect(() => { setPlaying(false); setTime(0); setLength(0); }, [src]);
  const snap = (t: number) => (fps ? Math.round(t * fps) / fps : t);
  const go = (t: number) => {
    const v = ref.current;
    if (!v || !length) return;
    const to = snap(Math.max(0, Math.min(length - (fps ? 1 / fps : 0), t)));
    v.currentTime = to;
    setTime(to);
    onTime?.(to);
  };
  const seek = (e: React.PointerEvent) => {
    const b = bar.current;
    if (!b || !length) return;
    e.preventDefault();
    ref.current?.pause();
    const at = (x: number) => { const r = b.getBoundingClientRect(); go(Math.max(0, Math.min(1, (x - r.left) / r.width)) * length); };
    at(e.clientX);
    const move = (m: PointerEvent) => at(m.clientX);
    const up = () => { window.removeEventListener("pointermove", move); window.removeEventListener("pointerup", up); };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  };
  const step = (n: number) => { ref.current?.pause(); go((ref.current?.currentTime ?? time) + n / (fps || 30)); };
  useEffect(() => {
    if (!fps) return;
    const key = (e: KeyboardEvent) => {
      if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
      if ((e.target as HTMLElement)?.closest?.("input, textarea, [contenteditable]")) return;
      e.preventDefault();
      step((e.key === "ArrowLeft" ? -1 : 1) * (e.shiftKey ? Math.round(fps) : 1));
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  });
  const toggle = () => (playing ? ref.current?.pause() : void ref.current?.play());
  const share = length ? (time / length) * 100 : 0;
  return (
    <div className={`post-play ${fps ? "frames" : ""} ${className}`}>
      <video ref={ref} src={src} poster={poster} style={videoStyle} preload="metadata" playsInline
        onLoadedMetadata={(e) => { const v = e.currentTarget; setLength(v.duration || 0); if (v.videoWidth && v.videoHeight) onShape?.(v.videoWidth, v.videoHeight); }}
        onTimeUpdate={(e) => { setTime(e.currentTarget.currentTime); onTime?.(e.currentTarget.currentTime); }}
        onPlay={() => setPlaying(true)} onPause={() => setPlaying(false)} onClick={toggle} />
      <div className="post-player">
        <button aria-label={playing ? "Pause" : "Play"} onClick={toggle}><PlayIcon playing={playing} /></button>
        {fps ? <button aria-label="Previous frame" onClick={() => step(-1)}><Step back /></button> : null}
        {fps ? <button aria-label="Next frame" onClick={() => step(1)}><Step /></button> : null}
        <span className="post-tc">{clockText(time, fps)} / {clockText(length, fps)}</span>
        <span className="post-bar" ref={bar} role="slider" aria-label="Position" aria-valuemin={0} aria-valuemax={Math.round(length * 10) / 10} aria-valuenow={Math.round(time * 10) / 10}
          onPointerDown={seek}><i style={{ width: `${share}%` }} /><b style={{ left: `${share}%` }} /></span>
      </div>
    </div>
  );
}
