import { words } from "../../../packages/project-core/platform-words";
import React, { useState } from "react";
import type { Command, Project } from "../../../packages/project-core/index";
import { usePreviewRow } from "./preview-source";
import { sceneSpans } from "../../../packages/project-core/scenes";
import { clock, takeLength, TakeThumb } from "./scenes-ui";
import { Panel } from "./panel-controls";
import { useMaterials } from "./page-materials";
import { MaterialsGrid, Menu, length } from "./materials-grid";
import { openRecordMaterial } from "./record-material";
import type { MaterialView } from "../materials-service";

type Tab = "Film" | "Materials";
const media = (id: string) => `nami-media://asset/${encodeURIComponent(id)}`;

/** A Film card: a scene's take on the timeline (or its newest take), or the filmed video when it isn't a take. */
type FilmRow = { id: string; name: string; group?: string; start?: number; duration: number; preview: React.ReactNode; used: boolean; scene?: string };

function PreviewStatus({ id }: { id: string }) {
  const row = usePreviewRow(id);
  if (!row) return null;
  return <small title={row.error}>{row.state === "ready" ? "Preview copy ready" : row.state === "making" ? `Preview copy ${Math.floor(row.progress * 100)}%` : row.state === "failed" ? "Copy failed · plays original" : "Preview copy soon"}</small>;
}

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
}: {
  project: Project;
  busy: boolean;
  send: (method: string, args?: any) => Promise<any>;
  edit: (command: Command) => Promise<any>;
  onRecord: (target?: string) => void;
  onSeek: (time: number) => void;
  onSelectClip: (id: string) => void;
  now: () => number;
}) {
  const [tab, setTab] = useState<Tab>("Film");
  const [queries, setQueries] = useState({ Film: "", Materials: "" });
  const [selected, setSelected] = useState("");
  const [adding, setAdding] = useState<HTMLElement | null>(null);
  const [error, setError] = useState("");
  const materials = useMaterials(project.id, project.revision);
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
      preview: film.missing ? <span className="mat-thumb-status">File missing</span> : <video src={media(film.assetId) + "#t=1"} muted preload="metadata" aria-hidden />,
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

  // A card's menu (⋯ or right-click): Find on timeline, Redo recording, Previous takes, Show in Finder.
  const [menu, setMenu] = useState<{ row: FilmRow; anchor: HTMLElement } | null>(null);
  const [missing, setMissing] = useState(new Set<string>());
  React.useEffect(() => {
    if (!menu) return;
    let live = true;
    window.nami.call("homeInfo").then(({ files }) => {
      if (live) setMissing(new Set(files.filter((f: { missing?: boolean }) => f.missing).map((f: { id: string }) => f.id)));
    }, (e) => { if (live) setError(String(e)); });
    return () => { live = false; };
  }, [menu, project.revision]);
  function startsOf(ids: string[]) {
    const instances = new Map<string, number>();
    for (const c of project.clips.filter((c) => ids.includes(c.assetId || ""))) {
      const id = c.instanceId || c.id;
      instances.set(id, Math.min(instances.get(id) ?? Infinity, c.start));
    }
    return [...new Set(instances.values())].sort((a, b) => a - b);
  }
  function filmMenu(row: FilmRow, anchor: HTMLElement) {
    const scene = project.scenes?.find((s) => s.id === row.scene), takes = row.scene ? project.takes.filter((t) => t.sceneId === row.scene) : [];
    const selectedTake = takes.find((t) => t.id === scene?.selectedTakeId);
    const active = row.start !== undefined ? selectedTake : undefined;
    const ids = row.scene ? (selectedTake || takes[0])?.assetIds ?? [] : [row.id];
    const older = takes.filter((t) => t.id !== active?.id);
    const close = () => setMenu(null);
    return (
      <Menu anchor={anchor} onClose={close}>
        {startsOf(ids).map((t, i) => <button key={i} role="menuitem" onClick={() => { close(); onSeek(t); }}>Find on timeline · {clock(t)}</button>)}
        {active && <button role="menuitem" disabled={busy} onClick={() => { close(); onRecord(row.scene); }}>Redo recording…</button>}
        {!!older.length && <><hr />{older.map((t) => (
          <button key={t.id} role="menuitem" disabled={busy} onClick={() => { close(); act(() => edit({ type: "restoreChunkTake", takeId: t.id })); }}>
            Use {t.name} · {clock(t.edit?.length ?? takeLength(project, t))}
          </button>
        ))}</>}
        {ids.map((id) => {
          const asset = project.assets.find((a) => a.id === id);
          if (!asset) return null;
          const target = { projectId: project.id, assetId: id };
          return <React.Fragment key={id}>
            <hr />
            {ids.length > 1 && <strong title={asset.name}>{asset.name}</strong>}
            {missing.has(id) ? (
              <button role="menuitem" disabled={busy} onClick={() => act(async () => {
                if (await send("restoreAsset", { id })) {
                  window.dispatchEvent(new CustomEvent("media-restored", { detail: id }));
                  setMissing((previous) => { const next = new Set(previous); next.delete(id); return next; });
                  materials.refresh();
                }
              })}>Locate original…</button>
            ) : (
              <button role="menuitem" disabled={busy} onClick={() => act(() => send("fileAction", target))}>Show in {words.files}</button>
            )}
            <button role="menuitem" disabled={busy} onClick={() => act(() => send("fileAction", { ...target, action: "copy" }))}>Copy path</button>
            {asset.kind === "video" && <PreviewStatus id={id} />}
          </React.Fragment>;
        })}
      </Menu>
    );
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
      <div className="pc-block media-pool">
        <div className="media-tabs" role="tablist">
          {(["Film", "Materials"] as Tab[]).map((t) => (
            <button key={t} role="tab" aria-selected={t === tab} onClick={() => { setTab(t); setMenu(null); }}>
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
        {tab === "Film" && (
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
            <div className="mat-grid film-grid">
              {shownRows.map((r) => (
                <div key={r.id} className={"mat-card film-card" + (selected === r.id ? " is-selected" : "") + (menu?.row.id === r.id ? " is-menu" : "")}
                  onContextMenu={(e) => { e.preventDefault(); setMenu({ row: r, anchor: e.currentTarget.querySelector<HTMLElement>(".mat-more") ?? e.currentTarget }); }}>
                  <button className="mat-thumb film-card-thumb" title={r.name} aria-label={r.name}
                    onClick={() => {
                      setSelected(r.id);
                      if (r.start !== undefined) onSeek(r.start);
                      if (!r.scene) { const c = project.clips.find((c) => c.assetId === r.id); if (c) onSelectClip(c.id); }
                    }}>
                    {r.preview}
                    {r.used && <span className="mat-dot" aria-label="On the timeline" />}
                    {!!r.duration && <span className="mat-len">{length(r.duration)}</span>}
                  </button>
                  <div className="mat-name">
                    <span title={r.name}>{r.name}</span>
                    <button className="mat-more" aria-label={`More for ${r.name}`} aria-haspopup="menu" aria-expanded={menu?.row.id === r.id}
                      onClick={(e) => setMenu(menu ? null : { row: r, anchor: e.currentTarget })}>⋯</button>
                  </div>
                </div>
              ))}
            </div>
            {menu && filmMenu(menu.row, menu.anchor)}
          </>
        )}
        {(error || materials.error) && <p role="alert" className="mat-error">{error || materials.error}</p>}
      </div>
    </Panel>
  );
}
