import React, { useEffect, useRef, useState } from "react";
import { type Command, type Project, type Scene, type Take, seconds } from "../../../packages/project-core/index";
import { offBoard, sceneSpan, type SceneBoard } from "../../../packages/project-core/scenes";
import "./scenes.css";
import { Panel } from "./panel-controls";

export const media = (id: string) => `nami-media://asset/${encodeURIComponent(id)}`;
export const clock = (us: number) => {
  const s = Math.round(seconds(us));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
};
export const takeLength = (p: Project, t: Take) =>
  Math.max(0, ...p.assets.filter((a) => t.assetIds.includes(a.id)).map((a) => (a.offset || 0) + a.duration));
export const sceneTakes = (p: Project, scene: Scene) => p.takes.filter((t) => t.sceneId === scene.id);
export const isActive = (p: Project, scene: Scene, t: Take) => scene.selectedTakeId === t.id && !!sceneSpan(p, scene);

export const Svg = {
  grip: <svg className="ico" width="10" height="14" viewBox="0 0 10 14" fill="currentColor" aria-hidden="true"><circle cx="2.5" cy="2.5" r="1.3"/><circle cx="7.5" cy="2.5" r="1.3"/><circle cx="2.5" cy="7" r="1.3"/><circle cx="7.5" cy="7" r="1.3"/><circle cx="2.5" cy="11.5" r="1.3"/><circle cx="7.5" cy="11.5" r="1.3"/></svg>,
  right: <svg className="ico" width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M4.5 2.5 8 6l-3.5 3.5"/></svg>,
  down: <svg className="ico" width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M2.5 4.5 6 8l3.5-3.5"/></svg>,
  out: <svg className="ico" width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M4 2.5h5.5V8M9.5 2.5 3 9"/></svg>,
  pen: <svg className="ico" width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinejoin="round" aria-hidden="true"><path d="M2 10l.6-2.4L8 2.2 9.8 4 4.4 9.4z"/></svg>,
  plus: <svg className="ico" width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" aria-hidden="true"><path d="M6 2v8M2 6h8"/></svg>,
  more: <svg className="ico" width="12" height="12" viewBox="0 0 12 12" fill="currentColor" aria-hidden="true"><circle cx="2.5" cy="6" r="1.1"/><circle cx="6" cy="6" r="1.1"/><circle cx="9.5" cy="6" r="1.1"/></svg>,
};

/** A take's picture: the screen recording's first frame with the camera as a small circle. */
export function TakeThumb({ project, take }: { project: Project; take: Take }) {
  const assets = project.assets.filter((a) => take.assetIds.includes(a.id));
  const camera = assets.find((a) => a.kind === "video" && /camera/i.test(a.name));
  const screen = assets.find((a) => a.kind === "video" && a !== camera) || camera;
  return (
    <>
      {screen ? <video className="s" src={media(screen.id) + "#t=0.5"} preload="metadata" muted tabIndex={-1} /> : <span className="s audio">Audio</span>}
      {camera && camera !== screen && <video className="c" src={media(camera.id) + "#t=0.5"} preload="metadata" muted tabIndex={-1} />}
    </>
  );
}

