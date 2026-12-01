import React, { useCallback, useEffect, useRef, useState } from "react";
import type { Block } from "../../../packages/project-core/page";
import type { PartStatus } from "../../../packages/project-core/parts";
import type { EnrichedPart, EnrichedPick, PartsReadView } from "../parts-helpers-service";

const call = (method: string, args: any) => window.nami.call(method, args);
const media = (id: string) => `nami-media://asset/${encodeURIComponent(id)}`;
const cleanErr = (e: unknown) =>
  String(e).replace(/^Error: (Error invoking remote method 'nami:call': )?(Error: )?/, "");

const STATUS_LABEL: Record<PartStatus, string> = {
  placed: "Placed",
  working: "Working",
  "needs-user": "Needs you",
  waiting: "Waiting",
};

export function fmtTime(us: number) {
  const total = Math.max(0, Math.floor(us / 1e6));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  return h
    ? `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`
    : `${m}:${String(s).padStart(2, "0")}`;
}

function fmtSpeed(speed?: number) {
  if (!speed || Math.abs(speed - 1) < 0.01) return "";
  const rounded = Math.round(speed * 10) / 10;
  return `${Number.isInteger(rounded) ? rounded : rounded}×`;
}

function shortAssetName(name?: string) {
  if (!name) return "Material";
  return name.replace(/\.[A-Za-z0-9]{2,5}$/, "").replace(/^Screen recording\s+/i, "").trim() || name;
}

export type PartsController = {
  view: PartsReadView | null;
  error: string;
  copied: boolean;
  copiedText: string;
  refresh: () => void;
  stop: () => Promise<void>;
  resume: () => Promise<void>;
  copyInstruction: () => Promise<string>;
};

/** Loads `partsView` for the Page tab and refreshes on app IPC events and window focus (no file watching). */
export function usePartsView(projectId: string, revision: number): PartsController {
  const [view, setView] = useState<PartsReadView | null>(null);
  const [error, setError] = useState("");
  const [copied, setCopied] = useState(false);
  const [copiedText, setCopiedText] = useState("");
  const live = useRef(projectId);
  const copiedTimer = useRef<ReturnType<typeof setTimeout>>(undefined);

  const refresh = useCallback(() => {
    const id = projectId;
    call("partsView", { projectId: id }).then(
      (v: PartsReadView) => {
        if (live.current === id) {
          setView(v);
          setError("");
        }
      },
      (e: unknown) => {
        if (live.current === id) setError(cleanErr(e));
      },
    );
  }, [projectId]);

  useEffect(() => {
    live.current = projectId;
    setView(null);
    setCopied(false);
    setCopiedText("");
    refresh();
    const off = window.nami.subscribe((e: any) => {
      if ((e.type === "parts" && e.projectId === projectId) || e.type === "agents") refresh();
    });
    const onFocus = () => refresh();
    window.addEventListener("focus", onFocus);
    return () => {
      off();
      window.removeEventListener("focus", onFocus);
      clearTimeout(copiedTimer.current);
    };
  }, [projectId, refresh]);

  useEffect(() => {
    const t = setTimeout(refresh, 250);
    return () => clearTimeout(t);
  }, [revision, refresh]);

  const stop = useCallback(async () => {
    try {
      await call("partsStop", { projectId });
      refresh();
    } catch (e) {
      setError(cleanErr(e));
    }
  }, [projectId, refresh]);

  const resume = useCallback(async () => {
    try {
      await call("partsResume", { projectId });
      refresh();
    } catch (e) {
      setError(cleanErr(e));
    }
  }, [projectId, refresh]);

  const copyInstruction = useCallback(async () => {
    try {
      await call("partsResume", { projectId });
      const res: { text: string } = await call("partsInstruction", { projectId });
      const text = res.text || "";
      setCopiedText(text);
      try {
        await navigator.clipboard?.writeText(text);
      } catch {
        // Fallback when hidden/unfocused during automated QA.
      }
      setCopied(true);
      clearTimeout(copiedTimer.current);
      copiedTimer.current = setTimeout(() => setCopied(false), 4500);
      refresh();
      return text;
    } catch (e) {
      setError(cleanErr(e));
      return "";
    }
  }, [projectId, refresh]);

  return { view, error, copied, copiedText, refresh, stop, resume, copyInstruction };
}

