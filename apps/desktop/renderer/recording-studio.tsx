import { useDialogFocus } from "./dialog-focus";
import React, { useEffect, useState, useRef } from "react";
import type { Project } from "../../../packages/project-core/index";
import { uid } from "../../../packages/project-core/index";
import {
  captureDimensions,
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
    [mirror, setMirror] = useState(false),
    [microphone, setMic] = useState(false),
    [microphoneId, setMicId] = useState(""),
    [systemAudio, setSystem] = useState(false),
    [appPid, setAppPid] = useState("");
  const [screen, setScreen] = useState(""),
    [camera, setCameraFrame] = useState(""),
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
        cameraId,
        cameraMirrored: mirror,
        microphone,
        microphoneId,
        systemAudio,
        systemAudioAppPid: appPid ? Number(appPid) : undefined,
      }
    : null;
  const configKey = JSON.stringify(config);
  useEffect(() => {
    setReady(false);
    setScreen("");
    setCameraFrame("");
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
      last = Date.now();
    const checkReady = () => setReady(first && cameraFirst && initialized);
    const unsubscribe = window.nami.subscribe((e) => {
      if (!alive || e.type !== "preview" || e.sessionId !== sessionId) return;
      if (e.event === "frame") {
        if (e.channel === "screen") {
          first = true;
          last = Date.now();
          setScreen(e.image);
        } else {
          cameraFirst = true;
          setCameraFrame(e.image);
        }
        setPreviewError("");
        checkReady();
      } else if (e.event === "preview-ready") {
        initialized = true;
        checkReady();
      } else if (e.event === "level") {
        if (e.channel === "system") setSystemLevel(e.level);
        else setMicLevel(e.level);
      } else if (e.event === "error") {
        setPreviewError(e.message);
        setReady(false);
      }
    });
    const timeout = window.setInterval(() => {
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
    void window.nami.call("preview", { ...config, sessionId }).catch((e) => {
      if (alive) {
        setPreviewError(String(e));
        setReady(false);
      }
    });
    return () => {
      alive = false;
      unsubscribe();
      clearInterval(timeout);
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
          <div>
            <span className="studio-eyebrow">RECORDING STUDIO</span>
            <h1>{project.name}</h1>
          </div>
          <div className="studio-header-actions">
            <button disabled={locked || picking} onClick={continueEditing}>
              Continue to editor →
            </button>
            <button
              className="studio-close"
              aria-label="Close recording studio"
              title="Close"
              disabled={locked || picking}
              onClick={close}
            >
              ×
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
            <div
              className="studio-preview"
              style={
                screen
                  ? { aspectRatio: `${dimensions.width}/${dimensions.height}` }
                  : undefined
              }
            >
              {screen ? (
                <img
                  src={screen}
                  alt="Selected recording source live preview"
                />
              ) : (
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
          <aside className="studio-devices">
            <h2>Recording devices</h2>
            <label className="studio-field">
              Camera
              <select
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
            <div className="studio-camera">
              {cameraId ? (
                camera ? (
                  <img src={camera} alt="Camera live preview" />
                ) : (
                  <span>
                    {selection
                      ? "Opening camera…"
                      : "Select a screen source to preview"}
                  </span>
                )
              ) : (
                <span>Camera off</span>
              )}
            </div>
            {cameraId && (
              <label className="studio-toggle">
                <input
                  type="checkbox"
                  disabled={locked}
                  checked={mirror}
                  onChange={(e) => setMirror(e.target.checked)}
                />
                Mirror camera recording
              </label>
            )}
            <div className="studio-device-group">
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
            <div className="studio-device-group">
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
            <p className="studio-device-note">
              Screen, camera and audio are saved as separate editable sources.
            </p>
          </aside>
        </div>
        <footer className="studio-footer">
          <div>
            <strong>{scene?.name || "Current scene"}</strong>
            <span title={directory}>Saved to {directory}</span>
          </div>
          <button
            className="studio-record"
            disabled={!ready || locked || picking || !selection}
            onClick={() => start({ ...config, sceneId, countdownSeconds: 3 })}
          >
            ◉{" "}
            {countdown
              ? `Starting in ${countdown}…`
              : `Record ${scene?.name || "take"}`}
          </button>
        </footer>
      </section>
    </div>
  );
}
