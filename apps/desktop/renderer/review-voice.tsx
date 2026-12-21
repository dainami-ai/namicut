import React, { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { uid } from "../../../packages/project-core/index";
import type { PlaybackClock } from "./playback-clock";
import type { LocalModel } from "./transcription-ui";
import {
  passNotes,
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
  pause: () => void;
  dictated: (text: string) => void;
  finish: (notes: PassNote[], revision: number) => void;
  revision: number;
  error: (value: string) => void;
};

export function useReviewVoice(options: Options) {
  const { enabled, projectId, clock, stage, error } = options;
  const [models, setModels] = useState<LocalModel[]>([]);
  const [model, setModel] = useState(
    () => localStorage.getItem("review-model") || "",
  );
  const [settings, setSettings] = useState(false);
  const [phase, setPhase] = useState<
    "idle" | "starting" | "recording" | "writing" | "download" | "failed"
  >("idle");
  const [elapsed, setElapsed] = useState(0);
  const [pins, setPins] = useState<ReviewPin[]>([]);
  const active = useRef<Session | null>(null);
  const meter = useRef<HTMLMeterElement>(null);
  const latest = useRef(options);
  latest.current = options;
  const recording = phase === "recording";
  const busy = phase !== "idle";
  const chosen = models.find((m) => m.id === model);

  function cancel(keepPins = false) {
    const job = active.current;
    if (job) {
      if (keepPins && job.live && job.pins.length)
        latest.current.finish(
          job.pins.map(({ time, point }) => ({ time, point, text: "" })),
          job.revision,
        );
      active.current = null;
      job.release();
      void window.nami.call("reviewMicCancel", { id: job.id }).catch(() => {});
      if (job.live && !job.stopped && latest.current.enabled)
        latest.current.pause();
    }
    setPhase("idle");
    setPins([]);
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
      cancel(true);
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
      const phrases = new ReviewPhrases();
      const queue: Phrase[] = [];
      let processing = false;
      let recognized = false;
      const drain = async () => {
        if (processing || !current()) return;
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
            if (!result.length) continue;
            recognized = true;
            const words = result.map((w) => ({
              ...w,
              start: start + w.start,
              end: start + w.end,
            }));
            if (live) {
              // A pin made in the gap before the next instruction stays pending.
              const through = Math.min(end, words.at(-1)!.end + 0.25);
              const due = job.pins.filter((pin) => pin.seconds <= through);
              job.pins.splice(0, due.length);
              setPins([...job.pins]);
              latest.current.finish(
                passNotes(words, job.samples, due),
                job.revision,
              );
            } else latest.current.dictated(wording(words));
          }
          if (job.stopped) {
            if (!recognized)
              error("No speech heard. Type a note or try again.");
            cancel(true);
          }
        } catch {
          if (!current()) return;
          job.stop();
          setPhase("failed");
          error("Couldn’t transcribe this phrase. Retry or keep your draft.");
        } finally {
          processing = false;
        }
      };
      job.retry = () => {
        error("");
        setPhase("writing");
        void drain();
      };
      const seconds = () => (performance.now() - job.start) / 1000;
      const sample = () =>
        job.samples.push({ seconds: seconds(), time: clock.shown() });
      const paint = live ? clock.onPaint(sample) : () => {};
      const seek = live ? clock.subscribe(sample) : () => {};
      const timer = window.setInterval(() => {
        if (seconds() >= 300) job.stop();
        else setElapsed(Math.floor(seconds()));
      }, 100);
      job.release = () => {
        paint();
        seek();
        clearInterval(timer);
        mic.port.close();
        close();
        void context.close();
        job.release = () => {};
      };
      job.stop = () => {
        if (!current() || job.stopped) return;
        job.stopped = true;
        job.release();
        if (live && latest.current.enabled) latest.current.pause();
        setPhase("writing");
        const tail = phrases.flush();
        if (tail) queue.push(tail);
        void drain();
      };
      stream.getAudioTracks()[0]?.addEventListener("ended", job.stop);
      mic.onprocessorerror = job.stop;
      mic.port.onmessage = ({ data }: MessageEvent<Int16Array>) => {
        if (!current() || job.stopped) return;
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

  const controls = busy ? (
    <div className="review-voice">
      <div className="review-row" role="status">
        {recording ? (
          <>
            <meter ref={meter} min={0} max={1} aria-label="Microphone level" />
            {Math.floor(elapsed / 60)}:{String(elapsed % 60).padStart(2, "0")}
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
      {recording && active.current?.live && (
        <small>
          Click the picture to pin a note · {active.current.totalPins} pinned
        </small>
      )}
      {phase !== "download" && (
        <div className="review-row">
          {recording && (
            <button className="primary" onClick={() => active.current?.stop()}>
              Stop
            </button>
          )}
          {phase === "failed" ? (
            <>
              <button onClick={() => active.current?.retry()}>Retry</button>
              <button
                onClick={() => {
                  error("");
                  cancel(true);
                }}
              >
                Keep draft
              </button>
            </>
          ) : (
            <button onClick={() => cancel()}>Cancel voice</button>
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
            title="Click the video to pin a note while speaking during playback"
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
  const pinLayer =
    recording &&
    active.current?.live &&
    stage &&
    createPortal(
      <button
        data-review-ui="true"
        className="review-pin-layer"
        aria-label="Pin feedback on the video"
        onPointerDown={(e) => {
          const job = active.current;
          if (!job || e.button !== 0) return;
          e.preventDefault();
          e.stopPropagation();
          if (job.totalPins >= 100) {
            error("Stop this pass to review your 100 pins.");
            return;
          }
          const rect = e.currentTarget.getBoundingClientRect();
          job.totalPins++;
          job.pins.push({
            seconds: (performance.now() - job.start) / 1000,
            time: clock.shown(),
            point: {
              x: (e.clientX - rect.left) / rect.width,
              y: (e.clientY - rect.top) / rect.height,
            },
          });
          setPins([...job.pins]);
        }}
      >
        {pins.slice(-1).map((pin) => (
          <span
            key={pin.seconds}
            style={{
              left: pin.point.x * 100 + "%",
              top: pin.point.y * 100 + "%",
            }}
          >
            {active.current?.totalPins}
          </span>
        ))}
      </button>,
      stage,
    );
  return {
    busy,
    controls,
    buttons,
    pinLayer,
    pins,
    revision: active.current?.revision,
  };
}

export function PassEditor({
  notes,
  change,
  seek,
  max,
}: {
  notes: PassNote[];
  change: (notes: PassNote[]) => void;
  seek: (time: number) => void;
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
    const patch = (next: Partial<PassNote>) =>
      change(notes.map((row, j) => (j === i ? { ...row, ...next } : row)));
    return (
      <article key={i} className="review-pass-note">
        <div className="review-row">
          {retime !== i ? (
            <>
              <button
                className="review-time"
                title="Go to frame"
                onClick={() => seek(n.time)}
              >
                {stamp(n.time)}
                {n.point && <span>Pinned</span>}
              </button>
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
                    if (e.target.validity.valid && e.target.value !== "")
                      patch({ time: Math.round(e.target.valueAsNumber * 1e6) });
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
          rows={4}
          placeholder="Describe the change…"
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
              disabled={notes.length >= 100 || n.text.trim().length < 2}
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
                title="Merge with previous note at its time"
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
