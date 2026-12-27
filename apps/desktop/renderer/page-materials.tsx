import React, { useCallback, useEffect, useRef, useState } from "react";
import { firstCutInstruction } from "../../../packages/project-core/first-cut";
import { PartProgressSection, type PartsController } from "./page-parts";
import type { MaterialsView, Copy } from "../materials-service";
import type { PartsView } from "../parts-service";
import type { IndexStatus } from "../source-indexer";
import { onApp } from "./app-events";

const media = (id: string) => `nami-media://asset/${encodeURIComponent(id)}`;
const call = (method: string, args: any) => window.nami.call(method, args);

export function length(us = 0) {
  const s = Math.floor(us / 1e6), h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), r = s % 60;
  return h ? `${h}:${String(m).padStart(2, "0")}:${String(r).padStart(2, "0")}` : `${m}:${String(r).padStart(2, "0")}`;
}
const gb = (b = 0) => (b >= 1e9 ? `${(b / 1e9).toFixed(1)} GB` : `${Math.max(1, Math.round(b / 1e6))} MB`);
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
    return onApp((e: any) => {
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
    return onApp((e: any) => {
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

/** Top of the Page: Filmed video card and match summary (when matched). Materials live in the right column. */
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
  const [copyFailed, setCopyFailed] = useState(false);
  const copyFirstCut = async () => {
    const text = firstCutInstruction(projectName, projectId);
    try {
      await navigator.clipboard.writeText(text);
      setCopyFailed(false);
    } catch {
      setCopiedCut(false);
      setCopyFailed(true);
      return;
    }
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
          <button className="home-primary" disabled={busy} onClick={() => void run("filmUse", { assetId: suggested.assetId })}>Use the recording on the timeline</button>
          <button onClick={() => void run("filmAdd", {})}>Add filmed video…</button>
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
        </div>
        <div className="page-source-actions">
          <button disabled={!view || busy} onClick={onRecord}>◉ Record</button>
          <button disabled={!view} onClick={() => void run("filmAdd", {})}>Add filmed video…</button>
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
          {copyFailed ? <span className="page-source-bad">Couldn’t copy. Ask your agent for a first cut.</span>
            : job?.state === "transcribing" ? <span>{job.message.replace(/…$/, "")}{job.percent !== undefined && !/%/.test(job.message) ? ` ${job.percent} %` : ""}</span>
            : job?.state === "failed" ? <span className="page-source-bad" title={job.message}>{job.message}</span>
            : copiedCut ? <span className="page-source-good">First cut instruction copied — paste into your connected agent</span>
            : film.words ? <span className="page-source-good">Transcribed locally ✓</span>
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
          <button disabled={busy} onClick={() => void run("filmTranscribe", {})}>{job?.state === "failed" ? "Try again" : "Transcribe"}</button>
        )}
        <button disabled={job?.state === "transcribing" || matching} onClick={() => void run("filmReplace", {})}>Replace…</button>
        {!film.missing && (
          <button
            className="page-film-first-cut"
            title="Copy First Cut for your agent. Transcribes if needed and stops before effects."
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
