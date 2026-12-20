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
import { stamp } from "./review-list";

type Session = {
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
    "idle" | "starting" | "recording" | "writing" | "download"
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

  function cancel() {
    const job = active.current;
    if (job) {
      active.current = null;
      job.release();
      void window.nami.call("reviewMicCancel", { id: job.id }).catch(() => {});
      if (job.live && latest.current.enabled) latest.current.pause();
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
    window.addEventListener("pagehide", cancel);
    return () => {
      alive = false;
      window.removeEventListener("pagehide", cancel);
      cancel();
      setSettings(false);
    };
  }, [enabled, projectId]);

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
      await window.nami.call("reviewMic", { id: job.id, projectId });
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
      const recorder = new MediaRecorder(stream, {
        mimeType: "audio/webm;codecs=opus",
        audioBitsPerSecond: 64000,
      });
      const context = new AudioContext();
      job.release = () => {
        close();
        void context.close();
      };
      const analyser = context.createAnalyser();
      analyser.fftSize = 1024;
      context.createMediaStreamSource(stream).connect(analyser);
      const wave = new Uint8Array(analyser.fftSize);
      const chunks: Blob[] = [];
      recorder.ondataavailable = (e) => {
        if (current() && e.data.size) chunks.push(e.data);
      };
      recorder.onerror = () => fail(Error("Microphone stopped unexpectedly."));
      recorder.onstop = async () => {
        if (!current()) return;
        job.release();
        setPhase("writing");
        if (live) latest.current.pause();
        try {
          const audio = new Uint8Array(await new Blob(chunks).arrayBuffer());
          if (!current()) return;
          const words: SpeechWord[] = await window.nami.call("reviewSpeech", {
            id: job.id,
            audio,
            model,
          });
          if (!current()) return;
          if (live)
            options.finish(
              passNotes(words, job.samples, job.pins),
              options.revision,
            );
          else options.dictated(wording(words));
          active.current = null;
          setPhase("idle");
          setPins([]);
        } catch (e) {
          fail(e);
        }
      };
      job.stop = () => {
        if (recorder.state === "recording") recorder.stop();
      };
      const seconds = () => (performance.now() - job.start) / 1000;
      const sample = () =>
        job.samples.push({ seconds: seconds(), time: clock.shown() });
      const paint = live ? clock.onPaint(sample) : () => {};
      const seek = live ? clock.subscribe(sample) : () => {};
      const timer = window.setInterval(() => {
        const elapsed = seconds();
        if (elapsed >= 300) {
          job.stop();
          return;
        }
        setElapsed(Math.floor(elapsed));
        analyser.getByteTimeDomainData(wave);
        if (meter.current)
          meter.current.value = Math.min(1, Math.max(...wave) / 32 - 4);
      }, 100);
      job.release = () => {
        paint();
        seek();
        clearInterval(timer);
        recorder.onstop = null;
        job.stop();
        close();
        void context.close();
        job.release = () => {};
      };
      job.start = performance.now();
      sample();
      recorder.start(1000);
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
        ) : phase === "writing" ? (
          "Transcribing locally…"
        ) : phase === "download" ? (
          "Downloading model…"
        ) : (
          "Starting mic…"
        )}
      </div>
      {recording && active.current?.live && (
        <small>Click the picture to pin a note · {pins.length} pinned</small>
      )}
      {phase !== "download" && (
        <div className="review-row">
          {recording && (
            <button className="primary" onClick={() => active.current?.stop()}>
              Stop
            </button>
          )}
          <button onClick={cancel}>Cancel voice</button>
        </div>
      )}
      {recording && active.current?.live && (
        <>
          <small>Use headphones to keep playback out of the mic.</small>
          {pins
            .slice(-5)
            .reverse()
            .map((pin, i) => (
              <div className="review-pin-row" key={pin.seconds}>
                <span>Pin {pins.length - i}</span>
                <time>{stamp(pin.time)}</time>
              </div>
            ))}
        </>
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
        <button onClick={() => void start(false)} title="Dictate one note">
          Dictate
        </button>
        {!draft && (
          <button
            onClick={() => void start(true)}
            title="Speak and point during playback"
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
          if (job.pins.length >= 100) {
            error("Stop this pass to review your 100 pins.");
            return;
          }
          const rect = e.currentTarget.getBoundingClientRect();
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
            {pins.length}
          </span>
        ))}
      </button>,
      stage,
    );
  return { busy, controls, buttons, pinLayer };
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
  return notes.map((n, i) => {
    const patch = (next: Partial<PassNote>) =>
      change(notes.map((row, j) => (j === i ? { ...row, ...next } : row)));
    return (
      <article key={i} className="review-pass-note">
        <div className="review-row">
          <button onClick={() => seek(n.time)}>
            {stamp(n.time)}
            {n.point ? " · Pin" : ""}
          </button>
          <label className="review-retime">
            <input
              type="number"
              min={0}
              step="any"
              max={max / 1e6}
              aria-label="Note time in seconds"
              value={Math.round(n.time / 1000) / 1000}
              onChange={(e) =>
                patch({ time: Math.round(e.target.valueAsNumber * 1e6) || 0 })
              }
            />{" "}
            s
          </label>
        </div>
        <textarea
          aria-label={"Pass note " + (i + 1)}
          rows={3}
          maxLength={10000}
          value={n.text}
          onChange={(e) => patch({ text: e.target.value })}
        />
        <div className="review-row">
          <button
            disabled={notes.length >= 100 || n.text.trim().length < 2}
            title="Split at the text cursor"
            onClick={(e) => {
              const cursor = e.currentTarget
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
            disabled={notes.length === 1}
            onClick={() => change(notes.filter((_, j) => i !== j))}
          >
            Remove
          </button>
        </div>
      </article>
    );
  });
}
