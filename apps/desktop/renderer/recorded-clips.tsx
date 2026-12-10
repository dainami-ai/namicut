import React, { useEffect, useLayoutEffect, useRef, useState } from "react";
import { seconds, type Project, type Scene, type Take } from "../../../packages/project-core/index";
import { PlaybackTransport } from "./playback-transport";
import { clock, media, TakeThumb, takeLength } from "./scenes-ui";

type RecordedClip = { scene: Scene; take: Take };

function TakePlayer({ project, clip, close }: { project: Project; clip: RecordedClip; close: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const transport = useRef<PlaybackTransport | null>(null);
  const frame = useRef(0);
  const [playing, setPlaying] = useState(false);
  const [position, setPosition] = useState(0);
  const [error, setError] = useState("");
  const assets = project.assets.filter(a => clip.take.assetIds.includes(a.id));
  const screenId = clip.take.capture?.sources.find(s => s.role === "screen")?.assetId;
  const mainPicture = assets.find(a => a.id === screenId) ?? assets.find(a => a.kind === "video" && !/camera/i.test(a.name)) ?? assets.find(a => a.kind !== "audio");
  const duration = seconds(takeLength(project, clip.take));
  function stop() {
    cancelAnimationFrame(frame.current);
    transport.current?.dispose();
    transport.current = null;
    dialog.current?.querySelectorAll<HTMLMediaElement>("video, audio").forEach(el => el.pause());
  }
  function pause() { stop(); setPlaying(false); }
  function play(from: number) {
    stop();
    const elements = Array.from(dialog.current!.querySelectorAll<HTMLMediaElement>("video, audio"));
    const audible = assets.filter(a => a.hasAudio);
    // Let recorded sound drive the clock. Silent recordings use their first video.
    const clockIds = new Set(audible.length ? audible.map(a => a.id) : [elements[0]?.dataset.id]);
    const pictures = elements.filter(el => !clockIds.has(el.dataset.id)).map(el => {
      const asset = assets.find(a => a.id === el.dataset.id)!;
      return { el, offset: seconds(asset.offset ?? 0), length: seconds(asset.duration) };
    });
    const runs = elements.filter(el => clockIds.has(el.dataset.id)).map(el => {
      const asset = assets.find(a => a.id === el.dataset.id)!;
      const start = seconds(asset.offset ?? 0);
      return { id:asset.id, assetId:asset.id, trackId:asset.id, start, end:start + seconds(asset.duration),
        source:0, speed:1, volume:asset.hasAudio ? 1 : 0 };
    }).sort((a,b) => a.start - b.start);
    const player = new PlaybackTransport(runs, id => elements.find(el => el.dataset.id === id)!, () => {});
    transport.current = player;
    player.start(from, 1, performance.now());
    setPlaying(true);
    const tick = () => {
      const time = Math.min(duration, player.tick(performance.now()));
      for (const {el, offset, length} of pictures) {
        const wanted = time - offset;
        if (wanted < 0 || wanted >= length || player.state !== "playing") { el.pause(); continue; }
        if (el.readyState < 2 || el.seeking) continue;
        if (Math.abs(el.currentTime - wanted) > 0.08) el.currentTime = wanted;
        if (el.paused) void el.play().catch(reason => {
          if (transport.current === player && reason?.name !== "AbortError") { setError("Could not play this recording."); pause(); }
        });
      }
      setPosition(time);
      if (player.state === "error") { setError("Could not play this recording."); pause(); }
      else if (time >= duration) pause();
      else frame.current = requestAnimationFrame(tick);
    };
    frame.current = requestAnimationFrame(tick);
  }
  function seek(time: number) {
    stop();
    setPosition(time);
    for (const el of dialog.current!.querySelectorAll<HTMLMediaElement>("video, audio")) {
      const asset = assets.find(a => a.id === el.dataset.id)!;
      if (el.readyState >= 1) el.currentTime = Math.min(el.duration, Math.max(0, time - seconds(asset.offset ?? 0)));
    }
    if (playing && time < duration) play(time);
    else setPlaying(false);
  }
  useLayoutEffect(() => {
    const modal = dialog.current!;
    modal.showModal();
    if (duration) play(0);
    return () => { stop(); modal.close(); };
  }, []);
  return <dialog ref={dialog} className="st-clip-player" aria-labelledby="st-clip-title"
    onCancel={e => { e.preventDefault(); close(); }} onKeyDown={e => e.stopPropagation()}>
    <header><h2 id="st-clip-title">{clip.scene.name}</h2><button onClick={close} autoFocus>Done</button></header>
    <div className="st-clip-picture">
      {!mainPicture && <span>Audio recording</span>}
      {assets.map(a => {
        const src = media(a.id);
        function failed() { pause(); setError(`Could not load ${a.name}.`); }
        if (a.kind === "audio") return <audio key={a.id} data-id={a.id} src={src} preload="auto" onError={failed} />;
        const active = position >= seconds(a.offset ?? 0) && (position < seconds((a.offset ?? 0) + a.duration) || position === duration);
        const style = { visibility: active ? "visible" as const : "hidden" as const };
        const className = a === mainPicture ? "main-picture" : "camera-inset";
        return a.kind === "image" ? <img key={a.id} className={className} style={style} src={src} alt="" onError={failed} />
          : <video key={a.id} className={className} style={style} data-id={a.id} src={src} preload="auto" muted={!a.hasAudio} playsInline onError={failed} />;
      })}
    </div>
    {error && <p role="alert">{error}</p>}
    <div className="st-clip-controls">
      <button disabled={!!error || !duration} onClick={() => playing ? pause() : play(position >= duration ? 0 : position)}>{playing ? "Pause" : "Play"}</button>
      <time>{clock(position * 1e6)}</time>
      <input aria-label="Clip position" type="range" min="0" max={duration} step="0.01" value={position} disabled={!!error || !duration} onChange={e => seek(Number(e.target.value))}/>
      <time>{clock(duration * 1e6)}</time>
    </div>
  </dialog>;
}

export function RecordedClips({ project, scenes, initialScene, target, locked, onRedo }: {
  project: Project; scenes: Scene[]; initialScene?: string; target: string; locked: boolean; onRedo: (id:string) => void;
}) {
  const byId = new Map(project.takes.map(t => [t.id, t]));
  const clips = scenes.flatMap(scene => {
    const take = byId.get(scene.selectedTakeId ?? "");
    return take ? [{scene,take}] : [];
  });
  const tray = useRef<HTMLDivElement>(null);
  const [columns, setColumns] = useState(3);
  const [anchor, setAnchor] = useState(initialScene);
  const opener = useRef<HTMLButtonElement | null>(null);
  const [preview, setPreview] = useState<RecordedClip | null>(null);
  useLayoutEffect(() => {
    if (!preview && opener.current) {
      opener.current.focus();
      opener.current = null;
    }
  }, [preview]);
  useEffect(() => {
    const node = tray.current!;
    const observer = new ResizeObserver(([entry]) => setColumns(Math.max(1, Math.min(3, Math.floor((entry.contentRect.width + 10) / 176)))));
    observer.observe(node);
    return () => observer.disconnect();
  }, []);
  const found = clips.findIndex(c => c.scene.id === anchor);
  const index = found < 0 ? Math.max(0, clips.length - 1) : found;
  const start = Math.floor(index / columns) * columns;
  const end = Math.min(start + columns, clips.length);
  return <section className="st-clips" aria-label="Recorded clips">
    <div className="st-head"><h2>Recorded clips</h2>
      {clips.length > columns && <><output>{start + 1}–{end} of {clips.length}</output>
        <button aria-label="Earlier clips" disabled={!start || locked} onClick={() => setAnchor(clips[start - columns].scene.id)}>‹</button>
        <button aria-label="Later clips" disabled={end >= clips.length || locked} onClick={() => setAnchor(clips[end].scene.id)}>›</button></>}
    </div>
    <div ref={tray} className="st-clips-tray" style={{gridTemplateColumns:`repeat(${columns}, minmax(0,1fr))`}}>
      {!clips.length && <p>No recordings yet.</p>}
      {clips.slice(start, end).map(clip => <figure key={clip.scene.id}>
        <button type="button" className="st-thumb" disabled={locked} aria-label={`Preview ${clip.scene.name}`} onClick={e => { opener.current = e.currentTarget; setAnchor(clip.scene.id); setPreview(clip); }}>
          <TakeThumb project={project} take={clip.take}/>
          <span aria-hidden="true" className="st-play-mark">▶</span><time>{clock(takeLength(project, clip.take))}</time>
        </button>
        <figcaption><strong title={clip.scene.name}>{clip.scene.name}</strong>
          <button aria-label={`Redo ${clip.scene.name}`} aria-pressed={target === clip.scene.id} disabled={locked}
            onClick={() => onRedo(target === clip.scene.id ? "" : clip.scene.id)}>↻ Redo</button></figcaption>
      </figure>)}
    </div>
    {preview && <TakePlayer project={project} clip={preview} close={() => setPreview(null)}/>}
  </section>;
}
