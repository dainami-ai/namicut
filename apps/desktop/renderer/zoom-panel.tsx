import React, { useEffect, useMemo, useRef, useState } from "react";
import { usePainter, writeStyle, type PlaybackClock } from "./playback-clock";
import { seconds, ticks, type Command, type Clip, type Project } from "../../../packages/project-core/index";
import {
  cursorTrack, levelLabel, screenClipAt, toSource, timelineCursor, zoomBadge, zoomPieces, zoomStyleOf, setCursorTrack,
  ZOOM_LEVEL_RANGE, type Zoom, type ZoomPiece,
} from "../../../packages/project-core/zooms";
import { CURSOR_SIZE_RANGE, DEFAULT_CURSOR_STYLE, cursorStyleOf, ringShape, type CursorTrack, type CursorType } from "../../../packages/project-core/cursor-data";
import { CURSOR_ART, ringSVG } from "../../../packages/project-core/cursor-art";
import { StillCanvas, useStill } from "./layout-panel";
import { trimGesture } from "../../../packages/project-core/gestures";
import { Panel, PageTabs, ChoiceRow, Section, NumberRow, ToggleRow } from "./panel-controls";
const CursorIcon = () => <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M5 3l14 8-6 1.5L10 19z"/></svg>;

const tc = (t: number) => `${String(Math.floor(t / 60e6)).padStart(2, "0")}:${((t / 1e6) % 60).toFixed(1).padStart(4, "0")}`;
export function ZoomIcon({ size = 18 }: { size?: number }) {
  return (
    <svg aria-hidden="true" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
      <circle cx="10.5" cy="10.5" r="6.5" /><path d="m20 20-4.8-4.8M10.5 7.5v6M7.5 10.5h6" />
    </svg>
  );
}
export function WandIcon({ size = 13 }: { size?: number }) {
  return (
    <svg aria-hidden="true" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <path d="m4 20 11-11M14 4v3M12.5 5.5h3M19 9v2M18 10h2M18 3v1" />
    </svg>
  );
}

// ---- Cursor data in the editor ----
const pictures = new Map<string, string>();
/** Loads cursor data for the open project's recordings; returns a version that changes when it arrives. */
export function useCursorTracks(project: Project | undefined, call: (m: string, a?: any) => Promise<any>) {
  const [version, setVersion] = useState(0);
  const key = project ? project.id + ":" + project.takes.map((t) => t.id + (t.capture?.cursor?.path || "")).join(",") : "";
  useEffect(() => {
    if (!project) return;
    let alive = true;
    void call("cursorTracks").then((rows: { track: CursorTrack; images: Record<string, string> }[] | undefined) => {
      if (!alive || !rows) return;
      for (const { track, images } of rows) {
        setCursorTrack(track.assetId, track);
        for (const [name, url] of Object.entries(images)) pictures.set(track.assetId + "/" + name, url);
      }
      setVersion((v) => v + 1);
    }).catch(() => {});
    return () => { alive = false; };
  }, [key]);
  return version;
}
/** What a screen recording offers: redrawable cursor, clicks for Auto zoom. */
export function cursorSupport(assetId?: string) {
  const track = cursorTrack(assetId);
  return { track, data: !!track, baked: !!track?.baked, clicks: !!track?.clicks.length };
}

const svgURL = (svg: string) => "data:image/svg+xml;charset=utf-8," + encodeURIComponent(svg);
/** The drawing for a cursor type: our own vector art, else the recorded picture, else the arrow. */
export function cursorPicture(assetId: string, c: CursorType) {
  const art = CURSOR_ART[c.type];
  if (art) return { src: svgURL(art.svg), box: { w: 32, h: 32 }, hotspot: art.hotspot };
  const picture = c.image && pictures.get(assetId + "/" + c.image);
  if (picture && c.size) return { src: picture, box: { w: c.size.width, h: c.size.height }, hotspot: c.hotspot || { x: 0, y: 0 } };
  return { src: svgURL(CURSOR_ART.arrow.svg), box: { w: 32, h: 32 }, hotspot: CURSOR_ART.arrow.hotspot };
}
const ringURLs = new Map<number, string>();
function ringURL(u: number) {
  const k = Math.round(u * 40);
  let url = ringURLs.get(k);
  if (!url) {
    const r = ringShape(k / 40);
    ringURLs.set(k, (url = svgURL(ringSVG(r.radius, r.opacity))));
  }
  return url;
}
/** Rings drawn at once at most (a fast double click shows two or three). */
const RING_POOL = 4;
/**
 * The redrawn cursor over a screen clip's whole picture (zooms and crops apply to it like pixels). Its pictures keep
 * a fixed size; every frame only their `transform` and `opacity` change (a translate in % of their own size, so
 * nothing is measured), painted from the clock while playing, never through a render.
 */
