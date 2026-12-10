import React, { useCallback, useEffect, useRef, useState } from "react";
import { firstCutInstruction } from "../../../packages/project-core/first-cut";
import { usePopup } from "./page-blocks";
import { PartProgressSection, type PartsController } from "./page-parts";
import type { MaterialsView, MaterialView, Copy, FilmView } from "../materials-service";
import type { PartsView } from "../parts-service";
import type { IndexStatus } from "../source-indexer";

const media = (id: string) => `nami-media://asset/${encodeURIComponent(id)}`;
const call = (method: string, args: any) => window.nami.call(method, args);
const model = () => localStorage.getItem("transcription-model") || undefined;

export function length(us = 0) {
  const s = Math.floor(us / 1e6), h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), r = s % 60;
  return h ? `${h}:${String(m).padStart(2, "0")}:${String(r).padStart(2, "0")}` : `${m}:${String(r).padStart(2, "0")}`;
}
const gb = (b = 0) => (b >= 1e9 ? `${(b / 1e9).toFixed(1)} GB` : `${Math.max(1, Math.round(b / 1e6))} MB`);
function total(us: number) {
  const m = Math.round(us / 6e7);
  return m >= 60 ? `${Math.floor(m / 60)} h ${m % 60} min` : `${Math.max(1, m)} min`;
}
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** One project's film and materials, kept current from the app's events (no file watching). */
export function useMaterials(projectId: string, revision: number) {
  const [view, setView] = useState<MaterialsView | null>(null);
  const [error, setError] = useState("");
  const live = useRef(projectId);
  const refresh = useCallback(() => {
    const id = projectId;
    call("materials", { projectId: id }).then((v) => live.current === id && (setView(v), setError("")), (e) => live.current === id && setError(String(e).replace(/^Error: (Error invoking remote method 'nami:call': )?(Error: )?/, "")));
  }, [projectId]);
  useEffect(() => {
    live.current = projectId;
    setView(null);
    refresh();
    return window.nami.subscribe((e: any) => {
      if (e.type !== "materials" || e.projectId !== projectId) return;
      if (e.index) setView((v) => v && { ...v, items: v.items.map((it) => (it.assetId === e.index.assetId ? { ...it, index: e.index as IndexStatus } : it)) });
      else if (e.copy) setView((v) => v && { ...v, copying: [...v.copying.filter((c) => c.id !== e.copy.id), e.copy as Copy] });
      else refresh();
    });
  }, [projectId]);
  // Undo/redo in the editor can add or remove the files: read again when the project changes.
  useEffect(() => {
    const t = setTimeout(refresh, 300);
    return () => clearTimeout(t);
  }, [revision]);
  return { view, error, setError, refresh };
}

function Bar({ value }: { value?: number }) {
  return (
    <span className={"page-source-bar" + (value === undefined ? " page-source-bar-busy" : "")} role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={value}>
      <span style={value === undefined ? undefined : { width: `${Math.max(2, Math.min(100, value))}%` }} />
    </span>
  );
}
function Poster({ id, kind, className }: { id: string; kind?: string; className: string }) {
  if (kind === "image") return <span className={className}><img src={media(id)} alt="" /></span>;
  return (
    <span className={className}>
      <video src={media(id) + "#t=2"} muted preload="metadata" playsInline aria-hidden />
    </span>
  );
}

/** One project's matched parts, kept current from app events (never creates parts.nami.json on old projects). */
export function useParts(projectId: string, revision: number) {
  const [view, setView] = useState<PartsView | null>(null);
  const [matching, setMatching] = useState(false);
  const [error, setError] = useState("");
  const live = useRef(projectId);
  const refresh = useCallback(() => {
    const id = projectId;
    call("parts", { projectId: id }).then(
      (v) => live.current === id && (setView(v), setError("")),
      (e) => live.current === id && setError(String(e).replace(/^Error: (Error invoking remote method 'nami:call': )?(Error: )?/, "")),
    );
  }, [projectId]);
  useEffect(() => {
    live.current = projectId;
    setView(null);
    setError("");
    refresh();
    return window.nami.subscribe((e: any) => {
      if (e.type === "parts" && e.projectId === projectId) refresh();
    });
  }, [projectId, refresh]);
  useEffect(() => {
    const t = setTimeout(refresh, 300);
    return () => clearTimeout(t);
  }, [revision, refresh]);
  const match = useCallback(async () => {
    const id = projectId;
    setMatching(true);
    setError("");
    try {
      const next = await call("partsMatch", { projectId: id });
      if (live.current === id) setView(next);
      return next as PartsView;
    } catch (e) {
      if (live.current === id) setError(String(e).replace(/^Error: (Error invoking remote method 'nami:call': )?(Error: )?/, ""));
      return null;
    } finally {
      if (live.current === id) setMatching(false);
    }
  }, [projectId]);
  return { view, matching, error, setError, match, refresh };
}

