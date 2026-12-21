import React, { useEffect, useRef, useState } from "react";
import { LiveDrawing } from "./review-live";
import { uid } from "../../../packages/project-core/index";
import type { PlaybackClock } from "./playback-clock";
import type { LocalModel } from "./transcription-ui";
import {
  liveTranscript,
  retimePassNote,
  wording,
  type ClockSample,
  type PassNote,
  type ReviewPin,
  type SpeechWord,
} from "./review-pass";
import { Menu } from "./materials-grid";
import { stamp } from "./review-list";
import { ReviewPhrases, type Phrase } from "./review-phrases";

type Session = {
  retry: () => void;
  totalPins: number;
  revision: number;
  stopped: boolean;
  id: string;
  live: boolean;
  start: number;
  pins: ReviewPin[];
  samples: ClockSample[];
  release: () => void;
  stop: () => void;
};
type Options = {
  enabled: boolean;
  projectId: string;
  clock: PlaybackClock;
  stage: HTMLElement | null;
  begin: (live: boolean) => void;
  pause: (time?: number) => void;
  resume: () => void;
  canvas: { width: number; height: number };
  playing: boolean;
  lastFrame: number;
  cancelSave: () => void;
  dictated: (text: string) => void;
  finish: (notes: PassNote[], revision: number) => void;
  revision: number;
  error: (value: string) => void;
};