export function CursorOverlay({ project, clip, time, clock, timeAt }: {
  project: Project; clip: Clip; time: number;
  /** With `timeAt`: follow this clock on every paint (playing). */
  clock?: PlaybackClock; timeAt?: (playhead: number) => number;
}) {
  const track = cursorTrack(clip.assetId);
  const root = useRef<HTMLDivElement>(null);
  const last = useRef<Map<string, string>[]>([]);
  usePainter(clock, (playhead) => {
    const el = root.current;
    if (!el || !track) return;
    paintCursor(el, last.current, project, clip, clock && timeAt ? timeAt(playhead) : time);
  });
  if (!track) return null;
  return (
    <div ref={root} className="cursor-overlay" aria-hidden="true">
      {Array.from({ length: RING_POOL }, (_, i) => <img key={i} className="cursor-ring" alt="" style={{ left: 0, top: 0, opacity: 0, transformOrigin: "0 0" }} />)}
      <img className="cursor-pointer" alt="" style={{ left: 0, top: 0, opacity: 0, transformOrigin: "0 0" }} />
    </div>
  );
}
function paintCursor(el: HTMLDivElement, last: Map<string, string>[], project: Project, clip: Clip, time: number) {
  const track = cursorTrack(clip.assetId)!;
  const frame = timelineCursor(project, clip, time);
  const imgs = el.children as HTMLCollectionOf<HTMLImageElement>;
  const write = (i: number, src: string | null, style: Record<string, string>) => {
    const img = imgs[i];
    if (!img) return;
    const seen = (last[i] ??= new Map());
    if (src !== null && seen.get("src") !== src) { seen.set("src", src); img.src = src; }
    writeStyle(img, style, seen);
  };
  const size = cursorStyleOf(project).size, pt = track.pt;
  const ringSide = (size * 100) / 46, rw = ringSide / pt.w, rh = ringSide / pt.h;
  for (let i = 0; i < RING_POOL; i++) {
    const r = frame?.rings[i];
    if (!r) { write(i, null, { opacity: "0" }); continue; }
    write(i, ringURL(r.u), {
      width: `${rw * 100}%`, height: `${rh * 100}%`, opacity: "1",
      transform: `translate(${((r.x - rw / 2) / rw) * 100}%, ${((r.y - rh / 2) / rh) * 100}%)`,
    });
  }
  if (!frame || frame.opacity <= 0) return write(RING_POOL, null, { opacity: "0" });
  const pic = cursorPicture(track.assetId, frame.cursor), base = size / 32;
  const w = (pic.box.w * base) / pt.w, h = (pic.box.h * base) / pt.h, k = base * frame.scale;
  const left = frame.x - (pic.hotspot.x * k) / pt.w, top = frame.y - (pic.hotspot.y * k) / pt.h;
  write(RING_POOL, pic.src, {
    width: `${w * 100}%`, height: `${h * 100}%`, opacity: String(frame.opacity),
    transform: `translate(${(left / w) * 100}%, ${(top / h) * 100}%) scale(${frame.scale})`,
  });
}

// ---- Panel ----
function Choice<T extends string>({ label, value, options, onPick, note }: {
  label: string; value: T; options: [T, string, string?, boolean?][]; onPick: (v: T) => unknown; note?: string;
}) {
  return <ChoiceRow label={label} value={value} options={options} onPick={onPick} note={note} />;
}
function Check({ label, checked, onChange }: { label: string; checked: boolean; onChange: (v: boolean) => unknown }) {
  return <ToggleRow label={label} checked={checked} onChange={onChange} />;
}