/** Top of the Page: Filmed video card, match summary (when matched), then the Materials tray. */
export function PageSources({ projectId, projectName, revision, busy, onRecord, parts, matching, matchError, onMatch, onPlaySource, edit, onOpenEditor }: {
  projectId: string;
  projectName: string;
  revision: number;
  busy: boolean;
  onRecord: () => void;
  parts?: PartsView | null;
  matching?: boolean;
  matchError?: string;
  onMatch?: () => Promise<any>;
  onPlaySource?: (startUs: number, endUs?: number) => void;
  edit?: PartsController;
  onOpenEditor?: () => void;
}) {
  const { view, error, setError, refresh } = useMaterials(projectId, revision);
  const run = (method: string, args: any = {}) =>
    call(method, { projectId, ...args }).then(refresh, (e) => setError(String(e).replace(/^Error: (Error invoking remote method 'nami:call': )?(Error: )?/, "")));
  const film = view?.film ?? null;
  const matched = !!(film && parts && parts.parts.length > 0 && parts.film === film.assetId);
  const shownError = matchError || error || edit?.error;
  return (
    <div className="page-sources">
      <FilmCard projectId={projectId} projectName={projectName} view={view} busy={busy} onRecord={onRecord} run={run} matched={matched} matching={!!matching} onMatch={onMatch} edit={edit} onOpenEditor={onOpenEditor} />
      {matched && parts && <MatchSummary parts={parts} onPlaySource={onPlaySource} />}
      <MaterialsTray view={view} run={run} setError={setError} picksCount={edit?.view?.progress.picksCount ?? 0} />
      {shownError && <p className="page-source-error" role="alert">{shownError}</p>}
    </div>
  );
}