/** Progress and Stop / Start edit… controls rendered inside the Page's Filmed video card when parts exist. */
export function PartProgressSection({
  parts,
  poster,
  onOpenEditor,
  onMatchAgain,
  onTreatAsCamera,
  matching,
}: {
  parts: PartsController;
  poster: React.ReactNode;
  onOpenEditor?: () => void;
  onMatchAgain?: () => void;
  onTreatAsCamera?: () => void;
  matching?: boolean;
}) {
  const view = parts.view;
  if (!view || !view.parts.length) return null;
  const { progress, stopped, styleName, activeHelpers, summary } = view;
  const started = progress.placed > 0 || progress.working > 0 || progress.needsUser > 0 || stopped || activeHelpers.length > 0;
  const pct = progress.total ? Math.round((progress.placed / progress.total) * 100) : 0;

  if (!started) {
    const details = [
      `${summary.total} ${summary.total === 1 ? "part" : "parts"} found`,
      summary.changed ? `${summary.changed} said differently` : "",
      summary.repeats ? `${summary.repeats} said twice` : "",
      summary.newLines ? `${summary.newLines} new` : "",
      styleName ? `style: ${styleName}` : "",
    ]
      .filter(Boolean)
      .join(" · ");
    return (
      <section className="page-source-card page-film page-edit-card" aria-label="Edit from Page">
        {poster}
        <div className="page-source-text">
          <strong>Matched to your video</strong>
          <small>{details}</small>
          {parts.copied && (
            <small className="page-source-good page-edit-copied" data-copied-text={parts.copiedText}>
              Instruction copied — paste it into your connected agent.
            </small>
          )}
        </div>
        <div className="page-source-actions">
          {onTreatAsCamera && (
            <button
              className="page-film-camera"
              title="Move the filmed video to the Camera lane so Materials picks sit in the screen window and the speaker sits in the camera bubble"
              onClick={onTreatAsCamera}
            >
              Treat as camera
            </button>
          )}
          {onMatchAgain && (
            <button disabled={matching} onClick={onMatchAgain}>
              Match again
            </button>
          )}
          <button
            className="home-primary page-start-edit"
            data-copied-text={parts.copiedText || undefined}
            onClick={() => void parts.copyInstruction()}
          >
            {parts.copied ? "Copied ✓" : "Start edit…"}
          </button>
        </div>
      </section>
    );
  }

  const title = stopped
    ? `Paused · ${progress.placed} of ${progress.total} parts placed`
    : progress.placed === progress.total && progress.working === 0 && progress.needsUser === 0
      ? `Edited from this Page · ${progress.placed} of ${progress.total} parts placed`
      : `Editing from this Page · ${progress.placed} of ${progress.total} parts placed`;

  const helperCount = activeHelpers.length || progress.working;
  const metaItems: React.ReactNode[] = [];
  if (stopped) {
    metaItems.push(<span key="st">Stopped</span>);
  } else if (helperCount > 0) {
    metaItems.push(
      <span key="h">
        {helperCount} {helperCount === 1 ? "helper" : "helpers"}
      </span>,
    );
  }
  if (styleName) metaItems.push(<span key="style">style: {styleName}</span>);
  if (progress.needsUser > 0) {
    metaItems.push(
      <span key="needs" className="page-part-needs-inline">
        {progress.needsUser} {progress.needsUser === 1 ? "part needs you" : "parts need you"}
      </span>,
    );
  }

  return (
    <section
      className={"page-source-card page-film page-edit-card" + (stopped ? " page-edit-stopped" : "")}
      aria-label="Edit from Page progress"
    >
      {poster}
      <div className="page-source-text">
        <strong>{title}</strong>
        <span
          className="page-source-bar page-edit-bar"
          role="progressbar"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={pct}
        >
          <span style={{ width: `${Math.max(progress.placed > 0 ? 4 : 0, Math.min(100, pct))}%` }} />
        </span>
        <small className="page-edit-meta">
          {metaItems.map((item, idx) => (
            <React.Fragment key={idx}>
              {idx > 0 && " · "}
              {item}
            </React.Fragment>
          ))}
        </small>
        {parts.copied && (
          <small className="page-source-good page-edit-copied" data-copied-text={parts.copiedText}>
            Instruction copied — paste it into your connected agent.
          </small>
        )}
      </div>
      <div className="page-source-actions">
        {stopped ? (
          <button className="page-edit-resume" onClick={() => void parts.resume()}>
            Resume
          </button>
        ) : (
          <button className="page-edit-stop" onClick={() => void parts.stop()}>
            Stop
          </button>
        )}
        <button
          className="page-start-edit"
          data-copied-text={parts.copiedText || undefined}
          onClick={() => void parts.copyInstruction()}
        >
          {parts.copied ? "Copied ✓" : "Start edit…"}
        </button>
        {onOpenEditor && (
          <button className="home-primary" onClick={onOpenEditor}>
            Open editor
          </button>
        )}
      </div>
    </section>
  );
}

