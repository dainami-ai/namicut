import { ProjectOverview } from "./project-overview";
import type { DeliveryManifest } from "../../../packages/project-core/delivery";
import {
  evaluateLayout,
  evaluatedClip,
  evaluatedCanvas,
} from "../../../packages/project-core/layouts";
import { wallpaperDataURL } from "../../../packages/project-core/wallpapers";
import { SettingsDialog } from "./settings-ui";
import { backdropStyle } from "../../../packages/project-core/visuals";
import { TimelineMenu } from "./timeline-menu";
import { ProjectNavigation } from "./project-navigation";
import { Scenes } from "./scenes-ui";
import { TranscriptWords } from "./transcript-panel";
import {
  activeCaption,
  captionSegments,
  captionSVG,
} from "../../../packages/project-core/captions";
import { CaptionTools } from "./caption-tools";
import { SpeechTimingCheck, TranscriptionTools } from "./transcription-ui";
import { CanvasLayer } from "./canvas-tools";
import { LayoutPanel, CanvasPanel } from "./layout-panel";
import {
  layoutGaps,
  bladeTime,
  timelineToolShortcut,
} from "../../../packages/project-core/layout-presets";
import React, { useEffect, useMemo, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import {
  Project,
  Clip,
  Command,
  Motion,
  SECOND,
  seconds,
  ticks,
  duration,
  activeClips,
  wordRanges,
  uid,
  fullRect,
  LayoutSegment,
} from "../../../packages/project-core/index";
import "./style.css";
import "./layout-panel.css";
import { trimGesture } from "../../../packages/project-core/gestures";
import {
  Splitter,
  Waveform,
  AgentSetup,
  TemplateCard,
  CapturePreview,
} from "./workspace-ui";
declare global {
  interface Window {
    nami: {
      call: (method: string, args?: any) => Promise<any>;
      subscribe: (cb: (event: any) => void) => () => void;
    };
  }
}
type State = {
  project: Project | null;
  workspace: string;
  projectDirectory: string;
  canUndo: boolean;
  canRedo: boolean;
  capturing: boolean;
  busy: string;
  mcpEnabled: boolean;
  mcpCommand: string;
  libraries?: { path: string; guides: { name: string; text: string }[] }[];
  pythonPath?: string;
  templates: { id: string; name: string; description: string }[];
};
const empty: State = {
  project: null,
  workspace: "",
  projectDirectory: "",
  canUndo: false,
  canRedo: false,
  capturing: false,
  busy: "",
  mcpEnabled: false,
  mcpCommand: "",
  templates: [],
};
const timecode = (t: number) => {
  const s = seconds(t);
  return `${String(Math.floor(s / 60)).padStart(2, "0")}:${(s % 60).toFixed(2).padStart(5, "0")}`;
};
function canvasBackground(canvas: Project["canvas"]) {
  if (canvas.backgroundAssetId)
    return `url("nami-media://asset/${encodeURIComponent(canvas.backgroundAssetId)}")`;
  if (canvas.wallpaperId)
    return `url("${wallpaperDataURL(canvas.wallpaperId)}")`;
  return backdropStyle(canvas);
}
const mediaURL = (id: string) => `nami-media://asset/${encodeURIComponent(id)}`;
function Icon({ name, size = 18 }: { name: string; size?: number }) {
  const paths: Record<string, React.ReactNode> = {
    pointer: <path d="m5 3 14 10-7 1-3 7Z" />,
    layout: (
      <>
        <rect x="3" y="4" width="18" height="16" rx="2" />
        <rect x="14" y="12" width="6" height="7" rx="1" />
      </>
    ),
    canvas: (
      <>
        <rect x="3" y="4" width="18" height="16" rx="2" />
        <path d="m3 16 6-6 5 5 3-3 4 4" />
      </>
    ),
    play: <path d="m8 5 11 7-11 7Z" />,
    pause: (
      <>
        <path d="M8 5v14M16 5v14" />
      </>
    ),
    cut: (
      <>
        <circle cx="6" cy="6" r="3" />
        <circle cx="6" cy="18" r="3" />
        <path d="m8 8 12 12M8 16 12 12l8-8" />
      </>
    ),
    media: (
      <>
        <rect x="3" y="4" width="18" height="16" rx="3" />
        <path d="m10 9 5 3-5 3Z" />
      </>
    ),
    motion: (
      <>
        <path d="m12 3 2.7 6.3L21 12l-6.3 2.7L12 21l-2.7-6.3L3 12l6.3-2.7Z" />
      </>
    ),
    audio: <path d="M3 10v4m4-7v10m5-14v18m5-15v12m4-8v4" />,
    text: (
      <>
        <path d="M4 5h16M12 5v14M8 19h8" />
      </>
    ),
    comment: <path d="M4 4h16v12H9l-5 4Z" />,
    folder: <path d="M3 6h7l2 2h9v12H3Z" />,
    agent: (
      <>
        <rect x="4" y="6" width="16" height="14" rx="4" />
        <path d="M12 2v4M8 12h1M15 12h1M9 16h6" />
      </>
    ),
    plus: <path d="M12 4v16M4 12h16" />,
    record: <circle cx="12" cy="12" r="7" />,
    undo: <path d="m8 4-5 5 5 5M3 9h11a6 6 0 0 1 0 12" />,
    export: (
      <>
        <path d="M12 16V3m-5 5 5-5 5 5M4 14v7h16v-7" />
      </>
    ),
    trash: (
      <>
        <path d="M3 6h18M9 6V3h6v3M6 6l1 15h10l1-15M10 10v7M14 10v7" />
      </>
    ),
    check: <path d="m5 12 4 4L19 6" />,
    close: <path d="m6 6 12 12M18 6 6 18" />,
  };
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      {paths[name] || paths.folder}
    </svg>
  );
}
function App() {
  const [state, setState] = useState<State>(empty),
    stateRef = useRef(state);
  stateRef.current = state;
  const [showSettings, setShowSettings] = useState(false);
  const [settingsPanel, setSettingsPanel] = useState<
    "models" | "agents" | null
  >(null);
  const [transcriptFocus, setTranscriptFocus] = useState(false);
  const [transcriptMode, setTranscriptMode] = useState<"paragraph" | "words">(
    "paragraph",
  );
  const [previewRate, setPreviewRate] = useState(1);
  const [newFolder, setNewFolder] = useState<string | null>(null);
  const [multi, setMulti] = useState<string[]>([]);
  const [context, setContext] = useState<{
    x: number;
    y: number;
    clipId?: string;
    trackId?: string;
  } | null>(null);
  const [sceneId, setSceneId] = useState("");
  const [systemAudioAppPid, setSystemAudioAppPid] = useState("");
  const [cameraMirrored, setCameraMirrored] = useState(false);
  const [overlayTrack, setOverlayTrack] = useState("motion");
  const timelineScroll = useRef<HTMLDivElement>(null);
  const layoutScroll = useRef<HTMLDivElement>(null);
  const timelineRef = useRef<HTMLElement>(null);
  const inspectorRef = useRef<HTMLElement>(null);
  const [timelineTool, setTimelineTool] = useState<"select" | "blade">(
    "select",
  );
  const [layoutCursor, setLayoutCursor] = useState(0);
  const [home, setHome] = useState(true);
  const [overview, setOverview] = useState(false);
  const [delivery, setDelivery] = useState<DeliveryManifest>({
    schemaVersion: 1,
    exports: [],
    finalExportId: null,
  });
  const [intent, setIntent] = useState("edit");
  const [leftWidth, setLeftWidth] = useState(
    Number(localStorage.getItem("leftWidth")) || 260,
  );
  const [rightWidth, setRightWidth] = useState(
    Number(localStorage.getItem("rightWidth")) || 270,
  );
  const [timelineHeight, setTimelineHeight] = useState(
    Number(localStorage.getItem("timelineHeight")) || 280,
  );
  const [wholeTakeSpeed, setWholeTakeSpeed] = useState(true);
  const [picking, setPicking] = useState(false);
  const [rangeIn, setRangeIn] = useState<number | null>(null);
  const [previewReady, setPreviewReady] = useState(false);
  const well = useRef<HTMLDivElement>(null);
  const [wellSize, setWellSize] = useState({ width: 800, height: 450 });
  const [tab, setTab] = useState("text"),
    [right, setRight] = useState("layout"),
    [selected, setSelected] = useState(""),
    [time, setTime] = useState(0),
    [playing, setPlaying] = useState(false),
    [error, setError] = useState(""),
    [projects, setProjects] = useState<{ id: string; name: string }[]>([]),
    [projectPicker, setProjectPicker] = useState(false),
    [record, setRecord] = useState(false),
    [sources, setSources] = useState<any>(null),
    [sourceKind, setSourceKind] = useState("display"),
    [sourceId, setSourceId] = useState(""),
    [microphone, setMicrophone] = useState(false),
    [systemAudio, setSystemAudio] = useState(false),
    [camera, setCamera] = useState(""),
    [microphoneId, setMicrophoneId] = useState(""),
    [region, setRegion] = useState(false),
    [regionRect, setRegionRect] = useState({
      x: 0,
      y: 0,
      width: 1280,
      height: 720,
    }),
    [captureStatus, setCaptureStatus] = useState(""),
    [countdown, setCountdown] = useState(0),
    [review, setReview] = useState(false),
    [point, setPoint] = useState<{ x: number; y: number } | undefined>(),
    [comment, setComment] = useState(""),
    [words, setWords] = useState<string[]>([]),
    [transcriptAsset, setTranscriptAsset] = useState(""),
    [zoom, setZoom] = useState(55),
    [newName, setNewName] = useState("Untitled video");
  useEffect(() => {
    if (!well.current) return;
    const observer = new ResizeObserver(([entry]) =>
      setWellSize({
        width: entry.contentRect.width,
        height: entry.contentRect.height,
      }),
    );
    observer.observe(well.current);
    return () => observer.disconnect();
  }, []);
  const p = state.project;
  const total = p ? duration(p) : 0;
  const timelineWidth = Math.max(
    900,
    Math.ceil(Math.max(seconds(total), 12) / 2) * 2 * zoom + 220,
  );
  const selectedLayout = p?.layouts?.find((l) => l.id === selected);
  const activeLayout = p ? evaluateLayout(p, time) : undefined;
  const layoutTarget = selectedLayout;
  const canvas = p ? evaluatedCanvas(p, time) : undefined;
  const gap = p
    ? layoutGaps(p, Math.max(total, SECOND)).find(
        (g) => layoutCursor >= g.start && layoutCursor < g.start + g.duration,
      )
    : undefined;
  const layoutStart = selectedLayout?.start ?? gap?.start ?? layoutCursor;
  const layoutEnd = selectedLayout
    ? selectedLayout.start + selectedLayout.duration
    : gap
      ? gap.start + gap.duration
      : layoutStart;
  useEffect(() => {
    if (inspectorRef.current) inspectorRef.current.scrollTop = 0;
  }, [right, selectedLayout?.id, layoutCursor]);
  useEffect(() => {
    setSelected("");
    setLayoutCursor(0);
    setTimelineTool("select");
  }, [p?.id]);
  function openLayout(l?: LayoutSegment, at = time) {
    setRight("layout");
    setSelected(l?.id || "");
    setMulti([]);
    setLayoutCursor(at);
    setPlaying(false);
    if (l && (time < l.start || time >= l.start + l.duration)) seek(l.start);
    else if (!l) seek(at);
    if (inspectorRef.current) inspectorRef.current.scrollTop = 0;
  }
  async function changeLayout(
    value: Partial<LayoutSegment>,
    override?: LayoutSegment | null,
    resetBackground = false,
  ) {
    if (!p) return;
    const target = override === undefined ? selectedLayout : override;
    if (target) {
      if (time < target.start || time >= target.start + target.duration)
        seek(target.start);
      return edit({
        type: "layoutUpdate", id: target.id, value, resetBackground,
      });
    }
    const at = override === null ? time : layoutCursor;
    const range = layoutGaps(p, Math.max(total, SECOND)).find(
      (g) => at >= g.start && at < g.start + g.duration,
    );
    if (!range) {
      setError("Select a layout section or an empty layout range first.");
      return;
    }
    const id = uid();
    const result = await edit({
      type: "layoutAdd",
      layout: { id, name: "Layout", ...range, ...value },
    });
    if (result?.project) setSelected(id);
    return result;
  }
  async function splitLayout(l: LayoutSegment, at: number) {
    const result = await edit({ type: "layoutSplit", id: l.id, at });
    if (result?.project) {
      const next = evaluateLayout(result.project, at);
      openLayout(next, at);
      seek(at);
    }
  }
  function patchVisual(id: string, value: Partial<Clip>) {
    const c = p?.clips.find((c) => c.id === id);
    const source =
      c?.trackId === "video"
        ? "screen"
        : c?.trackId === "camera"
          ? "camera"
          : null;
    if (source && p) {
      const l = evaluateLayout(p, time);
      const base = l?.[source] || {
        rect: c!.rect,
        crop: c!.crop,
        appearance: c!.appearance,
        fit: c!.fit,
      };
      if (l)
        return edit({
          type: "layoutUpdate",
          id: l.id,
          value: { [source]: { ...base, ...value } },
        });
      return changeLayout({ [source]: { ...base, ...value } }, null);
    }
    return edit({ type: "patch", id, value });
  }
  async function exportVideo() {
    setPlaying(false);
    const result = await send("export", {
      revision: stateRef.current.project?.revision,
    });
    if (result?.delivery && result.projectId === stateRef.current.project?.id) {
      setDelivery(result.delivery);
      setOverview(true);
    }
  }
  useEffect(() => {
    let alive = true;
    setDelivery({ schemaVersion: 1, exports: [], finalExportId: null });
    if (p)
      void send("delivery").then((v) => {
        if (alive && v) setDelivery(v);
      });
    return () => {
      alive = false;
    };
  }, [p?.id]);
  const selectedCaption = p?.captions?.find((c) => c.id === selected);
  const activeScene = sceneId || p?.scenes?.[0]?.id || "";
  const clip = p?.clips.find((c) => c.id === selected);
  const motion = clip?.motionId
    ? p?.motions.find((m) => m.id === clip.motionId)
    : undefined;
  const clock = useRef({ time: 0, start: 0 });
  const playingRef = useRef(playing);
  playingRef.current = playing;
  const busy = !!state.busy || state.capturing;
  async function send(method: string, args: any = {}) {
    try {
      setError("");
      const value = await window.nami.call(method, args);
      if (value?.state?.project !== undefined) {
        stateRef.current = value.state;
        setState(value.state);
      }
      if (value?.project !== undefined) {
        stateRef.current = value;
        setState(value);
      }
      if (method === "projectAction")
        setProjects((await window.nami.call("projects")) || []);
      return value;
    } catch (e) {
      if (
        /AbortError|operation was aborted|Transcription cancelled/i.test(
          String(e),
        )
      )
        return null;
      setError(
        String(e).replace(
          /^Error: Error invoking remote method 'nami:call': Error: /,
          "",
        ),
      );
      return null;
    }
  }
  const edit = (command: Command) =>
    send("edit", { command, revision: stateRef.current.project?.revision });
  useEffect(() => {
    void send("state");
    return window.nami.subscribe((e) => {
      if (e.type === "state") {
        stateRef.current = e.state;
        setState(e.state);
      }
      if (e.type === "takeReady") {
        setHome(false);
        setOverview(false);
        setSelected(e.id);
        setTime(e.time);
        setRight("properties");
        if (e.sceneId) setSceneId(e.sceneId);
        setRecord(true);
      }
      if (e.type === "error") {
        setError(e.message);
        setCountdown(0);
      }
      if (e.type === "capture") {
        setCaptureStatus(e.event);
        if (e.event === "countdown") setCountdown(e.remaining);
        if (e.event === "recording") {
          setCountdown(0);
          setRecord(false);
        }
        if (e.event === "error") setError(e.message);
      }
    });
  }, []);
  useEffect(() => {
    if (!p) return;
    setTime((t) => Math.min(t, duration(p)));
  }, [p?.revision]);
  useEffect(() => {
    setSelected("");
    setTime(0);
    setPlaying(false);
    setWords([]);
    setTranscriptAsset("");
    setSceneId("");
    setOverlayTrack("motion");
  }, [p?.id]);
  useEffect(() => {
    if (!playing) return;
    clock.current = { time, start: performance.now() };
    let frame = 0,
      lastPaint = 0;
    function step() {
      const next =
        clock.current.time +
        ticks(((performance.now() - clock.current.start) / 1000) * previewRate);
      if (next >= total) {
        setTime(total);
        setPlaying(false);
        return;
      }
      if (performance.now() - lastPaint >= 1000 / 30) {
        setTime(next);
        lastPaint = performance.now();
      }
      frame = requestAnimationFrame(step);
    }
    frame = requestAnimationFrame(step);
    return () => cancelAnimationFrame(frame);
  }, [playing, total, previewRate]);
  useEffect(() => {
    if (!timelineScroll.current) return;
    const el = timelineScroll.current,
      x = 144 + seconds(time) * zoom;
    if (x > el.scrollLeft + el.clientWidth - 60 || x < el.scrollLeft + 144)
      el.scrollLeft = Math.max(0, x - 200);
  }, [time, playing, zoom]);
  function seek(t: number) {
    setPlaying(false);
    setTime(Math.max(0, Math.min(total, t)));
  }
  useEffect(() => {
    function key(e: KeyboardEvent) {
      if (
        home ||
        overview ||
        record ||
        projectPicker ||
        showSettings ||
        settingsPanel
      )
        return;
      if (
        (e.target as HTMLElement).matches(
          "input,textarea,select,[role=separator],[contenteditable=true]",
        )
      )
        return;
      if (
        (e.target as HTMLElement).closest(
          "[contenteditable=true],.transcript,.transcript-words,.modal,[role=dialog]",
        )
      )
        return;
      const tool = timelineToolShortcut(
        e,
        !!timelineRef.current?.contains(document.activeElement),
      );
      if (tool) {
        e.preventDefault();
        setTimelineTool(tool);
        return;
      }
      if (busy && e.key !== " ") return;
      if (e.code === "Space") {
        e.preventDefault();
        setPlaying((v) => !v);
      }
      if ((e.metaKey || e.ctrlKey) && e.key === "z") {
        e.preventDefault();
        void send("history", {
          direction: e.shiftKey ? "redo" : "undo",
          revision: stateRef.current.project?.revision,
        });
      }
      if ((e.key === "Backspace" || e.key === "Delete") && selected) {
        e.preventDefault();
        if (selectedLayout) void edit({ type: "layoutRemove", id: selected });
        else if (p?.captions?.some((c) => c.id === selected))
          void edit({ type: "removeCaption", id: selected });
        else void edit({ type: "remove", id: selected });
      }
      if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
        e.preventDefault();
        seek(
          time +
            ticks((e.key === "ArrowLeft" ? -1 : 1) / (p?.canvas.fps || 30)),
        );
      }
      if ((e.metaKey || e.ctrlKey) && e.key === "d" && selected) {
        e.preventDefault();
        void edit(
          selectedLayout
            ? { type: "layoutDuplicate", id: selected }
            : { type: "duplicate", id: selected },
        );
      }
      if (e.key === "s" && selected)
        void edit(
          selectedLayout
            ? { type: "layoutSplit", id: selected, at: time }
            : { type: "split", id: selected, at: time },
        );
    }
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [
    selected,
    selectedLayout,
    busy,
    time,
    home,
    overview,
    record,
    projectPicker,
    showSettings,
    settingsPanel,
  ]);
  useEffect(() => {
    if (state.workspace)
      void send("projects").then((v) => setProjects(v || []));
  }, [home, state.workspace, p?.id, p?.name]);
  async function beginNew(kind: string, folderId: string | null = null) {
    setNewFolder(folderId);
    setIntent(kind);
    setNewName("Untitled video");
    await openPicker();
  }
  async function chooseWorkspace() {
    const s = await send("workspace");
    if (s?.workspace) {
      setProjects((await send("projects")) || []);
      setProjectPicker(true);
    }
  }
  async function openPicker() {
    setProjects((await send("projects")) || []);
    setProjectPicker(true);
  }
  async function create() {
    const v = await send("create", { name: newName });
    if (v) {
      if (newFolder)
        await send("organize", {
          type: "moveProject",
          id: v.project.id,
          parentId: newFolder,
        });
      setProjects((await send("projects")) || []);
      setProjectPicker(false);
      setHome(false);
      setOverview(intent === "edit");
      if (intent === "record") {
        setRecord(true);
        setSources(null);
      }
      if (intent === "import")
        await send("import", { revision: v.project.revision });
      setIntent("edit");
    }
  }
  useEffect(() => {
    if (record) setPlaying(false);
  }, [record]);
  async function loadSources() {
    const v = await send("sources");
    if (v?.event === "error") setError(v.message);
    else if (v) {
      setSources(v);
      if (
        !(sourceKind === "display" ? v.displays : v.windows)?.some(
          (s: any) => String(s.id) === sourceId,
        )
      ) {
        setSourceKind("display");
        setSourceId(String(v.displays?.[0]?.id || ""));
        setRegion(false);
      }
    }
  }
  async function startRecording() {
    setCountdown(3);
    setCaptureStatus("preparing");
    await send("capture", {
      countdownSeconds: 3,
      kind: sourceKind,
      sourceId: Number(sourceId),
      microphone,
      microphoneId,
      systemAudio,
      systemAudioAppPid: systemAudioAppPid
        ? Number(systemAudioAppPid)
        : undefined,
      cameraMirrored,
      sceneId: activeScene,
      cameraId: camera,
      ...(region ? { region: regionRect } : {}),
    });
  }
  const transcriptIds =
    p?.assets
      .filter(
        (a) =>
          a.hasAudio &&
          p.clips.some((c) => c.assetId === a.id) &&
          (!transcriptAsset || a.id === transcriptAsset),
      )
      .map((a) => a.id) || [];
  const transcriptId = transcriptAsset;
  return (
    <div
      className="app"
      style={
        {
          "--left-width": `${tab === "text" && transcriptFocus ? Math.max(380, leftWidth) : leftWidth}px`,
          "--right-width": `${rightWidth}px`,
          "--timeline-height": `${timelineHeight}px`,
        } as React.CSSProperties
      }
    >
      {context && p && (
        <TimelineMenu
          context={context}
          project={p}
          selectedIds={
            multi.includes(context.clipId || "")
              ? multi
              : [context.clipId || ""].filter(Boolean)
          }
          time={time}
          edit={edit}
          close={() => setContext(null)}
        />
      )}
      {showSettings && (
        <SettingsDialog
          workspace={state.workspace}
          busy={busy}
          onClose={() => setShowSettings(false)}
          onWorkspace={chooseWorkspace}
          onModels={() => setSettingsPanel("models")}
          onAgents={() => setSettingsPanel("agents")}
        />
      )}
      {settingsPanel && (
        <div
          className="modal-backdrop"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) setSettingsPanel(null);
          }}
        >
          <section
            className="modal settings-tools-modal"
            role="dialog"
            aria-modal="true"
            aria-label={
              settingsPanel === "models"
                ? "Transcription models"
                : "Agent connections"
            }
            onKeyDown={(e) => {
              e.stopPropagation();
              if (e.key === "Escape") setSettingsPanel(null);
            }}
          >
            <div className="modal-heading">
              <h2>
                {settingsPanel === "models"
                  ? "Transcription models"
                  : "Agent connections"}
              </h2>
              <button
                aria-label="Close settings"
                onClick={() => setSettingsPanel(null)}
              >
                <Icon name="close" />
              </button>
            </div>
            {settingsPanel === "models" ? (
              <TranscriptionTools assetIds={[]} busy={busy} send={send} />
            ) : (
              <AgentSetup
                enabled={state.mcpEnabled}
                workspace={state.workspace}
                send={send}
              />
            )}
            <button
              onClick={() => {
                setSettingsPanel(null);
                setShowSettings(true);
              }}
            >
              Back to settings
            </button>
          </section>
        </div>
      )}
      <header className="topbar">
        <div className="brand">
          <img src="./icon.svg" />
          <span>
            Nami <b>Editor</b>
          </span>
        </div>
        <button
          className="home-button"
          disabled={busy}
          onClick={() => {
            setHome(true);
            setPlaying(false);
          }}
        >
          Projects
        </button>
        <div
          className="top-actions"
          style={{ visibility: home ? "hidden" : undefined }}
        >
          {p && (
            <div className="project-view-tabs">
              <button
                className={overview ? "active" : ""}
                onClick={() => {
                  setOverview(true);
                  setPlaying(false);
                }}
              >
                Overview
              </button>
              <button
                className={!overview ? "active" : ""}
                onClick={() => setOverview(false)}
              >
                Editor
              </button>
            </div>
          )}
          <span className="saved">
            {state.busy || (p ? "Saved locally" : "Local workspace")}
          </span>
          <button
            onClick={() =>
              send("history", { direction: "undo", revision: p?.revision })
            }
            disabled={!state.canUndo || busy}
            title="Undo"
          >
            <Icon name="undo" />
          </button>
          <button
            onClick={() =>
              send("history", { direction: "redo", revision: p?.revision })
            }
            disabled={!state.canRedo || busy}
            title="Redo"
          >
            <span className="flip">
              <Icon name="undo" />
            </span>
          </button>
          <button
            className="export"
            disabled={!p?.clips.length || busy}
            onClick={exportVideo}
          >
            <Icon name="export" /> Export
          </button>
        </div>
      </header>
      <div className="workspace-shell">
        {(home || overview) && (
          <ProjectNavigation
            workspace={state.workspace}
            projects={projects}
            current={home ? undefined : p?.id}
            busy={busy}
            send={send}
            onOpen={async (id) => {
              setPlaying(false);
              if (await send("open", { id })) {
                setHome(false);
                setOverview(true);
              }
            }}
            onNew={(folderId) => beginNew("edit", folderId || null)}
            onHome={() => {
              setHome(true);
              setPlaying(false);
            }}
            onWorkspace={chooseWorkspace}
            onSettings={() => setShowSettings(true)}
          />
        )}
        <div className="document-area">
          {error && (
            <div className="error" role="alert">
              <span>{error}</span>
              <button onClick={() => setError("")}>
                <Icon name="close" />
              </button>
            </div>
          )}
          {state.capturing && (
            <div className="capture-banner">
              <span className="record-dot" />{" "}
              {captureStatus === "paused"
                ? "Recording paused"
                : ["saving", "done"].includes(captureStatus)
                  ? "Saving recording…"
                  : countdown
                    ? "Preparing recording…"
                    : "Recording selected sources"}
              <button
                disabled={
                  !!countdown || ["saving", "done"].includes(captureStatus)
                }
                onClick={() =>
                  send("captureControl", {
                    action: captureStatus === "paused" ? "resume" : "pause",
                  })
                }
              >
                {captureStatus === "paused" ? "Resume" : "Pause"}
              </button>
              <button
                className="primary"
                onClick={() => send("captureControl", { action: "stop" })}
              >
                Stop & save take
              </button>
            </div>
          )}
          {home && (
            <main className="projects-home">
              <div className="home-heading">
                <div>
                  <h1>Your videos</h1>
                  <p>
                    {state.workspace
                      ? state.workspace.split("/").at(-1)
                      : "Choose where your projects live."}
                  </p>
                </div>
                <button onClick={chooseWorkspace}>
                  <Icon name="folder" />{" "}
                  {state.workspace ? "Change workspace" : "Choose workspace"}
                </button>
              </div>
              <div className="home-create">
                <button
                  disabled={!state.workspace}
                  onClick={() => beginNew("record")}
                >
                  <Icon name="record" size={26} />
                  <strong>Record a video</strong>
                  <span>Screen, camera & audio</span>
                </button>
                <button
                  disabled={!state.workspace}
                  onClick={() => beginNew("import")}
                >
                  <Icon name="plus" size={26} />
                  <strong>Import media</strong>
                  <span>Start with your clips</span>
                </button>
                <button
                  disabled={!state.workspace}
                  onClick={() => beginNew("edit")}
                >
                  <Icon name="motion" size={26} />
                  <strong>Blank project</strong>
                  <span>Build on your timeline</span>
                </button>
              </div>
              <h2>Projects</h2>
              <div className="project-grid">
                {projects.map((project) => (
                  <button
                    key={project.id}
                    className="project-tile"
                    onClick={async () => {
                      if (await send("open", { id: project.id })) {
                        setHome(false);
                        setOverview(true);
                      }
                    }}
                  >
                    <div className="project-cover">
                      <Icon name="media" size={36} />
                    </div>
                    <strong>{project.name}</strong>
                    <span>Open project →</span>
                  </button>
                ))}
              </div>
              {!projects.length && (
                <p className="home-empty">Your videos will appear here.</p>
              )}
            </main>
          )}
          {!home && overview && p && (
            <ProjectOverview
              project={p}
              delivery={delivery}
              busy={busy}
              previewURL={(r) => `nami-media://export/${r.id}`}
              onEdit={() => setOverview(false)}
              onExport={exportVideo}
              onReveal={(r) => void send("revealExport", { id: r.id })}
              onMarkFinal={async (id) => {
                const v = await send("setFinalExport", { projectId: p.id, id });
                if (v) {
                  if (stateRef.current.project?.id === p.id) setDelivery(v);
                } else throw new Error("Final selection was not saved");
              }}
            />
          )}
          <div
            className={`editor-body ${tab === "text" && transcriptFocus ? "transcript-focus" : ""}`}
            style={{ display: home || overview ? "none" : undefined }}
          >
            <nav className="editor-rail" aria-label="Editor panels">
              {[
                ["canvas", "Canvas", "canvas"],
                ["layout", "Layout", "layout"],
                ["properties", "Clip", "media"],
                ["media", "Media", "folder"],
                ["motion", "Overlays", "motion"],
                ["review", "Review", "comment"],
                ["agent", "Agents", "agent"],
              ].map(([id, label, icon]) => (
                <button
                  key={id}
                  aria-pressed={right === id}
                  onClick={() => {
                    setTranscriptFocus(false);
                    if (id === "layout")
                      openLayout(selectedLayout || activeLayout, time);
                    else setRight(id);
                  }}
                >
                  <Icon name={icon} />
                  <span>{label}</span>
                </button>
              ))}
              <button
                className="rail-settings"
                aria-label="Settings"
                title="Settings"
                onClick={() => setShowSettings(true)}
              >
                ⚙
              </button>
            </nav>
            <aside className="library transcript-library">
              <div className="panel-heading">
                <h2>TRANSCRIPT</h2>
              </div>
              {tab === "text" && (
                <>
                  <div className="transcript-view-toolbar">
                    <select
                      aria-label="Transcript view"
                      value={transcriptMode}
                      onChange={(e) => setTranscriptMode(e.target.value as any)}
                    >
                      <option value="paragraph">Paragraph view</option>
                      <option value="words">Word view</option>
                    </select>
                    <button
                      aria-label={
                        transcriptFocus
                          ? "Restore editor panels"
                          : "Expand transcript"
                      }
                      title={
                        transcriptFocus
                          ? "Restore editor panels"
                          : "Expand transcript"
                      }
                      onClick={() => setTranscriptFocus((v) => !v)}
                    >
                      <svg
                        width="16"
                        height="16"
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="1.5"
                      >
                        <rect x="3" y="4" width="18" height="16" rx="2" />
                        <path d="M10 4v16" />
                        {transcriptFocus ? (
                          <path d="m16 9-3 3 3 3" />
                        ) : (
                          <path d="m14 9 3 3-3 3" />
                        )}
                      </svg>
                    </button>
                  </div>
                  <div className="transcript-source-tools">
                    <select
                      aria-label="Transcript sources"
                      value={transcriptAsset}
                      onChange={(e) => {
                        setTranscriptAsset(e.target.value);
                        setWords([]);
                      }}
                    >
                      <option value="">All timeline audio</option>
                      {p?.assets
                        .filter(
                          (a) =>
                            a.hasAudio &&
                            p.clips.some((c) => c.assetId === a.id),
                        )
                        .map((a) => (
                          <option key={a.id} value={a.id}>
                            {a.name}
                          </option>
                        ))}
                    </select>
                    <details className="transcript-model-disclosure">
                      <summary>Transcribe</summary>
                      <div className="transcript-tools">
                        <TranscriptionTools
                          assetIds={transcriptIds}
                          busy={busy}
                          send={send}
                        />
                        <button
                          title="Select a source above to import its transcript"
                          disabled={!transcriptId || busy}
                          onClick={() =>
                            send("transcriptImport", {
                              assetId: transcriptId,
                              revision: p?.revision,
                            })
                          }
                        >
                          Import transcript JSON
                        </button>
                      </div>
                    </details>
                  </div>
                  {p && p.transcript.length > 0 && <SpeechTimingCheck
                    assetIds={transcriptIds} busy={busy} send={send}
                    missing={p.assets.some(a => transcriptIds.includes(a.id) && !a.speech)}
                  />}
                  {p && (
                    <TranscriptWords
                      project={p}
                      assetIds={transcriptIds}
                      mode={transcriptMode}
                      time={time}
                      selected={words}
                      onSelect={setWords}
                      seek={seek}
                      edit={edit}
                      disabled={busy}
                    />
                  )}
                  <div className="transcript-footer">
                    {p && <CaptionTools project={p} assetIds={transcriptIds} busy={busy} edit={edit} />}
                    <button
                      className="primary transcript-cut"
                      disabled={!words.length || busy}
                      onClick={async () => {
                        await edit({ type: "cutWords", ids: words });
                        setWords([]);
                      }}
                    >
                      <Icon name="cut" /> Cut{" "}
                      {words.length ? `${words.length} words` : "selection"}
                    </button>
                  </div>
                </>
              )}
            </aside>
            <Splitter
              label="Transcript panel width"
              reverse
              value={leftWidth}
              min={210}
              max={Math.min(420, window.innerWidth - rightWidth - 350)}
              onChange={(v) => {
                setLeftWidth(v);
                localStorage.setItem("leftWidth", String(v));
              }}
            />
            <main className="viewer">
              <div className="viewer-toolbar">
                <div>
                  <span className="breadcrumb">PROJECT</span>
                  <span>{p ? "Edit" : "Welcome"}</span>
                </div>
                <div>
                  <button
                    className={review ? "selected-tool" : ""}
                    onClick={() => {
                      setReview((v) => !v);
                      setRight("review");
                    }}
                    disabled={!p}
                  >
                    <Icon name="comment" /> Review
                  </button>
                  <select
                    aria-label="Canvas preset"
                    disabled={!p || busy}
                    value={p ? `${p.canvas.width}x${p.canvas.height}` : ""}
                    onChange={(e) => {
                      if (e.target.value === "custom") {
                        setRight("canvas");
                        return;
                      }
                      const [width, height] = e.target.value
                        .split("x")
                        .map(Number);
                      void edit({ type: "canvas", value: { width, height } });
                    }}
                  >
                    <option
                      value={p ? `${p.canvas.width}x${p.canvas.height}` : ""}
                    >
                      {p ? `${p.canvas.width} × ${p.canvas.height}` : "Canvas"}
                    </option>
                    {[
                      "1920x1080",
                      "1080x1920",
                      "1080x1080",
                      "1080x1350",
                      "2560x1440",
                    ]
                      .filter(
                        (v) => v !== `${p?.canvas.width}x${p?.canvas.height}`,
                      )
                      .map((v) => (
                        <option key={v} value={v}>
                          {v.replace("x", " × ")}
                        </option>
                      ))}
                    <option value="custom">Custom dimensions…</option>
                  </select>
                </div>
              </div>
              <div className="preview-well" ref={well}>
                {p ? (
                  <div
                    className={`stage ${review ? "reviewing" : ""}`}
                    style={{
                      width: Math.min(
                        wellSize.width,
                        (wellSize.height * p.canvas.width) / p.canvas.height,
                      ),
                      height: Math.min(
                        wellSize.height,
                        (wellSize.width * p.canvas.height) / p.canvas.width,
                      ),
                      background: canvasBackground(canvas!),
                      backgroundSize: "cover",
                      backgroundPosition: "center",
                    }}
                    onClick={(e) => {
                      if (!review) return;
                      const r = e.currentTarget.getBoundingClientRect();
                      setPoint({
                        x: (e.clientX - r.left) / r.width,
                        y: (e.clientY - r.top) / r.height,
                      });
                      setRight("review");
                    }}
                  >
                    <Preview
                      project={p}
                      time={time}
                      playing={playing}
                      previewRate={previewRate}
                      selected={selected}
                      disabled={review || playing || busy}
                      patch={patchVisual}
                      select={(id) => {
                        if (!review) setSelected(id);
                      }}
                    />
                    {!p.clips.length && (
                      <div className="stage-empty">
                        <img src="./icon.svg" />
                        <h2>Start with a take.</h2>
                        <p>Record your screen or bring in a clip.</p>
                        <div>
                          <button
                            className="primary"
                            onClick={() => setRecord(true)}
                          >
                            <Icon name="record" /> Record video
                          </button>
                          <button
                            onClick={() =>
                              send("import", { revision: p.revision })
                            }
                          >
                            Import media
                          </button>
                        </div>
                      </div>
                    )}
                    {review && point && (
                      <span
                        className="review-pin"
                        style={{
                          left: `${point.x * 100}%`,
                          top: `${point.y * 100}%`,
                        }}
                      >
                        +
                      </span>
                    )}
                    {review &&
                      p.comments
                        .filter(
                          (c) =>
                            !c.resolved &&
                            c.point &&
                            Math.abs(c.time - time) < SECOND,
                        )
                        .map((c, i) => (
                          <button
                            key={c.id}
                            className="review-pin"
                            style={{
                              left: `${c.point!.x * 100}%`,
                              top: `${c.point!.y * 100}%`,
                            }}
                            title={c.text}
                          >
                            {i + 1}
                          </button>
                        ))}
                  </div>
                ) : (
                  <div className="welcome">
                    <img src="./icon.svg" />
                    <span className="eyebrow">NAMI EDITOR</span>
                    <h1>
                      From first take
                      <br />
                      to final thought.
                    </h1>
                    <p>A home for your recordings, edits and motion.</p>
                    <button
                      className="primary"
                      onClick={state.workspace ? openPicker : chooseWorkspace}
                    >
                      <Icon name="folder" />
                      {state.workspace
                        ? "Create or open a project"
                        : "Choose a workspace"}
                    </button>
                    <small>Your files stay in a folder you choose.</small>
                  </div>
                )}
              </div>
              <div className="transport">
                <span className="transport-hint">
                  {review
                    ? "Click the frame to place feedback"
                    : "Space to play · S to split"}
                </span>
                <div className="playback">
                  <button
                    onClick={() => seek(0)}
                    disabled={!total}
                    title="Back to start"
                  >
                    |◀
                  </button>
                  <button
                    className="play"
                    disabled={!total}
                    onClick={() => {
                      if (time >= total) setTime(0);
                      setPlaying((v) => !v);
                    }}
                    aria-label={playing ? "Pause" : "Play"}
                  >
                    <Icon name={playing ? "pause" : "play"} />
                  </button>
                  <span>
                    {timecode(time)} <i>/ {timecode(total)}</i>
                  </span>
                </div>
                <select
                  className="preview-speed"
                  aria-label="Preview playback speed"
                  title="Preview speed (does not change the export)"
                  value={previewRate}
                  onChange={(e) => setPreviewRate(Number(e.target.value))}
                >
                  {[0.25, 0.5, 0.75, 1, 1.25, 1.5, 2, 3, 4].map((v) => (
                    <option key={v} value={v}>
                      {v}×
                    </option>
                  ))}
                </select>
              </div>
            </main>
            {!(transcriptFocus && tab === "text") && (
              <Splitter
                label="Layout panel width"
                value={rightWidth}
                min={230}
                max={Math.min(400, window.innerWidth - leftWidth - 350)}
                onChange={(v) => {
                  setRightWidth(v);
                  localStorage.setItem("rightWidth", String(v));
                }}
              />
            )}
            <aside
              className="inspector"
              ref={inspectorRef}
              style={{
                display: transcriptFocus && tab === "text" ? "none" : undefined,
              }}
            >
              {!["layout", "canvas"].includes(right) && (
                <div className="panel-heading">
                  <h2>
                    {
                      {
                        properties: "CLIP",
                        media: "PROJECT MEDIA",
                        motion: "OVERLAYS",
                        agent: "AGENTS",
                        review: "REVIEW",
                      }[right]
                    }
                  </h2>
                </div>
              )}
              {right === "properties" &&
                (selectedCaption ? (
                  <div className="inspector-content" key={selectedCaption.id}>
                    <h3>Caption</h3>
                    <textarea
                      aria-label="Caption text"
                      defaultValue={selectedCaption.text}
                      onBlur={(e) => {
                        if (e.target.value !== selectedCaption.text)
                          void edit({
                            type: "caption",
                            id: selectedCaption.id,
                            value: { text: e.target.value },
                          });
                      }}
                    />
                    <Field
                      label="Start (s)"
                      value={seconds(selectedCaption.start)}
                      onSave={(v) =>
                        edit({
                          type: "caption",
                          id: selectedCaption.id,
                          value: { start: ticks(v) },
                        })
                      }
                    />
                    <Field
                      label="Duration (s)"
                      value={seconds(selectedCaption.duration)}
                      onSave={(v) =>
                        edit({
                          type: "caption",
                          id: selectedCaption.id,
                          value: { duration: ticks(v) },
                        })
                      }
                    />
                    <button
                      onClick={() =>
                        edit({ type: "removeCaption", id: selectedCaption.id })
                      }
                    >
                      Remove caption
                    </button>
                  </div>
                ) : clip ? (
                  <div className="inspector-content" key={clip.id}>
                    <span className="section-label">
                      {motion ? "EDITABLE COMPOSITION" : "SELECTED CLIP"}
                    </span>
                    <h3>{clip.name}</h3>
                    {(clip.motionId ||
                      p?.assets.find((a) => a.id === clip.assetId)?.kind !==
                        "audio") && (
                      <label className="form-label">
                        Track
                        <select
                          value={clip.trackId}
                          onChange={(e) =>
                            edit({
                              type: "patch",
                              id: clip.id,
                              value: { trackId: e.target.value },
                            })
                          }
                        >
                          {p?.tracks
                            .filter((t) =>
                              clip.motionId
                                ? t.kind === "motion"
                                : t.kind !== "audio",
                            )
                            .map((t) => (
                              <option key={t.id} value={t.id}>
                                {t.name}
                              </option>
                            ))}
                        </select>
                      </label>
                    )}
                    <label className="form-label">
                      Speed
                      <select
                        value={clip.speed ?? 1}
                        onChange={(e) =>
                          edit({
                            type: "speed",
                            id: clip.id,
                            speed: Number(e.target.value),
                            wholeTake: wholeTakeSpeed,
                          })
                        }
                      >
                        {[0.25, 0.5, 0.75, 1, 1.25, 1.5, 2, 3, 4].map((v) => (
                          <option key={v} value={v}>
                            {v}×
                          </option>
                        ))}
                      </select>
                    </label>
                    {p?.assets.find((a) => a.id === clip.assetId)?.takeId && (
                      <label className="checkbox">
                        <input
                          type="checkbox"
                          checked={wholeTakeSpeed}
                          onChange={(e) => setWholeTakeSpeed(e.target.checked)}
                        />
                        Apply speed to whole take
                      </label>
                    )}
                    <button
                      onClick={() => edit({ type: "duplicate", id: clip.id })}
                    >
                      Duplicate clip
                    </button>
                    <div className="field-grid">
                      <Field
                        label="Start (s)"
                        value={seconds(clip.start)}
                        onSave={(v) =>
                          edit({
                            type: "patch",
                            id: clip.id,
                            value: { start: ticks(v) },
                          })
                        }
                      />
                      <Field
                        label="Duration (s)"
                        value={seconds(clip.duration)}
                        onSave={(v) =>
                          edit({
                            type: "patch",
                            id: clip.id,
                            value: { duration: ticks(v) },
                          })
                        }
                      />
                      <Field
                        label="Source in (s)"
                        value={seconds(clip.in)}
                        onSave={(v) =>
                          edit({
                            type: "patch",
                            id: clip.id,
                            value: { in: ticks(v) },
                          })
                        }
                      />
                      <Field
                        label="Volume"
                        value={clip.volume}
                        onSave={(v) =>
                          edit({
                            type: "patch",
                            id: clip.id,
                            value: { volume: v },
                          })
                        }
                      />
                    </div>
                    <label className="checkbox">
                      <input
                        type="checkbox"
                        checked={clip.muted}
                        onChange={(e) =>
                          edit({
                            type: "patch",
                            id: clip.id,
                            value: { muted: e.target.checked },
                          })
                        }
                      />{" "}
                      Mute clip
                    </label>
                    <div className="divider" />
                    <span className="section-label">POSITION & SIZE (%)</span>
                    <div className="field-grid">
                      {(["x", "y", "width", "height"] as const).map((key) => (
                        <Field
                          key={key}
                          label={key}
                          value={Math.round(clip.rect[key] * 1000) / 10}
                          onSave={(v) =>
                            edit({
                              type: "patch",
                              id: clip.id,
                              value: { rect: { ...clip.rect, [key]: v / 100 } },
                            })
                          }
                        />
                      ))}
                    </div>
                    <label className="form-label">
                      Fit
                      <select
                        value={clip.fit}
                        onChange={(e) =>
                          edit({
                            type: "patch",
                            id: clip.id,
                            value: {
                              fit: e.target.value as "contain" | "cover",
                            },
                          })
                        }
                      >
                        <option value="contain">Fit inside</option>
                        <option value="cover">Fill & crop</option>
                      </select>
                    </label>
                    {motion && (
                      <>
                        <div className="divider" />
                        <span className="section-label">MOTION PARAMETERS</span>
                        {Object.entries(motion.parameters).map(
                          ([key, value]) => (
                            <label className="form-label" key={key}>
                              {key}
                              <input
                                key={motion.id + key + motion.revision}
                                defaultValue={String(value)}
                                onBlur={(e) => {
                                  if (e.target.value !== String(value))
                                    void edit({
                                      type: "motionUpdate",
                                      id: motion.id,
                                      parameters: { [key]: e.target.value },
                                    });
                                }}
                              />
                            </label>
                          ),
                        )}
                        <button
                          onClick={() =>
                            send("saveTemplate", { id: motion.id })
                          }
                        >
                          Save as template…
                        </button>
                      </>
                    )}
                    <div className="divider" />
                    <button
                      className="danger"
                      onClick={() => edit({ type: "remove", id: clip.id })}
                    >
                      <Icon name="trash" /> Remove from timeline
                    </button>
                  </div>
                ) : (
                  <div className="empty-inspector">
                    <Icon name="media" size={28} />
                    <p>Select a clip to adjust it.</p>
                  </div>
                ))}
              {right === "canvas" && p && (
                <CanvasPanel
                  project={p}
                  time={time}
                  send={send}
                  edit={edit}
                  busy={busy}
                />
              )}
              {right === "layout" && p && (
                <LayoutPanel
                  key={p.id + ":" + (selectedLayout?.id || layoutStart)}
                  project={p}
                  target={layoutTarget}
                  start={layoutStart}
                  end={layoutEnd}
                  workspace={state.workspace}
                  send={send}
                  edit={edit}
                  busy={busy || layoutEnd <= layoutStart}
                  change={(value, reset) => changeLayout(value, undefined, reset)}
                  resetBackground={async () => {
                    if (selectedLayout)
                      return edit({
                        type: "layoutBackgroundReset",
                        id: selectedLayout.id,
                      });
                  }}
                />
              )}
              {right === "media" && (
                <>
                  <div className="library-actions">
                    <button
                      className="primary"
                      disabled={!p || busy}
                      onClick={() => {
                        setRecord(true);
                        setSources(null);
                      }}
                    >
                      <Icon name="record" /> Record
                    </button>
                    <button
                      disabled={!p || busy}
                      onClick={() => send("import", { revision: p?.revision })}
                    >
                      <Icon name="plus" /> Import
                    </button>
                  </div>
                  {p && (
                    <Scenes
                      compact
                      project={p}
                      selected={activeScene}
                      onSelect={setSceneId}
                      onRecord={() => {
                        setRecord(true);
                        setSources(null);
                      }}
                      edit={edit}
                      busy={busy}
                    />
                  )}
                  <div className="section-label">
                    ALL SOURCES <span>{p?.takes.length || 0} takes</span>
                  </div>
                  <div className="asset-list">
                    {p?.assets.map((a) => (
                      <button
                        className="asset-card"
                        key={a.id}
                        onClick={() => {
                          const c = p.clips.find((c) => c.assetId === a.id);
                          if (c) {
                            setSelected(c.id);
                            seek(c.start);
                          }
                        }}
                        onDoubleClick={() =>
                          edit({ type: "insert", assetId: a.id })
                        }
                      >
                        <div className={`asset-thumb ${a.kind}`}>
                          {a.kind === "video" ? (
                            <video
                              src={mediaURL(a.id)}
                              preload="metadata"
                              muted
                            />
                          ) : a.kind === "image" ? (
                            <img src={mediaURL(a.id)} />
                          ) : (
                            <Icon name="audio" size={26} />
                          )}
                          <span className="asset-duration">
                            {timecode(a.duration)}
                          </span>
                        </div>
                        <strong>{a.name}</strong>
                        <small>
                          {a.width
                            ? `${a.width} × ${a.height}`
                            : "Audio source"}
                          {a.takeId ? " · Take" : ""}
                        </small>
                      </button>
                    ))}
                    {!p?.assets.length && (
                      <div className="empty-library">
                        <Icon name="media" size={30} />
                        <p>Your recordings and imports live here.</p>
                      </div>
                    )}
                  </div>
                </>
              )}
              {right === "motion" && (
                <>
                  <div className="library-connect">
                    <button
                      disabled={!state.workspace || busy}
                      onClick={async () => {
                        const result = await send("library");
                        if (result) {
                          const last = result.libraries?.at(-1);
                          if (last && !last.templates.length)
                            setError(
                              "No motion templates found. Select a folder containing template.json and index.html. Brand guidance files remain available to your agent.",
                            );
                        }
                      }}
                    >
                      <Icon name="folder" size={14} /> Add folder
                    </button>
                  </div>
                  <label className="overlay-choice">
                    Add to
                    <select
                      value={overlayTrack}
                      onChange={(e) => setOverlayTrack(e.target.value)}
                    >
                      {p?.tracks
                        .filter((t) => t.kind === "motion")
                        .map((t) => (
                          <option key={t.id} value={t.id}>
                            {t.name}
                          </option>
                        ))}
                    </select>
                  </label>
                  <div className="template-list">
                    {state.templates.map((t) => (
                      <TemplateCard
                        key={t.id}
                        template={t}
                        disabled={!p || busy}
                        onAdd={async () => {
                          const v = await send("motion", {
                            templateId: t.id,
                            trackId: overlayTrack,
                            start: time,
                            revision: p?.revision,
                          });
                          if (v?.project) {
                            setSelected(v.project.clips.at(-1).id);
                            setRight("properties");
                          }
                        }}
                      />
                    ))}
                  </div>
                  <details className="template-help">
                    <summary>Using templates</summary>
                    <p>
                      Add a motion to the timeline, select it and change its
                      text, colour or timing in Clip. Save as template keeps a
                      reusable copy in a folder you choose. Folder templates
                      contain template.json and index.html.
                    </p>
                  </details>
                  <div className="library-footer">
                    {state.libraries?.map((l) => (
                      <div key={l.path} title={l.path}>
                        {l.path.split("/").at(-1)}
                      </div>
                    ))}
                  </div>
                </>
              )}
              {right === "agent" && (
                <AgentSetup
                  enabled={state.mcpEnabled}
                  workspace={state.workspace}
                  send={send}
                />
              )}
              {right === "review" && (
                <div className="review-panel">
                  <div className="review-compose">
                    <span className="section-label">
                      FEEDBACK AT {timecode(time)}
                    </span>
                    <p>
                      {point
                        ? "Position pinned on the frame."
                        : "Enable Review and click the frame to pin a position."}
                    </p>
                    <textarea
                      placeholder="What should change here?"
                      value={comment}
                      onChange={(e) => setComment(e.target.value)}
                      rows={3}
                    />
                    <button
                      className="primary"
                      disabled={!p || !comment.trim() || busy}
                      onClick={async () => {
                        await edit({
                          type: "comment",
                          comment: {
                            text: comment.trim(),
                            time,
                            itemId: clip?.id,
                            sourceTime: clip
                              ? clip.in +
                                Math.round(
                                  Math.max(0, time - clip.start) *
                                    (clip.speed ?? 1),
                                )
                              : undefined,
                            point,
                          },
                        });
                        setComment("");
                        setPoint(undefined);
                      }}
                    >
                      Add feedback
                    </button>
                  </div>
                  <div className="comments">
                    {p?.comments.map((c) => (
                      <article
                        key={c.id}
                        className={c.resolved ? "resolved" : ""}
                      >
                        <div>
                          <button onClick={() => seek(c.time)}>
                            {timecode(c.time)}
                            {c.point ? " · Pinned" : ""}
                          </button>
                          <button
                            title={c.resolved ? "Reopen" : "Resolve"}
                            onClick={() => edit({ type: "resolve", id: c.id })}
                          >
                            <Icon name="check" size={14} />
                          </button>
                        </div>
                        <p>{c.text}</p>
                        <small>
                          {c.resolved ? "Resolved" : "Ready for your agent"} · r
                          {c.revision}
                        </small>
                      </article>
                    ))}
                  </div>
                </div>
              )}
            </aside>
          </div>
          {!home && !overview && (
            <Splitter
              label="Timeline height"
              value={timelineHeight}
              min={160}
              max={Math.min(500, window.innerHeight - 370)}
              vertical
              reverse
              onChange={(v) => {
                setTimelineHeight(v);
                localStorage.setItem("timelineHeight", String(v));
              }}
            />
          )}
          <section
            className={`timeline tool-${timelineTool}`}
            ref={timelineRef}
            tabIndex={0}
            onMouseDownCapture={(e) => {
              if (
                !(e.target as HTMLElement).closest(
                  "input,select,textarea,button",
                )
              )
                e.currentTarget.focus({ preventScroll: true });
            }}
            style={{ display: home || overview ? "none" : undefined }}
          >
            <div className="timeline-toolbar">
              <div>
                <div
                  className="timeline-tools"
                  role="group"
                  aria-label="Timeline tool"
                >
                  <button
                    title="Select (Ctrl+A)"
                    aria-label="Select tool"
                    aria-pressed={timelineTool === "select"}
                    onClick={() => setTimelineTool("select")}
                  >
                    <Icon name="pointer" size={16} />
                  </button>
                  <button
                    title="Blade (Ctrl+B or ⌘B)"
                    aria-label="Blade tool"
                    aria-pressed={timelineTool === "blade"}
                    onClick={() => setTimelineTool("blade")}
                  >
                    <Icon name="cut" size={16} />
                  </button>
                </div>
                <button
                  disabled={!p || busy}
                  onClick={() => edit({ type: "overlayTrack" })}
                >
                  ＋ Overlay
                </button>
                <button
                  disabled={!p?.captions?.length || busy}
                  className={p?.captionsEnabled !== false ? "cc-enabled" : ""}
                  onClick={() =>
                    edit({
                      type: "captionsEnabled",
                      enabled: p?.captionsEnabled === false,
                    })
                  }
                >
                  {p?.captionsEnabled === false
                    ? "Show captions"
                    : "Hide captions"}
                </button>
                <span className="muted">{p?.clips.length || 0} clips</span>
                <button
                  disabled={(!clip && !selectedLayout) || busy}
                  onClick={() =>
                    selectedLayout
                      ? splitLayout(selectedLayout, time)
                      : edit({ type: "split", id: selected, at: time })
                  }
                >
                  Split at playhead
                </button>
                <button
                  disabled={(!clip && !selectedLayout) || busy}
                  onClick={() =>
                    edit(
                      selectedLayout
                        ? { type: "layoutRemove", id: selected }
                        : { type: "remove", id: selected },
                    )
                  }
                >
                  <Icon name="trash" size={15} />
                </button>
              </div>
              <div>
                <span className="muted">Zoom</span>
                <input
                  type="range"
                  aria-label="Timeline zoom"
                  min="15"
                  max="150"
                  value={zoom}
                  onChange={(e) => setZoom(Number(e.target.value))}
                />
                <button
                  disabled={!p || busy}
                  className={rangeIn !== null ? "active" : ""}
                  onClick={() => setRangeIn(time)}
                >
                  Mark in
                </button>
                <button
                  disabled={rangeIn === null || time <= rangeIn || busy}
                  onClick={() => {
                    if (rangeIn !== null)
                      void edit({
                        type: "cutRange",
                        start: rangeIn,
                        end: time,
                        ripple: true,
                      });
                    setRangeIn(null);
                  }}
                >
                  Cut to playhead
                </button>
                {rangeIn !== null && (
                  <button title="Clear range" onClick={() => setRangeIn(null)}>
                    ×
                  </button>
                )}
                <span className="revision">
                  {p ? `r${p.revision}` : "No project"}
                </span>
              </div>
            </div>
            <div
              className="timeline-scroll"
              ref={timelineScroll}
              onScroll={(e) => {
                if (layoutScroll.current)
                  layoutScroll.current.scrollLeft = e.currentTarget.scrollLeft;
              }}
            >
              <div
                className="timeline-content"
                style={{ width: timelineWidth }}
              >
                <div
                  className="ruler"
                  onClick={(e) =>
                    seek(
                      ticks(
                        (e.clientX -
                          e.currentTarget.getBoundingClientRect().left -
                          144) /
                          zoom,
                      ),
                    )
                  }
                >
                  <span className="track-label">TRACKS</span>
                  {Array.from(
                    { length: Math.ceil(Math.max(seconds(total), 12) / 2) + 1 },
                    (_, i) => (
                      <span
                        className="tick"
                        key={i}
                        style={{ left: 144 + i * 2 * zoom }}
                      >
                        {timecode(ticks(i * 2)).slice(0, 5)}
                      </span>
                    ),
                  )}
                </div>
                {!!p?.captions?.length && (
                  <div className="track track-captions">
                    <div className="track-label">CC Captions</div>
                    {p.captions.map((c) => (
                      <TimelineClip
                        key={c.id}
                        cutMode={timelineTool === "blade"}
                        clip={{
                          id: c.id,
                          name: c.text,
                          start: c.start,
                          duration: c.duration,
                          in: 0,
                          trackId: "captions",
                          rect: { x: 0, y: 0, width: 1, height: 1 },
                          fit: "contain",
                          volume: 0,
                          muted: true,
                        }}
                        zoom={zoom}
                        selected={selected === c.id}
                        disabled={busy}
                        onSelect={() => {
                          setSelected(c.id);
                          setRight("properties");
                        }}
                        onSeek={seek}
                        onPatch={(v) =>
                          edit({
                            type: "caption",
                            id: c.id,
                            value: {
                              ...(v.start !== undefined
                                ? { start: v.start }
                                : {}),
                              ...(v.duration !== undefined
                                ? { duration: v.duration }
                                : {}),
                            },
                          })
                        }
                      />
                    ))}
                  </div>
                )}
                {(
                  p?.tracks || [
                    { id: "video", name: "Screen", kind: "video" },
                    { id: "camera", name: "Camera", kind: "video" },
                    { id: "motion", name: "Overlay 1", kind: "motion" },
                    { id: "audio", name: "Audio", kind: "audio" },
                  ]
                )
                  .filter(
                    (track) =>
                      track.id !== "audio" ||
                      p?.clips.some((c) => c.trackId === "audio"),
                  )
                  .map((track) => (
                    <div
                      className={`track track-${track.kind}`}
                      key={track.id}
                      data-track-id={track.id}
                      onContextMenu={(e) => {
                        e.preventDefault();
                        setContext({
                          x: e.clientX,
                          y: e.clientY,
                          trackId: track.id,
                        });
                      }}
                      onClick={(e) => {
                        if (e.target === e.currentTarget)
                          seek(
                            ticks(
                              (e.clientX -
                                e.currentTarget.getBoundingClientRect().left -
                                144) /
                                zoom,
                            ),
                          );
                      }}
                    >
                      <div className="track-label">
                        <Icon
                          name={
                            track.kind === "motion"
                              ? "motion"
                              : track.kind === "audio"
                                ? "audio"
                                : "media"
                          }
                          size={14}
                        />
                        <span>{track.name}</span>
                        <div className="track-buttons">
                          <button
                            title={track.muted ? "Unmute track" : "Mute track"}
                            className={track.muted ? "active" : ""}
                            disabled={busy}
                            onClick={() =>
                              edit({
                                type: "track",
                                id: track.id,
                                value: { muted: !track.muted },
                              })
                            }
                          >
                            M
                          </button>
                          {track.kind !== "audio" && (
                            <button
                              title={track.hidden ? "Show track" : "Hide track"}
                              className={track.hidden ? "active" : ""}
                              disabled={busy}
                              onClick={() =>
                                edit({
                                  type: "track",
                                  id: track.id,
                                  value: { hidden: !track.hidden },
                                })
                              }
                            >
                              {track.hidden ? "○" : "◉"}
                            </button>
                          )}
                        </div>
                      </div>
                      {p?.clips
                        .filter((c) => c.trackId === track.id)
                        .map((c) => (
                          <TimelineClip
                            key={c.id}
                            clip={c}
                            cutMode={timelineTool === "blade"}
                            fps={p.canvas.fps}
                            onCut={(at) =>
                              edit({ type: "split", id: c.id, at })
                            }
                            asset={p.assets.find((a) => a.id === c.assetId)}
                            sourceDuration={
                              c.motionId
                                ? p.motions.find((m) => m.id === c.motionId)
                                    ?.duration
                                : p.assets.find((a) => a.id === c.assetId)
                                      ?.kind === "image"
                                  ? Infinity
                                  : p.assets.find((a) => a.id === c.assetId)
                                      ?.duration
                            }
                            zoom={zoom}
                            selected={
                              c.id === selected ||
                              multi.includes(c.id) ||
                              (!!c.linkId && c.linkId === clip?.linkId)
                            }
                            disabled={busy}
                            onContextMenu={(e) => {
                              e.preventDefault();
                              e.stopPropagation();
                              setSelected(c.id);
                              setContext({
                                x: e.clientX,
                                y: e.clientY,
                                clipId: c.id,
                              });
                            }}
                            onSelect={(add) => {
                              setMulti(
                                add
                                  ? Array.from(
                                      new Set(
                                        [...multi, selected, c.id].filter(
                                          Boolean,
                                        ),
                                      ),
                                    )
                                  : [],
                              );
                              setSelected(c.id);
                              setRight("properties");
                            }}
                            onSeek={seek}
                            onPatch={(value) =>
                              edit({ type: "patch", id: c.id, value })
                            }
                          />
                        ))}
                    </div>
                  ))}
                {rangeIn !== null && (
                  <div
                    className="timeline-range"
                    style={{
                      left: 144 + seconds(Math.min(rangeIn, time)) * zoom,
                      width: seconds(Math.abs(time - rangeIn)) * zoom,
                    }}
                  />
                )}
                <div
                  className="playhead"
                  style={{ left: 144 + seconds(time) * zoom }}
                >
                  <span />
                </div>
              </div>
            </div>
            <div
              className="timeline-layout-scroll"
              ref={layoutScroll}
              onWheel={(e) => {
                if (timelineScroll.current)
                  timelineScroll.current.scrollLeft +=
                    e.deltaX || (e.shiftKey ? e.deltaY : 0);
              }}
            >
              <div
                className="track track-layouts"
                style={{ width: timelineWidth }}
              >
                <div className="track-label">
                  <Icon name="layout" size={14} />
                  <span>Layout</span>
                  <button
                    title={
                      activeLayout
                        ? "Select layout at playhead"
                        : "Add layout in gap"
                    }
                    aria-label="Layout at playhead"
                    disabled={busy}
                    onClick={() => openLayout(activeLayout, time)}
                  >
                    +
                  </button>
                </div>
                {p &&
                  layoutGaps(p, Math.max(total, SECOND)).map((g) => (
                    <button
                      className="layout-gap"
                      key={g.start}
                      style={{
                        left: 144 + seconds(g.start) * zoom,
                        width: Math.max(8, seconds(g.duration) * zoom),
                      }}
                      title="Default layout · click to choose a layout for this range"
                      onClick={() => openLayout(undefined, g.start)}
                    >
                      Default layout
                    </button>
                  ))}
                {(p?.layouts || []).map((l) => (
                  <TimelineClip
                    key={l.id}
                    clip={{
                      id: l.id,
                      name: l.name || "Layout",
                      start: l.start,
                      duration: l.duration,
                      in: l.start,
                      trackId: "layouts",
                      rect: fullRect(),
                      fit: "contain",
                      volume: 0,
                      muted: true,
                    }}
                    zoom={zoom}
                    selected={selected === l.id}
                    disabled={busy}
                    sourceDuration={Math.max(total, l.start + l.duration)}
                    cutMode={timelineTool === "blade"}
                    fps={p?.canvas.fps}
                    onCut={(at) => splitLayout(l, at)}
                    onSelect={() => openLayout(l)}
                    onSeek={seek}
                    onPatch={(v) =>
                      edit({
                        type: "layoutUpdate",
                        id: l.id,
                        value: {
                          ...(v.start !== undefined ? { start: v.start } : {}),
                          ...(v.duration !== undefined
                            ? { duration: v.duration }
                            : {}),
                        },
                      })
                    }
                    onContextMenu={(e) => {
                      e.preventDefault();
                      openLayout(l);
                    }}
                  />
                ))}
                <div
                  className="playhead"
                  style={{ left: 144 + seconds(time) * zoom }}
                />
              </div>
            </div>
          </section>
          <footer
            className="statusbar"
            style={{ display: home || overview ? "none" : undefined }}
          >
            <span>
              <span className="status-dot" />
              {state.workspace
                ? state.workspace.split("/").at(-1)
                : "No workspace selected"}
            </span>
            <button onClick={() => send("reveal")} disabled={!p}>
              Show project folder ↗
            </button>
            <span>
              {state.mcpEnabled ? "Agent access enabled" : "Agent access off"}
            </span>
          </footer>
        </div>
      </div>
      {projectPicker && (
        <div className="modal-backdrop">
          <section className="modal projects-modal">
            <div className="modal-heading">
              <h2>Your projects</h2>
              <button onClick={() => setProjectPicker(false)}>
                <Icon name="close" />
              </button>
            </div>
            {!state.workspace ? (
              <button className="primary" onClick={chooseWorkspace}>
                Choose workspace folder
              </button>
            ) : (
              <>
                <p className="panel-copy">{state.workspace}</p>
                <div className="new-project">
                  <input
                    aria-label="Project name"
                    value={newName}
                    onChange={(e) => setNewName(e.target.value)}
                  />
                  <button className="primary" onClick={create}>
                    <Icon name="plus" /> New project
                  </button>
                </div>
                <div className="project-list">
                  {projects.map((p) => (
                    <button
                      key={p.id}
                      onClick={async () => {
                        if (await send("open", { id: p.id })) {
                          setProjectPicker(false);
                          setHome(false);
                        }
                      }}
                    >
                      <Icon name="media" />
                      <span>{p.name}</span>
                      <span>Open →</span>
                    </button>
                  ))}
                </div>
              </>
            )}
          </section>
        </div>
      )}
      {record && (
        <div className="modal-backdrop">
          <section className="modal record-modal">
            <div className="modal-heading">
              <div>
                <h2>Recording studio</h2>
                <span className="record-project">{p?.name}</span>
              </div>
              <button disabled={!!countdown} onClick={() => setRecord(false)}>
                <Icon name="close" />
              </button>
            </div>
            <button
              className="continue-editing"
              disabled={!!countdown || busy}
              onClick={() => setRecord(false)}
            >
              Continue to editing →
            </button>
            {p && (
              <Scenes
                project={p}
                selected={activeScene}
                onSelect={setSceneId}
                onRecord={() => {
                  if (!sources) void loadSources();
                }}
                edit={edit}
                busy={busy || !!countdown}
                captureSetup={!!sources}
              />
            )}
            {!sources ? (
              <button className="primary" onClick={loadSources}>
                Choose screen & devices
              </button>
            ) : (
              <>
                <div className="desktop-pick-buttons">
                  {["display", "window", "area"].map((mode) => (
                    <button
                      key={mode}
                      disabled={picking || !!countdown}
                      onClick={async () => {
                        setPicking(true);
                        setPreviewReady(false);
                        const result = await send("pickDesktop", { mode });
                        if (result) {
                          setSourceKind(result.kind);
                          setSourceId(String(result.sourceId));
                          setRegion(!!result.region);
                          if (result.region) setRegionRect(result.region);
                        }
                        setPicking(false);
                      }}
                    >
                      {mode === "display"
                        ? "Select display"
                        : mode === "window"
                          ? "Select window"
                          : "Draw recording area"}
                    </button>
                  ))}
                </div>
                <div className="capture-setup">
                  <CapturePreview
                    enabled={
                      record && !picking && !countdown && !state.capturing
                    }
                    config={{
                      kind: sourceKind,
                      sourceId: Number(sourceId),
                      microphone,
                      microphoneId,
                      systemAudio,
                      systemAudioAppPid: systemAudioAppPid
                        ? Number(systemAudioAppPid)
                        : undefined,
                      cameraMirrored,
                      cameraId: camera,
                    }}
                    onReady={setPreviewReady}
                    region={region}
                    regionRect={regionRect}
                    setRegion={setRegionRect}
                    dimensions={(() => {
                      const src = (
                        sourceKind === "display"
                          ? sources.displays
                          : sources.windows
                      ).find((x: any) => String(x.id) === sourceId);
                      return {
                        width: src?.logicalWidth || src?.width || 1280,
                        height: src?.logicalHeight || src?.height || 720,
                      };
                    })()}
                  />
                  <fieldset className="record-sources" disabled={!!countdown}>
                    <label className="form-label">
                      Capture
                      <select
                        value={sourceKind}
                        onChange={(e) => {
                          setSourceKind(e.target.value);
                          setSourceId(
                            String(
                              (e.target.value === "display"
                                ? sources.displays
                                : sources.windows)?.[0]?.id || "",
                            ),
                          );
                          setRegion(false);
                        }}
                      >
                        <option value="display">Display</option>
                        <option value="window">Window</option>
                      </select>
                    </label>
                    <label className="form-label">
                      Source
                      <select
                        value={sourceId}
                        onChange={(e) => {
                          setSourceId(e.target.value);
                          setRegion(false);
                        }}
                      >
                        {(sourceKind === "display"
                          ? sources.displays
                          : sources.windows
                        )?.map((s: any) => (
                          <option key={s.id} value={s.id}>
                            {s.name} · {s.width} × {s.height}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label className="checkbox">
                      <input
                        type="checkbox"
                        checked={region}
                        onChange={(e) => {
                          setRegion(e.target.checked);
                          const src = (
                            sourceKind === "display"
                              ? sources.displays
                              : sources.windows
                          ).find((x: any) => String(x.id) === sourceId);
                          setRegionRect({
                            x: 0,
                            y: 0,
                            width: Math.round(
                              src?.logicalWidth || src?.width || 1280,
                            ),
                            height: Math.round(
                              src?.logicalHeight || src?.height || 720,
                            ),
                          });
                        }}
                      />{" "}
                      Capture a custom region
                    </label>
                    {region && (
                      <div className="field-grid">
                        {Object.entries(regionRect).map(([k, v]) => (
                          <Field
                            key={k}
                            label={k + " (points)"}
                            value={v}
                            onSave={(n) =>
                              setRegionRect((r) => ({ ...r, [k]: n }))
                            }
                          />
                        ))}
                      </div>
                    )}
                    <div className="divider" />
                    <label className="form-label">
                      Camera
                      <select
                        value={camera}
                        onChange={(e) => setCamera(e.target.value)}
                      >
                        <option value="">No camera</option>
                        {sources.cameras?.map((c: any) => (
                          <option key={c.id} value={c.id}>
                            {c.name}
                          </option>
                        ))}
                      </select>
                    </label>
                    {camera && (
                      <label className="checkbox">
                        <input
                          type="checkbox"
                          checked={cameraMirrored}
                          onChange={(e) => setCameraMirrored(e.target.checked)}
                        />
                        Mirror camera recording
                      </label>
                    )}
                    <div className="audio-options">
                      <label className="checkbox">
                        <input
                          type="checkbox"
                          checked={microphone}
                          onChange={(e) => setMicrophone(e.target.checked)}
                        />{" "}
                        Microphone
                      </label>
                      <label className="checkbox">
                        <input
                          type="checkbox"
                          checked={systemAudio}
                          onChange={(e) => setSystemAudio(e.target.checked)}
                        />{" "}
                        System audio
                      </label>
                    </div>
                    {systemAudio && (
                      <label className="form-label">
                        System audio source
                        <select
                          value={systemAudioAppPid}
                          onChange={(e) => setSystemAudioAppPid(e.target.value)}
                        >
                          <option value="">All apps</option>
                          {sources.applications?.map((a: any) => (
                            <option key={a.pid} value={a.pid}>
                              {a.name}
                            </option>
                          ))}
                        </select>
                      </label>
                    )}
                    {microphone && (
                      <label className="form-label">
                        Microphone device
                        <select
                          value={microphoneId}
                          onChange={(e) => setMicrophoneId(e.target.value)}
                        >
                          <option value="">System default</option>
                          {sources.microphones?.map((c: any) => (
                            <option key={c.id} value={c.id}>
                              {c.name}
                            </option>
                          ))}
                        </select>
                      </label>
                    )}
                  </fieldset>
                </div>
                <button
                  className="primary record-start"
                  disabled={!sourceId || !previewReady || !!countdown || busy}
                  onClick={startRecording}
                >
                  <Icon name="record" />
                  {countdown
                    ? `Starting in ${countdown}…`
                    : `Record ${p?.scenes?.find((s) => s.id === activeScene)?.name || "take"}`}
                </button>
              </>
            )}
          </section>
        </div>
      )}
    </div>
  );
}
function Field({
  label,
  value,
  onSave,
}: {
  label: string;
  value: number;
  onSave: (v: number) => unknown;
}) {
  return (
    <label className="form-label">
      {label}
      <input
        key={value}
        type="number"
        step="any"
        defaultValue={Number(value.toFixed(4))}
        onBlur={(e) => {
          const n = Number(e.target.value);
          if (Number.isFinite(n) && n !== value) onSave(n);
        }}
        onKeyDown={(e) => {
          if (e.key === "Enter") e.currentTarget.blur();
        }}
      />
    </label>
  );
}
function Preview({
  previewRate,
  project,
  time,
  playing,
  selected,
  select,
  disabled,
  patch,
}: {
  previewRate: number;
  disabled: boolean;
  patch: (id: string, value: Partial<Clip>) => unknown;
  project: Project;
  time: number;
  playing: boolean;
  selected: string;
  select: (id: string) => void;
}) {
  const segments = useMemo(() => captionSegments(project), [project]);
  const caption = activeCaption(project, time, segments);
  return (
    <>
      {activeClips(project, time).map((original) => {
        const c = evaluatedClip(project, original, time);
        const track = project.tracks.find((t) => t.id === c.trackId);
        const visible = !track?.hidden && c.layoutVisible !== false;
        const a = project.assets.find((a) => a.id === c.assetId),
          m = project.motions.find((m) => m.id === c.motionId);
        return (
          <CanvasLayer
            key={c.id}
            clip={c}
            time={time}
            hidden={!visible}
            asset={a}
            canvas={project.canvas}
            selected={selected === c.id}
            disabled={disabled}
            select={() => select(c.id)}
            patch={(v) => patch(c.id, v)}
          >
            {m ? (
              <MotionFrame
                motion={m}
                time={seconds((time - c.start) * (c.speed ?? 1) + c.in)}
              />
            ) : a?.kind === "image" ? (
              <img src={mediaURL(a.id)} style={{ objectFit: c.fit }} />
            ) : a ? (
              <Media
                assetId={a.id}
                audio={a.kind === "audio"}
                time={seconds((time - c.start) * (c.speed ?? 1) + c.in)}
                playing={playing}
                clip={{ ...c, muted: c.muted || !!track?.muted }}
                previewRate={previewRate}
              />
            ) : null}
          </CanvasLayer>
        );
      })}
      {caption && (
        <div
          className="caption-preview"
          dangerouslySetInnerHTML={{
            __html: captionSVG(
              caption.text,
              project.canvas.width,
              project.canvas.height,
            ),
          }}
        />
      )}
    </>
  );
}
function Media({
  previewRate,
  assetId,
  audio,
  time,
  playing,
  clip,
}: {
  previewRate: number;
  assetId: string;
  audio: boolean;
  time: number;
  playing: boolean;
  clip: Clip;
}) {
  const ref = useRef<HTMLVideoElement | null>(null);
  const lastCorrection = useRef(0);
  useEffect(() => {
    const v = ref.current;
    if (!v) return;
    v.muted = clip.muted;
    v.playbackRate = (clip.speed ?? 1) * previewRate;
    v.volume = Math.min(1, clip.volume);
    if (
      Number.isFinite(time) &&
      Math.abs(v.currentTime - time) > (playing ? 0.1 : 0.015) &&
      (!playing || performance.now() - lastCorrection.current > 250)
    )
      if (!v.seeking) {
        v.currentTime = time;
        lastCorrection.current = performance.now();
      }
    if (playing && v.paused) void v.play().catch(() => {});
    else if (!playing && !v.paused) v.pause();
  }, [time, playing, clip.muted, clip.volume, clip.speed, previewRate]);
  return (
    <video
      ref={ref}
      src={mediaURL(assetId)}
      style={{ objectFit: clip.fit, display: audio ? "none" : undefined }}
      onLoadedMetadata={(e) => {
        e.currentTarget.currentTime = time;
        e.currentTarget.playbackRate = (clip.speed ?? 1) * previewRate;
      }}
      onError={(e) =>
        console.error(
          "NAMI_MEDIA_ERROR",
          assetId,
          e.currentTarget.error?.code,
          e.currentTarget.error?.message,
        )
      }
      playsInline
      preload="auto"
    />
  );
}
function MotionFrame({ motion, time }: { motion: Motion; time: number }) {
  const ref = useRef<HTMLIFrameElement>(null);
  const [ready, setReady] = useState(false);
  useEffect(() => {
    ref.current?.contentWindow?.postMessage(
      { kind: "nami:seek", time, parameters: motion.parameters },
      "*",
    );
  }, [time, ready, motion.revision]);
  return (
    <iframe
      ref={ref}
      src={`nami-motion://composition/${motion.id}?revision=${motion.revision}`}
      sandbox="allow-scripts"
      title={motion.name}
      onLoad={() => setReady((v) => !v)}
    />
  );
}
function TimelineClip({
  cutMode = false,
  fps = 30,
  onCut,
  onContextMenu,
  clip,
  sourceDuration = Infinity,
  asset,
  zoom,
  selected,
  disabled,
  onSelect,
  onSeek,
  onPatch,
}: {
  cutMode?: boolean;
  fps?: number;
  onCut?: (time: number) => unknown;
  clip: Clip;
  sourceDuration?: number;
  asset?: Project["assets"][number];
  zoom: number;
  selected: boolean;
  disabled: boolean;
  onContextMenu?: (e: React.MouseEvent) => void;
  onSelect: (add?: boolean) => void;
  onSeek: (time: number) => void;
  onPatch: (value: Partial<Clip>) => unknown;
}) {
  const [hoverCut, setHoverCut] = useState<number | null>(null);
  const [delta, setDelta] = useState(0),
    [mode, setMode] = useState("move");
  const cleanup = useRef<(() => void) | null>(null);
  useEffect(() => () => cleanup.current?.(), []);
  function start(e: React.MouseEvent, kind: string) {
    if (disabled || e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    cleanup.current?.();
    if (cutMode) {
      const box = (e.currentTarget as HTMLElement)
        .closest(".timeline-clip")!
        .getBoundingClientRect();
      const at = bladeTime(
        clip.start,
        clip.duration,
        e.clientX - box.left,
        zoom,
        fps,
      );
      if (at !== null) onCut?.(at);
      return;
    }
    onSelect(e.shiftKey || e.metaKey || e.ctrlKey);
    const origin = e.clientX;
    const element = (e.currentTarget as HTMLElement).closest(".timeline-clip")!;
    const clickTime =
      clip.start +
      ticks((e.clientX - element.getBoundingClientRect().left) / zoom);
    setMode(kind);
    setDelta(0);
    function move(event: MouseEvent) {
      setDelta(ticks((event.clientX - origin) / zoom));
    }
    function clear() {
      window.removeEventListener("mousemove", move, true);
      window.removeEventListener("mouseup", finish, true);
      window.removeEventListener("blur", cancel);
      window.removeEventListener("keydown", escape);
      cleanup.current = null;
    }
    function cancel() {
      clear();
      setDelta(0);
    }
    function escape(event: KeyboardEvent) {
      if (event.key === "Escape") cancel();
    }
    function finish(event: MouseEvent) {
      clear();
      setDelta(0);
      if (
        Math.abs(event.clientX - origin) < 3 &&
        Math.abs(event.clientY - e.clientY) < 3
      )
        return;
      const target = document
        .elementFromPoint(event.clientX, event.clientY)
        ?.closest<HTMLElement>("[data-track-id]")?.dataset.trackId;
      onPatch({
        ...trimGesture(
          clip,
          kind,
          ticks((event.clientX - origin) / zoom),
          sourceDuration,
        ),
        ...(kind === "move" && target ? { trackId: target } : {}),
      });
    }
    cleanup.current = cancel;
    window.addEventListener("mousemove", move, true);
    window.addEventListener("mouseup", finish, true);
    window.addEventListener("blur", cancel);
    window.addEventListener("keydown", escape);
  }
  const preview = {
    ...clip,
    ...trimGesture(clip, mode, delta, sourceDuration),
  };
  const startTime = preview.start,
    len = preview.duration;
  return (
    <div
      className={`timeline-clip ${selected ? "selected" : ""} ${clip.trackId === "captions" ? "caption-clip" : clip.motionId ? "motion-clip" : asset?.kind === "audio" ? "audio-clip" : clip.trackId === "camera" ? "camera-clip" : ""}`}
      style={{
        left: 144 + seconds(startTime) * zoom,
        width: Math.max(8, seconds(len) * zoom),
      }}
      data-clip-id={clip.id}
      role="button"
      tabIndex={0}
      aria-label={clip.name}
      aria-pressed={selected}
      onKeyDown={(e) => {
        if (e.key === "Enter") {
          e.preventDefault();
          onSelect();
        }
      }}
      onMouseMove={(e) => {
        if (cutMode && onCut)
          setHoverCut(
            bladeTime(
              clip.start,
              clip.duration,
              e.clientX - e.currentTarget.getBoundingClientRect().left,
              zoom,
              fps,
            ),
          );
      }}
      onMouseLeave={() => setHoverCut(null)}
      data-cuttable={!!onCut}
      onContextMenu={onContextMenu}
      onMouseDown={(e) => start(e, "move")}
    >
      {cutMode && hoverCut !== null && (
        <i
          className="blade-guide"
          style={{ left: seconds(hoverCut - clip.start) * zoom }}
        />
      )}
      <span className="trim left" onMouseDown={(e) => start(e, "left")} />
      {asset?.hasAudio && (
        <Waveform
          assetId={asset.id}
          sourceDuration={asset.duration}
          start={preview.in}
          duration={Math.round(len * (clip.speed ?? 1))}
        />
      )}
      <span className="clip-icon">
        {clip.motionId ? "✧" : asset?.kind === "audio" ? "∿" : "▣"}
      </span>
      <span>
        {clip.name}
        {(clip.speed ?? 1) !== 1 ? ` · ${clip.speed}×` : ""}
      </span>
      <span className="trim right" onMouseDown={(e) => start(e, "right")} />
    </div>
  );
}
createRoot(document.getElementById("root")!).render(<App />);