function MatchSummary({ parts, onPlaySource }: { parts: PartsView; onPlaySource?: (startUs: number, endUs?: number) => void }) {
  const s = parts.summary;
  const items: React.ReactNode[] = [
    <span key="matched" className="page-match-summary-main">
      {s.unmatched > 0 ? `${s.matched} of ${s.total} parts matched` : `${plural(s.matched, "part", "parts")} matched`}
    </span>,
  ];
  if (s.unmatched > 0) items.push(<span key="unmatched" className="page-match-warn">{s.unmatched} unmatched</span>);
  if (s.changed > 0) items.push(<span key="changed">{plural(s.changed, "part", "parts")} said differently</span>);
  if (s.repeats > 0) items.push(<span key="repeats">{plural(s.repeats, "line", "lines")} said twice</span>);
  if (s.newLines > 0) items.push(<span key="new">{plural(s.newLines, "new line", "new lines")}</span>);
  return (
    <div className="page-match-summary" aria-label="Match summary">
      <div className="page-match-summary-line">
        {items.map((node, i) => (
          <React.Fragment key={i}>
            {i > 0 && <span className="page-match-dot" aria-hidden="true">·</span>}
            {node}
          </React.Fragment>
        ))}
      </div>
      {parts.extraLines.length > 0 && (
        <div className="page-match-extras">
          {parts.extraLines.map((line, i) => (
            <button key={i} className="page-flag page-flag-added" onClick={() => onPlaySource?.(line.start, line.end)} title={line.text}>
              <span className="page-flag-tag">+ New line · {length(line.start)}–{length(line.end)}</span>
              <span className="page-flag-quote">“{line.text.length > 90 ? line.text.slice(0, 89) + "…" : line.text}”</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

function FilmCard({ projectId, projectName, view, busy, onRecord, run, matched, matching, onMatch, edit, onOpenEditor }: {
  projectId: string;
  projectName: string;
  view: MaterialsView | null;
  busy: boolean;
  onRecord: () => void;
  run: (m: string, a?: any) => Promise<any>;
  matched: boolean;
  matching: boolean;
  onMatch?: () => Promise<any>;
  edit?: PartsController;
  onOpenEditor?: () => void;
}) {
  const [copiedCut, setCopiedCut] = useState(false);
  const copyTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(copyTimer.current), []);
  const copyFirstCut = () => {
    const text = firstCutInstruction(projectName, projectId);
    void navigator.clipboard?.writeText(text).catch(() => {});
    setCopiedCut(true);
    clearTimeout(copyTimer.current);
    copyTimer.current = setTimeout(() => setCopiedCut(false), 3500);
  };
  const film = view?.film ?? null;
  const copy = view?.copying.find((c) => c.kind === "film");
  if (copy) {
    return (
      <section className="page-source-card page-film" aria-label="Filmed video">
        <span className="page-film-poster page-film-empty" aria-hidden>▶</span>
        <div className="page-source-text">
          <strong title={copy.name}>{copy.name}</strong>
          {copy.error ? <small className="page-source-bad">Couldn't copy it: {copy.error}</small>
            : <small>Copying into the project · {gb(copy.bytes)} of {gb(copy.total)}</small>}
          {!copy.error && <Bar value={copy.total ? (copy.bytes / copy.total) * 100 : undefined} />}
        </div>
        {copy.error && <div className="page-source-actions"><button onClick={() => void run("materialsDismiss", { copyId: copy.id })}>Dismiss</button></div>}
      </section>
    );
  }
  const suggested = view?.suggested;
  if (!film && suggested) {
    // An older project: footage is already on the timeline, it just isn't marked as the filmed video yet.
    const facts = [length(suggested.duration), suggested.width && suggested.height ? `${suggested.width}×${suggested.height}` : "", suggested.fps ? `${Math.round(suggested.fps)} fps` : ""].filter(Boolean).join(" · ");
    return (
      <section className="page-source-card page-film" aria-label="Filmed video">
        <Poster id={suggested.assetId} className="page-film-poster" />
        <div className="page-source-text">
          <strong title={suggested.name}>{suggested.name}</strong>
          <small>{facts}</small>
          <small>On the timeline · {suggested.words ? "transcribed" : "not transcribed yet"}</small>
        </div>
        <div className="page-source-actions">
          <button className="home-primary" disabled={busy} onClick={() => void run("filmUse", { assetId: suggested.assetId, modelId: model() })}>Use the recording on the timeline</button>
          <button onClick={() => void run("filmAdd", { modelId: model() })}>Add filmed video…</button>
        </div>
      </section>
    );
  }
  if (!film) {
    return (
      <section className="page-source-card page-film" aria-label="Filmed video">
        <span className="page-film-poster page-film-empty" aria-hidden>▶</span>
        <div className="page-source-text">
          <strong>Filmed video</strong>
          <small>Not filmed yet. Record here, or add a video you filmed somewhere else.</small>
        </div>
        <div className="page-source-actions">
          <button disabled={!view || busy} onClick={onRecord}>◉ Record</button>
          <button disabled={!view} onClick={() => void run("filmAdd", { modelId: model() })}>Add filmed video…</button>
        </div>
      </section>
    );
  }
  const job = film.job;
  const poster = film.missing ? <span className="page-film-poster page-film-empty" aria-hidden>▶</span> : <Poster id={film.assetId} className="page-film-poster" />;
  const onTreatAsCamera = film.onScreenLane ? () => void run("filmToCamera") : undefined;
  if (edit?.view && edit.view.parts.length > 0 && job?.state !== "transcribing") {
    return (
      <PartProgressSection
        parts={edit}
        poster={poster}
        onOpenEditor={onOpenEditor}
        onMatchAgain={film.words && !film.missing ? () => void onMatch?.() : undefined}
        onTreatAsCamera={onTreatAsCamera}
        matching={matching}
      />
    );
  }
  const facts = [length(film.duration), film.width && film.height ? `${film.width}×${film.height}` : "", film.fps ? `${Math.round(film.fps)} fps` : "", film.bytes ? gb(film.bytes) : ""].filter(Boolean).join(" · ");
  return (
    <section className="page-source-card page-film" aria-label="Filmed video">
      {poster}
      <div className="page-source-text">
        <strong title={film.name}>{film.name}</strong>
        <small>{film.missing ? <span className="page-source-bad">File missing</span> : facts}</small>
        <small>
          {job?.state === "transcribing" ? <span>{job.message.replace(/…$/, "")}{job.percent !== undefined && !/%/.test(job.message) ? ` ${job.percent} %` : ""}</span>
            : job?.state === "failed" ? <span className="page-source-bad" title={job.message}>{job.message}</span>
            : copiedCut ? <span className="page-source-good">First cut instruction copied — paste into your connected agent</span>
            : film.words ? <span className="page-source-good">Transcribed on this Mac ✓</span>
            : <span>Not transcribed</span>}
        </small>
        {job?.state === "transcribing" && <Bar value={job.percent} />}
      </div>
      <div className="page-source-actions">
        {onTreatAsCamera && (
          <button
            className="page-film-camera"
            disabled={busy}
            title="Move the filmed video to the Camera lane so Materials picks sit in the screen window and the speaker sits in the camera bubble"
            onClick={onTreatAsCamera}
          >
            Treat as camera
          </button>
        )}
        {!film.words && job?.state !== "transcribing" && !film.missing && (
          <button disabled={busy} onClick={() => void run("filmTranscribe", { modelId: model() })}>{job?.state === "failed" ? "Try again" : "Transcribe"}</button>
        )}
        <button disabled={job?.state === "transcribing" || matching} onClick={() => void run("filmReplace", { modelId: model() })}>Replace…</button>
        {film.words > 0 && job?.state !== "transcribing" && !film.missing && (
          <button
            className="page-film-first-cut"
            title="Copy the First cut instruction for your connected agent (stops for review before effects)"
            onClick={copyFirstCut}
          >
            {copiedCut ? "Copied ✓" : "First cut"}
          </button>
        )}
        <button
          className={"page-film-match" + (!matched && film.words > 0 && !film.missing ? " home-primary" : "")}
          disabled={busy || matching || !film.words || !!film.missing || job?.state === "transcribing"}
          title={
            film.missing ? "The filmed video file is missing"
              : !film.words ? "Transcribe the filmed video first"
              : matched ? "Line up the Page again without changing your draft text"
              : "Line up the Page's parts with what you said in the video"
          }
          onClick={() => void onMatch?.()}
        >
          {matching ? "Matching…" : matched ? "Match again" : "Match page to video"}
        </button>
      </div>
    </section>
  );
}

function indexLine(s: IndexStatus | null, missing?: boolean) {
  if (missing) return { text: "File missing", bad: true };
  if (!s || s.state === "queued") return { text: "Waiting to index" };
  if (s.state === "failed") return { text: "Couldn't index: " + (s.error || "unknown error"), bad: true };
  if (s.state === "ready") return { text: `Searchable · ${(s.frames ?? 0).toLocaleString("en-US")} frames` };
  const what = s.stage === "speech" ? "transcribing speech" : s.stage === "text" ? "reading text" : "reading frames";
  return { text: `Indexing · ${what}${s.percent !== undefined ? ` ${s.percent} %` : ""}`, busy: true };
}

function RowMenu({ onRemove, onRetry, onClose }: { onRemove: () => void; onRetry?: () => void; onClose: () => void }) {
  const ref = usePopup(true, onClose);
  return (
    <div className="page-popup page-material-menu" ref={ref} role="menu">
      {onRetry && <button role="menuitem" onClick={() => { onClose(); onRetry(); }}><span>Index again</span></button>}
      <button role="menuitem" onClick={() => { onClose(); onRemove(); }}><span>Remove from Materials</span></button>
    </div>
  );
}
function MaterialRow({ item, run }: { item: MaterialView; run: (m: string, a?: any) => Promise<any> }) {
  const [menu, setMenu] = useState(false);
  const line = indexLine(item.index, item.missing);
  return (
    <li className="page-material">
      {item.missing ? <span className="page-material-thumb" /> : <Poster id={item.assetId} kind={item.kind} className="page-material-thumb" />}
      <div className="page-material-text">
        <span className="page-material-name" title={item.name}>{item.name}</span>
        <small className={line.bad ? "page-source-bad" : undefined}>{line.text}</small>
        {line.busy && <Bar value={item.index?.percent} />}
      </div>
      {item.kind !== "image" && item.duration ? <span className="page-material-length">{length(item.duration)}</span> : null}
      <span className="page-material-more-wrap">
        <button className="page-material-more" aria-label={`More for ${item.name}`} aria-haspopup="menu" aria-expanded={menu} onClick={() => setMenu(!menu)}>⋯</button>
        {menu && (
          <RowMenu
            onClose={() => setMenu(false)}
            onRemove={() => void run("materialsRemove", { assetId: item.assetId })}
            onRetry={item.index?.state === "failed" || item.index?.state === "ready" ? () => void run("materialsRetry", { assetId: item.assetId }) : undefined}
          />
        )}
      </span>
    </li>
  );
}
export function CopyRow({ copy, run }: { copy: Copy; run: (m: string, a?: any) => Promise<any> }) {
  return (
    <li className="page-material">
      <span className="page-material-thumb" />
      <div className="page-material-text">
        <span className="page-material-name" title={copy.name}>{copy.name}</span>
        <small className={copy.error ? "page-source-bad" : undefined}>{copy.error ? `Couldn't copy it: ${copy.error}` : `Copying · ${gb(copy.bytes)} of ${gb(copy.total)}`}</small>
        {!copy.error && <Bar value={copy.total ? (copy.bytes / copy.total) * 100 : undefined} />}
      </div>
      {copy.error && <button className="page-material-dismiss" onClick={() => void run("materialsDismiss", { copyId: copy.id })}>Dismiss</button>}
    </li>
  );
}

function MaterialsTray({ view, run, setError, picksCount = 0 }: { view: MaterialsView | null; run: (m: string, a?: any) => Promise<any>; setError: (s: string) => void; picksCount?: number }) {
  const [over, setOver] = useState(false);
  const items = view?.items ?? [], copies = view?.copying.filter((c) => c.kind === "material") ?? [];
  const videos = items.filter((i) => !i.missing && i.kind !== "image"), images = items.filter((i) => i.kind === "image");
  const summary = [
    videos.length ? plural(videos.length, "recording", "recordings") : "",
    images.length ? plural(images.length, "image", "images") : "",
    videos.length ? total(videos.reduce((s, i) => s + (i.duration ?? 0), 0)) : "",
  ].filter(Boolean).join(" · ");
  const files = (e: React.DragEvent) => [...e.dataTransfer.types].includes("Files");
  return (
    <section
      className={"page-source-card page-materials" + (over ? " page-materials-over" : "")}
      aria-label="Materials"
      onDragOver={(e) => { if (!files(e)) return; e.preventDefault(); e.stopPropagation(); e.dataTransfer.dropEffect = "copy"; setOver(true); }}
      onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setOver(false); }}
      onDrop={(e) => {
        if (!files(e)) return;
        e.preventDefault();
        e.stopPropagation();
        setOver(false);
        const paths = [...e.dataTransfer.files].map((f) => window.nami.pathFor?.(f) || "").filter(Boolean);
        if (!paths.length) { setError("Drop files from Finder, or use Add files."); return; }
        void run("materialsAdd", { files: paths });
      }}
    >
      <header className="page-materials-head">
        <h3>Materials</h3>
        {summary && <span className="page-materials-summary">{summary}</span>}
        <button className="page-materials-add" disabled={!view} onClick={() => void run("materialsAdd")}>+ Add files</button>
      </header>
      {items.length || copies.length ? (
        <>
          <ul className="page-materials-grid">
            {items.map((it) => <MaterialRow key={it.assetId} item={it} run={run} />)}
            {copies.map((c) => <CopyRow key={c.id} copy={c} run={run} />)}
          </ul>
          <p className="page-materials-foot">
            {picksCount > 0
              ? `Searched for every part · ${plural(picksCount, "moment", "moments")} picked`
              : "Agents search these by what's on screen and what's said. Drop more files here."}
          </p>
        </>
      ) : (
        <p className="page-materials-empty">Drop long recordings, clips or images here. Agents search them by what's on screen and what's said.</p>
      )}
    </section>
  );
}