/** Time pill + part status badge shown above a part's script text. */
/** `hideTime`: the Page's own match time pill already shows the range (it plays the exact spot). */
export function PartRowMeta({ part, onOpenEditor, hideTime = false }: { part: EnrichedPart; onOpenEditor?: () => void; hideTime?: boolean }) {
  const range = hideTime ? null : part.timeline ?? part.source;
  const label = STATUS_LABEL[part.status];
  return (
    <div className="page-part-meta" data-part-id={part.id} data-part-status={part.status}>
      {range && (
        <button
          type="button"
          className="page-part-time"
          onClick={() => onOpenEditor?.()}
          title="Open in editor"
        >
          ▶ {fmtTime(range.start)}–{fmtTime(range.end)}
        </button>
      )}
      <span className={`page-part-status page-part-status-${part.status}`}>
        <i aria-hidden="true" />
        {label}
      </span>
      {part.status === "working" && part.helper && (
        <span className="page-part-helper">{part.helper}</span>
      )}
    </div>
  );
}

function PickCard({ pick }: { pick: EnrichedPick }) {
  const inSec = (pick.in / 1e6).toFixed(2);
  const details = [
    `${fmtTime(pick.in)}–${fmtTime(pick.out)}`,
    pick.note || "",
    fmtSpeed(pick.speed),
    pick.zoom && pick.zoom > 1 ? `${pick.zoom}× zoom` : "",
  ]
    .filter(Boolean)
    .join(" · ");
  return (
    <div className="page-part-pick">
      <span className="page-part-pick-thumb">
        {pick.assetKind === "image" ? (
          <img src={media(pick.assetId)} alt="" />
        ) : (
          <video src={`${media(pick.assetId)}#t=${inSec}`} muted preload="metadata" playsInline aria-hidden="true" />
        )}
      </span>
      <div className="page-part-pick-text">
        <strong>From “{shortAssetName(pick.assetName)}”</strong>
        <span>{details}</span>
      </div>
    </div>
  );
}

