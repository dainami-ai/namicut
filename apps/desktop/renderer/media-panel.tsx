import React, { useEffect, useRef, useState } from "react";
import type { Command, Project } from "../../../packages/project-core/index";
import { sceneSpans } from "../../../packages/project-core/scenes";
import { clock, takeLength, TakeThumb } from "./scenes-ui";
import { Panel } from "./panel-controls";
import { FileActions, type PoolFile } from "./project-files";
import { useMaterials } from "./page-materials";
import { MaterialsGrid, Menu, length } from "./materials-grid";
import { openRecordMaterial } from "./record-material";
import type { MaterialView } from "../materials-service";

type Tab = "Film" | "Materials";
const media = (id: string) => `nami-media://asset/${encodeURIComponent(id)}`;

/** A Film row: a scene's take on the timeline (or its newest take), or the filmed video when it isn't a take. */
type FilmRow = { id: string; name: string; group?: string; start?: number; duration: number; preview: React.ReactNode; used: boolean; scene?: string };

/** Edit → Media: Film (you on camera) and Materials (the same list as the Page's right column). */
export function MediaPanel({
  project,
  busy,
  send,
  edit,
  onRecord,
  onSeek,
  onSelectClip,
  now,
  previewStatus,
}: {
  project: Project;
  busy: boolean;
  send: (method: string, args?: any) => Promise<any>;
  edit: (command: Command) => Promise<any>;
  onRecord: (target?: string) => void;
  onSeek: (time: number) => void;
  onSelectClip: (id: string) => void;
  now: () => number;
  previewStatus: (id: string) => React.ReactNode;
}) {
  const [tab, setTab] = useState<Tab>("Film");
  const [queries, setQueries] = useState({ Film: "", Materials: "" });
  const [detail, setDetail] = useState(""), [selected, setSelected] = useState("");
  const [adding, setAdding] = useState<HTMLElement | null>(null);
  const [files, setFiles] = useState<PoolFile[] | null>(null), [reload, refresh] = useState(0);
  const [error, setError] = useState("");
  const materials = useMaterials(project.id, project.revision);
  const pool = useRef<HTMLDivElement>(null), returnFocus = useRef<HTMLElement | null>(null);
  // File rows for a take's Sources (Show in Finder, Copy path, Locate original).
  useEffect(() => {
    if (!detail) return;
    let live = true;
    window.nami.call("homeInfo").then((v) => live && setFiles(v.files), () => {});
    return () => { live = false; };
  }, [detail, project.revision, reload]);
  function act(fn: () => Promise<unknown>) {
    setError("");
    void fn().catch((e) => setError(String(e).replace(/^Error: (Error invoking remote method 'nami:call': )?(Error: )?/, "")));
  }
  const run = (method: string, args: any = {}) =>
    send(method, { projectId: project.id, ...args }).then((v) => { materials.refresh(); return v; }, (e) => { materials.setError(String(e).replace(/^Error: (Error invoking remote method 'nami:call': )?(Error: )?/, "")); });

  const spans = sceneSpans(project);
  const usedIds = new Set(project.clips.map((c) => c.assetId));
  const rows: FilmRow[] = [];
  const view = materials.view, film = view?.film ?? view?.suggested ?? null;
  const takeIds = new Set(project.takes.flatMap((t) => t.assetIds));
  if (film && !takeIds.has(film.assetId)) {
    rows.push({
      id: film.assetId, name: film.name, duration: film.duration, used: usedIds.has(film.assetId),
      start: project.clips.filter((c) => c.assetId === film.assetId).sort((a, b) => a.start - b.start)[0]?.start,
      preview: film.missing ? <span className="film-row-missing">File missing</span> : <video src={media(film.assetId) + "#t=1"} muted preload="metadata" aria-hidden />,
    });
  }
  const scenes = (project.scenes || []).filter((s) => project.takes.some((t) => t.sceneId === s.id));
  for (const s of scenes) {
    const take = project.takes.find((t) => t.id === s.selectedTakeId) ?? project.takes.find((t) => t.sceneId === s.id)!;
    const span = spans.find((r) => r.scene.id === s.id);
    rows.push({
      id: s.id, scene: s.id, group: s.name, name: `${s.name} · ${take.name}`, start: span?.start,
      duration: span ? span.end - span.start : takeLength(project, take), used: !!span,
      preview: <TakeThumb project={project} take={take} />,
    });
  }
  rows.sort((a, b) => (a.start ?? Infinity) - (b.start ?? Infinity));
  const q = queries.Film.trim().toLowerCase();
  const shownRows = rows.filter((r) => !q || r.name.toLowerCase().includes(q));

  // Details of one recording (scene): Redo recording, Find on timeline, Sources, Previous takes.
  const scene = project.scenes?.find((s) => s.id === detail), takes = project.takes.filter((t) => t.sceneId === detail);
  const active = takes.find((t) => t.id === scene?.selectedTakeId && spans.some((r) => r.scene.id === detail));
  const scope = active || takes[0];
  const assetById = new Map(project.assets.map((a) => [a.id, a])), fileById = new Map(files?.map((f) => [f.id, f]));
  function inspect(id: string) {
    returnFocus.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setSelected(id);
    setDetail(id);
    requestAnimationFrame(() => pool.current?.querySelector<HTMLButtonElement>(".pool-back")?.focus());
  }
  function closeDetail() {
    setDetail("");
    requestAnimationFrame(() => returnFocus.current?.focus());
  }
  function occurrences(ids: string[]) {
    const instances = new Map<string, number>();
    for (const c of project.clips.filter((c) => ids.includes(c.assetId || ""))) {
      const id = c.instanceId || c.id;
      instances.set(id, Math.min(instances.get(id) ?? Infinity, c.start));
    }
    return [...instances.values()].sort((a, b) => a - b).map((t, i) => (
      <button key={i} onClick={() => onSeek(t)}>Find on timeline · {clock(t)}</button>
    ));
  }

  // Materials onto the timeline at the playhead. `both`: a screen + camera card goes with its pair, the screen
  // leading and the camera (with its mic) on the recorder's clock, as one linked set.
  const hasFootage = project.clips.some((c) => c.trackId === "video" || c.trackId === "camera");
  const addAt = (item: MaterialView, start: number, both = false) => {
    if (item.missing || busy) return;
    const other = both && item.pair ? view?.items.find((i) => i.assetId === item.pair && !i.missing) : undefined;
    if (other) {
      const [lead, cam] = item.role === "camera" ? [other, item] : [item, other];
      const set = [cam.assetId, ...(cam.with ?? []), ...(lead.with ?? [])].filter((id, i, all) => id !== lead.assetId && all.indexOf(id) === i);
      act(() => edit({ type: "insert", assetId: lead.assetId, start, free: true, trackId: "video", with: set }));
      return;
    }
    const overlay = item.kind !== "audio" && hasFootage && !item.with?.length && project.tracks.some((t) => t.kind === "motion");
    act(() => edit({ type: "insert", assetId: item.assetId, start, free: true, ...(overlay ? { asOverlay: true } : {}), ...(item.with?.length ? { with: item.with } : {}) }));
  };

  return (
    <Panel title="Media" className="media-panel">
      <div ref={pool} className="pc-block media-pool"
        onKeyDown={(e) => { if (e.key === "Escape" && detail) { e.stopPropagation(); closeDetail(); } }}>
        <div className="media-tabs" role="tablist">
          {(["Film", "Materials"] as Tab[]).map((t) => (
            <button key={t} role="tab" aria-selected={t === tab} onClick={() => { setTab(t); setDetail(""); }}>
              {t}<small>{t === "Film" ? rows.length : view?.items.length ?? ""}</small>
            </button>
          ))}
        </div>
        {tab === "Materials" && (
          <MaterialsGrid
            projectId={project.id}
            where="edit"
            view={view}
            run={run}
            setError={materials.setError}
            onAdd={(item, both) => addAt(item, now(), both)}
            onCapture={() => openRecordMaterial()}
            query={queries.Materials}
            setQuery={(v) => setQueries({ ...queries, Materials: v })}
            notUsedChip
          />
        )}
        {tab === "Film" && !detail && (
          <>
            <div className="mat-tools film-tools">
              <input aria-label="Search film" placeholder="Search" value={queries.Film} onChange={(e) => setQueries({ ...queries, Film: e.target.value })} />
              <button className="mat-tool" aria-label="Add film" title="Add" aria-haspopup="menu" aria-expanded={!!adding} onClick={(e) => setAdding(adding ? null : e.currentTarget)}>＋</button>
              {adding && (
                <Menu anchor={adding} onClose={() => setAdding(null)}>
                  <button role="menuitem" disabled={busy} onClick={() => onRecord()}>Record…</button>
                  <button role="menuitem" disabled={busy} onClick={() => act(() => send("filmAdd", { projectId: project.id, modelId: localStorage.getItem("transcription-model") || undefined }))}>Add filmed video…</button>
                </Menu>
              )}
            </div>
            <div className="film-list">
              {shownRows.map((r, i) => (
                <React.Fragment key={r.id}>
                  {r.group && shownRows[i - 1]?.group !== r.group && <div className="film-group">{r.group}</div>}
                  <div className={"film-row" + (selected === r.id ? " is-selected" : "")}>
                    <button className="film-row-main" title={r.name}
                      onClick={() => {
                        setSelected(r.id);
                        if (r.start !== undefined) onSeek(r.start);
                        if (!r.scene) { const c = project.clips.find((c) => c.assetId === r.id); if (c) onSelectClip(c.id); }
                      }}
                      onDoubleClick={() => r.scene && inspect(r.id)}>
                      <span className="film-row-thumb">{r.preview}{r.used && <span className="mat-dot" aria-label="On the timeline" />}</span>
                      <span className="film-row-text"><b>{r.name}</b><small>{length(r.duration)}</small></span>
                    </button>
                    {r.scene && <button className="mat-more film-row-more" aria-label={`More for ${r.name}`} onClick={() => inspect(r.id)}>⋯</button>}
                  </div>
                </React.Fragment>
              ))}
            </div>
          </>
        )}
        {tab === "Film" && detail && scene && (
          <section className="pool-details">
            <button className="pool-back" onClick={closeDetail}>‹ Back</button>
            <h3>{rows.find((r) => r.id === detail)?.name ?? scene.name}</h3>
            {scope && (
              <>
                {active && <button disabled={busy} onClick={() => onRecord(detail)}>Redo recording…</button>}
                {occurrences(scope.assetIds)}
                <details>
                  <summary>Sources ({scope.assetIds.length})</summary>
                  {scope.assetIds.map((id) => {
                    const f = fileById.get(id);
                    return f && (
                      <div key={id}>
                        <strong>{f.name}</strong>
                        <small>{scope.capture?.sources.find((s) => s.assetId === id)?.role || assetById.get(id)?.kind} · {clock(assetById.get(id)?.duration || 0)}</small>
                        <small>{f.path}</small>
                        <FileActions file={f} asset={assetById.has(f.id)} busy={busy} act={act} refresh={() => refresh((n) => n + 1)} />
                        {assetById.get(id)?.kind === "video" && previewStatus(id)}
                      </div>
                    );
                  })}
                </details>
                {takes.some((t) => t.id !== active?.id) && (
                  <details>
                    <summary>Previous takes</summary>
                    {takes.filter((t) => t.id !== active?.id).map((t) => (
                      <div key={t.id}>
                        <strong>{t.name} · {clock(t.edit?.length ?? takeLength(project, t))}</strong>
                        <button disabled={busy} onClick={() => act(() => edit({ type: "restoreChunkTake", takeId: t.id }))}>Restore</button>
                      </div>
                    ))}
                  </details>
                )}
              </>
            )}
          </section>
        )}
        {(error || materials.error) && <p role="alert" className="mat-error">{error || materials.error}</p>}
      </div>
    </Panel>
  );
}