/** Text that becomes a field on double-click or the pencil. Enter saves, Esc cancels, an empty name is refused. */
export function InlineName({ value, label, onSave, className = "", pencil = true, disabled = false, children }: {
  value: string; label: string; onSave: (v: string) => unknown; className?: string; pencil?: boolean; disabled?: boolean;
  children?: (start: () => void) => React.ReactNode;
}) {
  const [editing, setEditing] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const done = useRef(false);
  useEffect(() => {
    if (editing) input.current?.select();
  }, [editing]);
  const start = () => {
    if (disabled) return;
    done.current = false;
    setEditing(true);
  };
  // Enter saves, Esc and an empty name keep the old name. Saves once, whether by key or by leaving the field.
  const finish = (v?: string) => {
    if (done.current) return;
    done.current = true;
    setEditing(false);
    const name = v?.trim();
    if (name && name !== value) void onSave(name);
  };
  if (editing)
    return (
      <input
        ref={input}
        autoFocus
        className={`inline-name ${className}`}
        aria-label={label}
        defaultValue={value}
        maxLength={80}
        title="Enter saves · Esc cancels"
        onClick={(e) => e.stopPropagation()}
        onPointerDown={(e) => e.stopPropagation()}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === "Enter") finish(e.currentTarget.value);
          if (e.key === "Escape") finish();
        }}
        onBlur={(e) => finish(e.currentTarget.value)}
      />
    );
  return (
    <>
      <strong className={className} title={value} onDoubleClick={(e) => { e.stopPropagation(); start(); }}>{value}</strong>
      {pencil && !disabled && (
        <button className="pen" aria-label={`Rename ${value}`} title="Rename" onClick={(e) => { e.stopPropagation(); start(); }}>{Svg.pen}</button>
      )}
      {children?.(start)}
    </>
  );
}

/** Drag a scene by its grip. Returns the props for the list items and the current drop slot. */
export function useSceneDrag(order: Scene[], onMove: (id: string, index: number) => void, disabled: boolean) {
  const [drag, setDrag] = useState<{ id: string; dy: number; y0: number; to: number } | null>(null);
  const current = useRef(drag);
  current.current = drag;
  const items = useRef(new Map<string, HTMLElement>());
  useEffect(() => {
    if (!drag) return;
    const move = (e: PointerEvent) => {
      const rects = order.map((s) => items.current.get(s.id)?.getBoundingClientRect()).filter((r): r is DOMRect => !!r);
      let to = rects.findIndex((r) => e.clientY < r.top + r.height / 2);
      if (to < 0) to = rects.length;
      setDrag((d) => d && { ...d, dy: e.clientY - d.y0, to });
    };
    const up = () => {
      const d = current.current;
      setDrag(null);
      if (!d) return;
      const from = order.findIndex((s) => s.id === d.id);
      const index = d.to > from ? d.to - 1 : d.to;
      if (index !== from) onMove(d.id, index);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up, { once: true });
    return () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
    };
  }, [!!drag, order]);
  const ref = (id: string) => (el: HTMLElement | null) => {
    if (el) items.current.set(id, el);
    else items.current.delete(id);
  };
  const grip = (id: string) => ({
    onPointerDown: (e: React.PointerEvent) => {
      if (disabled || e.button !== 0) return;
      e.preventDefault();
      e.stopPropagation();
      setDrag({ id, dy: 0, y0: e.clientY, to: order.findIndex((s) => s.id === id) });
    },
  });
  return { drag, ref, grip };
}

type ListProps = {
  project: Project;
  board: SceneBoard | null;
  selected: string;
  onSelect: (id: string) => void;
  /** Starts a recording of this scene now (select + countdown). */
  onRecord: (sceneId: string) => void;
  canRecord: boolean;
  onRename: (scene: Scene, name: string) => void;
  onMove: (id: string, index: number) => void;
  edit: (c: Command) => Promise<any>;
  busy: boolean;
  freshTake?: string;
  onOpenPage: () => void;
};