/** Click the screen picture to choose where a Fixed point zoom looks. */
function PointPicker({ project, zoom, onPick }: { project: Project; zoom: Zoom; onPick: (p: { x: number; y: number }) => unknown }) {
  const asset = project.assets.find((a) => a.id === zoom.assetId);
  const still = useStill(asset, Math.round(zoom.start / 1e4) / 100);
  if (!still || zoom.focus.kind !== "point") return null;
  const focus = zoom.focus, aspect = still.width / still.height;
  return (
    <div className="pc-row pc-face face-row">
      <span className="pc-l1"><span className="pc-label">Point</span><small>Click where to zoom</small></span>
      <button className="face-picker" aria-label="Zoom point" title="Click where the zoom should look" style={{ aspectRatio: aspect }}
        onClick={(e) => {
          const r = e.currentTarget.getBoundingClientRect(), round = (v: number) => Math.round(Math.max(0, Math.min(1, v)) * 1000) / 1000;
          void onPick({ x: round((e.clientX - r.left) / r.width), y: round((e.clientY - r.top) / r.height) });
        }}>
        <StillCanvas still={still} aspect={aspect} width={150} />
        <i style={{ left: focus.x * 100 + "%", top: focus.y * 100 + "%" }} />
      </button>
    </div>
  );
}

