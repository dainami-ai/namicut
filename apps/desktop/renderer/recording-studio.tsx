import { useDialogFocus } from "./dialog-focus";
import React, { useEffect, useState, useRef } from "react";
import type { Project } from "../../../packages/project-core/index";
import { uid } from "../../../packages/project-core/index";
import {
  captureDimensions,
  CAPTURE_FRAME_RATES,
  type CaptureSelection,
} from "../../../packages/project-core/capture-selection";
import { RecordScenes, clock, takeLength, sceneTakes, isActive } from "./scenes-ui";
import type { SceneBoard } from "../../../packages/project-core/scenes";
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
  board: SceneBoard | null;
  /** The take just recorded (shown for review when it is a spare). */
  review: string;
  onReviewDone: () => void;
  onRename: (scene: NonNullable<Project["scenes"]>[number], name: string) => void;
  onMove: (id: string, index: number) => void;
  onOpenPage: () => void;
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
  board,
  review,
  onReviewDone,
  onRename,
  onMove,
  onOpenPage,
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
    [cameraSize, setCameraSize] = useState<{ width: number; height: number } | null>(null),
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
  const scenes = project.scenes || [];
  const scene = scenes.find((s) => s.id === sceneId) || scenes[0];
  const sceneIndex = scene ? scenes.indexOf(scene) : -1;
  const label = (s = scene) => (s ? `${scenes.indexOf(s) + 1} · ${s.name}` : "Recording");
  const setting = project.teleprompter;
  const wpm = setting?.wpm ?? 150;
  const prompter = (s = scene) => !!s?.script && (setting?.on ?? true);
  const canRecord = ready && !locked && !picking && !!selection;
  function recordScene(id: string) {
    const s = scenes.find((v) => v.id === id);
    if (!s || !config || !canRecord) return;
    onScene(id);
    start({
      ...config, sceneId: id, countdownSeconds: 3, sceneLabel: label(s),
      teleprompter: prompter(s) ? { text: s.script, wpm } : null,
    });
  }
  const reviewTake = project.takes.find((t) => t.id === review && !t.archived);
  const reviewScene = reviewTake && scenes.find((s) => s.id === reviewTake.sceneId);
  const reviewing = !!reviewTake && !!reviewScene && !isActive(project, reviewScene, reviewTake) && !capturing && !countdown;
  const sourceList = [
    ...(sources?.displays || []).map((s: any) => ({ ...s, kind: "display" })),
    ...(sources?.windows || []).map((s: any) => ({ ...s, kind: "window" })),
  ];
  const takeNumber = scene ? sceneTakes(project, scene).length + 1 : 1;
  if (!open) return null;
  return (
    <div className="modal-backdrop studio-backdrop">
      <section
        className="recording-studio st"
        ref={dialog}
        role="dialog"
        aria-modal="true"
        aria-label="Record"
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === "Escape" && !locked && !picking) close();
        }}
      >
        <header className="studio-header">
          <div className="studio-title">
            <h1>Record</h1>
            <span title={project.name}>{project.name}</span>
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
              <span className="muted">Recorded every take</span>
            </div>
            <div className="st-list st-src-list" data-m="src-list">
              <div className="st-card">
                <div className="st-src">
                  <span className={`sw ${selection ? "on" : ""}`} role="img" aria-label={selection ? "Screen is recorded" : "No screen chosen"} />
                  <strong>Screen</strong>
                  <select
                    aria-label="Screen to record"
                    title={selection?.region ? `Area of ${source?.name || "display"}` : source?.name || "Choose a screen"}
                    disabled={locked || picking}
                    value={selection ? `${selection.kind}:${selection.sourceId}${selection.region ? ":area" : ""}` : ""}
                    onChange={(e) => {
                      const [kind, id] = e.target.value.split(":");
                      if (!kind) return;
                      setSelection({ kind: kind as any, sourceId: Number(id) });
                      setEpoch((v) => v + 1);
                    }}
                  >
                    {!selection && <option value="">Choose a screen</option>}
                    {selection?.region && <option value={`${selection.kind}:${selection.sourceId}:area`}>Area of {source?.name || "display"}</option>}
                    {sourceList.map((s: any) => (
                      <option key={`${s.kind}-${s.id}`} value={`${s.kind}:${s.id}`}>{s.name}</option>
                    ))}
                  </select>
                </div>
                <div className="st-pv" style={{ aspectRatio: selection ? `${dimensions.width} / ${dimensions.height}` : "16 / 10" }}>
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
                {(previewError || failure) && (
                  <div role="alert" className="st-error">
                    <span>{previewError || failure}</span>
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
                  <div className={`st-pv ${mirror ? "mirror" : ""}`} style={{ aspectRatio: cameraSize ? `${cameraSize.width} / ${cameraSize.height}` : "16 / 9" }}>
                    <img ref={cameraImage} hidden={!camera} alt="Camera live preview"
                      onLoad={(e) => {
                        const { naturalWidth: width, naturalHeight: height } = e.currentTarget;
                        if (width && height && (width !== cameraSize?.width || height !== cameraSize?.height)) setCameraSize({ width, height });
                      }} />
                    {!camera && <div className="st-pv-empty">{selection ? "Opening camera…" : "Choose a screen to preview"}</div>}
                    <button className="st-mirror" aria-label="Mirror camera" aria-pressed={mirror} title="Mirror" disabled={locked}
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
                  <button role="switch" aria-checked={microphone} aria-label="Microphone" className={`sw ${microphone ? "on" : ""}`} disabled={locked} onClick={() => setMic(!microphone)} />
                  <strong>Microphone</strong>
                  <select aria-label="Microphone device" title={sources?.microphones?.find((s: any) => s.id === microphoneId)?.name || "System default"} disabled={locked || !microphone} value={microphoneId} onChange={(e) => setMicId(e.target.value)}>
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
            {reviewing ? (
              <Review
                project={project}
                take={reviewTake!}
                scene={reviewScene!}
                label={label(reviewScene)}
                busy={locked}
                canRecord={canRecord}
                back={onReviewDone}
                use={async () => { if (await edit({ type: "useTake", takeId: reviewTake!.id })) onReviewDone(); }}
                again={() => recordScene(reviewScene!.id)}
                archive={async () => { if (await edit({ type: "takeArchive", id: reviewTake!.id, archived: true })) onReviewDone(); }}
              />
            ) : (
              <>
                <RecordScenes
                  project={project}
                  board={board}
                  selected={scene?.id || ""}
                  onSelect={onScene}
                  onRecord={recordScene}
                  canRecord={canRecord}
                  onRename={onRename}
                  onMove={onMove}
                  edit={edit}
                  busy={locked}
                  freshTake={review}
                  onOpenPage={onOpenPage}
                />
                <div className={`st-tp ${prompter() ? "" : "off"}`} data-m="tp">
                  <div className="st-tp-head">
                    <button role="switch" aria-checked={prompter()} aria-label="Teleprompter" className={`sw ${prompter() ? "on" : ""}`}
                      disabled={locked || !scene?.script} title={scene?.script ? undefined : "This scene has no spoken line"}
                      onClick={() => void edit({ type: "teleprompter", on: !prompter() })} />
                    <strong>Teleprompter</strong>
                    <span className="why">{scene?.script ? "Shows your line while you record. It isn't recorded." : "No spoken line yet. Add one on the Page."}</span>
                    {prompter() && (
                      <>
                        <span className="muted">Speed</span>
                        <select aria-label="Teleprompter speed" value={wpm} disabled={locked} onChange={(e) => void edit({ type: "teleprompter", wpm: Number(e.target.value) })}>
                          {[...new Set([100, 120, 150, 180, 210, wpm])].sort((a, b) => a - b).map((v) => (
                            <option key={v} value={v}>{v} wpm</option>
                          ))}
                        </select>
                      </>
                    )}
                  </div>
                  {prompter() && <p title={scene!.script}>“{scene!.script}”</p>}
                </div>
              </>
            )}
          </div>
        </div>
        <footer className="st-foot">
          <div className="st-target" title={directory}>
            <span>Recording into</span>
            <strong>{label(reviewing ? reviewScene : scene)}</strong>
          </div>
          {reviewing ? <span /> : (
            <button className="primary st-recbtn" disabled={!canRecord || !scene} onClick={() => scene && recordScene(scene.id)}>
              <span className="dot" />
              {countdown ? `Starting in ${countdown}…` : capturing ? "Recording…" : `Record take ${takeNumber}`}
            </button>
          )}
          <button className="end" disabled={locked || picking} onClick={continueEditing}>
            Continue to editing
            <svg className="ico" width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M2 6h8M7 3l3 3-3 3" /></svg>
          </button>
        </footer>
      </section>
    </div>
  );
}

