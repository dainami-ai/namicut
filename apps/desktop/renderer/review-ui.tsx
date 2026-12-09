import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useClockEffect, type PlaybackClock } from "./playback-clock";
import {
  uid,
  duration,
  type Project,
} from "../../../packages/project-core/index";
import {
  validateMarks,
  validateCapture,
  marksSVG,
  type ReviewCapture,
  type ReviewMark,
  type ReviewNote,
  type ReviewPoint,
} from "../../../packages/project-core/review";
import type { ReviewPacket } from "../../../packages/project-core/review-files";
import { useDialogFocus } from "./dialog-focus";
import type { AgentRow } from "./agents-ui";

const imageURL = (p: string, id: string, kind = "clean") =>
  `nami-media://review/${p}/${id}/${kind}`;
const stamp = (t: number) =>
  `${Math.floor(t / 60e6)
    .toString()
    .padStart(2, "0")}:${((t / 1e6) % 60).toFixed(2).padStart(5, "0")}`;
const labels = {
  open: "To do",
  prepared: "To do",
  "needs-review": "Ready for you",
  accepted: "Done",
};
/** What the user sees for a note. Working comes from a live agent session, never from the file. */
type Board = "todo" | "working" | "ready" | "done";
function boardOf(n: ReviewNote, agents: AgentRow[]): Board {
  if (n.status === "accepted") return "done";
  if (n.status === "needs-review") return "ready";
  return workerOf(n, agents) ? "working" : "todo";
}
const workerOf = (n: ReviewNote, agents: AgentRow[]) =>
  agents.find((a) => !a.stopped && !a.closed && a.task?.noteIds.includes(n.id));
type Draft = {
  id: string;
  version: number;
  capture: ReviewCapture;
  text: string;
  target: string;
  range: boolean;
  end: number;
  marks: ReviewMark[];
  reference?: string;
};
type Props = {
  agents?: AgentRow[];
  project: Project;
  clock: PlaybackClock;
  playing: boolean;
  enabled: boolean;
  seek: (time: number) => void;
  agentEnabled: boolean;
  playRange: (start: number, end: number) => void;
  /** Ticked notes, so an agent can see them when the user says "fix this". */
  onSelectNotes?: (ids: string[]) => void;
};
const paths: Record<string, string> = {
  select: "M5 3l12 10-6 1-3 6z",
  pin: "M12 21v-6m0-11a5 5 0 1 0 0 10 5 5 0 0 0 0-10",
  pen: "M4 20l4-1L20 7l-3-3L5 16z",
  highlight: "M4 20h16M7 15l7-11 5 3-7 11z",
  arrow: "M4 20L20 4M9 4h11v11",
  rectangle: "M4 5h16v14H4z",
  undo: "M8 4L3 9l5 5M3 9h11a6 6 0 0 1 0 12",
  redo: "M16 4l5 5-5 5m5-5H10a6 6 0 0 0 0 12",
  delete: "M4 6h16M9 6V3h6v3M7 6l1 15h8l1-15",
  move: "M8 5h1m6 0h1M8 12h1m6 0h1M8 19h1m6 0h1",
};
function Glyph({ name }: { name: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      width="18"
      height="18"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d={paths[name] || paths.pin} />
    </svg>
  );
}