/** Placed graphics, picked recording cards, agent notes and routed review notes under a part's B-roll column. */
export function PartRowBroll({ part, styleName }: { part: EnrichedPart; styleName?: string | null }) {
  if (!part.graphicInfo.length && !part.picks.length && !part.notes.length && !part.reviews.length) return null;
  return (
    <div className="page-part-broll" data-part-broll={part.id}>
      {part.graphicInfo.map((g) => (
        <div className="page-part-graphic" key={g.id}>
          <span className="page-part-graphic-swatch" aria-hidden="true" />
          <span className="page-part-graphic-name">{g.name}</span>
          <span className="page-part-graphic-meta">
            {[styleName || "", g.duration ? `${Math.round(g.duration / 1e6)}s` : ""].filter(Boolean).join(" · ")}
          </span>
        </div>
      ))}
      {part.picks.map((pick, idx) => (
        <PickCard key={`${pick.assetId}-${pick.in}-${idx}`} pick={pick} />
      ))}
      {part.notes.map((note, idx) => (
        <p
          key={idx}
          className={part.status === "needs-user" ? "page-part-needs" : "page-part-note"}
        >
          {note}
        </p>
      ))}
      {part.reviews.map((r) => (
        <p key={r.id} className="page-part-review">
          Review ({fmtTime(r.time)}): {r.text}
        </p>
      ))}
    </div>
  );
}

/** Finds which table columns correspond to Script (status/time) and B-roll (picks/graphics/notes). */
function tableColumns(block: Block): { scriptCol: number; brollCol: number } {
  const rows = block.rows ?? [];
  const cols = rows[0]?.length ?? 0;
  if (cols <= 1) return { scriptCol: 0, brollCol: 0 };
  const head = block.header ? rows[0].map((s) => s.trim().toLowerCase()) : [];
  let scriptCol = head.findIndex((h) => /^(script|spoken|vo|voice\s*over|line|lines)$/.test(h));
  if (scriptCol < 0) {
    scriptCol = head[0] && /^(section|#|no\.?|part|scene)$/.test(head[0]) ? 1 : 0;
  }
  let brollCol = head.findIndex((h) => /(b-?roll|visual|on\s*screen|graphic|edit|notes?)/.test(h));
  if (brollCol < 0) brollCol = cols - 1;
  return { scriptCol, brollCol };
}

/** Builds cell and block overlay resolvers for `PageEditor` from the current `PartsReadView`. */
export function buildPartOverlays(view: PartsReadView | null, onOpenEditor?: () => void) {
  if (!view || !view.parts.length) return { partForCell: undefined, partForBlock: undefined };

  const byBlockRow = new Map<string, EnrichedPart>();
  const byHeading = new Map<string, EnrichedPart>();
  for (const part of view.parts) {
    if ("headingId" in part.from) {
      byHeading.set(part.from.headingId, part);
    } else if ("blockId" in part.from) {
      const key = part.from.rowId ? `${part.from.blockId}:${part.from.rowId}` : part.from.blockId;
      byBlockRow.set(key, part);
    }
  }

  const partForCell = (block: Block, r: number, c: number) => {
    if (block.type !== "table") return null;
    if (block.header && r === 0) return null;
    const dataIdx = block.header ? r - 1 : r;
    const rowId = block.rowIds?.[dataIdx];
    const part =
      (rowId ? byBlockRow.get(`${block.id}:${rowId}`) : undefined) ??
      byBlockRow.get(`${block.id}:r${dataIdx + 1}`);
    if (!part) return null;
    const { scriptCol, brollCol } = tableColumns(block);
    const top = c === scriptCol ? <PartRowMeta part={part} onOpenEditor={onOpenEditor} hideTime /> : undefined;
    const bottom = c === brollCol ? <PartRowBroll part={part} styleName={view.styleName} /> : undefined;
    if (!top && !bottom) return null;
    return { top, bottom };
  };

  const partForBlock = (block: Block) => {
    const part = block.type === "heading" ? byHeading.get(block.id) : byBlockRow.get(block.id);
    if (!part) return null;
    return (
      <div className="page-part-heading-wrap">
        <PartRowMeta part={part} onOpenEditor={onOpenEditor} hideTime />
        <PartRowBroll part={part} styleName={view.styleName} />
      </div>
    );
  };

  return { partForCell, partForBlock };
}
