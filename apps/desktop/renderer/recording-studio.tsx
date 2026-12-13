import { useDialogFocus } from "./dialog-focus";
import React, { useEffect, useState, useRef } from "react";
import type { Project } from "../../../packages/project-core/index";
import { uid } from "../../../packages/project-core/index";
import {
  captureDimensions,
  CAPTURE_FRAME_RATES,
  type CaptureSelection,
} from "../../../packages/project-core/capture-selection";
import { RecordedClips } from "./recorded-clips";
import { nextRecordingName, sceneSpans } from "../../../packages/project-core/scenes";
import type { Page } from "../../../packages/project-core/page";
import { promptSections } from "./prompt-sections";
import "./recording-studio.css";
import { ProjectTitle } from "./project-title";
import type { MaterialTarget } from "../../../packages/project-core/material-place";
import { MaterialClips, type MaterialClip } from "./material-clips";
import {
  changeMaterialPrompt, materialPromptSetting, readMaterialMic, writeMaterialMic,
  type MaterialMic, type MaterialPrompt, type PromptSetting,
} from "./record-material";
/** Record material: the clips go to Materials (placed at `place` on the Page), never on the timeline. */
export type RecordMaterialMode = { place?: MaterialTarget; spot?: string; session: string; clips: MaterialClip[] };
const stored = (k: string) => { try { return localStorage.getItem(k); } catch { return null; } };
const store = (k: string, v: string) => { try { localStorage.setItem(k, v); } catch { /* this session keeps it */ } };
type Props = {
  open: boolean;
  material?: RecordMaterialMode | null;
  continueEditing: () => void;
  onRename: (name: string) => void;
  project: Project;
  directory: string;
  busy: boolean;
  countdown: number;
  capturing: boolean;
  redoTarget: string;
  onRedoTarget: (sceneId: string) => void;
  page: Page | null;
  replaced: boolean;
  close: () => void;
  edit: (command: any) => Promise<any>;
  start: (config: any) => void;
  review: string;
};
export function RecordingStudio({
  open, material,
  continueEditing, onRename,
  project,
  directory,
  busy,
  countdown,
  capturing,
  redoTarget, onRedoTarget, page, replaced,
  close, edit, start, review,
}: Props) {
  const dialog = useRef<HTMLElement>(null);
  useDialogFocus(dialog, open, true);
  const [sources, setSources] = useState<any>(null),
    [failure, setFailure] = useState(""),
    [selection, setSelection] = useState<CaptureSelection | null>(null),
    [picking, setPicking] = useState(false),
    [epoch, setEpoch] = useState(0);
  const [screenOn, setScreenOn] = useState(true);
  const [cameraId, setCamera] = useState(""),
    [mirror, setMirror] = useState(() => {
      try {
        return localStorage.getItem("nami.recording.cameraMirrored") === "true";
      } catch {
        return false;
      }
    }),
    [fps, setFps] = useState(30),
    // The film Record starts with the mic off; Record material starts with it on (last device) and remembers it.
    [filmMic, setFilmMic] = useState<MaterialMic>({ on: false, id: "" }),
    [materialMic, setMaterialMic] = useState<MaterialMic>(() => readMaterialMic(stored)),
    [systemAudio, setSystem] = useState(false),
    [appPid, setAppPid] = useState("");
  const mic = material ? materialMic : filmMic;
  const microphone = mic.on;
  // A remembered device that is gone falls back to the system default.
  const microphoneId = mic.id && sources && !sources.microphones?.some((m: any) => m.id === mic.id) ? "" : mic.id;
  const changeMic = (change: Partial<MaterialMic>) => {
    if (!material) { setFilmMic((m) => ({ ...m, ...change })); return; }
    const next = { ...materialMic, ...change };
    setMaterialMic(next);
    writeMaterialMic(store, next);
  };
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
      // Start with the main display so the preview and Record are ready; Window and Area are one click away.
      if (v.displays?.[0]) setSelection((s) => s || { kind: "display", sourceId: v.displays[0].id });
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
  const visual = screenOn ? selection : cameraId ? { kind: "camera" } : null;
  const config = visual
    ? {
        ...visual,
        fps,
        cameraId,
        cameraMirrored: mirror,
        microphone,
        microphoneId,
        systemAudio,
        systemAudioAppPid: appPid ? Number(appPid) : undefined,
      }
    : null;
  // Preview cadence is independent of the requested recording FPS. Mirroring is drawn with CSS on the
  // preview, so a flip never restarts the camera; only the recording asks the camera to mirror its frames.
  const previewConfig = config && { ...config, fps: 30, cameraMirrored: false };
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
      first = !screenOn,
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
              if (!screenOn) last = Date.now();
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
          "No recent preview frames. Check that this source is still available.",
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
  const chunks = sceneSpans(project).sort((a,b) => a.start - b.start);
  const target = chunks.find(c => c.scene.id === redoTarget);
  const last = chunks.find(c => c.scene.selectedTakeId === review);
  // Record material's teleprompter stays in this window (off for each new window); the film's is saved in the project.
  const [materialPrompt, setMaterialPrompt] = useState<MaterialPrompt>({ on: false });
  const setting: PromptSetting | undefined = material ? materialPromptSetting(materialPrompt, material.session, project.teleprompter) : project.teleprompter;
  const promptEdit = (change: PromptSetting): Promise<any> => {
    if (!material) return edit({ type: "teleprompter", ...change });
    setMaterialPrompt((p) => changeMaterialPrompt(p, material.session, change));
    return Promise.resolve(true);
  };
  const wpm = setting?.wpm ?? 150;
  const [prompt, setPrompt] = useState(setting?.text ?? "");
  const [sourceKey, setSourceKey] = useState(setting?.source ?? "standalone");
  useEffect(() => { setPrompt(setting?.text ?? ""); setSourceKey(setting?.source ?? "standalone"); }, [setting?.text, setting?.source]);
  const sections = React.useMemo(() => promptSections(page), [page]);
  const savingPrompt = useRef<Promise<any>>(Promise.resolve(true));
  function savePrompt() {
    if (prompt === (setting?.text ?? "") && sourceKey === (setting?.source ?? "standalone")) return;
    savingPrompt.current = promptEdit({text:prompt, source:sourceKey});
  }
  const canRecord = ready && !locked && !picking && !!config && prompt.length <= 500000;
  async function recordChunk(id?: string) {
    if (!config || !canRecord || !await savingPrompt.current) return;
    const teleprompter = setting?.on && prompt.trim() ? {text:prompt, wpm} : null;
    if (material) {
      start({ ...config, destination: "materials", materialSession: material.session, ...(material.place ? { place: material.place } : {}), countdownSeconds: 3, teleprompter });
      return;
    }
    const chunk = chunks.find(c => c.scene.id === id);
    if (id && !chunk) { setFailure("The recording to replace has moved off the timeline."); return; }
    start({ ...config, chunkAction: id ? "replace" : "append", sceneId:id,
      sceneLabel: chunk?.scene.name ?? nextRecordingName(project), countdownSeconds:3,
      teleprompter });
  }
  const sourceList = [
    ...(sources?.displays || []).map((s: any) => ({ ...s, kind: "display" })),
    ...(sources?.windows || []).map((s: any) => ({ ...s, kind: "window" })),
  ];

  const sourceError = previewError || failure || (screenOn && sources?.desktopError);
  if (!open) return null;
  return (
    <div className="modal-backdrop studio-backdrop">
      <section
        className="recording-studio st"
        ref={dialog}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-label={material ? "Record material" : "Record"}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === "Escape" && !locked && !picking) close();
        }}
      >
        <header className="studio-header">
          <div className="studio-title">
            {material ? <>
              <h1>Record material</h1>
              {material.spot && <span className="st-spot" title={material.spot}>{material.spot}</span>}
            </> : <>
              <h1>Record</h1>
              <ProjectTitle name={project.name} disabled={locked || picking || busy} onSave={onRename} />
            </>}
          </div>
          <div className="studio-header-actions">
            <button className="studio-close" aria-label="Close Record" title="Close" disabled={locked || picking} onClick={close}>
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true">
                <path d="m6 6 12 12M18 6 6 18" />
              </svg>
            </button>
          </div>
        </header>
        <div className="st-body">
          <div className="st-col st-sources" data-m="col-sources">
            <div className="st-head">
              <h2>Sources</h2>

            </div>
            <div className="st-list st-src-list" data-m="src-list">
              <div className="st-card">
                <div className="st-src">
                  <button role="switch" aria-checked={screenOn} aria-label="Screen" className={`sw ${screenOn ? "on" : ""}`} disabled={locked || picking} onClick={() => setScreenOn(!screenOn)} />
                  <strong>Screen</strong>
                  <select
                    aria-label="Screen to record"
                    title={selection?.region ? `Area of ${source?.name || "display"}` : source?.name || "Choose a screen"}
                    disabled={locked || picking || !screenOn}
                    value={screenOn && selection ? `${selection.kind}:${selection.sourceId}${selection.region ? ":area" : ""}` : ""}
                    onChange={(e) => {
                      const [kind, id] = e.target.value.split(":");
                      if (!kind) return;
                      setSelection({ kind: kind as any, sourceId: Number(id) });
                      setEpoch((v) => v + 1);
                    }}
                  >
                    {(!selection || !screenOn) && <option value="">{screenOn ? "Choose a screen" : "Off"}</option>}
                    {selection?.region && <option value={`${selection.kind}:${selection.sourceId}:area`}>Area of {source?.name || "display"}</option>}
                    {sourceList.map((s: any) => (
                      <option key={`${s.kind}-${s.id}`} value={`${s.kind}:${s.id}`}>{s.name}</option>
                    ))}
                  </select>
                </div>
                {screenOn && <><div className="st-pv" style={{ aspectRatio: "16 / 9" }}>
                  <img ref={screenImage} hidden={!screen} alt="Screen live preview" />
                  {!screen && (
                    <div className="st-pv-empty">
                      {picking ? "Choose what to record" : selection ? "Opening preview…" : "Choose a display, window or area"}
                    </div>
                  )}
                  {screen && selection && <span className="st-chip">{dimensions.width} × {dimensions.height}</span>}
                </div>
                <div className="st-row">
                  <div className="st-seg" role="group" aria-label="What to record">
                    {(["display", "window", "area"] as const).map((m) => (
                      <button key={m} className={mode === m ? "on" : ""} aria-pressed={mode === m} disabled={locked || picking} onClick={() => void choose(m)}>
                        {m === "display" ? "Display" : m === "window" ? "Window" : "Area"}
                      </button>
                    ))}
                  </div>
                  <select aria-label="Screen recording frame rate" value={fps} disabled={locked || picking} onChange={(e) => setFps(Number(e.target.value))}>
                    {CAPTURE_FRAME_RATES.map((rate) => (
                      <option key={rate} value={rate}>{rate} fps</option>
                    ))}
                  </select>
                </div>
                </>}
                {sourceError && (
                  <div role="alert" className="st-error">
                    <span>{sourceError}</span>
                    <button onClick={() => { setEpoch((v) => v + 1); void refresh(); }}>Retry</button>
                  </div>
                )}
              </div>
              <div className="st-card">
                <div className="st-src">
                  <button role="switch" aria-checked={!!cameraId} aria-label="Camera" className={`sw ${cameraId ? "on" : ""}`} disabled={locked || !sources?.cameras?.length}
                    onClick={() => setCamera(cameraId ? "" : sources?.cameras?.[0]?.id || "")} />
                  <strong>Camera</strong>
                  <select aria-label="Camera device" title={sources?.cameras?.find((s: any) => s.id === cameraId)?.name || "Off"} disabled={locked} value={cameraId} onChange={(e) => setCamera(e.target.value)}>
                    <option value="">Off</option>
                    {sources?.cameras?.map((s: any) => (
                      <option key={s.id} value={s.id}>{s.name}</option>
                    ))}
                  </select>
                </div>
                {cameraId && (
                  <div className={`st-pv ${mirror ? "mirror" : ""}`} style={{ aspectRatio: "16 / 9" }}>
                    <img ref={cameraImage} hidden={!camera} alt="Camera live preview" />
                    {!camera && <div className="st-pv-empty">Opening camera…</div>}
                    <button className="st-mirror" aria-label="Mirror camera" aria-pressed={mirror} title="Mirror camera" disabled={locked}
                      onClick={() => {
                        setMirror(!mirror);
                        try { localStorage.setItem("nami.recording.cameraMirrored", String(!mirror)); } catch { /* this session keeps it */ }
                      }}>
                      <svg className="ico" width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinejoin="round" aria-hidden="true"><path d="M7 1.5v11M4.5 4 1.5 7l3 3M9.5 4l3 3-3 3" /></svg>
                    </button>
                  </div>
                )}
              </div>
              <div className="st-card">
                <div className="st-src">
                  <button role="switch" aria-checked={microphone} aria-label="Microphone" className={`sw ${microphone ? "on" : ""}`} disabled={locked} onClick={() => changeMic({ on: !microphone })} />
                  <strong>Microphone</strong>
                  <select aria-label="Microphone device" title={sources?.microphones?.find((s: any) => s.id === microphoneId)?.name || "System default"} disabled={locked || !microphone} value={microphoneId} onChange={(e) => changeMic({ id: e.target.value })}>
                    <option value="">System default</option>
                    {sources?.microphones?.map((s: any) => (
                      <option key={s.id} value={s.id}>{s.name}</option>
                    ))}
                  </select>
                </div>
                {microphone && <div className="st-meter" role="meter" aria-label="Microphone level" aria-valuemin={0} aria-valuemax={1} aria-valuenow={micLevel}><i style={{ width: `${Math.round(Math.min(1, micLevel) * 100)}%` }} /></div>}
                <div className={`st-src ${systemAudio ? "" : "st-off"}`}>
                  <button role="switch" aria-checked={systemAudio} aria-label="System sound" className={`sw ${systemAudio ? "on" : ""}`} disabled={locked} onClick={() => setSystem(!systemAudio)} />
                  <strong>System sound</strong>
                  <select aria-label="System sound source" disabled={locked || !systemAudio} value={appPid} onChange={(e) => setAppPid(e.target.value)}>
                    <option value="">All apps</option>
                    {sources?.applications?.map((s: any) => (
                      <option key={s.pid} value={s.pid}>{s.name}</option>
                    ))}
                  </select>
                </div>
                {systemAudio && <div className="st-meter" role="meter" aria-label="System sound level" aria-valuemin={0} aria-valuemax={1} aria-valuenow={systemLevel}><i style={{ width: `${Math.round(Math.min(1, systemLevel) * 100)}%` }} /></div>}
              </div>
            </div>
          </div>
          <div className="st-col st-scenes" data-m="col-scenes">
            {material ? <>
              <span className="st-announcement" role="status">{material.clips.length ? `${material.clips.at(-1)!.name} saved` : ""}</span>
              <MaterialClips project={project} clips={material.clips} />
            </> : <>
              <span className="st-announcement" role="status">{last && `${last.scene.name} ${replaced ? "replaced" : "added to timeline"}`}</span>
              <RecordedClips key={review} project={project} scenes={chunks.map(c => c.scene)} target={redoTarget}
                initialScene={target?.scene.id ?? last?.scene.id} locked={locked || picking} onRedo={onRedoTarget} />
            </>}
            <div className={`st-tp ${setting?.on ? "" : "off"}`}>
              <div className="st-tp-head">
                <button role="switch" aria-checked={!!setting?.on} aria-label="Teleprompter" className={`sw ${setting?.on ? "on" : ""}`}
                  disabled={locked} onClick={() => void promptEdit({on:!setting?.on})}/>
                <strong>Teleprompter</strong><span/>
                {setting?.on && <><label htmlFor="prompt-speed">Speed</label><select id="prompt-speed" value={wpm} disabled={locked}
                  onChange={e => void promptEdit({wpm:Number(e.target.value)})}>
                  {[...new Set([100,120,150,180,210,wpm])].sort((a,b)=>a-b).map(v => <option key={v} value={v}>{v} wpm</option>)}
                </select></>}
              </div>
              {setting?.on && <><select aria-label="Teleprompter source" disabled={locked} value={sourceKey}
                onChange={e => { const key=e.target.value; const text=sections.find(s=>s.id===key)?.text ?? prompt;
                  setSourceKey(key); setPrompt(text); if(text.length <= 500000) savingPrompt.current=promptEdit({source:key,text}); }}>
                <option value="standalone">Standalone</option>
                {sections.map(s=><option key={s.id} value={s.id}>Pull from Page — {s.label}</option>)}
                {sourceKey !== "standalone" && !sections.some(s=>s.id===sourceKey) && <option value={sourceKey}>Saved Page excerpt</option>}
              </select><textarea aria-label="Teleprompter text" placeholder="Type or paste your script" rows={6} value={prompt}
                disabled={locked} onChange={e=>setPrompt(e.target.value)} onBlur={() => { if(prompt.length <= 500000) savePrompt(); }}/>
                {prompt.length > 500000 && <p role="alert">Shorten the prompt to 500,000 characters before recording.</p>}</>}
            </div>
          </div>
        </div>
        <footer className="st-foot">
          {material ? <div className="st-target" /> : <div className="st-target" title={directory}><span>Timeline target</span>
            <strong>{target ? `Replaces ${target.scene.name}` : project.clips.length ? `Appends as ${nextRecordingName(project)}` : "Starts at 0:00"}</strong>
            {target && <button className="st-cancel-redo" disabled={locked} onClick={() => onRedoTarget("")}>Cancel redo</button>}
          </div>}
          <button className="primary st-recbtn" disabled={!canRecord} onClick={() => recordChunk(material ? undefined : redoTarget || undefined)}>
            <span className="dot"/>{countdown ? `Starting in ${countdown}…` : capturing ? "Recording…" : !material && target ? `Redo ${target.scene.name}` : "Start recording"}
          </button>
          {material ? <button className="end st-done" disabled={locked || picking} onClick={close}>Done</button>
            : <button className="end" disabled={locked || picking} onClick={continueEditing}>
            Continue to editing
            <svg className="ico" width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M2 6h8M7 3l3 3-3 3" /></svg>
          </button>}
        </footer>
      </section>
    </div>
  );
}