export function ZoomPanel({ project, time, selected, side, setSide, edit, busy, range, addZoom, select }: {
  project: Project; time: number; selected?: Zoom; side: "zoom" | "cursor"; setSide: (s: "zoom" | "cursor") => void;
  edit: (c: Command) => Promise<any>; busy: boolean; range: { start: number; end: number } | null;
  addZoom: () => unknown; select: (id: string) => void;
}) {
  const style = zoomStyleOf(project), cursor = cursorStyleOf(project);
  const zooms = project.zooms || [];
  const [cover, setCover] = useState<"whole" | "selection">("whole");
  useEffect(() => { if (!range && cover === "selection") setCover("whole"); }, [!!range]);
  // Which recording the panel talks about: the selected zoom's, else the one at the playhead, else the first.
  const clip = screenClipAt(project, time) || project.clips.find((c) => c.trackId === "video" && c.assetId);
  const assetId = selected?.assetId || clip?.assetId;
  const support = cursorSupport(assetId);
  const anyClicks = project.clips.some((c) => c.trackId === "video" && cursorSupport(c.assetId).clicks);
  const auto = () => edit({ type: "zoomAuto", ...(cover === "selection" && range ? { range } : {}) });
  const heading = side === "cursor" ? "All recordings"
    : selected ? `${tc(pieceStart(project, selected))} – ${tc(pieceEnd(project, selected))}`
    : zooms.length ? `${zooms.length} zoom${zooms.length === 1 ? "" : "s"}` : "No zooms yet";
  const update = (value: Extract<Command, { type: "zoomUpdate" }>["value"]) => selected && edit({ type: "zoomUpdate", id: selected.id, value });
  return (
    <Panel title={side === "cursor" ? "Cursor" : "Zoom"} chip={heading} className="layout-panel kinds zoom-panel" disabled={busy}>
      <PageTabs label="Zoom or cursor" value={side} onPick={setSide}
        tabs={[["zoom", <ZoomIcon size={16} />, "Zoom"], ["cursor", <CursorIcon />, "Cursor"]]} />
      {side === "zoom" ? (
        <>
          <div className="pc-btns zoom-actions">
            <button title="Add a zoom at the playhead (Z)" onClick={() => addZoom()}>+ Add zoom <kbd>Z</kbd></button>
            <button className="primary" disabled={!anyClicks}
              title={anyClicks ? "Make zooms from your clicks and typing" : "No clicks recorded for this video. Add zooms by hand."}
              onClick={() => void auto()}><WandIcon /> Auto zoom</button>
          </div>
          {!zooms.length && (
            <p className="pc-why">
              {anyClicks
                ? "Zoom in on part of the screen, or let Auto zoom make zooms from your clicks and typing."
                : "No clicks recorded for this video. Add zooms by hand."}
            </p>
          )}
          <>
              <Choice label="Auto zoom covers" value={cover} onPick={setCover}
                options={[["whole", "Whole video"], ["selection", "Selection", range ? "The In/Out range on the timeline" : "Mark in on the timeline, then move the playhead", !range]]} />
              {selected ? (
                <Section title="This zoom" tag={<span className={"zoom-badge " + selected.origin}>{selected.origin === "auto" && <WandIcon size={11} />}{zoomBadge(selected)}</span>}>
                  <NumberRow label="Level" value={selected.level} def={style.defaultLevel} show={(v) => v.toFixed(1) + "×"}
                    spec={{ min: 1.25, max: ZOOM_LEVEL_RANGE[1], step: 0.05 }} onCommit={(level) => update({ level: Math.round(level * 100) / 100 })} />
                  {selected.why?.adaptedFrom && (
                    <p className="pc-why">Lowered from {levelLabel(selected.why.adaptedFrom)} so {selected.why.clicks === 2 ? "both clicks" : "all clicks"} fit.</p>
                  )}
                  <Choice label="Focus" value={selected.focus.kind}
                    options={[["cursor", "Follow cursor", cursorSupport(selected.assetId).data ? undefined : "Needs cursor data from a NamiCut recording"], ["point", "Fixed point"]]}
                    onPick={(k) => update({ focus: k === "cursor" ? { kind: "cursor" } : { kind: "point", x: 0.5, y: 0.5 } })} />
                  <PointPicker project={project} zoom={selected} onPick={(p) => update({ focus: { kind: "point", ...p } })} />
                  <Choice label="Animation" value={selected.animation} options={[["smooth", "Smooth"], ["instant", "Instant"]]}
                    onPick={(animation) => update({ animation })}
                    note={selected.why?.typing && selected.origin === "auto" ? `Typing holds this zoom until 1 s after the last key (${tc(pieceEnd(project, selected))}).` : undefined} />
                  <div className="pc-btns fit layout-group-actions">
                    <button disabled={zooms.length < 2} title="Use this level and animation for every zoom" onClick={() => edit({ type: "zoomApplyAll", id: selected.id })}>Use for all zooms</button>
                    <button className="danger" onClick={() => { select(""); void edit({ type: "zoomRemove", id: selected.id }); }}>Delete</button>
                  </div>
                </Section>
              ) : (
                // Sections never hide (spec §4): with no zoom picked, This zoom stays, greyed, with the way to pick one.
                <Section title="This zoom" reason="Select a zoom block or press Z">
                  <NumberRow label="Level" value={style.defaultLevel} def={style.defaultLevel} show={(v) => v.toFixed(1) + "×"}
                    spec={{ min: 1.25, max: ZOOM_LEVEL_RANGE[1], step: 0.05 }} onCommit={() => {}} />
                  <ChoiceRow label="Focus" value={null} options={[["cursor", "Follow cursor"], ["point", "Fixed point"]]} onPick={() => {}} />
                  <ChoiceRow label="Animation" value={null} options={[["smooth", "Smooth"], ["instant", "Instant"]]} onPick={() => {}} />
                  <div className="pc-btns fit layout-group-actions"><button disabled>Use for all zooms</button><button disabled className="danger">Delete</button></div>
                </Section>
              )}
              <Section title="All zooms">
                <Choice label="Follow style" value={style.follow}
                  options={[["steady", "Steady"], ["balanced", "Balanced"], ["snappy", "Snappy"]]}
                  onPick={(follow) => edit({ type: "zoomStyle", value: { follow } })} note="How calmly the view follows the cursor." />
                <Check label="Shrink camera while zoomed" checked={style.shrinkCamera} onChange={(shrinkCamera) => edit({ type: "zoomStyle", value: { shrinkCamera } })} />
                <Check label="Hide camera under cursor" checked={style.hideCameraUnderCursor} onChange={(hideCameraUnderCursor) => edit({ type: "zoomStyle", value: { hideCameraUnderCursor } })} />
                <Check label="Auto zoom new recordings" checked={style.autoNewRecordings} onChange={(autoNewRecordings) => edit({ type: "zoomStyle", value: { autoNewRecordings } })} />
                <p className="pc-why">{style.autoNewRecordings ? "New takes arrive with zooms from their clicks." : "Off: nothing zooms until you press Auto zoom."}</p>
              </Section>
          </>
        </>
      ) : (
        <>
          {support.baked ? (
            <div className="zoom-warning pc-block" role="note">
              <span aria-hidden="true">ⓘ</span>
              <span>This recording has the cursor built in, so it can't be restyled. Auto zoom still works. New recordings keep the cursor separate.</span>
            </div>
          ) : !support.data ? (
            <div className="zoom-warning pc-block" role="note">
              <span aria-hidden="true">ⓘ</span>
              <span>Cursor styling needs a NamiCut recording.</span>
            </div>
          ) : (
            <p className="pc-why">Drawn from the recorded movement, so it stays sharp when zoomed.</p>
          )}
          <fieldset className={"zoom-cursor-controls" + (support.baked || !support.data ? " pc-grey" : "")} disabled={busy || support.baked || !support.data}>
            <Check label="Show cursor" checked={cursor.visible} onChange={(visible) => edit({ type: "cursorStyle", value: { visible } })} />
            <NumberRow label="Size" value={cursor.size} def={DEFAULT_CURSOR_STYLE.size} show={(v) => `${Math.round(v)} px`}
              spec={{ min: CURSOR_SIZE_RANGE[0], max: CURSOR_SIZE_RANGE[1], step: 2 }} scale={1}
              onCommit={(size) => edit({ type: "cursorStyle", value: { size: Math.round(size) } })} />
            <Choice label="Smoothing" value={cursor.smoothing} options={[["off", "Off"], ["smooth", "Smooth"]]}
              onPick={(smoothing) => edit({ type: "cursorStyle", value: { smoothing } })}
              note={cursor.smoothing === "smooth" ? "Glides between points and lands on every click on time." : "Follows the recorded path exactly."} />
            <Choice label="Click effect" value={cursor.click} options={[["none", "None"], ["ring", "Ring"]]}
              onPick={(click) => edit({ type: "cursorStyle", value: { click } })} />
            <Section title="Clean up">
              <Check label="Hide when still" checked={cursor.hideWhenStill} onChange={(hideWhenStill) => edit({ type: "cursorStyle", value: { hideWhenStill } })} />
              <p className="pc-why">Fades out after 1.5 s without moving.</p>
              <Check label="Remove shakes" checked={cursor.removeShakes} onChange={(removeShakes) => edit({ type: "cursorStyle", value: { removeShakes } })} />
              <p className="pc-why">Drops jumpy moves and holds still on clicks.</p>
            </Section>
            <div className="pc-btns one layout-footer-actions">
              <button disabled={!project.cursorStyle || JSON.stringify(cursor) === JSON.stringify(DEFAULT_CURSOR_STYLE)}
                onClick={() => edit({ type: "cursorStyle", value: null })}>Reset to defaults</button>
            </div>
          </fieldset>
        </>
      )}
    </Panel>
  );
}
const pieceStart = (p: Project, z: Zoom) => zoomPieces(p).find((v) => v.zoom.id === z.id)?.start ?? 0;
const pieceEnd = (p: Project, z: Zoom) => zoomPieces(p).filter((v) => v.zoom.id === z.id).at(-1)?.end ?? 0;

