import { stamp } from "./review-list";
import React, { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { uid } from "../../../packages/project-core/index";
import {
  marksSVG,
  validateMarks,
  type ReviewMark,
  type ReviewPoint,
} from "../../../packages/project-core/review";
import type { PassNote, ReviewPin } from "./review-pass";
import type { PlaybackClock } from "./playback-clock";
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
export function Glyph({ name }: { name: string }) {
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

type Canvas = { width: number; height: number };
export function PassOverlay({
  marks,
  canvas,
}: {
  marks: ReviewMark[];
  canvas: Canvas;
}) {
  return (
    <svg
      className="review-pass-ink"
      aria-hidden="true"
      viewBox={`0 0 ${canvas.width} ${canvas.height}`}
      dangerouslySetInnerHTML={{
        __html: marksSVG(marks, canvas.width, canvas.height),
      }}
    />
  );
}

type LiveAnchor = ReviewPin & { id: string; number: number };
type Gesture = {
  id: number;
  origin: ReviewPoint;
  seconds: number;
  time: number;
  stroke?: ReviewMark;
};
type Input = {
  stage: HTMLElement;
  canvas: Canvas;
  clock: PlaybackClock;
  playing: boolean;
  pause: (time: number) => void;
  resume: () => void;
  error: (message: string) => void;
  job: {
    start: number;
    pins: ReviewPin[];
    totalPins: number;
    stop: () => void;
  };
  cue?: { seconds: number; time: number };
  lastFrame: number;
  update: (note: PassNote) => void;
};

export function LiveDrawing({
  stage,
  canvas,
  clock,
  playing,
  pause,
  resume,
  error,
  job,
  cue,
  lastFrame,
  update,
}: Input) {
  const [tool, setTool] = useState<ReviewMark["tool"]>("pen");
  const [held, setHeld] = useState<LiveAnchor>();
  const [flash, setFlash] = useState<LiveAnchor>();
  const [stroke, setStroke] = useState<ReviewMark>();
  const gesture = useRef<Gesture | null>(null);
  const [history, setHistory] = useState<
    { anchor: LiveAnchor; mark: ReviewMark }[]
  >([]);
  const seconds = () => (performance.now() - job.start) / 1000;
  const ink = (anchor: LiveAnchor) =>
    history.filter((h) => h.anchor === anchor).map((h) => h.mark);
  function closeFrame() {
    if (!held) return;
    held.until = seconds();
    gesture.current = null;
    setStroke(undefined);
    setHeld(undefined);
  }
  useLayoutEffect(() => {
    if (!held) return;
    if (playing || clock.get() !== held.time) {
      closeFrame();
      return;
    }
    return clock.subscribe(() => {
      if (clock.get() !== held.time) closeFrame();
    });
  }, [held, playing, clock]);
  function commit(anchor: LiveAnchor, marks: ReviewMark[]) {
    update({
      id: anchor.id,
      time: anchor.time,
      text: "",
      number: anchor.number,
      marks,
    });
  }
  function undo() {
    const last = history.at(-1);
    if (!last || gesture.current) return;
    // A cancelled tap must not steal the next spoken instruction.
    if (last.anchor.until === undefined)
      job.pins = job.pins.filter((p) => p !== last.anchor);
    commit(last.anchor, ink(last.anchor).slice(0, -1));
    setHistory(history.slice(0, -1));
    setFlash(undefined);
  }
  function play() {
    if (gesture.current) return;
    closeFrame();
    if (playing) pause(clock.shown());
    else resume();
  }
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (
        event.defaultPrevented ||
        event.isComposing ||
        event.altKey ||
        event.shiftKey ||
        (event.target instanceof Element &&
          event.target.closest(
            "input,textarea,select,[contenteditable=true],[role=dialog],.modal",
          ))
      )
        return;
      const modifier = event.metaKey || event.ctrlKey;
      const back = modifier && event.key.toLowerCase() === "z";
      const onVideo =
        event.target instanceof Element &&
        event.target.matches(".review-pin-layer");
      const space =
        !modifier &&
        event.code === "Space" &&
        (onVideo || event.target === document.body);

      if (!back && !space) return;
      event.preventDefault();
      event.stopPropagation();
      if (!event.repeat) {
        if (back) undo();
        else play();
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  });
  function anchor(g: Gesture, draw: boolean): LiveAnchor {
    const pin = {
      id: uid(),
      number: ++job.totalPins,
      seconds: g.seconds,
      time: g.time,
      point: g.origin,
      until: draw ? Infinity : undefined,
    };
    job.pins.push(pin);
    return pin;
  }
  function point(e: React.PointerEvent<HTMLDivElement>) {
    const r = e.currentTarget.getBoundingClientRect();
    const clamp = (v: number) => Math.min(1, Math.max(0, v));
    return {
      x: clamp((e.clientX - r.left) / r.width),
      y: clamp((e.clientY - r.top) / r.height),
    };
  }
  function cancel() {
    gesture.current = null;
    setStroke(undefined);
  }
  const pending = job.pins.findLast((p) => p.until === undefined);
  return (
    <>
      <div className="review-live-actions">
        <button
          onClick={play}
          title={
            playing
              ? "Pause video (Space) · Mic stays on"
              : "Resume video (Space)"
          }
          aria-keyshortcuts="Space"
        >
          <svg
            aria-hidden="true"
            width="12"
            height="12"
            viewBox="0 0 12 12"
            fill="currentColor"
          >
            <path d={playing ? "M2 1h3v10H2zM7 1h3v10H7z" : "M2 1l9 5-9 5z"} />
          </svg>
          {playing ? "Pause" : "Resume"}
        </button>
        <button className="primary" onClick={() => job.stop()}>
          End pass
        </button>
      </div>
      <div
        className="review-live-tools"
        role="group"
        aria-label="Drawing tools"
      >
        {(["pen", "arrow", "rectangle", "highlight"] as const).map((t) => (
          <button
            key={t}
            title={t[0].toUpperCase() + t.slice(1)}
            aria-label={t}
            aria-pressed={tool === t}
            onClick={() => setTool(t)}
          >
            <Glyph name={t} />
          </button>
        ))}
        <button
          aria-label="Undo mark"
          title="Undo last mark (⌘/Ctrl Z)"
          disabled={!history.length}
          onClick={undo}
        >
          <Glyph name="undo" />
        </button>
      </div>
      <div className="review-live-hint" role="status">
        {held
          ? "Keep drawing or speak"
          : pending
            ? "Speak about pin " + pending.number
            : cue
              ? "Voice · " + stamp(cue.time)
              : "Click to pin · Drag to draw"}
      </div>
      {createPortal(
        <div
          className="review-pin-layer"
          data-review-ui="true"
          tabIndex={-1}
          aria-label="Click to pin or drag to draw on the video"
          onPointerDown={(e) => {
            if (e.button !== 0 || !e.isPrimary || gesture.current) return;
            e.preventDefault();
            e.stopPropagation();
            if (!held && job.totalPins >= 100) {
              error("End this pass to review your notes.");
              return;
            }
            e.currentTarget.focus({ preventScroll: true });
            e.currentTarget.setPointerCapture(e.pointerId);
            gesture.current = {
              id: e.pointerId,
              origin: point(e),
              seconds: seconds(),
              time: held?.time ?? Math.min(clock.shown(), lastFrame),
            };
          }}
          onPointerMove={(e) => {
            const g = gesture.current;
            if (!g || g.id !== e.pointerId) return;
            const p = point(e);
            if (!g.stroke) {
              const rect = e.currentTarget.getBoundingClientRect();
              if (
                Math.hypot(
                  (p.x - g.origin.x) * rect.width,
                  (p.y - g.origin.y) * rect.height,
                ) < 4
              )
                return;
              if (!held) {
                pause(g.time);
                setHeld(anchor(g, true));
                setFlash(undefined);
              }
              g.stroke = {
                id: uid(),
                tool,
                points: [g.origin],
                width: tool === "highlight" ? 16 : 4,
                colour: "#ed756b",
              };
            }
            const m = g.stroke;
            if (m.points.length >= 10000) return;
            g.stroke = {
              ...m,
              points:
                tool === "arrow" || tool === "rectangle"
                  ? [g.origin, p]
                  : [...m.points, p],
            };
            setStroke(g.stroke);
          }}
          onPointerUp={(e) => {
            const g = gesture.current;
            if (!g || g.id !== e.pointerId) return;
            cancel();
            const a = held ?? anchor(g, false);
            const mark: ReviewMark = g.stroke ?? {
              id: uid(),
              tool: "pin",
              points: [g.origin],
              width: 4,
              colour: "#ed756b",
            };
            const marks = [...ink(a), mark];
            try {
              validateMarks(marks);
            } catch {
              error("This drawing is full. Resume to start another note.");
              return;
            }
            setHistory([...history, { anchor: a, mark }]);
            commit(a, marks);
            if (!held) setFlash(a);
          }}
          onPointerCancel={cancel}
          onLostPointerCapture={cancel}
        >
          {held && <PassOverlay marks={ink(held)} canvas={canvas} />}
          {stroke && <PassOverlay marks={[stroke]} canvas={canvas} />}
          {flash && (
            <span
              key={flash.id}
              style={{
                left: flash.point.x * 100 + "%",
                top: flash.point.y * 100 + "%",
              }}
            >
              {flash.number}
            </span>
          )}
        </div>,
        stage,
      )}
    </>
  );
}