export function useReviewVoice(options: Options) {
  const { enabled, projectId, clock, stage, error, lastFrame } = options;
  const [models, setModels] = useState<LocalModel[]>([]);
  const [model, setModel] = useState(
    () => localStorage.getItem("review-model") || "",
  );
  const [settings, setSettings] = useState(false);
  const [phase, setPhase] = useState<
    "idle" | "starting" | "recording" | "writing" | "download" | "failed"
  >("idle");
  const [cue, setCue] = useState<ClockSample>();
  const [elapsed, setElapsed] = useState(0);

  const active = useRef<Session | null>(null);
  const meter = useRef<HTMLMeterElement>(null);
  const latest = useRef(options);
  latest.current = options;
  const recording = phase === "recording";
  const busy = phase !== "idle";
  const chosen = models.find((m) => m.id === model);

  function cancel(completed = false) {
    const job = active.current;
    if (job) {
      if (!job.live && !completed) latest.current.cancelSave();
      active.current = null;
      job.release();
      void window.nami.call("reviewMicCancel", { id: job.id }).catch(() => {});
      if (job.live && !job.stopped && latest.current.enabled)
        latest.current.pause();
    }
    setCue(undefined);
    setPhase("idle");
  }
  useEffect(() => {
    if (!enabled) return;
    let alive = true;
    void window.nami
      .call("models")
      .then(({ models }: { models: LocalModel[] }) => {
        if (!alive) return;
        setModels(models);
        const available = [
          "base.en",
          "base",
          "small.en",
          "small",
          "tiny.en",
          "large-v3-turbo-q5_0",
        ].find((id) => models.some((m) => m.ready && m.id === id));
        setModel((id) =>
          models.some((m) => m.id === id) ? id : available || "base.en",
        );
      })
      .catch(() => {});

    return () => {
      alive = false;
      setSettings(false);
    };
  }, [enabled, projectId]);

  useEffect(() => {
    const leave = () => cancel();
    window.addEventListener("pagehide", leave);
    return () => {
      window.removeEventListener("pagehide", leave);
      leave();
    };
  }, [projectId]);
  useEffect(() => {
    if (enabled || !active.current) return;
    if (phase === "starting") cancel();
    else if (phase === "recording") active.current.stop();
  }, [enabled, phase]);

  async function start(live: boolean) {
    if (busy || active.current) return;
    error("");
    if (!chosen?.ready) {
      setSettings(true);
      return;
    }
    const job: Session = {
      id: uid(),
      live,
      revision: options.revision,
      retry() {},
      stopped: false,
      totalPins: 0,
      start: 0,
      pins: [],
      samples: [],
      release() {},
      stop() {},
    };
    active.current = job;
    const current = () => active.current === job;
    setSettings(false);
    setElapsed(0);
    setPhase("starting");
    const fail = (e: unknown) => {
      if (!current()) return;
      cancel();
      error(
        e instanceof DOMException
          ? "Microphone unavailable. Check microphone access or type your note."
          : String(e).split("Error: ").at(-1) ||
              "Voice unavailable. Type your note instead.",
      );
    };
    try {
      if (!live) options.begin(false);
      await window.nami.call("reviewMic", { id: job.id, projectId, model });
      if (!current()) return;
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true },
        video: false,
      });
      const close = () => stream.getTracks().forEach((t) => t.stop());
      if (!current()) {
        close();
        return;
      }
      job.release = close;
      const context = new AudioContext({ sampleRate: 16000 });
      job.release = () => {
        close();
        void context.close();
      };
      await context.audioWorklet.addModule("review-mic.js");
      if (!current()) return;
      await context.resume();
      if (!current()) return;
      const mic = new AudioWorkletNode(context, "review-mic", {
        channelCount: 1,
        channelCountMode: "explicit",
        numberOfOutputs: 0,
      });
      const phrases = new ReviewPhrases(
        live
          ? (seconds) => {
              const frame =
                job.samples.findLast((s) => s.seconds <= seconds) ??
                job.samples[0];
              setCue({ seconds, time: frame.time });
            }
          : undefined,
      );
      const queue: Phrase[] = [];
      let failed = false;
      let processing = false;
      let recognized = false;
      let interrupted = false;
      const drain = async () => {
        if (processing || failed || !current()) return;
        processing = true;
        try {
          while (queue.length) {
            const { audio, start, end } = queue[0];
            const result: SpeechWord[] = await window.nami.call(
              "reviewSpeech",
              { id: job.id, audio },
            );
            if (!current()) return;
            queue.shift();
            // A newer phrase can already be on the mic while this one finishes.
            if (live)
              setCue((current) =>
                current && current.seconds < end ? undefined : current,
              );
            if (!result.length) continue;
            recognized = true;
            const words = result.map((w) => ({
              ...w,
              start: start + w.start,
              end: start + w.end,
            }));
            if (live) {
              const { notes, pending } = liveTranscript(
                words,
                job.samples,
                job.pins,
                end,
              );
              job.pins = pending;
              if (notes.length) latest.current.finish(notes, job.revision);
            } else latest.current.dictated(wording(words));
          }
          if (job.stopped) {
            if (interrupted)
              error("Recording interrupted. The transcript may be incomplete. Check it before saving.");
            else if (!recognized && (!live || !job.totalPins))
              error("No speech heard. Type a note or try again.");
            cancel(recognized && !interrupted);
          }
        } catch {
          if (!current()) return;
          failed = true;
          job.stop();
          setPhase("failed");
          error("Couldn’t transcribe this phrase. Retry or keep your draft.");
        } finally {
          processing = false;
        }
      };
      job.retry = () => {
        failed = false;
        error("");
        setPhase("writing");
        void drain();
      };
      const seconds = () => (performance.now() - job.start) / 1000;
      const sample = () =>
        job.samples.push({
          seconds: seconds(),
          time: Math.min(clock.shown(), lastFrame),
        });
      const paint = live ? clock.onPaint(sample) : () => {};
      const seek = live ? clock.subscribe(sample) : () => {};
      const timer = window.setInterval(() => {
        if (seconds() >= 300) job.stop();
        else setElapsed(Math.floor(seconds()));
      }, 100);
      let stopping = false;
      let flushTimeout: number | undefined;
      job.release = () => {
        window.clearTimeout(flushTimeout);
        paint();
        seek();
        clearInterval(timer);
        mic.port.close();
        close();
        void context.close();
        job.release = () => {};
      };
      const beginStop = () => {
        stopping = true;
        if (live && latest.current.enabled) latest.current.pause();
        setPhase("writing");
      };
      const finishStop = () => {
        if (!current() || job.stopped) return;
        if (!stopping) beginStop(); // The audio thread reached its own limit.
        job.stopped = true;
        job.release();
        const tail = phrases.flush();
        if (tail) queue.push(tail);
        void drain();
      };
      const interrupt = () => {
        if (!current() || job.stopped) return;
        interrupted = true;
        finishStop();
      };
      job.stop = () => {
        if (!current() || job.stopped || stopping) return;
        beginStop();
        // A failed or suspended worklet may never acknowledge the flush.
        flushTimeout = window.setTimeout(interrupt, 500);
        try {
          mic.port.postMessage("flush");
        } catch {
          interrupt();
        }
      };
      stream.getAudioTracks()[0]?.addEventListener("ended", () => {
        interrupted = true;
        job.stop();
      });
      mic.onprocessorerror = interrupt;
      mic.port.onmessage = ({ data }: MessageEvent<Int16Array | null>) => {
        if (!current() || job.stopped) return;
        if (data === null) return finishStop();
        if (meter.current)
          meter.current.value = Math.min(1, Math.max(...data) / 8192);
        const phrase = phrases.push(data);
        if (phrase) {
          queue.push(phrase);
          void drain();
        }
      };
      job.start = performance.now();
      sample();
      context.createMediaStreamSource(stream).connect(mic);
      setPhase("recording");
      if (live) latest.current.begin(true);
    } catch (e) {
      fail(e);
    }
  }

  const live = !!active.current?.live;
  const controls = busy ? (
    <div className="review-voice" data-live={(recording && live) || undefined}>
      <div className="review-row" role="status">
        {recording ? (
          <>
            {live && <span className="review-live-status">Mic on</span>}
            <meter ref={meter} min={0} max={1} aria-label="Microphone level" />
            <span
              className="review-elapsed"
              title="Recording time · 5 minute limit"
            >
              {Math.floor(elapsed / 60)}:{String(elapsed % 60).padStart(2, "0")}
            </span>
          </>
        ) : phase === "failed" ? (
          "Voice paused"
        ) : phase === "writing" ? (
          "Transcribing locally…"
        ) : phase === "download" ? (
          "Downloading model…"
        ) : (
          "Starting mic…"
        )}
      </div>
      {recording && active.current?.live && stage && (
        <LiveDrawing
          stage={stage}
          job={active.current}
          cue={cue}
          lastFrame={lastFrame}
          clock={clock}
          playing={options.playing}
          pause={options.pause}
          resume={options.resume}
          canvas={options.canvas}
          error={error}
          update={(note) => {
            const job = active.current;
            if (job) latest.current.finish([note], job.revision);
          }}
        />
      )}
      {recording && elapsed >= 270 && (
        <small>Recording stops in {300 - elapsed}s</small>
      )}
      {phase !== "download" && !(recording && live && stage) && (
        <div className="review-row">
          {recording && (
            <button
              className={live ? "primary" : undefined}
              onClick={() => active.current?.stop()}
            >
              Stop
            </button>
          )}
          {phase === "failed" ? (
            <>
              <button onClick={() => active.current?.retry()}>Retry</button>
              <button
                onClick={() => {
                  error("");
                  cancel();
                }}
              >
                Keep draft
              </button>
            </>
          ) : (
            (!live || phase === "starting") && (
              <button onClick={() => cancel()}>Cancel voice</button>
            )
          )}
        </div>
      )}
    </div>
  ) : null;
  const buttons = (draft: boolean) =>
    settings ? (
      <div className="review-voice">
        <label>
          Local speech model
          <select
            aria-label="Local speech model"
            value={model}
            onChange={(e) => {
              setModel(e.target.value);
              localStorage.setItem("review-model", e.target.value);
            }}
          >
            {models.map((m) => (
              <option key={m.id} value={m.id}>
                {m.name} · {m.ready ? "Installed" : m.mb + " MB"}
              </option>
            ))}
          </select>
        </label>
        <small>
          {model.endsWith(".en") ? "English only" : "Multilingual"} · Audio
          stays on this device.
        </small>
        <div className="review-row">
          {!chosen?.ready && chosen && (
            <button
              onClick={async () => {
                setPhase("download");
                try {
                  const result = await window.nami.call("modelDownload", {
                    id: model,
                  });
                  setModels(result.models);
                } catch (e) {
                  error(String(e));
                } finally {
                  setPhase("idle");
                }
              }}
            >
              Download {chosen.mb} MB
            </button>
          )}
          <button onClick={() => setSettings(false)}>Done</button>
        </div>
      </div>
    ) : (
      <div className="review-voice-actions">
        <button
          className="review-mic"
          aria-label="Dictate"
          title={
            draft
              ? "Dictate into this note"
              : "Pause and dictate a note. Use Pin or Pen on the frame."
          }
          onClick={() => void start(false)}
        >
          <svg
            aria-hidden="true"
            width="17"
            height="17"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.8"
            strokeLinecap="round"
          >
            <rect x="9" y="2" width="6" height="13" rx="3" />
            <path d="M5 11a7 7 0 0 0 14 0M12 18v4M9 22h6" />
          </svg>
        </button>
        {!draft && (
          <button
            onClick={() => void start(true)}
            title="Speak while watching. Click to pin or drag to pause and draw."
          >
            Live pass
          </button>
        )}
        <button
          aria-label="Speech settings"
          title={chosen?.name || "Speech settings"}
          onClick={() => setSettings(true)}
        >
          •••
        </button>
      </div>
    );
  return {
    busy,
    controls,
    buttons,
    live,
    hearing: recording && !!cue,
    dictating: recording && !live,
    stopDictation: () => {
      if (recording && !live) active.current?.stop();
    },
  };
}