export function ReviewWorkspace({
  agents = [],
  project: p,
  clock,
  playing,
  enabled,
  seek,
  agentEnabled,
  playRange,
  onSelectNotes,
}: Props) {
  const key = `nami-review-draft-${p.id}`;
  const [draft, setDraft] = useState<Draft | null>(() => {
    try {
      const d = JSON.parse(localStorage.getItem(key) || "null");
      if (!d) return null;
      validateCapture(d.capture);
      validateMarks(d.marks);
      if (
        d.capture.projectId !== p.id ||
        typeof d.text !== "string" ||
        typeof d.target !== "string"
      )
        return null;
      return d;
    } catch {
      return null;
    }
  });
  const [busy, setBusy] = useState(""),
    [error, setError] = useState(""),
    [message, setMessage] = useState("");
  const [tool, setTool] = useState<ReviewMark["tool"] | "select">("pen"),
    [colour, setColour] = useState("#ed756b"),
    [width, setWidth] = useState(4);
  const [past, setPast] = useState<ReviewMark[][]>([]),
    [redo, setRedo] = useState<ReviewMark[][]>([]),
    [selectedMark, setSelectedMark] = useState("");
  const [board, setBoard] = useState<"all" | Board>("all"),
    [showDone, setShowDone] = useState(false);
  const [selected, setSelected] = useState<string[]>([]),
    [view, setView] = useState<ReviewNote | null>(null);
  // Ticked notes are part of what the user points an agent at ("fix this").
  useEffect(() => onSelectNotes?.(selected), [selected.join(",")]);
  const [packet, setPacket] = useState<{
      packet: ReviewPacket;
      brief: string;
    } | null>(null),
    [request, setRequest] = useState("");
  const [stage, setStage] = useState<HTMLElement | null>(null),
    [well, setWell] = useState<HTMLElement | null>(null);
  const [showMarks, setShowMarks] = useState(true);
  const [showFrozen, setShowFrozen] = useState(true),
    [fullImage, setFullImage] = useState<{ url: string; label: string } | null>(
      null,
    );
  const draftRef = useRef(draft);
  draftRef.current = draft;
  const activeStroke = useRef<ReviewMark | null>(null),
    [stroke, setStroke] = useState<ReviewMark | null>(null);
  const panel = useRef<HTMLDivElement>(null);
  const operation = useRef(false);
  const lightbox = useRef<HTMLDivElement>(null);
  useDialogFocus(lightbox, !!fullImage);
  useEffect(() => {
    const flush = () => {
      try {
        const value = draftRef.current;
        if (value) localStorage.setItem(key, JSON.stringify(value));
        else localStorage.removeItem(key);
      } catch {
        /* Save note remains the durable path. */
      }
    };
    window.addEventListener("pagehide", flush);
    window.addEventListener("beforeunload", flush);
    return () => {
      flush();
      window.removeEventListener("pagehide", flush);
      window.removeEventListener("beforeunload", flush);
    };
  }, [key]);
  useEffect(() => {
    if (playing) setShowFrozen(false);
  }, [playing]);
  useClockEffect(clock, () => setShowFrozen(false));
  const currentView = view
    ? p.reviews?.find((n) => n.id === view.id) || view
    : null;
  useLayoutEffect(() => {
    setStage(document.querySelector(".stage"));
    setWell(document.querySelector(".preview-well"));
  }, [enabled, p.id, p.clips.length]);
  useEffect(() => {
    const timer = setTimeout(() => {
      try {
        draft
          ? localStorage.setItem(key, JSON.stringify(draft))
          : localStorage.removeItem(key);
      } catch {
        setError(
          "Draft could not be backed up on this device. Save the note before closing.",
        );
      }
    }, 250);
    return () => clearTimeout(timer);
  }, [draft, key]);
  useEffect(
    () =>
      window.nami.subscribe((e) => {
        if (e.type === "review-seek") setShowFrozen(false);
      }),
    [],
  );
  async function perform<T>(
    label: string,
    work: () => Promise<T>,
  ): Promise<T | undefined> {
    if (operation.current) return undefined;
    operation.current = true;
    setBusy(label);
    setError("");
    setMessage("");
    try {
      return await work();
    } catch (e) {
      setError(
        String(e).replace(
          /^Error: Error invoking remote method '[^']+': Error: /,
          "",
        ),
      );
      return undefined;
    } finally {
      operation.current = false;
      setBusy("");
    }
  }
  function change(value: Partial<Draft>) {
    setDraft((d) => (d ? { ...d, ...value } : d));
  }
  async function capture(replace = false) {
    const captureTime = clock.get();
    seek(captureTime);
    setShowFrozen(false);
    await perform("Capturing frame…", async () => {
      await new Promise((r) =>
        requestAnimationFrame(() => requestAnimationFrame(r)),
      );
      const fresh = await window.nami.call("state");
      if (fresh.project.id !== p.id) throw new Error("Project changed");
      const capture: ReviewCapture = await window.nami.call("reviewCapture", {
        time: captureTime,
        revision: fresh.project.revision,
      });
      const previous = replace ? draftRef.current : null;
      setDraft({
        id: previous?.id || uid(),
        version: previous?.version || 1,
        capture,
        text: previous?.text || "",
        target: "frame",
        range: previous?.range || false,
        end: Math.min(duration(p), capture.time + 1e6),
        marks: previous?.marks || [],
        reference: previous?.reference,
      });
      setRedo([]);
      setPast([]);
      setView(null);
      setPacket(null);
      setShowFrozen(true);
    });
  }
  async function save() {
    if (!draft) return;
    await perform("Saving feedback…", async () => {
      const fresh = await window.nami.call("state");
      const clip = p.clips.find((c) => c.id === draft.target);
      const previous = p.reviews?.find((n) => n.id === draft.id);
      const reusing = previous?.evidence.id === draft.capture.id;
      if (
        reusing &&
        draft.target !==
          (previous.target.kind === "frame"
            ? "frame"
            : previous.current.clipId || previous.target.clipId)
      )
        throw new Error(
          "Capture the current playhead frame before changing this note's target",
        );
      if (
        !reusing &&
        draft.target !== "frame" &&
        (!clip ||
          draft.capture.time < clip.start ||
          draft.capture.time >= clip.start + clip.duration)
      )
        throw new Error("Choose a clip visible at the captured frame");
      const note: ReviewNote = {
        id: draft.id,
        version: draft.version,
        text: draft.text.trim(),
        time: draft.capture.time,
        ...(draft.range ? { end: Math.round(draft.end) } : {}),
        target: reusing
          ? previous.target
          : clip
            ? {
                kind: "clip",
                clipId: clip.id,
                sourceTime:
                  clip.in +
                  Math.round(
                    (draft.capture.time - clip.start) * (clip.speed ?? 1),
                  ),
              }
            : { kind: "frame" },
        marks: draft.marks,
        evidence: draft.capture,
        reference: draft.reference,
        status: "open",
        current: reusing
          ? previous.current
          : {
              time: draft.capture.time,
              ...(clip ? { clipId: clip.id } : {}),
            },
        history: [],
      };
      const result = await window.nami.call("reviewSave", {
        note,
        revision: fresh.project.revision,
      });
      setView(result.project.reviews.find((n: ReviewNote) => n.id === note.id));
      setDraft(null);
      setSelected((v) => [...new Set([...v, note.id])]);
      setMessage("Feedback saved.");
    });
  }
  function editNote(n: ReviewNote) {
    setDraft({
      id: n.id,
      version: n.version + 1,
      capture: n.evidence,
      text: n.text,
      target:
        n.target.kind === "frame"
          ? "frame"
          : n.current.clipId || n.target.clipId,
      range: n.end !== undefined,
      end: n.end ?? n.time + 1e6,
      marks: n.marks,
      reference: n.reference,
    });
    setView(null);
    setPacket(null);
    setRedo([]);
    setPast([]);
    setShowFrozen(true);
  }
  function recordMarks(marks: ReviewMark[]) {
    if (!draftRef.current || busy) return;
    setPast((v) => [...v.slice(-99), draftRef.current!.marks]);
    setRedo([]);
    change({ marks });
  }
  function undo() {
    if (!draft || !past.length || busy) return;
    setRedo((r) => [...r, draft.marks]);
    change({ marks: past.at(-1)! });
    setPast((r) => r.slice(0, -1));
  }
  function redoMark() {
    if (!draft || !redo.length || busy) return;
    setPast((r) => [...r, draft.marks]);
    change({ marks: redo.at(-1)! });
    setRedo((r) => r.slice(0, -1));
  }
  function remove() {
    if (!draft) return;
    recordMarks(draft.marks.filter((m) => m.id !== selectedMark));
    setSelectedMark("");
  }
  function point(
    e: React.PointerEvent<SVGSVGElement>,
    clamp = true,
  ): ReviewPoint {
    const matrix = e.currentTarget.getScreenCTM();
    const view = e.currentTarget.viewBox.baseVal;
    const local = matrix
      ? new DOMPoint(e.clientX, e.clientY).matrixTransform(matrix.inverse())
      : new DOMPoint(0, 0);
    const x = local.x / view.width,
      y = local.y / view.height;
    return {
      x: clamp ? Math.max(0, Math.min(1, x)) : x,
      y: clamp ? Math.max(0, Math.min(1, y)) : y,
    };
  }
  function finish() {
    const m = activeStroke.current;
    if (m && draftRef.current) {
      recordMarks([...draftRef.current.marks, m]);
    }
    activeStroke.current = null;
    setStroke(null);
  }
  const order: Record<Board, number> = { ready: 0, working: 1, todo: 2, done: 3 };
  const counts = (p.reviews || []).reduce(
    (c, n) => ({ ...c, [boardOf(n, agents)]: c[boardOf(n, agents)] + 1 }),
    { todo: 0, working: 0, ready: 0, done: 0 } as Record<Board, number>,
  );
  const shown = (p.reviews || [])
    .filter((n) => {
      const b = boardOf(n, agents);
      if (board !== "all") return b === board;
      return b !== "done" || showDone;
    })
    .sort((a, b) => order[boardOf(a, agents)] - order[boardOf(b, agents)]);
  /** Done notes can't be sent again, and Working notes are with an agent already. */
  const selectable = (n: ReviewNote) => ["todo", "ready"].includes(boardOf(n, agents)) && !(n.status === "needs-review" && n.stale);
  const toSend = selected.filter((id) => { const n = p.reviews?.find((r) => r.id === id); return n && boardOf(n, agents) === "todo"; });
  const toApprove = selected.filter((id) => { const n = p.reviews?.find((r) => r.id === id); return n && boardOf(n, agents) === "ready" && !n.stale && !n.current.issue; });
  const noteCards=useMemo(()=>shown.map((n) => {
                const b = boardOf(n, agents), worker = workerOf(n, agents);
                return (
                <article
                  key={n.id}
                  className={`review-card board-${b} ${view?.id === n.id ? "active" : ""}`}
                >
                  {selectable(n) ? (
                    <input
                      type="checkbox"
                      aria-label={`Select feedback ${stamp(n.time)}`}
                      checked={selected.includes(n.id)}
                      onChange={(e) =>
                        setSelected((v) =>
                          e.target.checked
                            ? [...v, n.id]
                            : v.filter((id) => id !== n.id),
                        )
                      }
                    />
                  ) : (
                    <span className="review-card-spacer" />
                  )}
                  <button
                    onClick={() => {
                      if (draft) {
                        setMessage(
                          "Save or cancel your draft before opening another note.",
                        );
                        return;
                      }
                      setView(n);
                      setShowFrozen(true);
                      setPacket(null);
                    }}
                  >
                    <img
                      loading="lazy"
                      alt="Marked feedback thumbnail"
                      src={imageURL(p.id, n.evidence.id, "marked")}
                    />
                    <span>
                      <strong>{stamp(n.time)}</strong>
                      <span>{n.text}</span>
                      <small className={`review-board ${b} ${n.report?.outcome === "blocked" && b === "todo" ? "blocked" : ""}`}>
                        {b === "working" && worker
                          ? `${worker.client} is working on this`
                          : n.report?.outcome === "blocked" && b === "todo"
                            ? `Blocked · ${n.report.by || "Agent"}: “${n.report.reason}”`
                            : n.report?.outcome === "open" && b === "todo"
                              ? `To do · ${n.report.by || "Agent"} did not get to it`
                              : b === "ready" && n.report?.by
                                ? `Ready for you · ${n.report.by} fixed it`
                                : labels[n.status]}
                        {n.current.issue === "target-missing"
                          ? " · Target needs review"
                          : ""}
                      </small>
                      {n.stale && (
                        <small className="review-stale">
                          ⚠ {b === "done" ? "Video changed since you approved this" : "Video changed since this result"}
                        </small>
                      )}
                    </span>
                  </button>
                  {b === "ready" && n.stale && n.current.issue !== "target-missing" && (
                    <button
                      className="review-card-action"
                      disabled={!!busy}
                      onClick={() =>
                        void perform("Redrawing result…", () =>
                          window.nami.call("reviewResult", { noteId: n.id, revision: p.revision }),
                        )
                      }
                    >
                      Redraw
                    </button>
                  )}
                  {b === "done" && (
                    <button
                      className="review-card-action"
                      disabled={!!busy}
                      onClick={() => void status(n, "open")}
                    >
                      Reopen
                    </button>
                  )}
                </article>
              );}),[p.id,p.reviews,view?.id,selected,draft,agents,board,showDone,busy]);
  if (!enabled) return null;
  const frozen =
    enabled && showFrozen && (draft?.capture || currentView?.evidence);
  const markList = draft?.marks || (showMarks ? currentView?.marks : []) || [];
  const overlay =
    stage && frozen
      ? createPortal(
          <div className="review-overlay" data-review-ui="true">
            <svg
              className={`review-drawing tool-${tool}`}
              viewBox={`0 0 ${frozen.width} ${frozen.height}`}
              tabIndex={0}
              aria-label="Draw feedback on the captured frame"
              onKeyDown={(e) => {
                if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "z") {
                  e.preventDefault();
                  e.stopPropagation();
                  e.shiftKey ? redoMark() : undo();
                }
                if (e.key === "Delete" || e.key === "Backspace") {
                  e.preventDefault();
                  e.stopPropagation();
                  remove();
                }
              }}
              onPointerDown={(e) => {
                if (!draft || busy || e.button !== 0) return;
                const at = point(e, false);
                if (at.x < 0 || at.x > 1 || at.y < 0 || at.y > 1) return;
                e.currentTarget.focus();
                if (tool === "select") return;
                e.preventDefault();
                e.currentTarget.setPointerCapture(e.pointerId);
                const m: ReviewMark = {
                  id: uid(),
                  tool,
                  colour,
                  width: tool === "highlight" ? width * 4 : width,
                  points: [point(e)],
                };
                activeStroke.current = m;
                setStroke(m);
              }}
              onPointerMove={(e) => {
                const m = activeStroke.current;
                if (!m) return;
                const pt = point(e);
                if (m.points.length >= 9999) return;
                const points = ["arrow", "rectangle"].includes(m.tool)
                  ? [m.points[0], pt]
                  : m.tool === "pin"
                    ? [pt]
                    : [...m.points, pt];
                activeStroke.current = { ...m, points };
                setStroke(activeStroke.current);
              }}
              onPointerUp={finish}
              onPointerCancel={() => {
                activeStroke.current = null;
                setStroke(null);
              }}
            >
              <image
                href={imageURL(p.id, frozen.id)}
                x={0}
                y={0}
                width={frozen.width}
                height={frozen.height}
                aria-label="Captured review frame"
                onError={() =>
                  setError(
                    "Saved frame is unavailable. Capture new evidence to continue.",
                  )
                }
              />
              {markList.map((m) => (
                <g
                  key={m.id}
                  className={selectedMark === m.id ? "selected-mark" : ""}
                  onPointerDown={(e) => {
                    if (tool === "select") {
                      e.stopPropagation();
                      e.currentTarget.ownerSVGElement?.focus();
                      setSelectedMark(m.id);
                    }
                  }}
                  style={{ pointerEvents: tool === "select" ? "all" : "none" }}
                  dangerouslySetInnerHTML={{
                    __html: marksSVG([m], frozen.width, frozen.height),
                  }}
                />
              ))}
              {stroke && (
                <g
                  dangerouslySetInnerHTML={{
                    __html: marksSVG([stroke], frozen.width, frozen.height),
                  }}
                />
              )}
            </svg>
          </div>,
          stage,
        )
      : null;
  const chrome = stage?.closest(".viewer")?.querySelector(".viewer-toolbar > div");
  const frameLabel =
    frozen && chrome
      ? createPortal(
          <span className="review-frame-label">
            Review frame · {stamp(frozen.time)} · r{frozen.revision}
          </span>,
          chrome,
        )
      : null;
  async function status(
    n: ReviewNote,
    status: "open" | "accepted",
    text?: string,
  ) {
    await perform("Updating note…", async () => {
      const fresh = await window.nami.call("state");
      await window.nami.call("edit", {
        revision: fresh.project.revision,
        command: { type: "reviewStatus", ids: [n.id], status, text },
      });
      setRequest("");
    });
  }
  return (
    <>
      <div
        className="review-workspace"
        ref={panel}
        hidden={!enabled}
        data-review-ui="true"
      >
        <div className="review-heading">
          <h3>Review</h3>
          <span>
            {p.reviews?.length || 0}{" "}
            {(p.reviews?.length || 0) === 1 ? "note" : "notes"}
          </span>
        </div>
        {busy && (
          <p className="review-notice" role="status">
            {busy}
          </p>
        )}
        {error && (
          <p className="review-error" role="alert">
            {error}
          </p>
        )}
        {message && (
          <p className="review-notice" role="status">
            {message}
          </p>
        )}
        {!draft && (
          <button
            className="primary review-wide"
            disabled={!!busy || !p.clips.length}
            onClick={() => void capture()}
          >
            ＋ New feedback
          </button>
        )}
        {draft && (
          <fieldset className="review-composer" disabled={!!busy}>
            <div className="review-row">
              <strong>{stamp(draft.capture.time)}</strong>
              <button
                title="Show captured frame"
                onClick={() => setShowFrozen((v) => !v)}
              >
                {showFrozen ? "Live view" : "Show drawing"}
              </button>
            </div>
            <label>
              Target
              <select
                aria-label="Feedback target"
                value={draft.target}
                onChange={(e) => change({ target: e.target.value })}
              >
                <option value="frame">Whole frame</option>
                {draft.target !== "frame" &&
                  !p.clips.some((c) => c.id === draft.target) && (
                    <option value={draft.target}>
                      Target unavailable — capture to remap
                    </option>
                  )}
                {p.clips
                  .filter(
                    (c) =>
                      (c.id === draft.target ||
                        (draft.capture.time >= c.start &&
                          draft.capture.time < c.start + c.duration)) &&
                      p.tracks.find((t) => t.id === c.trackId)?.kind !==
                        "audio",
                  )
                  .map((c) => (
                    <option value={c.id} key={c.id}>
                      {c.name}
                    </option>
                  ))}
              </select>
            </label>
            <div className="review-segments">
              <button
                aria-pressed={!draft.range}
                onClick={() => change({ range: false })}
              >
                This frame
              </button>
              <button
                aria-pressed={draft.range}
                onClick={() => change({ range: true })}
              >
                Time range
              </button>
            </div>
            {draft.range && (
              <div className="review-time-fields">
                <label>
                  Start (seconds)
                  <input
                    value={(draft.capture.time / 1e6).toFixed(2)}
                    readOnly
                  />
                </label>
                <label>
                  End (seconds)
                  <input
                    aria-label="Feedback range end"
                    type="number"
                    step="0.01"
                    min={draft.capture.time / 1e6 + 0.01}
                    value={Number.isFinite(draft.end) ? draft.end / 1e6 : ""}
                    onChange={(e) =>
                      change({ end: Math.round(e.target.valueAsNumber * 1e6) })
                    }
                  />
                </label>
              </div>
            )}
            <label>
              What should change?
              <textarea
                autoComplete="off"
                aria-label="Feedback details"
                rows={4}
                maxLength={10000}
                value={draft.text}
                placeholder="Make the phone metallic gold. Keep the logo as it is."
                onChange={(e) => change({ text: e.target.value })}
              />
            </label>
            <div className="review-row">
              <button
                disabled={!!busy}
                onClick={() =>
                  void perform("Adding reference…", async () => {
                    const id = await window.nami.call("reviewReference");
                    if (id) change({ reference: id });
                  })
                }
              >
                {draft.reference ? "Replace reference" : "＋ Add reference"}
              </button>
              {draft.reference && (
                <button onClick={() => change({ reference: undefined })}>
                  Remove
                </button>
              )}
            </div>
            {draft.reference && (
              <img
                className="review-reference"
                alt="Attached reference"
                src={imageURL(p.id, draft.reference, "reference")}
              />
            )}
            <p className="review-muted">Clean frame and drawing included.</p>
            <div className="review-row review-save-actions">
              <button
                className="primary"
                disabled={
                  !!busy ||
                  !draft.text.trim() ||
                  (draft.range &&
                    (!Number.isSafeInteger(draft.end) ||
                      draft.end <= draft.capture.time))
                }
                onClick={() => void save()}
              >
                Save note
              </button>
              <button
                disabled={!!busy}
                onClick={() => {
                  setDraft(null);
                  setView(null);
                  setRedo([]);
                }}
              >
                Cancel
              </button>
            </div>
            <button
              className="review-text-button"
              disabled={!!busy}
              onClick={() => void capture(true)}
            >
              Use current playhead frame
            </button>
          </fieldset>
        )}
        {currentView && !draft && (
          <div className="review-detail">
            <div className="review-row">
              <strong>
                {stamp(currentView.time)}
                {currentView.end ? `–${stamp(currentView.end)}` : ""}
              </strong>
              <button onClick={() => setView(null)} aria-label="Close note">
                ×
              </button>
            </div>
            <p className="review-instruction">{currentView.text}</p>
            <span className="review-status">{labels[currentView.status]}</span>
            {currentView.current.issue && (
              <p className="review-notice">
                {currentView.current.issue === "target-missing"
                  ? "Target needs review. Use Edit note, seek the intended moment and choose Use current playhead frame."
                  : "Content changed since this note was captured."}
              </p>
            )}
            <div
              className="review-segments"
              aria-label="Original evidence display"
            >
              <button
                aria-pressed={showMarks}
                onClick={() => setShowMarks(true)}
              >
                With drawing
              </button>
              <button
                aria-pressed={!showMarks}
                onClick={() => setShowMarks(false)}
              >
                Clean frame
              </button>
            </div>
            <div className="review-compare">
              <button
                onClick={() =>
                  setFullImage({
                    url: imageURL(
                      p.id,
                      currentView.evidence.id,
                      showMarks ? "marked" : "clean",
                    ),
                    label: showMarks
                      ? "Original with drawing"
                      : "Original clean frame",
                  })
                }
              >
                <img
                  alt="Original with drawing"
                  src={imageURL(
                    p.id,
                    currentView.evidence.id,
                    showMarks ? "marked" : "clean",
                  )}
                />
                <span>Original · r{currentView.evidence.revision}</span>
              </button>
              {currentView.result && (
                <button
                  onClick={() =>
                    setFullImage({
                      url: imageURL(p.id, currentView.result!.id),
                      label: "Current result",
                    })
                  }
                >
                  <img
                    alt="Current result"
                    src={imageURL(p.id, currentView.result.id)}
                  />
                  <span>
                    Result · r{currentView.result.revision}
                    {currentView.current.issue ? " · outdated" : ""}
                  </span>
                </button>
              )}
            </div>
            <div className="review-row">
              <button disabled={!!busy} onClick={() => editNote(currentView)}>
                Edit note
              </button>
              <button
                onClick={() => {
                  setShowFrozen(false);
                  seek(currentView.current.time);
                }}
              >
                Go to current
              </button>
            </div>
            {currentView.end !== undefined && (
              <button
                disabled={!!busy}
                onClick={() => {
                  setShowFrozen(false);
                  playRange(currentView.time, currentView.end!);
                }}
              >
                Play original range · {stamp(currentView.time)}–
                {stamp(currentView.end)}
              </button>
            )}
            <button
              className="review-wide"
              disabled={
                !!busy || currentView.current.issue === "target-missing"
              }
              onClick={() => {
                setShowFrozen(false);
                void perform("Capturing current result…", () =>
                  window.nami.call("reviewResult", {
                    noteId: currentView.id,
                    revision: p.revision,
                  }),
                );
              }}
            >
              Compare current result
            </button>
            {currentView.status === "needs-review" && (
              <>
                <label>
                  Another change
                  <textarea
                    aria-label="Request another change"
                    rows={2}
                    value={request}
                    onChange={(e) => setRequest(e.target.value)}
                    placeholder="What still needs adjusting?"
                  />
                </label>
                <div className="review-row">
                  <button
                    className="primary"
                    disabled={!!busy}
                    onClick={() => void status(currentView, "accepted")}
                  >
                    Accept
                  </button>
                  <button
                    disabled={!!busy || !request.trim()}
                    onClick={() =>
                      void status(currentView, "open", request.trim())
                    }
                  >
                    Request change
                  </button>
                </div>
              </>
            )}
            {currentView.status === "accepted" && (
              <button onClick={() => void status(currentView, "open")}>
                Reopen note
              </button>
            )}
            {!!currentView.versions?.length && (
              <details>
                <summary>
                  Earlier versions ({currentView.versions.length})
                </summary>
                {currentView.versions.map((v) => (
                  <button
                    className="review-wide"
                    key={v.version}
                    onClick={() =>
                      setFullImage({
                        url: imageURL(p.id, v.evidence.id, "marked"),
                        label: `Version ${v.version} · ${stamp(v.time)} · ${v.text}`,
                      })
                    }
                  >
                    Version {v.version} · {stamp(v.time)} · r
                    {v.evidence.revision}
                  </button>
                ))}
              </details>
            )}
            {!!currentView.history.filter((h) => h.text).length && (
              <details>
                <summary>Follow-up details</summary>
                {currentView.history
                  .filter((h) => h.text)
                  .map((h, i) => (
                    <p key={i}>{h.text}</p>
                  ))}
              </details>
            )}
          </div>
        )}
        {!!p.reviews?.length && (
          <>
            <div className="review-board-tabs" role="tablist" aria-label="Filter notes">
              {([["all", "All"], ["todo", `To do ${counts.todo}`], ["working", `Working ${counts.working}`], ["ready", `Ready ${counts.ready}`], ["done", `Done ${counts.done}`]] as const).map(([k, label]) => (
                <button key={k} role="tab" aria-selected={board === k} className={board === k ? "active" : ""} onClick={() => setBoard(k)}>
                  {label}
                </button>
              ))}
            </div>
            {board === "all" && counts.done > 0 && (
              <button className="review-show-done" onClick={() => setShowDone(!showDone)}>
                {showDone ? "Hide done" : `Show done (${counts.done})`}
              </button>
            )}
            <div className="review-list-heading">
              <button
                className={toApprove.length ? "primary" : ""}
                disabled={!!busy || !toApprove.length}
                onClick={() =>
                  void perform("Approving…", async () => {
                    await window.nami.call("edit", {
                      revision: p.revision,
                      command: { type: "reviewStatus", ids: toApprove, status: "accepted" },
                    });
                    setSelected([]);
                    setMessage(`${toApprove.length} approved. Done notes stay done.`);
                  })
                }
              >
                Approve {toApprove.length} selected
              </button>
              <button
                disabled={!!busy || !toSend.length}
                onClick={() =>
                  void perform("Preparing packet…", async () => {
                    const result = await window.nami.call("reviewPrepare", {
                      ids: toSend,
                      revision: p.revision,
                    });
                    setPacket(result);
                    setSelected([]);
                    setMessage("Packet prepared. Send it to your agent; notes turn Working when the agent picks them up.");
                  })
                }
              >
                Send {toSend.length} to agent…
              </button>
            </div>
            <div className="review-notes">
              {noteCards}
            </div>
          </>
        )}
        {!!p.comments.length && (
          <details className="review-legacy">
            <summary>Earlier text notes ({p.comments.length})</summary>
            {p.comments.map((c) => (
              <article key={c.id}>
                <button
                  onClick={() => {
                    setShowFrozen(false);
                    seek(c.time);
                  }}
                >
                  {stamp(c.time)}
                </button>
                <p>{c.text}</p>
                <small>
                  {c.resolved ? "Resolved" : "Open"} · No saved image
                </small>
                <button
                  onClick={() =>
                    void perform("Updating note…", () =>
                      window.nami.call("edit", {
                        revision: p.revision,
                        command: { type: "resolve", id: c.id },
                      }),
                    )
                  }
                >
                  {c.resolved ? "Reopen" : "Resolve"}
                </button>
              </article>
            ))}
          </details>
        )}
        {packet && (
          <div className="review-packet">
            <div className="review-row">
              <h4>Agent packet</h4>
              <button onClick={() => setPacket(null)} aria-label="Close packet">
                ×
              </button>
            </div>
            <p className="review-notice">Prepared · Not sent</p>
            <p>
              {packet.packet.notes.length} notes · instructions, timestamps and
              images
            </p>
            {packet.packet.notes.map((n) => (
              <div key={n.id} className="review-packet-images">
                {[
                  "clean",
                  "marked",
                  ...(n.marks.length ? ["crop"] : []),
                  ...(n.reference ? ["reference"] : []),
                ].map((kind) => (
                  <button
                    key={kind}
                    onClick={() =>
                      setFullImage({
                        url: imageURL(
                          p.id,
                          kind === "reference" ? n.reference! : n.evidence.id,
                          kind,
                        ),
                        label: kind,
                      })
                    }
                  >
                    <img
                      alt={kind}
                      src={imageURL(
                        p.id,
                        kind === "reference" ? n.reference! : n.evidence.id,
                        kind,
                      )}
                    />
                    <span>{kind}</span>
                  </button>
                ))}
              </div>
            ))}
            <p className="review-muted">
              {agentEnabled
                ? "Your connected agent can retrieve these images using the packet ID in the brief."
                : "Copy the brief and attach the images from the packet folder to your agent."}
            </p>
            <div className="review-row">
              <button
                className="primary"
                onClick={() =>
                  void perform("Copying…", async () => {
                    await window.nami.call("reviewCopy", {
                      packetId: packet.packet.id,
                    });
                    setMessage(
                      "Brief copied. Attach the images or ask your connected agent to retrieve them.",
                    );
                  })
                }
              >
                Copy brief
              </button>
              <button
                onClick={() =>
                  void perform("Opening packet…", () =>
                    window.nami.call("reviewReveal", {
                      packetId: packet.packet.id,
                    }),
                  )
                }
              >
                Open folder
              </button>
            </div>
          </div>
        )}
      </div>
      {overlay}
      {frameLabel}
      {enabled &&
        draft &&
        showFrozen &&
        well &&
        createPortal(
          <DrawingToolbar
            host={well}
            tool={tool}
            setTool={setTool}
            colour={colour}
            setColour={setColour}
            width={width}
            setWidth={setWidth}
            undo={undo}
            redo={redoMark}
            canUndo={!!past.length}
            canRedo={!!redo.length}
            remove={remove}
            canRemove={!!selectedMark}
            canClear={!!draft.marks.length}
            clear={() => recordMarks([])}
          />,
          well,
        )}
      {fullImage &&
        createPortal(
          <div
            ref={lightbox}
            className="modal-backdrop review-lightbox"
            role="dialog"
            aria-modal="true"
            aria-label={fullImage.label}
            onClick={() => setFullImage(null)}
            onKeyDown={(e) => {
              if (e.key === "Escape") setFullImage(null);
            }}
          >
            <div onClick={(e) => e.stopPropagation()}>
              <div className="review-row">
                <strong>{fullImage.label}</strong>
                <button autoFocus onClick={() => setFullImage(null)}>
                  Close
                </button>
              </div>
              <img alt={fullImage.label} src={fullImage.url} />
            </div>
          </div>,
          document.body,
        )}
    </>
  );
}

