import { useDialogFocus } from "./dialog-focus";
import React, { useEffect, useState, useRef } from "react";
import type { Project } from "../../../packages/project-core/index";
import { uid } from "../../../packages/project-core/index";
import {
  captureDimensions,
  CAPTURE_FRAME_RATES,
  type CaptureSelection,
} from "../../../packages/project-core/capture-selection";
import { Scenes } from "./scenes-ui";
import "./recording-studio.css";
type Props = {
  open: boolean;
  continueEditing: () => void;
  project: Project;
  directory: string;
  busy: boolean;
  countdown: number;
  capturing: boolean;
  sceneId: string;
  onScene: (id: string) => void;
  close: () => void;
  send: (method: string, args?: any) => Promise<any>;
  edit: (command: any) => Promise<any>;
  start: (config: any) => void;
};
export function RecordingStudio({
  open,
  continueEditing,
  project,
  directory,
  busy,
  countdown,
  capturing,
  sceneId,
  onScene,
  close,
  send,
  edit,
  start,
}: Props) {
  const dialog = useRef<HTMLElement>(null);
  useDialogFocus(dialog, open);
  const [sources, setSources] = useState<any>(null),
    [failure, setFailure] = useState(""),
    [selection, setSelection] = useState<CaptureSelection | null>(null),
    [picking, setPicking] = useState(false),
    [epoch, setEpoch] = useState(0);
  const [cameraId, setCamera] = useState(""),
    [mirror, setMirror] = useState(() => {
      try {
        return localStorage.getItem("nami.recording.cameraMirrored") === "true";
      } catch {
        return false;
      }
    }),
    [fps, setFps] = useState(30),
    [microphone, setMic] = useState(false),
    [microphoneId, setMicId] = useState(""),
    [systemAudio, setSystem] = useState(false),
    [appPid, setAppPid] = useState("");
  const screenImage = useRef<HTMLImageElement>(null);
  const cameraImage = useRef<HTMLImageElement>(null);
  const [screen, setScreen] = useState(false),
    [camera, setCameraFrame] = useState(false),
    [micLevel, setMicLevel] = useState(0),
    [systemLevel, setSystemLevel] = useState(0),
    [ready, setReady] = useState(false),
    [previewError, setPreviewError] = useState("");
  async function refresh() {
    setFailure("");
    try {
      const v = await window.nami.call("sources");
      if (v.event === "error") throw new Error(v.message);
      setSources(v);
    } catch (e) {
      setFailure(String(e));
    }
  }
  useEffect(() => {
    if (open) void refresh();
  }, [open]);
  const source =
    selection &&
    (selection.kind === "display" ? sources?.displays : sources?.windows)?.find(
      (s: any) => s.id === selection.sourceId,
    );
  const dimensions = captureDimensions(source, selection?.region);
  const config = selection
    ? {
        ...selection,
        fps,
        cameraId,
        cameraMirrored: mirror,
        microphone,
        microphoneId,
        systemAudio,
        systemAudioAppPid: appPid ? Number(appPid) : undefined,
      }
    : null;
  // Preview cadence is independent of the requested recording FPS.
  const previewConfig = config && { ...config, fps: 30 };
  const configKey = JSON.stringify(previewConfig);
  useEffect(() => {
    setReady(false);
    setScreen(false);
    setCameraFrame(false);
    for (const image of [screenImage.current, cameraImage.current])
      image?.removeAttribute("src");
    setPreviewError("");
    setMicLevel(0);
    setSystemLevel(0);
    if (!open || !config || picking || countdown || capturing) return;
    const sessionId = uid();
    const openedAt = Date.now();
    let alive = true,
      first = false,
      cameraFirst = !cameraId,
      initialized = false,
      failed = false,
      last = Date.now();
    const draws = new Set<number>();
    const checkReady = () => setReady(!failed && first && cameraFirst && initialized);
    const unsubscribe = window.nami.subscribe((e) => {
      if (!alive || e.type !== "preview" || e.sessionId !== sessionId) return;
      if (e.event === "frame" && !failed) {
        const image =
          e.channel === "screen" ? screenImage.current : cameraImage.current;
        const acknowledge = () => {
          if (alive)
            void window.nami
              .call("previewAck", {
                sessionId,
                channel: e.channel,
                sequence: e.sequence,
              })
              .catch(() => {});
        };
        if (!image) {
          acknowledge();
          return;
        }
        // One frame per channel is in flight. Decode into the existing image;
        // avoid re-rendering all controls for every video frame.
        image.onload = () => {
          if (!alive || failed) return;
          const draw = requestAnimationFrame(() => {
            draws.delete(draw);
            if (!alive || failed) return;
            if (e.channel === "screen") {
              first = true;
              last = Date.now();
              setScreen(true);
            } else {
              cameraFirst = true;
              setCameraFrame(true);
            }
            setPreviewError("");
            checkReady();
            acknowledge();
          });
          draws.add(draw);
        };
        image.onerror = () => {
          if (!alive) return;
          setPreviewError(
            "Could not display the live preview. Retry to reconnect.",
          );
          setReady(false);
          acknowledge();
        };
        image.src = e.image;
      } else if (e.event === "preview-ready") {
        initialized = true;
        checkReady();
      } else if (e.event === "level") {
        if (e.channel === "system") setSystemLevel(e.level);
        else setMicLevel(e.level);
      } else if (e.event === "error") {
        failed = true;
        setPreviewError(
          String(e.message).includes("declined TCC")
            ? "macOS denied capture access. Allow screen and system audio recording for this app, then retry."
            : e.message,
        );
        setReady(false);
      }
    });
    const timeout = window.setInterval(() => {
      if (failed) return;
      if (!first && Date.now() - last > 5000) {
        setPreviewError(
          "Preview has not delivered a frame. Check recording permission, then retry or select another source.",
        );
        setReady(false);
      } else if (first && Date.now() - last > 10000) {
        setPreviewError(
          "No recent screen frames. Check that this source is still available.",
        );
        setReady(false);
      } else if (first && !cameraFirst && Date.now() - openedAt > 5000)
        setPreviewError(
          "The camera is not ready. Choose another camera or turn it off.",
        );
    }, 1000);
    void window.nami
      .call("preview", { ...previewConfig, sessionId })
      .catch((e) => {
        if (alive) {
          failed = true;
          setPreviewError(String(e));
          setReady(false);
        }
      });
    return () => {
      alive = false;
      unsubscribe();
      clearInterval(timeout);
      draws.forEach(cancelAnimationFrame);
      for (const image of [screenImage.current, cameraImage.current]) {
        if (image) {
          image.onload = null;
          image.onerror = null;
        }
      }
      void window.nami.call("previewStop", { sessionId });
    };
  }, [configKey, open, picking, countdown, capturing, epoch]);
  async function choose(mode: string) {
    setPicking(true);
    setReady(false);
    setFailure("");
    try {
      const result = await window.nami.call("pickDesktop", { mode });
      const fresh = await window.nami.call("sources");
      if (fresh.event === "error") throw new Error(fresh.message);
      setSources(fresh);
      if (result) setSelection(result);
    } catch (e) {
      setFailure(String(e));
    } finally {
      setPicking(false);
      setEpoch((v) => v + 1);
    }
  }
  const mode = selection?.region ? "area" : selection?.kind;
  const locked = !!countdown || capturing || busy;
  const scene = project.scenes?.find((s) => s.id === sceneId);
  if (!open) return null;
  return (
    <div className="modal-backdrop studio-backdrop">
      <section
        className="recording-studio"
        ref={dialog}
        role="dialog"
        aria-modal="true"
        aria-label="Recording studio"
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === "Escape" && !locked && !picking) close();
        }}
      >
        <header className="studio-header">
          <div className="studio-title">
            <h1>Recording Studio</h1>
            <span title={project.name}>{project.name}</span>
          </div>
          <div className="studio-header-actions">
            <button disabled={locked || picking} onClick={continueEditing}>
              Continue to editing <span aria-hidden="true">→</span>
            </button>
            <button
              className="studio-close"
              aria-label="Close recording studio"
              title="Close"
              disabled={locked || picking}
              onClick={close}
            >
              <svg
                width="18"
                height="18"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.7"
                aria-hidden="true"
              >
                <path d="m6 6 12 12M18 6 6 18" />
              </svg>
            </button>
          </div>
        </header>
        <div className="studio-scenes">
          <Scenes
            project={project}
            selected={sceneId}
            onSelect={onScene}
            onRecord={() => {}}
            edit={edit}
            busy={locked}
            captureSetup
          />
        </div>
        <div className="studio-body">
          <section className="studio-source">
            <div className="studio-panel-heading">
              <h2>Screen</h2>
              <label className="studio-fps">
                Frame rate
                <select
                  aria-label="Screen recording frame rate"
                  value={fps}
                  disabled={locked || picking}
                  onChange={(e) => setFps(Number(e.target.value))}
                >
                  {CAPTURE_FRAME_RATES.map((rate) => (
                    <option key={rate} value={rate}>
                      {rate} FPS
                    </option>
                  ))}
                </select>
              </label>
            </div>
            <div className="studio-source-toolbar">
              <div className="studio-segments">
                {["display", "window", "area"].map((m) => (
                  <button
                    key={m}
                    disabled={locked || picking}
                    className={mode === m ? "active" : ""}
                    onClick={() => void choose(m)}
                  >
                    {m === "display"
                      ? "▣ Display"
                      : m === "window"
                        ? "▤ Window"
                        : "⌗ Area"}
                  </button>
                ))}
              </div>
              <button
                disabled={!selection || locked || picking}
                onClick={() => void choose(mode || "display")}
              >
                {selection?.region ? "Adjust area" : "Change selection"}
              </button>
            </div>
            <div className="studio-preview">
              <img
                ref={screenImage}
                hidden={!screen}
                alt="Selected recording source live preview"
              />
              {!screen && (
                <div className="studio-preview-empty">
                  <span className="studio-preview-symbol">▣</span>
                  <h2>
                    {picking
                      ? "Choose what to record"
                      : selection
                        ? "Opening source preview…"
                        : "What would you like to record?"}
                  </h2>
                  <p>
                    {selection
                      ? "Your selected source will appear here."
                      : "Choose a display, window or area above."}
                  </p>
                </div>
              )}
              {screen && (
                <span className="studio-live-badge">
                  {ready ? "● Live preview" : "Preparing devices"}
                </span>
              )}
            </div>
            <div className="studio-source-meta">
              <span>{source?.name || "No source selected"}</span>
              <span>
                {selection
                  ? `${dimensions.width} × ${dimensions.height} px${selection.region ? " · selected area" : ""}`
                  : "Capture size is independent of your editing canvas"}
              </span>
            </div>
            <details className="studio-source-list">
              <summary>Choose a source from a list</summary>
              <div>
                {[
                  ...(sources?.displays || []).map((s: any) => ({
                    ...s,
                    kind: "display",
                  })),
                  ...(sources?.windows || []).map((s: any) => ({
                    ...s,
                    kind: "window",
                  })),
                ].map((s: any) => (
                  <button
                    key={`${s.kind}-${s.id}`}
                    disabled={locked}
                    onClick={() => {
                      setSelection({ kind: s.kind, sourceId: s.id });
                      setEpoch((v) => v + 1);
                    }}
                  >
                    {s.name}
                  </button>
                ))}
              </div>
            </details>
          </section>
          <section className="studio-source studio-camera-panel">
            <div className="studio-panel-heading">
              <h2>Camera</h2>
              <label className="studio-toggle">
                <input
                  type="checkbox"
                  disabled={locked || !cameraId}
                  checked={mirror}
                  onChange={(e) => {
                    const mirrored = e.target.checked;
                    setMirror(mirrored);
                    try {
                      localStorage.setItem(
                        "nami.recording.cameraMirrored",
                        String(mirrored),
                      );
                    } catch {
                      /* The current session still uses the chosen value. */
                    }
                  }}
                />
                Mirror
              </label>
            </div>
            <label className="studio-field">
              <select
                aria-label="Camera device"
                disabled={locked}
                value={cameraId}
                onChange={(e) => setCamera(e.target.value)}
              >
                <option value="">Camera off</option>
                {sources?.cameras?.map((s: any) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            </label>
            <div className="studio-preview studio-camera">
              <img
                ref={cameraImage}
                hidden={!camera}
                alt="Camera live preview"
              />
              {!camera && (
                <div className="studio-preview-empty">
                  <svg
                    width="40"
                    height="40"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.2"
                    aria-hidden="true"
                  >
                    <rect x="3" y="5" width="13" height="14" rx="3" />
                    <path d="m16 9 5-3v12l-5-3" />
                  </svg>
                  <h2>{cameraId ? "Opening camera…" : "Camera off"}</h2>
                  <p>
                    {cameraId
                      ? selection
                        ? "Your camera will appear here."
                        : "Choose a screen source to preview."
                      : "Choose a camera above to include yourself."}
                  </p>
                </div>
              )}
              {camera && (
                <span className="studio-live-badge">● Live preview</span>
              )}
            </div>
            <div className="studio-source-meta">
              <span>
                {sources?.cameras?.find((s: any) => s.id === cameraId)?.name ||
                  "No camera selected"}
              </span>
              <span>{cameraId ? "Separate camera track" : "Optional"}</span>
            </div>
          </section>
          {(previewError || failure) && (
            <div role="alert" className="studio-error">
              <span>{previewError || failure}</span>
              <button
                onClick={() => {
                  setEpoch((v) => v + 1);
                  void refresh();
                }}
              >
                Retry
              </button>
            </div>
          )}
          <div className="studio-audio">
            <div className="studio-device-group studio-system-audio">
              <label className="studio-toggle">
                <input
                  type="checkbox"
                  disabled={locked}
                  checked={systemAudio}
                  onChange={(e) => setSystem(e.target.checked)}
                />
                <strong>System audio</strong>
              </label>
              {systemAudio && (
                <>
                  <select
                    aria-label="System audio source"
                    disabled={locked}
                    value={appPid}
                    onChange={(e) => setAppPid(e.target.value)}
                  >
                    <option value="">All applications</option>
                    {sources?.applications?.map((s: any) => (
                      <option key={s.pid} value={s.pid}>
                        {s.name}
                      </option>
                    ))}
                  </select>
                  <meter
                    aria-label="System audio input level"
                    min="0"
                    max="1"
                    value={systemLevel}
                  />
                  <small>
                    {systemLevel > 0.001 ? "Receiving audio" : "Silent"}
                  </small>
                </>
              )}
            </div>
            <div className="studio-device-group studio-microphone">
              <label className="studio-toggle">
                <input
                  type="checkbox"
                  disabled={locked}
                  checked={microphone}
                  onChange={(e) => setMic(e.target.checked)}
                />
                <strong>Microphone</strong>
              </label>
              {microphone && (
                <>
                  <select
                    aria-label="Microphone device"
                    disabled={locked}
                    value={microphoneId}
                    onChange={(e) => setMicId(e.target.value)}
                  >
                    <option value="">System default</option>
                    {sources?.microphones?.map((s: any) => (
                      <option key={s.id} value={s.id}>
                        {s.name}
                      </option>
                    ))}
                  </select>
                  <meter
                    aria-label="Microphone input level"
                    min="0"
                    max="1"
                    value={micLevel}
                  />
                  <small>
                    {micLevel > 0.001 ? "Receiving audio" : "No input detected"}
                  </small>
                </>
              )}
            </div>
          </div>
        </div>
        <footer className="studio-footer">
          <div className="studio-save-location" title={directory}>
            <strong>{scene?.name || "Current scene"}</strong>
            <span>Saved to your project</span>
          </div>
          <button
            className="studio-record"
            disabled={!ready || locked || picking || !selection}
            onClick={() => start({ ...config, sceneId, countdownSeconds: 3 })}
          >
            <span className="studio-record-icon" aria-hidden="true">
              <span />
            </span>
            <span>
              {countdown ? `Starting in ${countdown}…` : "Record scene"}
            </span>
          </button>
        </footer>
      </section>
    </div>
  );
}