const media = (id: string) => `nami-media://asset/${encodeURIComponent(id)}`;
/** Plays the new take right in the Record window: screen, camera bubble and sound together. */
function Review({ project, take, scene, label, busy, canRecord, back, use, again, archive }: {
  project: Project; take: Project["takes"][number]; scene: NonNullable<Project["scenes"]>[number]; label: string;
  busy: boolean; canRecord: boolean; back: () => void; use: () => void; again: () => void; archive: () => void;
}) {
  const assets = project.assets.filter((a) => take.assetIds.includes(a.id));
  const camera = assets.find((a) => a.kind === "video" && /camera/i.test(a.name));
  const screen = assets.find((a) => a.kind === "video" && a !== camera);
  const sounds = assets.filter((a) => a.kind === "audio");
  const refs = useRef<(HTMLMediaElement | null)[]>([]);
  const [t, setT] = useState(0), [playing, setPlaying] = useState(false);
  const length = takeLength(project, take);
  const active = sceneTakes(project, scene).find((v) => isActive(project, scene, v));
  const all = () => refs.current.filter((m): m is HTMLMediaElement => !!m);
  const seek = (s: number) => {
    for (const m of all()) m.currentTime = Math.max(0, s - ((assets.find((a) => m.dataset.asset === a.id)?.offset || 0) / 1e6));
    setT(s);
  };
  const toggle = () => {
    if (playing) all().forEach((m) => m.pause());
    else {
      seek(t >= length / 1e6 - 0.05 ? 0 : t);
      all().forEach((m) => void m.play().catch(() => {}));
    }
    setPlaying(!playing);
  };
  useEffect(() => () => all().forEach((m) => m.pause()), []);
  const ref = (i: number) => (m: HTMLMediaElement | null) => { refs.current[i] = m; };
  return (
    <>
      <div className="st-head">
        <button className="lbtn back" onClick={back}>
          <svg className="ico" width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M10 6H2M5 3 2 6l3 3" /></svg>Scenes
        </button>
        <span className="muted">{label}</span>
      </div>
      <section className="st-review" data-m="review" aria-label={`Review ${take.name}`}>
        <div className="st-head">
          <h2>{take.name}</h2>
          <span className="muted">{clock(length)} · just recorded</span>
          <span className="muted push">{active ? `${active.name} is in the video now` : ""}</span>
        </div>
        <div className="st-player">
          {screen && <video ref={ref(0)} data-asset={screen.id} className="s" src={media(screen.id)} preload="auto" muted
            onTimeUpdate={(e) => setT(e.currentTarget.currentTime + (screen.offset || 0) / 1e6)} onEnded={() => setPlaying(false)} />}
          {camera && <video ref={ref(1)} data-asset={camera.id} className={`c ${screen ? "" : "solo"}`} src={media(camera.id)} preload="auto" muted />}
          {sounds.map((a, i) => <audio key={a.id} ref={ref(2 + i)} data-asset={a.id} src={media(a.id)} preload="auto" />)}
          <div className="st-pbar">
            <button className="pl" aria-label={playing ? "Pause" : "Play"} onClick={toggle}>
              {playing
                ? <svg className="ico" width="10" height="10" viewBox="0 0 10 10" fill="currentColor" aria-hidden="true"><path d="M2 1.5h2v7H2zM6 1.5h2v7H6z" /></svg>
                : <svg className="ico" width="10" height="10" viewBox="0 0 10 10" fill="currentColor" aria-hidden="true"><path d="M2.5 1.5v7l6-3.5z" /></svg>}
            </button>
            <span>{clock(t * 1e6)}</span>
            <span className="tr" onClick={(e) => { const r = e.currentTarget.getBoundingClientRect(); seek(((e.clientX - r.left) / r.width) * length / 1e6); }}>
              <i style={{ width: `${Math.min(100, (t * 1e6 / Math.max(1, length)) * 100)}%` }} />
            </span>
            <span>{clock(length)}</span>
          </div>
        </div>
        {scene.script && <p className="st-line" title={scene.script}>“{scene.script}”</p>}
        <div className="st-act">
          <button className="primary" disabled={busy} onClick={use}>Use this take</button>
          <button disabled={busy || !canRecord} onClick={again}>Record again</button>
          <button disabled={busy} onClick={archive}>Archive</button>
          <span className="muted">Each take keeps its own cuts.</span>
        </div>
      </section>
    </>
  );
}