function DrawingToolbar({
  host,
  tool,
  setTool,
  colour,
  setColour,
  width,
  setWidth,
  undo,
  redo,
  canUndo,
  canRedo,
  remove,
  canRemove,
  canClear,
  clear,
}: {
  host: HTMLElement;
  tool: ReviewMark["tool"] | "select";
  setTool: (tool: ReviewMark["tool"] | "select") => void;
  colour: string;
  setColour: (value: string) => void;
  width: number;
  setWidth: (value: number) => void;
  undo: () => void;
  redo: () => void;
  remove: () => void;
  clear: () => void;
  canUndo: boolean;
  canRedo: boolean;
  canRemove: boolean;
  canClear: boolean;
}) {
  const bar = useRef<HTMLDivElement>(null);
  const [position, setPosition] = useState(() => {
    try {
      const p = JSON.parse(
        localStorage.getItem("nami-review-toolbar") || "null",
      );
      return p && Number.isFinite(p.x) && Number.isFinite(p.y)
        ? { x: Math.max(0, Math.min(1, p.x)), y: Math.max(0, Math.min(1, p.y)) }
        : { x: 0.5, y: 1 };
    } catch {
      return { x: 0.5, y: 1 };
    }
  });
  const [limits, setLimits] = useState({ x: 0, y: 0 });
  useLayoutEffect(() => {
    const resize = () => {
      host.style.setProperty(
        "--review-toolbar-space",
        `${(bar.current?.offsetHeight || 54) + 24}px`,
      );
      setLimits({
        x: Math.max(0, host.clientWidth - (bar.current?.offsetWidth || 0) - 16),
        y: Math.max(
          0,
          host.clientHeight - (bar.current?.offsetHeight || 0) - 16,
        ),
      });
    };
    const observer = new ResizeObserver(resize);
    observer.observe(host);
    if (bar.current) observer.observe(bar.current);
    resize();
    return () => observer.disconnect();
  }, [host]);
  function move(x: number, y: number) {
    const next = {
      x: Math.max(0, Math.min(1, x)),
      y: Math.max(0, Math.min(1, y)),
    };
    setPosition(next);
  }
  useEffect(() => {
    const timer = setTimeout(
      () =>
        localStorage.setItem("nami-review-toolbar", JSON.stringify(position)),
      200,
    );
    return () => clearTimeout(timer);
  }, [position]);
  const drag = useRef<{
    x: number;
    y: number;
    left: number;
    top: number;
  } | null>(null);
  return (
    <div
      className="review-draw-toolbar"
      data-review-ui="true"
      role="toolbar"
      aria-label="Drawing tools"
      ref={bar}
      style={{
        left: 8 + position.x * limits.x,
        top: 8 + position.y * limits.y,
      }}
      onKeyDown={(e) => {
        if ((e.ctrlKey || e.metaKey) && e.key === "z") {
          e.preventDefault();
          e.stopPropagation();
          e.shiftKey ? redo() : undo();
        }
      }}
    >
      <button
        className="review-drag"
        title="Move toolbar · arrow keys also move it"
        aria-label="Move drawing toolbar"
        onPointerDown={(e) => {
          e.preventDefault();
          e.currentTarget.focus();
          e.currentTarget.setPointerCapture(e.pointerId);
          drag.current = {
            x: e.clientX,
            y: e.clientY,
            left: position.x * limits.x,
            top: position.y * limits.y,
          };
        }}
        onPointerMove={(e) => {
          if (drag.current)
            move(
              (drag.current.left + e.clientX - drag.current.x) /
                (limits.x || 1),
              (drag.current.top + e.clientY - drag.current.y) / (limits.y || 1),
            );
        }}
        onPointerUp={() => (drag.current = null)}
        onPointerCancel={() => (drag.current = null)}
        onKeyDown={(e) => {
          if (e.key.startsWith("Arrow")) {
            e.preventDefault();
            e.stopPropagation();
            move(
              position.x +
                (e.key === "ArrowLeft"
                  ? -0.05
                  : e.key === "ArrowRight"
                    ? 0.05
                    : 0),
              position.y +
                (e.key === "ArrowUp"
                  ? -0.05
                  : e.key === "ArrowDown"
                    ? 0.05
                    : 0),
            );
          }
        }}
      >
        <Glyph name="move" />
      </button>
      {(
        ["select", "pin", "pen", "highlight", "arrow", "rectangle"] as const
      ).map((t) => (
        <button
          key={t}
          title={
            t === "highlight" ? "Highlighter" : t[0].toUpperCase() + t.slice(1)
          }
          aria-label={
            t === "highlight" ? "Highlighter" : t[0].toUpperCase() + t.slice(1)
          }
          aria-pressed={tool === t}
          onClick={() => setTool(t)}
        >
          <Glyph name={t} />
        </button>
      ))}
      <input
        type="color"
        aria-label="Drawing colour"
        title="Drawing colour"
        value={colour}
        onChange={(e) => setColour(e.target.value)}
      />
      <select
        aria-label="Stroke width"
        title="Stroke width"
        value={width}
        onChange={(e) => setWidth(+e.target.value)}
      >
        <option value={2}>2</option>
        <option value={4}>4</option>
        <option value={6}>6</option>
      </select>
      <button
        aria-label="Undo drawing"
        title="Undo drawing"
        disabled={!canUndo}
        onClick={undo}
      >
        <Glyph name="undo" />
      </button>
      <button
        aria-label="Redo drawing"
        title="Redo drawing"
        disabled={!canRedo}
        onClick={redo}
      >
        <Glyph name="redo" />
      </button>
      <details>
        <summary aria-label="More drawing options" title="More drawing options">
          •••
        </summary>
        <div
          className="review-tool-menu"
          style={position.y < 0.5 ? { top: 38, bottom: "auto" } : undefined}
        >
          <button disabled={!canRemove} onClick={remove}>
            Delete selected mark
          </button>
          <button disabled={!canClear} onClick={clear}>
            Clear drawings
          </button>
          <button onClick={() => move(0.5, 1)}>Reset position</button>
        </div>
      </details>
    </div>
  );
}
