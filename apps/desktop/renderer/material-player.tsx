import React, { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { MaterialView } from "../materials-service";
import { length } from "./materials-grid";

const media = (id: string) => `nami-media://asset/${encodeURIComponent(id)}`;
const X = <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden><path d="m6 6 12 12M18 6 6 18" /></svg>;
const PLAY = <svg width="12" height="12" viewBox="0 0 24 24" fill="currentColor" aria-hidden><path d="M7 4v16l13-8z" /></svg>;
const PAUSE = <svg width="12" height="12" viewBox="0 0 24 24" fill="currentColor" aria-hidden><path d="M6 4h4v16H6zM14 4h4v16h-4z" /></svg>;
const VOL = <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden><path d="M4 9v6h4l5 4V5L8 9z" /><path d="M16.5 8.5a5 5 0 0 1 0 7" /></svg>;
const MUTED = <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden><path d="M4 9v6h4l5 4V5L8 9z" /><path d="m16 9 5 6M21 9l-5 6" /></svg>;

/** A sound file recorded with the picture (the camera's microphone): its start on the recorder's clock. */
export type Companion = { assetId: string; offset: number };

/**
 * A Materials card played on top of the app: name + ✕, the picture, play/pause, time, scrub, length, sound and (Edit)
 * Add to timeline. Space plays/pauses, ←/→ go to the previous/next card, Esc / ✕ / a click outside close it.
 * A camera card plays its microphone with it, kept on the recorder's clock.
 */
export function MaterialPlayer({ items, index, setIndex, onClose, onAdd }: {
  items: MaterialView[]; index: number; setIndex: (i: number) => void; onClose: () => void;
  /** Edit only: adds the card (with its pair) at the playhead. */
  onAdd?: (item: MaterialView) => void;
}) {
  const item = items[index];
  const dialog = useRef<HTMLDialogElement>(null), video = useRef<HTMLVideoElement>(null), bar = useRef<HTMLDivElement>(null);
  const audio = useRef<Map<string, HTMLAudioElement>>(new Map());
  const [playing, setPlaying] = useState(false), [time, setTime] = useState(0), [muted, setMuted] = useState(false), [error, setError] = useState("");
  const total = item.kind === "image" ? 0 : (item.duration ?? 0) / 1e6;
  const offset = item.offset ?? 0, companions: Companion[] = item.sounds ?? [];
  // Where each companion should be for a picture time (seconds).
  const at = (c: Companion, t: number) => t + (offset - c.offset) / 1e6;
  useLayoutEffect(() => {
    const d = dialog.current!;
    if (!d.open) d.showModal();
    // Focus the dialog itself (not the ✕), so nothing shows a focus ring on open.
    d.focus();
    return () => { if (d.open) d.close(); };
  }, []);
  // A new card starts playing from the beginning.
  useEffect(() => {
    setTime(0); setError("");
    const v = video.current;
    if (!v) { setPlaying(false); return; }
    v.currentTime = 0;
    void v.play().then(() => setPlaying(true), () => setPlaying(false));
  }, [item.assetId]);
  useEffect(() => {
    if (!playing) { for (const a of audio.current.values()) a.pause(); return; }
    let frame = 0;
    const tick = () => {
      const v = video.current;
      if (v) {
        setTime(v.currentTime);
        for (const c of companions) {
          const a = audio.current.get(c.assetId);
          if (!a) continue;
          const want = at(c, v.currentTime);
          if (want < 0 || (a.duration && want >= a.duration)) { a.pause(); continue; }
          if (Math.abs(a.currentTime - want) > 0.08) a.currentTime = want;
          if (a.paused) void a.play().catch(() => {});
        }
      }
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [playing, item.assetId]);
  const toggle = () => {
    const v = video.current;
    if (!v) return;
    if (v.paused) { if (v.ended || (total > 0 && v.currentTime >= total - 0.05)) v.currentTime = 0; void v.play().then(() => setPlaying(true), () => setError("Could not play this file.")); }
    else { v.pause(); setPlaying(false); }
  };
  const seekTo = (clientX: number) => {
    const r = bar.current!.getBoundingClientRect(), v = video.current;
    if (!v || !total) return;
    const t = Math.max(0, Math.min(total, ((clientX - r.left) / r.width) * total));
    v.currentTime = t; setTime(t);
    for (const c of companions) { const a = audio.current.get(c.assetId); if (a) a.currentTime = Math.max(0, at(c, t)); }
  };
  const go = (step: number) => {
    const next = index + step;
    if (next >= 0 && next < items.length) setIndex(next);
  };
  // Keys work wherever focus is while the player is open, and never reach the editor (Space would play the timeline).
  const keys = useRef({ toggle, go, onClose });
  keys.current = { toggle, go, onClose };
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      const handled = e.key === " " || e.key === "ArrowLeft" || e.key === "ArrowRight" || e.key === "Escape";
      if (!handled || e.metaKey || e.ctrlKey || e.altKey) return;
      e.preventDefault();
      e.stopPropagation();
      if (e.repeat && e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
      if (e.key === " ") keys.current.toggle();
      else if (e.key === "ArrowLeft") keys.current.go(-1);
      else if (e.key === "ArrowRight") keys.current.go(1);
      else keys.current.onClose();
    };
    window.addEventListener("keydown", key, true);
    return () => window.removeEventListener("keydown", key, true);
  }, []);
  const frac = total ? Math.min(1, time / total) : 0;
  return (
    <dialog ref={dialog} className="mat-player" aria-labelledby="mat-player-title" tabIndex={-1}
      onCancel={(e) => { e.preventDefault(); onClose(); }} onKeyDown={(e) => e.stopPropagation()}
      onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <header>
        <h2 id="mat-player-title" title={item.name}>{item.name}</h2>
        <button className="mat-player-x" aria-label="Close" title="Close" onClick={onClose}>{X}</button>
      </header>
      <div className="mat-player-pic">
        {item.kind === "image" ? <img src={media(item.assetId)} alt="" />
          : item.kind === "audio" ? <span className="mat-thumb-audio" aria-hidden>♪</span> : null}
        {item.kind !== "image" && <video ref={video} key={item.assetId} src={media(item.assetId)} muted={muted} playsInline preload="auto"
          className={item.kind === "audio" ? "is-sound" : undefined}
          onPause={() => setPlaying(false)} onPlay={() => setPlaying(true)} onError={() => setError("Could not load this file.")} />}
        {companions.map((c) => <audio key={item.assetId + c.assetId} src={media(c.assetId)} preload="auto" muted={muted}
          ref={(el) => { if (el) audio.current.set(c.assetId, el); else audio.current.delete(c.assetId); }} />)}
      </div>
      {error && <p className="mat-player-error" role="alert">{error}</p>}
      {(item.kind !== "image" || onAdd) && <div className="mat-player-ctl">
        {item.kind !== "image" && <>
          <button className="mat-player-play" aria-label={playing ? "Pause" : "Play"} title={playing ? "Pause" : "Play"} onClick={toggle}>{playing ? PAUSE : PLAY}</button>
          <time>{length(time * 1e6)}</time>
          <div ref={bar} className="mat-player-bar" role="slider" tabIndex={0} aria-label="Position" aria-valuemin={0} aria-valuemax={Math.round(total)} aria-valuenow={Math.round(time)}
            onPointerDown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); seekTo(e.clientX); }}
            onPointerMove={(e) => { if (e.currentTarget.hasPointerCapture(e.pointerId)) seekTo(e.clientX); }}>
            <i style={{ width: `${frac * 100}%` }} /><b style={{ left: `${frac * 100}%` }} />
          </div>
          <time className="mat-player-total">{length(total * 1e6)}</time>
          <button className="mat-player-vol" aria-label={muted ? "Sound on" : "Mute"} title={muted ? "Sound on" : "Mute"} aria-pressed={muted} onClick={() => setMuted(!muted)}>{muted ? MUTED : VOL}</button>
        </>}
        {onAdd && <button className="mat-player-add" disabled={item.missing} onClick={() => { onAdd(item); onClose(); }}>Add to timeline</button>}
      </div>}
    </dialog>
  );
}
