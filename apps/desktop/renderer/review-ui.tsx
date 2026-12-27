import React, {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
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
import { PassEditor, useReviewVoice } from "./review-voice";
import { Glyph, PassOverlay } from "./review-live";
import {
  mergePassNotes,
  passStorageError,
  reviewBackup,
  restoreReviewPass,
  queuedDraftReady,
  savePassBatches,
  unsavedPass,
  type Pass,
  type PassNote,
} from "./review-pass";
import { reviewRows } from "./review-state";
import { Menu } from "./materials-grid";
import type { AgentRow } from "./agents-ui";

import { ReviewCards, imageURL, stamp, type ReviewMenu } from "./review-list";
import { onApp } from "./app-events";
type Draft = {
  id: string;
  version: number;
  capture: ReviewCapture;
  pending?: boolean;
  failure?: string;
  queued?: boolean;
  text: string;
  target: string;
  range: boolean;
  end: number;
  marks: ReviewMark[];
  reference?: string;
};
type Props = {
  agents?: AgentRow[];
  jump: React.MutableRefObject<((id: string) => void) | null>;
  project: Project;
  clock: PlaybackClock;
  playing: boolean;
  showViewer: () => void;
  enabled: boolean;
  seek: (time: number) => void;
  agentEnabled: boolean;
  playRange: (start: number, end: number) => void;
  /** Ticked notes, so an agent can see them when the user says "fix this". */
  onPassNotes: (notes: PassNote[]) => void;
  onSelectNotes?: (ids: string[]) => void;
};
export function ReviewWorkspace({
  agents = [],
  jump,
  project: p,
  clock,
  playing,
  showViewer,
  enabled,
  seek,
  agentEnabled,
  playRange,
  onSelectNotes,
  onPassNotes,
}: Props) {
  const key = `nami-review-draft-${p.id}`;
  const [parked, setParked] = useState(false);
  const [draftBackup] = useState(() => reviewBackup<Draft>(key, (data) => {
    const d = data as Draft;
    validateCapture(d.capture);
    validateMarks(d.marks);
    if (d.capture.projectId !== p.id || typeof d.text !== "string" || typeof d.target !== "string")
      return { value: null, damaged: true };
    return { value: d };
  }));
  const [stored, setDraft] = useState(draftBackup.value);
  const draft = parked ? null : stored;
  const [busy, setBusy] = useState(""),
    [error, setError] = useState(""),
    [message, setMessage] = useState("");
  const [tool, setTool] = useState<ReviewMark["tool"] | "select">("pen"),
    [colour, setColour] = useState("#ed756b"),
    [width, setWidth] = useState(4);
  const [past, setPast] = useState<ReviewMark[][]>([]),
    [redo, setRedo] = useState<ReviewMark[][]>([]),
    [selectedMark, setSelectedMark] = useState("");
  const [done, setDone] = useState(false);
  const [selection, setSelection] = useState<string[] | null>(null);
  const [viewId, setViewId] = useState<string | null>(null);
  const [menu, setMenu] = useState<ReviewMenu>(null);
  const [after, setAfter] = useState(false);
  const [requesting, setRequesting] = useState(false);
  const listScroll = useRef(0);
  const returnTo = useRef("");
  const [deletion, setDeletion] = useState("");
  const [packet, setPacket] = useState<ReviewPacket | null>(null),
    [request, setRequest] = useState("");
  const [stage, setStage] = useState<HTMLElement | null>(null),
    [well, setWell] = useState<HTMLElement | null>(null);
  const [showMarks, setShowMarks] = useState(true);
  const [showFrozen, setShowFrozen] = useState(true),
    [fullImage, setFullImage] = useState<{ url: string; label: string } | null>(
      null,
    );
  const draftRef = useRef(stored);
  draftRef.current = stored;
  const activeStroke = useRef<ReviewMark | null>(null),
    [stroke, setStroke] = useState<ReviewMark | null>(null);
  const panel = useRef<HTMLDivElement>(null);
  const operation = useRef(false);
  const lightbox = useRef<HTMLDivElement>(null);
  useDialogFocus(lightbox, !!fullImage);
  useEffect(() => {
    if (playing) setShowFrozen(false);
  }, [playing]);
  useClockEffect(clock, () => setShowFrozen(false));
  const rows = useMemo(
    () => reviewRows(p.reviews ?? [], agents),
    [p.reviews, agents],
  );
  const current = rows.find((r) => r.note.id === viewId);
  const currentView = current?.note;
  const [passBackup] = useState(() =>
    reviewBackup<Pass>(key + "-pass", data => restoreReviewPass(data, p.reviews ?? [])),
  );
  const [pass, setPass] = useState(passBackup.value);
  useEffect(() => {
    if (passBackup.damaged || draftBackup.damaged)
      setError("Some feedback could not be restored. Check the recovered notes before saving.");
  }, [passBackup, draftBackup]);
  const [previewIndex, setPreviewIndex] = useState<number | null>(null);
  useClockEffect(clock, () => {
    if (previewIndex !== null) setPreviewIndex(null);
  });
  useLayoutEffect(() => {
    onPassNotes(pass?.notes ?? []);
  }, [pass, onPassNotes]);
  useLayoutEffect(() => {
    if (!enabled || !pass || playing) setPreviewIndex(null);
  }, [enabled, !!pass, playing]);
  useLayoutEffect(() => () => onPassNotes([]), [onPassNotes]);
  function previewPass(index: number, time = pass?.notes[index]?.time) {
    if (time === undefined) return;
    showViewer();
    seek(time);
    setPreviewIndex(index);
    panel.current
      ?.querySelectorAll(".review-pass-note")
      [index]?.scrollIntoView({ block: "nearest" });
  }
  const voice = useReviewVoice({
    projectId: p.id,
    revision: p.revision,
    lastFrame: Math.max(0, duration(p) - 1),
    clock,
    stage,
    enabled,
    error: setError,
    pause: (time) => seek(time ?? clock.shown()),
    playing,
    canvas: p.canvas,
    resume: () =>
      playRange(clock.shown() >= duration(p) ? 0 : clock.shown(), duration(p)),
    begin: (live) => {
      setMessage("");
      if (live) {
        showViewer();
        if (!playing)
          playRange(
            clock.shown() >= duration(p) ? 0 : clock.shown(),
            duration(p),
          );
      } else if (!draft) capture();
      else {
        showViewer();
        setShowFrozen(true);
        seek(draft.capture.time);
      }
    },
    cancelSave: () => change({ queued: false }),
    dictated: (text) =>
      setDraft((d) =>
        d ? { ...d, text: [d.text.trim(), text].filter(Boolean).join(" ") } : d,
      ),
    finish: (notes, revision) =>
      setPass((previous) => {
        const next = mergePassNotes(previous?.notes ?? [], notes);
        return next.length ? { notes: next, revision } : null;
      }),
  });
  // Persist editable phrases and pending points, never raw microphone data.
  function backUpPass(value: Pass | null) {
    try {
      passBackup.write(value);
      return true;
    } catch {
      return false;
    }
  }
  useEffect(() => {
    if (!backUpPass(pass)) setError(pass ? passStorageError : "Could not clear the local review backup.");
  }, [pass, passBackup]);
  useLayoutEffect(() => {
    if (!voice.busy || !pass || !enabled) return;
    const body = panel.current?.querySelector(".review-body");
    if (body && !body.contains(document.activeElement)) {
      body
        .querySelector(".review-pass-note:last-child")
        ?.scrollIntoView({ block: "nearest" });
    }
  }, [pass?.notes.length, enabled, voice.busy]);
  const listing = !current && !packet && !draft && !pass && !voice.busy;
  const shown = useMemo(
    () => rows.filter((r) => r.done === done),
    [rows, done],
  );
  const earlier = p.comments.filter((c) => !!c.resolved === done);
  const activeCount =
    rows.filter((r) => !r.done).length +
    p.comments.filter((c) => !c.resolved).length;
  const doneCount = rows.length + p.comments.length - activeCount;

  const chosen = shown.filter((r) => selection?.includes(r.batchKey));
  const page =
    pass || voice.live
      ? "pass"
      : draft
        ? "draft"
        : packet
          ? "packet"
          : current
            ? "detail"
            : "list";
  useEffect(() => {
    if (selection && selection.length !== chosen.length)
      setSelection(chosen.map((r) => r.batchKey));
  }, [selection, chosen.length]);
  const agentIds = chosen
    .filter((r) => r.action === "prepare")
    .map((r) => r.note.id);
  useEffect(() => onSelectNotes?.(agentIds), [agentIds.join(",")]);
  useEffect(() => {
    if (!enabled) {
      setFullImage(null);
      setMenu(null);
      setSelection(null);
    }
  }, [enabled]);
  useEffect(() => {
    if (viewId && !currentView) {
      setViewId(null);
      setFullImage(null);
    }
  }, [viewId, currentView]);
  useLayoutEffect(() => {
    if (!enabled) return;
    const body = panel.current?.querySelector(".review-body");
    if (body) body.scrollTop = listing ? listScroll.current : 0;
    if (listing && returnTo.current) {
      const button = body?.querySelector<HTMLButtonElement>(
        `[data-note-id="${CSS.escape(returnTo.current)}"] .review-open-note`,
      );
      button?.scrollIntoView({ block: "nearest" });
      button?.focus({ preventScroll: true });
      returnTo.current = "";
    }
    setMenu(null);
  }, [page, done, enabled]);
  useLayoutEffect(() => {
    setStage(document.querySelector(".stage"));
    setWell(document.querySelector(".preview-well"));
  }, [enabled, p.id, p.clips.length]);
  function backUpDraft(value: Draft | null) {
    try {
      draftBackup.write(value);
      return true;
    } catch {
      setError(
        "Draft could not be backed up on this device. Save the note before closing.",
      );
      return false;
    }
  }
  // Debounce typing, but never leave a pending write behind on project switch.
  const pendingBackup = useRef<(() => void) | null>(null);
  useLayoutEffect(() => {
    const backup = () => {
      pendingBackup.current = null;
      backUpDraft(stored && voice.busy ? { ...stored, queued: false } : stored);
    };
    if (!stored || parked || voice.busy || stored.queued) {
      backup();
      return;
    }
    pendingBackup.current = backup;
    const timer = window.setTimeout(backup, 250);
    return () => window.clearTimeout(timer);
  }, [stored, key, voice.busy, parked]);
  useLayoutEffect(() => {
    const flush = () => pendingBackup.current?.();
    window.addEventListener("pagehide", flush);
    window.addEventListener("beforeunload", flush);
    return () => {
      window.removeEventListener("pagehide", flush);
      window.removeEventListener("beforeunload", flush);
      flush();
    };
  }, [key]);
  useEffect(
    () =>
      onApp((e) => {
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
  function capture(replace = false, at = clock.shown()) {
    showViewer();
    const time = Math.max(0, Math.min(Math.round(at), duration(p) - 1));
    const previous = replace ? draftRef.current : null;
    const deleted =
      previous &&
      previous.version > 1 &&
      !p.reviews?.some((n) => n.id === previous.id);
    seek(time);
    setParked(false);
    setError("");
    setMessage("");
    setSelection(null);
    setViewId(null);
    setPacket(null);
    setShowFrozen(true);
    setDraft({
      id: deleted ? uid() : (previous?.id ?? uid()),
      version: deleted ? 1 : (previous?.version ?? 1),
      capture: {
        id: uid(),
        projectId: p.id,
        revision: p.revision,
        time,
        width: p.canvas.width,
        height: p.canvas.height,
        quality: "preview",
        createdAt: new Date().toISOString(),
      },
      pending: true,
      text: previous?.text ?? "",
      target:
        previous && previous.capture.time === time ? previous.target : "frame",
      range: previous?.range ?? false,
      end: Math.min(
        duration(p),
        time + (previous?.range ? previous.end - previous.capture.time : 1e6),
      ),
      marks: previous?.marks ?? [],
      reference: previous?.reference,
    });
    if (!replace) {
      setRedo([]);
      setPast([]);
    }
  }
  // The placeholder describes the displayed frame and may be drawn on. Only
  // its matching completed capture can be saved. A late result can't revive a draft.
  const pending = stored?.pending ? stored.capture : null;
  const [slowCapture, setSlowCapture] = useState(false);
  const retryForce = useRef(false);
  useEffect(() => {
    if (!pending || pending.revision === p.revision) return;
    setDraft((d) =>
      d?.capture.id === pending.id && d.pending
        ? {
            ...d,
            pending: false,
            queued: false,
            failure: "The video changed while preparing this frame.",
          }
        : d,
    );
  }, [pending, p.revision]);
  useEffect(() => {
    setSlowCapture(false);
    if (!pending || pending.revision !== p.revision) return;
    let alive = true;
    let settled = false;
    const force = retryForce.current;
    retryForce.current = false;
    const slowTimer = window.setTimeout(() => {
      if (alive && !settled) setSlowCapture(true);
    }, 4000);
    const finishCapture = (patch: Partial<Draft>) => {
      settled = true;
      window.clearTimeout(slowTimer);
      if (alive) {
        setSlowCapture(false);
        setDraft((d) =>
          d?.capture.id === pending.id ? { ...d, pending: false, ...patch } : d,
        );
      }
    };
    window.nami
      .call("reviewCapture", {
        projectId: p.id,
        time: pending.time,
        revision: pending.revision,
        requestId: pending.id,
        ...(force ? { force: true } : {}),
      })
      .then((capture: ReviewCapture) => finishCapture({ capture }))
      .catch((e: Error) =>
        finishCapture({
          failure: e.message.split("Error: ").at(-1),
          queued: false,
        }),
      );
    return () => {
      alive = false;
      window.clearTimeout(slowTimer);
      if (!settled) {
        void window.nami
          .call("reviewCaptureCancel", { requestId: pending.id })
          .catch(() => {});
      }
    };
  }, [pending, p.id]);
  useEffect(() => {
    if (!draft?.queued || busy || !enabled) return;
    if (!queuedDraftReady(draft, voice.busy)) {
      if (!voice.busy && !draft.pending) change({ queued: false });
      return;
    }
    change({ queued: false });
    void save();
  }, [draft, voice.busy, busy, enabled]);
  async function save() {
    if (!draft) return;
    if (draft.failure) return;
    if (draft.pending || voice.busy) {
      try {
        // A reload cannot recover in-flight audio. Restore it as an editable
        // draft instead of automatically saving an incomplete transcript.
        draftBackup.write({ ...draft, queued: !voice.busy });
        change({ queued: true });
        voice.stopDictation();
      } catch {
        setError("Cannot save a pending draft locally. Wait for the frame.");
      }
      return;
    }
    await perform("Saving feedback…", async () => {
      const clip = p.clips.find((c) => c.id === draft.target);
      const previous = p.reviews?.find((n) => n.id === draft.id);
      if (!previous && draft.version > 1)
        throw Error(
          "This note was deleted. Undo the deletion or use the current playhead frame to save a new note.",
        );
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
      await window.nami.call("reviewSave", {
        note,
        revision: p.revision,
      });
      setDone(false);
      setDraft(null);
      setViewId(null);
      setMessage("Note saved.");
    });
  }
  function editNote(n: ReviewNote) {
    showViewer();
    setError("");
    setMessage("");
    if (stored) {
      setError("Resume or discard your saved draft before editing.");
      return;
    }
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
    setViewId(null);
    setPacket(null);
    setRedo([]);
    setPast([]);
    setShowFrozen(n.current.issue !== "target-missing");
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
  const openNote = useCallback((n: ReviewNote) => {
    setViewId(n.id);
    setError("");
    setMessage("");
    setRequest("");
    setRequesting(false);
    setShowMarks(true);
    setAfter(!!n.result && !n.current.issue && !n.stale);
    setShowFrozen(true);
  }, []);
  useLayoutEffect(() => {
    jump.current = (id) => {
      if (enabled && pass && id.startsWith("draft:") && !operation.current) {
        const index = Number(id.slice(6));
        if (!voice.busy) previewPass(index);
        else
          panel.current
            ?.querySelectorAll(".review-pass-note")
            [index]?.scrollIntoView({ block: "nearest" });
        return;
      }
      const n = p.reviews?.find((n) => n.id === id);
      if (!enabled || !n || operation.current) return;
      if (draft || (requesting && current) || voice.busy || pass) {
        setError("Finish this draft before switching notes.");
        return;
      }
      returnTo.current = id;
      setSelection(null);
      setPacket(null);
      setDone(false);
      setFullImage(null);
      seek(n.current.time);
      openNote(n);
    };
    return () => {
      jump.current = null;
    };
  });
  async function savePass(group: Pass) {
    await perform("Preparing frames…", async () => {
      if (p.revision !== group.revision)
        throw Error("Project changed. Check the note times first.");
      setPreviewIndex(null);
      const count = group.notes.length;
      const pending = unsavedPass(group, p.reviews ?? []);
      if (!pending) {
        setPass(null);
        return;
      }
      await savePassBatches(
        pending,
        uid,
        async (batch, revision, offset) => {
          const notes: ReviewNote[] = [];
          for (const [i, n] of batch.entries()) {
            setBusy(
              "Preparing frame " + (offset + i + 1) + " of " + count + "…",
            );
            const evidence: ReviewCapture = await window.nami.call(
              "reviewCapture",
              { projectId: p.id, revision, time: n.time },
            );
            notes.push({
              id: n.id,
              version: 1,
              time: n.time,
              text: n.text.trim(),
              evidence,
              target: { kind: "frame" },
              current: { time: n.time },
              status: "open",
              history: [],
              marks:
                n.marks ??
                (n.point
                  ? [
                      {
                        id: uid(),
                        tool: "pin",
                        points: [n.point],
                        colour,
                        width: 4,
                      },
                    ]
                  : []),
            });
          }
          const result = await window.nami.call("reviewSave", {
            notes,
            revision,
          });
          if (result.project?.id !== p.id)
            throw Error("Project changed while saving feedback.");
          return result.project.revision;
        },
        (remaining) => {
          setPass(remaining);
          // Persist IDs before writing and checkpoint each committed batch
          // synchronously, including when the panel is hidden.
          return backUpPass(remaining);
        },
      );
      setDone(false);
      setMessage(count === 1 ? "Note saved." : `Saved ${count} notes.`);
    });
  }
  const reader =
    packet &&
    agents.find(
      (a) =>
        !a.closed &&
        !a.stopped &&
        a.task?.packetId === packet.id &&
        a.task.projectId === p.id,
    );
  // The assignment ends on report or disconnect, but the brief was still opened.
  const [openedBrief, setOpenedBrief] = useState<{ id: string; client: string } | null>(null);
  const packetId = packet?.id;
  const readerName = reader?.client;
  useEffect(() => {
    if (packetId && readerName) setOpenedBrief({ id: packetId, client: readerName });
  }, [packetId, readerName]);
  if (!enabled) return null;
  function closeNote() {
    setRequesting(false);
    setRequest("");
    setViewId(null);
    setError("");
    setMessage("");
  }
  const needsLocation =
    draft &&
    p.reviews?.some(
      (n) =>
        n.id === draft.id &&
        n.current.issue === "target-missing" &&
        n.evidence.id === draft.capture.id,
    );
  const result = after && currentView?.result;
  const comparison = result || currentView?.evidence;
  const preview = draft && (draft.pending || draft.failure);
  const frozen =
    showFrozen &&
    (!preview ||
      (draft.capture.time === clock.shown() &&
        draft.capture.revision === p.revision)) &&
    (draft?.capture || comparison);
  const markList =
    draft?.marks || (!result && showMarks && currentView?.marks) || [];
  const overlay =
    stage && frozen
      ? createPortal(
          <div
            className={preview ? "review-overlay is-preview" : "review-overlay"}
            data-review-ui="true"
          >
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
              {!preview && (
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
              )}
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
  const chrome = stage
    ?.closest(".viewer")
    ?.querySelector(".viewer-toolbar > div");
  const frameLabel =
    frozen && chrome
      ? createPortal(
          <span className="review-frame-label">
            {preview ? "Preview" : "Review frame"} · {stamp(frozen.time)} · r
            {frozen.revision}
          </span>,
          chrome,
        )
      : null;
  function updateStatus(
    ids: string[],
    status: "open" | "accepted" | "resolved",
    text?: string,
  ) {
    return perform("Updating feedback…", async () => {
      await window.nami.call("edit", {
        revision: p.revision,
        command: { type: "reviewStatus", ids, status, text },
      });
      setSelection(null);
      closeNote();
      setMessage(
        status === "accepted"
          ? ids.length === 1
            ? "Note approved."
            : `Approved ${ids.length} notes.`
          : status === "resolved"
            ? "Note resolved."
            : text
              ? "Changes requested."
              : "Note reopened.",
      );
    });
  }
  function deleteNotes(notes: ReviewNote[], commentId?: string) {
    return perform("Deleting…", async () => {
      const { changeId } = await window.nami.call("edit", {
        revision: p.revision,
        command: commentId
          ? { type: "reviewDeleteComment", id: commentId }
          : {
              type: "reviewDelete",
              notes: notes.map(({ id, version }) => ({ id, version })),
            },
      });
      // The parked draft belongs to the user, independently of project undo.
      setSelection(null);
      closeNote();
      setDeletion(changeId || "");
      setMessage(
        commentId || notes.length === 1
          ? "Note deleted."
          : notes.length + " notes deleted.",
      );
    });
  }
  function prepare(ids: string[]) {
    return perform("Preparing brief…", async () => {
      const prepared = await window.nami.call("reviewPrepare", {
        ids,
        revision: p.revision,
      });
      setSelection(null);
      setViewId(null);
      setPacket(prepared.packet);
    });
  }
  function compare(n: ReviewNote) {
    return perform("Refreshing result…", async () => {
      await window.nami.call("reviewResult", {
        noteId: n.id,
        revision: p.revision,
      });
      setAfter(true);
      setShowFrozen(true);
    });
  }
  const sameMoment = chosen.every(
    (r) => r.note.current.time === chosen[0].note.current.time,
  );
  const approvals = chosen
    .filter((r) => r.action === "approve")
    .map((r) => r.note.id);
  const briefs = chosen
    .filter((r) => r.action === "prepare")
    .map((r) => r.note.id);
  const menuRow = menu && shown.find((r) => r.note.id === menu.id);
  const missing = currentView?.current.issue === "target-missing";
  function detailActions(row: (typeof rows)[number]) {
    const ids = [row.note.id];
    if (requesting)
      return (
        <>
          <textarea
            rows={2}
            autoFocus
            aria-label="Request another change"
            value={request}
            onChange={(e) => setRequest(e.target.value)}
            placeholder="What still needs adjusting?"
          />
          <div className="review-row">
            <button
              disabled={!!busy}
              onClick={() => {
                setRequesting(false);
                setRequest("");
                setError("");
              }}
            >
              Cancel
            </button>
            <button
              className="primary"
              disabled={!!busy || !request.trim()}
              onClick={() => void updateStatus(ids, "open", request.trim())}
            >
              Reopen
            </button>
          </div>
        </>
      );
    if (row.done)
      return (
        <button
          disabled={!!busy}
          onClick={() => void updateStatus(ids, "open")}
        >
          Reopen note
        </button>
      );
    if (row.note.current.issue === "target-missing")
      return (
        <button
          className="primary"
          disabled={!!busy}
          onClick={() => editNote(row.note)}
        >
          Relink note
        </button>
      );
    if (row.action === "prepare")
      return (
        <button
          className="primary"
          disabled={!!busy}
          onClick={() => void updateStatus(ids, "resolved")}
        >
          Resolve note
        </button>
      );
    if (row.action !== "approve")
      return (
        <button
          className="primary"
          disabled={!!busy}
          onClick={() => void compare(row.note)}
        >
          {error ? "Retry" : "Refresh result"}
        </button>
      );

    return (
      <>
        <button
          className="primary"
          disabled={!!busy}
          onClick={() => void updateStatus(ids, "accepted")}
        >
          Approve
        </button>
        <button disabled={!!busy} onClick={() => setRequesting(true)}>
          Request changes
        </button>
      </>
    );
  }
  const imageKind =
    !result && showMarks && currentView?.marks.length ? "marked" : "clean";
  const imageLabel = result
    ? "After"
    : showMarks && currentView?.marks.length
      ? "Before with drawing"
      : "Before";
  return (
    <>
      <div
        className="review-workspace"
        ref={panel}
        hidden={!enabled}
        data-review-ui="true"
      >
        <div className="review-heading">
          {current ? (
            <button
              className="review-back"
              disabled={!!busy}
              onClick={() => {
                if (requesting && request.trim()) {
                  setError("Reopen the note or cancel your changes first.");
                  return;
                }
                closeNote();
              }}
            >
              ‹ All notes
            </button>
          ) : (
            <h3>
              {voice.live
                ? "Live pass"
                : pass
                  ? "Review pass"
                  : draft
                    ? draft.version === 1
                      ? "New feedback"
                      : "Edit feedback"
                    : packet
                      ? "Agent brief"
                      : "Review"}
            </h3>
          )}
        </div>
        {voice.controls}
        {stage &&
          !playing &&
          previewIndex !== null &&
          pass?.notes[previewIndex]?.time === clock.shown() &&
          pass.notes[previewIndex].marks &&
          createPortal(
            <PassOverlay
              marks={pass.notes[previewIndex].marks!}
              canvas={p.canvas}
            />,
            stage,
          )}
        {listing && activeCount + doneCount > 0 && (
          <div className="review-filters">
            <select
              aria-label="Filter notes"
              disabled={!!busy}
              value={done ? "done" : "active"}
              onChange={(e) => {
                listScroll.current = 0;
                setSelection(null);
                setMessage("");
                setError("");
                setDone(e.target.value === "done");
              }}
            >
              <option value="active">Active ({activeCount})</option>
              <option value="done">Done ({doneCount})</option>
            </select>
            {(selection || shown.length > 0) && (
              <button
                disabled={!!busy}
                onClick={() => {
                  setSelection(selection ? null : []);
                  setMessage("");
                  setError("");
                }}
              >
                {selection ? "Cancel" : "Select"}
              </button>
            )}
          </div>
        )}
        {(error || busy || message) && (
          <p
            className={error ? "review-error" : "review-notice"}
            role={error ? "alert" : "status"}
          >
            {error || busy || message}
            {deletion && message.endsWith("deleted.") && (
              <button
                disabled={!!busy}
                onClick={() =>
                  void perform("Restoring…", async () => {
                    const result = await window.nami.call("changeUndo", {
                      projectId: p.id,
                      changeId: deletion,
                      action: "undo",
                    });
                    if (!result.ok) throw Error(result.reason);
                    setDeletion("");
                    setMessage("Restored.");
                  })
                }
              >
                Undo
              </button>
            )}
          </p>
        )}
        <div
          className="review-body"
          key={page}
          onScroll={(e) => {
            if (listing) listScroll.current = e.currentTarget.scrollTop;
            if (menu) setMenu(null);
          }}
        >
          {voice.live && !pass && (
            <div className="review-live-empty">
              <strong>
                {voice.hearing
                  ? "Taking a voice note…"
                  : "Speak to leave a note"}
              </strong>
              <p>
                Your first word sets the video time. Pause briefly between
                notes.
              </p>
            </div>
          )}
          {pass && (
            <fieldset className="review-composer" disabled={!!busy}>
              {pass.revision !== p.revision && (
                <p className="review-notice">
                  The video changed. Check the times before saving.
                  <button
                    onClick={() => setPass({ ...pass, revision: p.revision })}
                  >
                    Use these times on this edit
                  </button>
                </p>
              )}
              <PassEditor
                key={pass.revision}
                notes={pass.notes}
                live={voice.busy}
                change={(notes) => {
                  if (
                    previewIndex !== null &&
                    notes[previewIndex]?.marks !==
                      pass.notes[previewIndex]?.marks
                  )
                    setPreviewIndex(null);
                  setPass({ ...pass, notes });
                }}
                max={duration(p) - 1}
                seek={previewPass}
              />
            </fieldset>
          )}
          {draft && voice.busy && (
            <textarea
              aria-label="Feedback details"
              rows={5}
              maxLength={10000}
              value={draft.text}
              placeholder="Listening…"
              onChange={(e) => change({ text: e.target.value })}
            />
          )}
          {draft && !voice.busy && (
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
              {draft.pending && (
                <p className="review-muted" role="status">
                  {draft.queued
                    ? "Draft saved here. Finishing frame…"
                    : slowCapture
                      ? "Still preparing frame…"
                      : "Preparing frame…"}{" "}
                  {draft.queued && (
                    <button onClick={() => change({ queued: false })}>
                      Stop waiting
                    </button>
                  )}
                  {slowCapture && !draft.queued && (
                    <button
                      onClick={() => {
                        retryForce.current = true;
                        capture(true, draft.capture.time);
                      }}
                    >
                      Retry
                    </button>
                  )}
                </p>
              )}
              {draft.failure && (
                <p role="alert" className="review-error">
                  {draft.failure}{" "}
                  <button
                    onClick={() => {
                      retryForce.current = true;
                      capture(true, draft.capture.time);
                    }}
                  >
                    Retry at {stamp(draft.capture.time)}
                  </button>
                </p>
              )}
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
                        change({
                          end: Math.round(e.target.valueAsNumber * 1e6),
                        })
                      }
                    />
                  </label>
                </div>
              )}
              <div className="review-draft-text">
                <div className="review-row">
                  <label htmlFor="review-feedback">What should change?</label>
                  {voice.buttons(true)}
                </div>
                <textarea
                  id="review-feedback"
                  autoFocus
                  autoComplete="off"
                  aria-label="Feedback details"
                  rows={4}
                  maxLength={10000}
                  value={draft.text}
                  placeholder="Make the phone metallic gold. Keep the logo as it is."
                  onChange={(e) => change({ text: e.target.value })}
                />
              </div>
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
              <button
                className={needsLocation ? "primary" : "review-text-button"}
                disabled={!!busy || !p.clips.length}
                onClick={() => void capture(true)}
              >
                Use current playhead frame
              </button>
            </fieldset>
          )}
          {current && currentView && comparison && !draft && (
            <div className="review-detail">
              <div className="review-row">
                <strong>
                  {stamp(currentView.current.time)}
                  {currentView.end !== undefined
                    ? "–" +
                      stamp(
                        currentView.current.time +
                          currentView.end -
                          currentView.time,
                      )
                    : ""}
                </strong>
                <span className="review-status">{current.label}</span>
              </div>
              <p className="review-instruction">{currentView.text}</p>
              {currentView.report?.reason && (
                <p className="review-notice">{currentView.report.reason}</p>
              )}
              {missing && (
                <p className="review-notice">
                  Choose the intended frame on the timeline, then relink this
                  note.
                </p>
              )}
              {!missing && (currentView.current.issue || currentView.stale) && (
                <p className="review-notice">
                  The video has changed since this{" "}
                  {currentView.result ? "result" : "note"}.
                </p>
              )}
              {currentView.result && (
                <div className="review-segments" aria-label="Compare frames">
                  {[false, true].map((v) => (
                    <button
                      key={String(v)}
                      aria-pressed={after === v}
                      onClick={() => {
                        setAfter(v);
                        setShowFrozen(true);
                      }}
                    >
                      {v ? "After" : "Before"}
                    </button>
                  ))}
                </div>
              )}
              <button
                className="review-image"
                onClick={() =>
                  setFullImage({
                    url: imageURL(p.id, comparison.id, imageKind),
                    label: imageLabel,
                  })
                }
              >
                <img
                  src={imageURL(p.id, comparison.id, imageKind)}
                  alt={imageLabel}
                />
              </button>
              {!result && !!currentView.marks.length && (
                <button
                  aria-pressed={showMarks}
                  onClick={() => {
                    setShowMarks(!showMarks);
                    setShowFrozen(true);
                  }}
                >
                  {showMarks ? "Hide drawing" : "Show drawing"}
                </button>
              )}
              {currentView.reference && (
                <button
                  className="review-image"
                  onClick={() =>
                    setFullImage({
                      url: imageURL(p.id, currentView.reference!, "reference"),
                      label: "Reference",
                    })
                  }
                >
                  <img
                    src={imageURL(p.id, currentView.reference, "reference")}
                    alt="Reference"
                  />
                </button>
              )}
              <div className="review-row">
                {!missing && (
                  <button
                    onClick={() => {
                      setShowFrozen(false);
                      seek(currentView.current.time);
                    }}
                  >
                    Go to current
                  </button>
                )}
                {!missing && !current.worker && !current.done && (
                  <button
                    disabled={!!busy || requesting}
                    onClick={() => editNote(currentView)}
                  >
                    Edit note
                  </button>
                )}
              </div>
              <div className="review-row">
                {current.action === "prepare" && (
                  <button
                    disabled={!!busy || requesting}
                    onClick={() => void prepare([currentView.id])}
                  >
                    Prepare brief
                  </button>
                )}
                <button
                  disabled={!!busy || requesting}
                  onClick={() => void deleteNotes([currentView])}
                >
                  Delete
                </button>
              </div>
              {currentView.end !== undefined && (
                <button
                  disabled={!!busy}
                  onClick={() => {
                    setShowFrozen(false);
                    showViewer();
                    playRange(currentView.time, currentView.end!);
                  }}
                >
                  Play original range · {stamp(currentView.time)}–
                  {stamp(currentView.end)}
                </button>
              )}
              {current.action === "prepare" && (
                <button
                  disabled={!!busy}
                  onClick={() => void compare(currentView)}
                >
                  Compare current result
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
          {listing && (
            <>
              {!shown.length && !earlier.length && (
                <p className="review-empty">
                  {done
                    ? "No completed notes"
                    : rows.length
                      ? "No active notes"
                      : "No feedback yet"}
                </p>
              )}
              <ReviewCards
                rows={shown}
                busy={!!busy}
                selection={selection}
                setSelection={setSelection}
                menu={menu}
                setMenu={setMenu}
                openNote={openNote}
              />
              {menu && menuRow && (
                <Menu
                  key={menu.id}
                  anchor={menu.anchor}
                  onClose={() => setMenu(null)}
                >
                  <button
                    autoFocus
                    role="menuitem"
                    onClick={() => openNote(menuRow.note)}
                  >
                    View note
                  </button>
                  {menuRow.note.current.issue !== "target-missing" && (
                    <button
                      role="menuitem"
                      onClick={() => seek(menuRow.note.current.time)}
                    >
                      Go to current
                    </button>
                  )}
                  {menuRow.done ? (
                    <button
                      role="menuitem"
                      onClick={() => void updateStatus([menu.id], "open")}
                    >
                      Reopen
                    </button>
                  ) : (
                    !menuRow.worker && (
                      <button
                        role="menuitem"
                        onClick={() => editNote(menuRow.note)}
                      >
                        Edit note
                      </button>
                    )
                  )}
                  {menuRow.action === "prepare" && (
                    <button
                      role="menuitem"
                      onClick={() => void prepare([menu.id])}
                    >
                      Prepare brief
                    </button>
                  )}
                  {menuRow.action === "prepare" && (
                    <button
                      role="menuitem"
                      onClick={() => void updateStatus([menu.id], "resolved")}
                    >
                      Resolve
                    </button>
                  )}
                  <button
                    role="menuitem"
                    onClick={() => void deleteNotes([menuRow.note])}
                  >
                    Delete
                  </button>
                </Menu>
              )}
            </>
          )}
          {listing && !!earlier.length && (
            <details className="review-legacy">
              <summary>Earlier text notes ({earlier.length})</summary>
              {earlier.map((c) => (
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
                    disabled={!!busy}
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
                  <button
                    disabled={!!busy}
                    onClick={() => void deleteNotes([], c.id)}
                  >
                    Delete
                  </button>
                </article>
              ))}
            </details>
          )}
          {packet && (
            <div className="review-packet">
              <div className="review-row">
                <h4>
                  {openedBrief?.id === packet.id
                    ? openedBrief.client + " opened this brief"
                    : "Brief prepared"}
                </h4>
                <button
                  onClick={() => {
                    setPacket(null);
                    setMessage("");
                    setError("");
                  }}
                  aria-label="Close packet"
                >
                  ×
                </button>
              </div>

              <p>
                {packet.notes.length}{" "}
                {packet.notes.length === 1 ? "note" : "notes"} · instructions,
                timestamps and images
              </p>
              {packet.notes.map((n) => (
                <div key={n.id}>
                  <p>
                    {stamp(n.current.time)} · {n.text}
                  </p>
                  <div className="review-packet-images">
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
                              kind === "reference"
                                ? n.reference!
                                : n.evidence.id,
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
                        packetId: packet.id,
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
                        packetId: packet.id,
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
        {draft && (!voice.busy || voice.dictating) && (
          <div className="review-row review-save-actions">
            <button
              className="primary"
              disabled={
                !!busy ||
                !!draft.failure ||
                (!voice.dictating && !!draft.queued) ||
                !!needsLocation ||
                (!voice.dictating && !draft.text.trim()) ||
                (draft.range &&
                  (!Number.isSafeInteger(draft.end) ||
                    draft.end <= draft.capture.time))
              }
              onClick={() => void save()}
            >
              {draft.queued && !voice.dictating ? "Saving…" : "Save note"}
            </button>
            {!voice.dictating && (
              <>
                <button
                  disabled={!!busy}
                  onClick={() => {
                    setDraft(null);
                    closeNote();
                    setRedo([]);
                  }}
                >
                  Cancel
                </button>
                <button
                  title="Keep draft"
                  aria-label="Keep draft"
                  disabled={!!busy}
                  onClick={() => {
                    const kept = { ...draft, queued: false };
                    if (!backUpDraft(kept)) return;
                    pendingBackup.current = null;
                    setDraft(kept);
                    setParked(true);
                    closeNote();
                  }}
                >
                  <span>Keep draft</span>
                  <span aria-hidden="true">Keep</span>
                </button>
              </>
            )}
          </div>
        )}
        {pass && !voice.busy && (
          <div className="review-footer">
            {pass.notes.some((n) => !n.text.trim()) && (
              <small className="review-muted">
                Describe or remove empty notes to save.
              </small>
            )}
            <button
              className="primary"
              disabled={
                !!busy ||
                pass.revision !== p.revision ||
                pass.notes.some(
                  (n) =>
                    n.time < 0 ||
                    n.time >= duration(p) ||
                    !n.text.trim() ||
                    n.text.length > 10000,
                )
              }
              onClick={() => void savePass(pass)}
            >
              Save {pass.notes.length}{" "}
              {pass.notes.length === 1 ? "note" : "notes"}
            </button>
            <button
              className="review-discard"
              disabled={!!busy}
              onClick={() => {
                setPass(null);
                setError("");
              }}
            >
              Discard pass
            </button>
          </div>
        )}
        {listing && (
          <div className="review-footer">
            {!selection &&
              !stored &&
              !busy &&
              !!p.clips.length &&
              voice.buttons(false)}
            {selection ? (
              <>
                {sameMoment &&
                  approvals.length > 0 &&
                  approvals.length === chosen.length && (
                    <button
                      className="primary"
                      disabled={!!busy}
                      onClick={() => void updateStatus(approvals, "accepted")}
                    >
                      Approve {approvals.length}
                    </button>
                  )}
                {briefs.length > 0 && briefs.length === chosen.length && (
                  <button
                    disabled={!!busy}
                    onClick={() => void prepare(briefs)}
                  >
                    Prepare brief ({briefs.length})
                  </button>
                )}
                {!!chosen.length &&
                  briefs.length !== chosen.length &&
                  (!sameMoment || approvals.length !== chosen.length) && (
                    <button
                      disabled={!!busy}
                      onClick={() => {
                        setSelection(null);
                        const note = chosen[0].note;
                        seek(note.current.time);
                        openNote(note);
                      }}
                    >
                      Review individually
                    </button>
                  )}
                {!!chosen.length && (
                  <button
                    disabled={!!busy}
                    onClick={() => void deleteNotes(chosen.map((r) => r.note))}
                  >
                    Delete {chosen.length}
                  </button>
                )}
                {!chosen.length && (
                  <span className="review-muted">Select notes</span>
                )}
              </>
            ) : (
              <button
                className="primary"
                title={stored ? "Resume draft" : "New feedback on this frame"}
                disabled={!!busy || !p.clips.length}
                onClick={() => {
                  if (!stored) return capture();
                  showViewer();
                  setParked(false);
                }}
              >
                {stored ? "Resume draft" : "＋ Note"}
              </button>
            )}
          </div>
        )}
        {current && !draft && (current.done || !current.worker) && (
          <div className="review-footer">{detailActions(current)}</div>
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