/** Record window: the scenes, each with its line, a Record tile and its takes on one grid. */
export function RecordScenes(props: ListProps) {
  const { project, board, selected, onSelect, onRecord, canRecord, onRename, onMove, edit, busy, freshTake, onOpenPage } = props;
  const scenes = project.scenes || [];
  const quick = !board && scenes.length === 1;
  const { drag, ref, grip } = useSceneDrag(scenes, onMove, busy || quick);
  return (
    <>
      <div className="st-head">
        <h2>{quick ? "Takes" : "Scenes"}</h2>
        <span className="muted">{drag ? "Drop to move the scene" : board ? "From your Page" : quick ? "Quick recording" : "In NamiCut"}</span>
        {!quick && <button className="lbtn push" onClick={onOpenPage}>{board ? "Edit on Page" : "Plan on Page"} {Svg.out}</button>}
      </div>
      <div className="st-list" data-m="scene-list">
        {scenes.map((scene, i) => {
          const takes = sceneTakes(project, scene).filter((t) => !t.archived);
          const archived = sceneTakes(project, scene).length - takes.length;
          const lifted = drag?.id === scene.id;
          return (
            <React.Fragment key={scene.id}>
              {drag && drag.to === i && !lifted && <div className="st-drop" />}
              <article
                ref={ref(scene.id)}
                className={`st-scene ${selected === scene.id ? "sel" : ""} ${lifted ? "lift" : ""}`}
                style={lifted ? { transform: `translateY(${drag!.dy}px)` } : undefined}
                aria-current={selected === scene.id ? "true" : undefined}
                onClick={() => onSelect(scene.id)}
              >
                <span className={`st-grip ${quick ? "hidden" : ""}`} title="Drag to reorder" {...grip(scene.id)}>{Svg.grip}</span>
                <span className="st-num">{i + 1}</span>
                <div className="st-top">
                  <InlineName value={scene.name} label="Scene name" disabled={busy} onSave={(v) => onRename(scene, v)} />
                  {scene.onScreen && <span className="hint">{scene.onScreen}</span>}
                  {offBoard(scene, board) && <span className="hint warn">Not on the Page</span>}
                  <span className="count">
                    {takes.length ? `${takes.length} ${takes.length > 1 ? "takes" : "take"}` : "No takes yet"}
                    {archived ? ` · ${archived} archived` : ""}
                  </span>
                </div>
                {!quick && (
                  <p className={`st-spoken ${scene.script ? "" : "none"}`} title={scene.script}>
                    {scene.script ? `“${scene.script}”` : "No spoken line yet. Add one on the Page."}
                  </p>
                )}
                <div className="st-takes">
                  <button
                    className="st-rec"
                    disabled={!canRecord || busy}
                    title={canRecord ? `Record ${scene.name} now` : "Choose a screen to record first"}
                    onClick={(e) => {
                      e.stopPropagation();
                      onRecord(scene.id);
                    }}
                  >
                    <span className="dot" />Record
                  </button>
                  {takes.map((t) => {
                    const active = isActive(project, scene, t);
                    return (
                      <figure key={t.id} className={`st-take ${active ? "active" : ""}`}>
                        <div className="st-thumb">
                          <TakeThumb project={project} take={t} />
                          {active ? <span className="st-badge">In video</span> : t.id === freshTake ? <span className="st-badge new">New</span> : null}
                        </div>
                        <figcaption className="st-cap">
                          <InlineName value={t.name} label="Take name" pencil={false} disabled={busy}
                            onSave={(name) => edit({ type: "takeRename", id: t.id, name })} />
                          <span className="d">{clock(takeLength(project, t))}</span>
                        </figcaption>
                      </figure>
                    );
                  })}
                </div>
              </article>
            </React.Fragment>
          );
        })}
        {drag && drag.to === scenes.length && <div className="st-drop" />}
        {quick ? (
          <div className="st-card st-hintcard">
            <div className="t">
              <strong>Making a video with parts?</strong>
              <span>Write a Scene board on the Page. Each row becomes a scene here.</span>
            </div>
            <div className="st-pair">
              <button onClick={onOpenPage}>Open Page</button>
              <button disabled={busy} onClick={() => void edit({ type: "scene", name: `Scene ${scenes.length + 1}` })}>Add scene</button>
            </div>
          </div>
        ) : (
          <button className="st-add" disabled={busy} onClick={() => void edit({ type: "scene", name: `Scene ${scenes.length + 1}` })}>
            {Svg.plus}Add scene
          </button>
        )}
      </div>
    </>
  );
}