/** A zoom at the playhead: Follow cursor when the recording has cursor data, 3 s or up to the next zoom. */
export function zoomAtPlayhead(p: Project, time: number): Extract<Command, { type: "zoomAdd" }> | { select: string } | null {
  const clip = screenClipAt(p, time);
  if (!clip?.assetId) return null;
  const s = toSource(clip, time);
  const inside = (p.zooms || []).find((z) => z.assetId === clip.assetId && s >= z.start && s < z.end);
  if (inside) return { select: inside.id };
  const clipEnd = clip.in + Math.round(clip.duration * (clip.speed ?? 1));
  const next = Math.min(clipEnd, ...(p.zooms || []).filter((z) => z.assetId === clip.assetId && z.start > s).map((z) => z.start));
  const end = Math.min(next, s + 3_000_000);
  if (end - s < 300_000) return null;
  return {
    type: "zoomAdd",
    zoom: {
      assetId: clip.assetId, start: s, end, level: zoomStyleOf(p).defaultLevel,
      focus: cursorSupport(clip.assetId).data ? { kind: "cursor" } : { kind: "point", x: 0.5, y: 0.5 }, animation: "smooth",
    },
  };
}

// ---- Lane ----
function ZoomBlock({ piece, zoom: pxs, selected, disabled, cutMode, onSelect, onPatch, onCut }: {
  piece: ZoomPiece; zoom: number; selected: boolean; disabled: boolean; cutMode: boolean;
  onSelect: () => void; onPatch: (v: { start?: number; end?: number }) => unknown; onCut: (at: number) => unknown;
}) {
  const [drag, setDrag] = useState<{ mode: string; delta: number } | null>(null);
  const z = piece.zoom, c = piece.clip;
  // Gestures run in timeline time inside the clip that shows this piece.
  const pseudo = { ...c, start: piece.start, in: piece.start - c.start, duration: piece.end - piece.start, speed: 1 } as Clip;
  const bounded = (mode: string, delta: number) => {
    const v = trimGesture(pseudo, mode, delta, c.duration);
    const start = v.start ?? piece.start, duration = v.duration ?? piece.end - piece.start;
    if (mode === "move") {
      const s = Math.max(c.start, Math.min(c.start + c.duration - duration, start));
      return { start: s, end: s + duration };
    }
    return { start: Math.max(c.start, start), end: Math.min(c.start + c.duration, start + duration) };
  };
  const view = drag ? bounded(drag.mode, drag.delta) : { start: piece.start, end: piece.end };
  function begin(e: React.MouseEvent, mode: string) {
    if (disabled || e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    if (cutMode) {
      const r = (e.currentTarget as HTMLElement).closest(".timeline-clip")!.getBoundingClientRect();
      onCut(piece.start + ticks((e.clientX - r.left) / pxs));
      return;
    }
    onSelect();
    if ((mode === "left" && !piece.first) || (mode === "right" && !piece.last)) mode = "move";
    const origin = e.clientX;
    const move = (ev: MouseEvent) => setDrag({ mode, delta: ticks((ev.clientX - origin) / pxs) });
    const up = (ev: MouseEvent) => {
      window.removeEventListener("mousemove", move, true);
      window.removeEventListener("mouseup", up, true);
      setDrag(null);
      if (Math.abs(ev.clientX - origin) < 3) return;
      const v = bounded(mode, ticks((ev.clientX - origin) / pxs)), speed = c.speed ?? 1;
      if (mode === "move") {
        const d = Math.round((v.start - piece.start) * speed);
        onPatch({ start: z.start + d, end: z.end + d });
      } else if (mode === "left") onPatch({ start: toSource(c, v.start) });
      else onPatch({ end: toSource(c, v.end) });
    };
    window.addEventListener("mousemove", move, true);
    window.addEventListener("mouseup", up, true);
  }
  const label = `${z.origin === "auto" ? "Auto · " : ""}${levelLabel(z.level)}${z.focus.kind === "point" ? " · Fixed" : ""}`;
  const hold = z.why?.typing && z.why.typingFrom !== undefined && z.origin === "auto"
    ? Math.max(view.start, Math.min(view.end, c.start + Math.round((z.why.typingFrom - c.in) / (c.speed ?? 1)))) : undefined;
  return (
    <div className={`timeline-clip zoom-clip ${z.origin} ${selected ? "selected" : ""}`} data-zoom-id={z.id} role="button" tabIndex={0}
      aria-label={`Zoom ${label}`} aria-pressed={selected} title={`${zoomBadge(z)} · ${levelLabel(z.level)}`}
      style={{ left: 144 + seconds(view.start) * pxs, width: Math.max(8, seconds(view.end - view.start) * pxs) }}
      onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); onSelect(); } }}
      onMouseDown={(e) => begin(e, "move")}>
      {piece.first && <span className="trim left" onMouseDown={(e) => begin(e, "left")} />}
      {z.origin === "auto" ? <WandIcon size={12} /> : <ZoomIcon size={12} />}
      <span className="zoom-clip-label">{label}</span>
      {hold !== undefined && hold < view.end && (
        <i className="zoom-hold" style={{ left: seconds(hold - view.start) * pxs }}><b>typing holds</b></i>
      )}
      {piece.last && <span className="trim right" onMouseDown={(e) => begin(e, "right")} />}
    </div>
  );
}
export function ZoomLaneBlocks({ project, zoom, selected, busy, cutMode, panelOpen, select, edit }: {
  project: Project; zoom: number; selected: string; busy: boolean; cutMode: boolean; panelOpen: boolean;
  select: (id: string) => void; edit: (c: Command) => Promise<any>;
}) {
  const pieces = useMemo(() => zoomPieces(project), [project]);
  const first = project.clips.filter((c) => c.trackId === "video").reduce((n, c) => Math.min(n, c.start), Infinity);
  if (!pieces.length)
    return panelOpen ? (
      <div className="zoom-empty" style={{ left: 144 + seconds(Number.isFinite(first) ? first : 0) * zoom + 4 }}>No zooms yet · press Auto zoom or Z</div>
    ) : null;
  return (
    <>
      {pieces.map((piece) => (
        <ZoomBlock key={piece.zoom.id + ":" + piece.clip.id} piece={piece} zoom={zoom} selected={selected === piece.zoom.id}
          disabled={busy} cutMode={cutMode} onSelect={() => select(piece.zoom.id)}
          onCut={(at) => {
            const s = toSource(piece.clip, at);
            if (s > piece.zoom.start && s < piece.zoom.end) void edit({ type: "zoomSplit", id: piece.zoom.id, at: s });
          }}
          onPatch={(value) => edit({ type: "zoomUpdate", id: piece.zoom.id, value })} />
      ))}
    </>
  );
}