export function PassEditor({
  notes,
  live,
  change,
  seek,
  max,
}: {
  notes: PassNote[];
  live: boolean;
  change: (notes: PassNote[]) => void;
  seek: (index: number, time?: number) => void;
  max: number;
}) {
  const [retime, setRetime] = useState<number | null>(null);
  const [menu, setMenu] = useState<{
    index: number;
    anchor: HTMLButtonElement;
  } | null>(null);
  useEffect(() => {
    if (!menu) return;
    const body = menu.anchor.closest(".review-body");
    const close = () => setMenu(null);
    body?.addEventListener("scroll", close);
    return () => body?.removeEventListener("scroll", close);
  }, [menu]);
  return notes.map((n, i) => {
    const caption = (
      <>
        {stamp(n.time)}
        <span>
          {n.marks?.length
            ? (n.marks.some((m) => m.tool !== "pin") ? "Drawing " : "Pin ") +
              n.number
            : n.point
              ? "Pinned"
              : "Voice"}
        </span>
      </>
    );
    const patch = (next: Partial<PassNote>) =>
      change(notes.map((row, j) => (j === i ? { ...row, ...next } : row)));
    return (
      <article
        key={n.id ?? i}
        className="review-pass-note"
        data-live={live || undefined}
      >
        <div className="review-row">
          {retime !== i ? (
            <>
              {live ? (
                <div className="review-live-time">{caption}</div>
              ) : (
                <button
                  className="review-time"
                  title="Go to frame"
                  onClick={() => seek(i)}
                >
                  {caption}
                </button>
              )}
              {!live && (
                <button
                  className="review-options"
                  aria-label={"Note " + (i + 1) + " options"}
                  aria-haspopup="menu"
                  aria-expanded={menu?.index === i}
                  onClick={(e) => {
                    setRetime(null);
                    setMenu(
                      menu?.index === i
                        ? null
                        : { index: i, anchor: e.currentTarget },
                    );
                  }}
                >
                  ⋯
                </button>
              )}
            </>
          ) : (
            <>
              <label className="review-retime">
                <input
                  type="number"
                  min={0}
                  step="any"
                  max={max / 1e6}
                  aria-label="Note time in seconds"
                  autoFocus
                  defaultValue={n.time / 1e6}
                  onChange={(e) => {
                    if (!e.target.validity.valid || e.target.value === "")
                      return;
                    const time = Math.round(e.target.valueAsNumber * 1e6);
                    const next = retimePassNote(notes, i, time, max);
                    if (next) {
                      change(next);
                      seek(i, time);
                    }
                  }}
                  onBlur={(e) => {
                    e.currentTarget.value = String(n.time / 1e6);
                  }}
                />{" "}
                s
              </label>
              <button onClick={() => setRetime(null)}>Done</button>
            </>
          )}
        </div>
        <textarea
          aria-label={"Pass note " + (i + 1)}
          rows={live ? 1 : 4}
          placeholder={live ? "Speak or type here…" : "Describe the change…"}
          maxLength={10000}
          value={n.text}
          onChange={(e) => patch({ text: e.target.value })}
        />
        {menu?.index === i && (
          <Menu anchor={menu.anchor} onClose={() => setMenu(null)}>
            <button autoFocus role="menuitem" onClick={() => setRetime(i)}>
              Retime
            </button>
            <button
              role="menuitem"
              disabled={n.text.trim().length < 2}
              title="Split at the text cursor"
              onClick={() => {
                const cursor = menu.anchor
                  .closest("article")!
                  .querySelector("textarea")!.selectionStart;
                const target =
                  cursor && cursor < n.text.length
                    ? cursor
                    : Math.floor(n.text.length / 2);
                const spaces = [...n.text.matchAll(/\s+/g)]
                  .map((m) => m.index!)
                  .filter((i) => i > 0 && i < n.text.trimEnd().length);
                const at =
                  spaces.sort(
                    (a, b) => Math.abs(a - target) - Math.abs(b - target),
                  )[0] ?? target;
                change([
                  ...notes.slice(0, i),
                  { ...n, text: n.text.slice(0, at).trim() },
                  { time: n.time, text: n.text.slice(at).trim() },
                  ...notes.slice(i + 1),
                ]);
              }}
            >
              Split
            </button>
            {i > 0 && (
              <button
                role="menuitem"
                title="Merge text into the previous note"
                disabled={!!n.marks?.length || !!n.point}
                onClick={() =>
                  change([
                    ...notes.slice(0, i - 1),
                    { ...notes[i - 1], text: notes[i - 1].text + " " + n.text },
                    ...notes.slice(i + 1),
                  ])
                }
              >
                Merge up
              </button>
            )}
            <button
              role="menuitem"
              disabled={notes.length === 1}
              title={
                notes.length === 1
                  ? "Use Discard pass for the last note"
                  : undefined
              }
              onClick={() => change(notes.filter((_, j) => i !== j))}
            >
              Remove
            </button>
          </Menu>
        )}
      </article>
    );
  });
}