/** The first words spoken in a take (from the transcript), so a scene reads as what is said in it. */
function spokenLine(project: Project, take?: { assetIds: string[] }) {
  if (!take || !project.transcript?.length) return "";
  const words = project.transcript.filter((w) => take.assetIds.includes(w.assetId)).sort((a, b) => a.start - b.start);
  if (!words.length) return "";
  return words.slice(0, 8).map((w) => w.text.trim()).join(" ") + (words.length > 8 ? "…" : "");
}
/** Editor Scenes panel: one list, the active take per scene, takes on expand, files folded away. */
export function ScenesPanel(props: ListProps & { onImport: () => void; files: React.ReactNode; fileCount: number }) {
  const { project, board, selected, onSelect, onRecord, onRename, onMove, edit, busy, onOpenPage, onImport, files, fileCount } = props;
  const scenes = project.scenes || [];
  const [open, setOpen] = useState<Record<string, boolean>>({});
  const [archivedOpen, setArchivedOpen] = useState<Record<string, boolean>>({});
  const [menu, setMenu] = useState("");
  const [filesOpen, setFilesOpen] = useState(() => localStorage.getItem("nami.scenes.files") === "open");
  const { drag, ref, grip } = useSceneDrag(scenes, onMove, busy);
  useEffect(() => {
    if (!menu) return;
    const close = () => setMenu("");
    window.addEventListener("pointerdown", close);
    return () => window.removeEventListener("pointerdown", close);
  }, [menu]);
  const expanded = (s: Scene) => open[s.id] ?? s.id === selected;
  return (
    <Panel title="Scenes" chip={`${scenes.length} ${scenes.length === 1 ? "scene" : "scenes"}`} className="sp">
      <div className="pc-btns one sp-pair">
        <button disabled={busy} onClick={onImport}>{Svg.plus}Import</button>
      </div>
      <div className="sp-sub pc-block">
        <span>{drag ? "Drop to move the scene" : board ? "From your Page" : "In NamiCut"}</span>
        <button onClick={onOpenPage}>{board ? "Edit on Page" : "Plan on Page"} {Svg.out}</button>
      </div>
      <div className="sp-list pc-block">
        {scenes.map((scene, i) => {
          const all = sceneTakes(project, scene), takes = all.filter((t) => !t.archived), gone = all.filter((t) => t.archived);
          const active = all.find((t) => isActive(project, scene, t));
          const isOpen = expanded(scene), lifted = drag?.id === scene.id;
          const span = sceneSpan(project, scene);
          return (
            <React.Fragment key={scene.id}>
              {drag && drag.to === i && !lifted && <div className="sp-drop" />}
              <div ref={ref(scene.id)} className={`sp-scene ${selected === scene.id ? "sel" : ""} ${lifted ? "lift" : ""}`}
                style={lifted ? { transform: `translate(8px, ${drag!.dy}px)` } : undefined}>
                <div className="sp-row" onClick={() => { onSelect(scene.id); setOpen((o) => ({ ...o, [scene.id]: !isOpen })); }}>
                  <span className="g" title="Drag to reorder" {...grip(scene.id)}>{Svg.grip}</span>
                  <span className="n">{i + 1}</span>
                  <div className="sp-name">
                    <span className="sp-name-row">
                      <InlineName value={scene.name} label="Scene name" disabled={busy} onSave={(v) => onRename(scene, v)} />
                    </span>
                    <span>
                      {offBoard(scene, board) ? "Not on the Page · " : ""}
                      {active ? `${active.name}${takes.length > 1 ? ` · ${takes.length} takes` : ` · ${clock(span ? span.end - span.start : takeLength(project, active))}`}` : takes.length ? `${takes.length} spare ${takes.length > 1 ? "takes" : "take"}` : "Not recorded"}
                    </span>
                  </div>
                  <span className="sp-row-end">
                    <button className="sp-rec-dot" disabled={busy} aria-label={`Record a take for ${scene.name}`} data-tip="Record a take for this scene"
                      onClick={(e) => { e.stopPropagation(); setOpen(Object.fromEntries(scenes.map((s) => [s.id, expanded(s)]))); onRecord(scene.id); }}><i aria-hidden="true" /></button>
                    <button className="c" aria-label={`${isOpen ? "Collapse" : "Expand"} ${scene.name}`} aria-expanded={isOpen}
                      onClick={(e) => { e.stopPropagation(); setOpen((o) => ({ ...o, [scene.id]: !isOpen })); }}>{isOpen ? Svg.down : Svg.right}</button>
                  </span>
                </div>
                {isOpen && spokenLine(project, active) && <p className="sp-line">“{spokenLine(project, active)}”</p>}
                {isOpen && (
                  <div className="sp-takes">
                    {[...takes, ...(archivedOpen[scene.id] ? gone : [])].map((t) => {
                      const on = isActive(project, scene, t);
                      return (
                        <div className={`sp-take ${t.archived ? "archived" : ""}`} key={t.id}>
                          <div className="sp-th"><TakeThumb project={project} take={t} /></div>
                          <div className="t">
                            <span className="sp-name-row">
                              <InlineName value={t.name} label="Take name" disabled={busy}
                                onSave={(name) => edit({ type: "takeRename", id: t.id, name })}>
                                {() => (
                                  <button className="more" aria-label={`More for ${t.name}`} title="More" aria-expanded={menu === t.id}
                                    onPointerDown={(e) => e.stopPropagation()} onClick={(e) => { e.stopPropagation(); setMenu(menu === t.id ? "" : t.id); }}>{Svg.more}</button>
                                )}
                              </InlineName>
                            </span>
                            <span>{clock(takeLength(project, t))}{t.edit ? " · own cuts" : ""}</span>
                            {menu === t.id && (
                              <div className="sp-menu" role="menu" onPointerDown={(e) => e.stopPropagation()}>
                                {t.edit && !on && <button role="menuitem" onClick={() => { setMenu(""); void edit({ type: "takeEditReset", takeId: t.id }); }}>Start from the full take</button>}
                                {!on && <button role="menuitem" onClick={() => { setMenu(""); void edit({ type: "takeArchive", id: t.id, archived: !t.archived }); }}>{t.archived ? "Restore" : "Archive"}</button>}
                                {on && <span className="sp-menu-note">In the video. Use another take to archive it.</span>}
                              </div>
                            )}
                          </div>
                          {on ? <span className="sp-inuse">In video</span>
                            : t.archived ? <button disabled={busy} onClick={() => edit({ type: "takeArchive", id: t.id, archived: false })}>Restore</button>
                            : <button disabled={busy} title="Swap this take into the scene. Each take keeps its own cuts." onClick={() => edit({ type: "useTake", takeId: t.id })}>Use</button>}
                        </div>
                      );
                    })}
                    <button className="sp-arch sp-rec-take" disabled={busy} title="Record another take of this scene" onClick={() => onRecord(scene.id)}>+ Record a take</button>
                    {gone.length > 0 && (
                      <button className="sp-arch" onClick={() => setArchivedOpen((o) => ({ ...o, [scene.id]: !o[scene.id] }))}>
                        {archivedOpen[scene.id] ? "Hide archived" : `Show archived (${gone.length})`}
                      </button>
                    )}
                  </div>
                )}
              </div>
            </React.Fragment>
          );
        })}
        {drag && drag.to === scenes.length && <div className="sp-drop" />}
      </div>
      <div className="sp-files pc-block">
        <button className="h" aria-expanded={filesOpen} onClick={() => { localStorage.setItem("nami.scenes.files", filesOpen ? "closed" : "open"); setFilesOpen(!filesOpen); }}>
          <span>{filesOpen ? Svg.down : Svg.right}</span><strong>Files</strong><span className="muted">{fileCount}</span>
        </button>
        {filesOpen && files}
      </div>
    </Panel>
  );
}
