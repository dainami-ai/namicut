import { ClipFilmstrip } from "./clip-filmstrip";
import {motionSourceKey} from "../../../packages/project-core/index";
import { sceneLengthIssue, type SceneLength, type SceneLengthPlan } from "../../../packages/project-core/scene-length";
import { SceneLengthDialog } from "./scene-length-dialog";
import {PreviewAudioPool} from "./preview-audio";
import {MotionBindings} from "./motion-bindings";
import { resolveMotion } from "../../../packages/project-core/motion-bindings";
import { ReviewWorkspace } from "./review-ui";
import { audioRuns, PlaybackTransport, rollNudge } from "./playback-transport";
import { PlaybackClock, LiveTime, SmoothTime, useClockValue, useClockEffect, ClockDigits } from "./playback-clock";
import { cutTimes, cutAhead, preroll, runEnds, lastFrameBeforeOut, switchLead } from "./cut-sync";
import {
  anchoredZoom,
  playheadOffscreen,
  PLAYHEAD_CLIP_LEFT,
  followPage,
  isManualScroll,
  ZOOM_SLIDER_STEPS,
  zoomToSlider,
  sliderToZoom,
  fitTimelineZoom,
  visibleRulerTicks,
} from "./timeline-viewport";
import { backgroundAsset } from "../../../packages/project-core/backgrounds";
import { recordingAudio, packTimelineRows, timelineWordIndex, timelineWordBlocks, timelineGroupForClip, extendWordSelection, type TimelineWord } from "./timeline-view";
import { previewClips, motionPreviewTime } from "../../../packages/motion/preview-clips";
import { MotionPlayer } from "./motion-player";
import { experimentalMotionPlayer } from "../../../packages/motion/config";
import { ProjectTitle } from "./project-title";
import { RecordingStudio } from "./recording-studio";
import { clipForWindow, onRecordMaterial, type RecordMaterialSession } from "./record-material";
import { ExportQueue } from "./export-queue";
import { ExportDialog } from "./export-dialog";
import { TrashDialog } from "./project-menu";
import { Brand, PillIcon, TopbarName, WindowPill } from "./topbar";
import { WorkspaceHome, type ProjectRow } from "./workspace-home";
import "./delivery-home.css";
import { ProjectOverview } from "./project-overview";
import type { DeliveryManifest } from "../../../packages/project-core/delivery";
import {
  evaluateLayout,
  evaluatedClip,
  evaluatedCanvas,
} from "../../../packages/project-core/layouts";
import { layoutStateAt, snapBubble, glideStarts, bubbleSpots, kindLabel, isPortrait } from "../../../packages/project-core/layout-kinds";
import { wallpaperDataURL } from "../../../packages/project-core/wallpapers";
import { SettingsDialog, UpdateDot } from "./settings-ui";
import { LibraryBrowser } from "./library-browser";
import { backdropStyle } from "../../../packages/project-core/visuals";
import { TimelineMenu } from "./timeline-menu";
import { seamNear, type Seam } from "../../../packages/project-core/seams";
import { footageAt, mainFootageTrack } from "../../../packages/project-core/pinned";
/** How close (px) to where two clips meet a right-click opens the joint menu. */
const SEAM_HIT_PX = 8;
/** The needs-sync badge hides on graphics too narrow to show it beside their name. */
const SYNC_BADGE_MIN_PX = 64;
import { ProjectNavigation } from "./project-navigation";
import { MediaPanel } from "./media-panel";

import { sceneSpans, showTimelineSceneLabel } from "../../../packages/project-core/scenes";
import { TranscriptSidebar } from "./transcript-sidebar";
import type { TranscriptRange } from "./transcript-panel";
import {
  activeCaption,
  captionSegments,
  captionSVG,
} from "../../../packages/project-core/captions";
import { TranscriptionTools, useTranscriptionState } from "./transcription-ui";
import { CanvasLayer, type LayerFrame } from "./canvas-tools";
import { EngineCanvas } from "./engine/engine-canvas";
import { EnginePlayer, engineUnsupported, newPlayerEnabled } from "./engine/engine-player";
import { playbackBands, playbackModel } from "../../../packages/project-core/playback-model";
import { cursorTrack } from "../../../packages/project-core/zooms";
import { previewURL, stillURL, showStill, usePreviewStill, usePreviewQuality, setPreviewOriginals, setPreviewPlaying, setPreviewRows, usePreviewRow, usePreviewSource, usePreviewSummary, usePreviewVersion } from "./preview-source";
import { LayoutPanel, CanvasPanel } from "./layout-panel";
import { ZoomPanel, ZoomLaneBlocks, ZoomIcon, CursorOverlay, useCursorTracks, zoomAtPlayhead } from "./zoom-panel";
import { PartsLane, useParts } from "./parts-lane";
import type { Page } from "../../../packages/project-core/page";
import { screenClips, toSource } from "../../../packages/project-core/zooms";
import {
  layoutGaps,
  bladeTime,
  timelineToolShortcut,
} from "../../../packages/project-core/layout-presets";
import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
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
  linkedClips,
  uid,
  fullRect,
  LayoutSegment,
  freeSpot,
} from "../../../packages/project-core/index";
import { MATERIAL_DRAG, draggingMaterial } from "./materials-grid";
import "./style.css";
import "./layout-panel.css";
import "./transcript.css";
import "./editor-theme.css";
import "./zoom.css";
import "./review.css";
import "./panel-controls.css";
import "./editor-layout.css";
import "./media-flow.css";
import "./controls.css";
import { trimGesture, rippleSpan, rippleStart, rippleEnd, rippleGroupValue, rippleTails, type RippleSpan } from "../../../packages/project-core/gestures";
import { viewerTime } from "../../../packages/project-core/frames";
import { FrameSteps } from "./frame-steps";
import { visualRunKeys, upcomingVideoClips } from "../../../packages/project-core/visual-runs";
import { deleteClipCommand, trackGaps, findTrackGapAt, type TimelineGap } from "../../../packages/project-core/timeline-gaps";
import { replaceTargets } from "../../../packages/project-core/replace-media";
import { ReplaceSourceDialog } from "./replace-source-dialog";
import { Splitter, Waveform, TemplateCard } from "./workspace-ui";
import { COMPACT_TIMELINE, DEFAULT_SIZES, SIDE_MIN, TRANSCRIPT_MIN, dragTimeline, dragWidth, loadLayout, openSide, railClick, resetPanels, saveLayout, toggleBig, type PanelLayout, type Panels } from "./editor-layout";
import { FullscreenControls, fullScreenIcon } from "./fullscreen-view";
import { useViewerZoom } from "./viewer-zoom";
import { PagePanel } from "./page-blocks";
import { Panel, PanelExpand, PageTabs, FieldRow, Section, NumberRow, ToggleRow, ChoiceRow, TimecodeBox } from "./panel-controls";
import { units, transitionIn, transitionInPatch, timecodeText, parseTimecode, laneMoveAllowed, layerChoices, clipSettings, type InKind, type InDir } from "./panel-values";
import { PublishingSettings } from "./publishing-settings";
import { AgentGroupBar, AgentLightPicture, AgentLightRuler, AgentLightTimeline, agentsOnVideo } from "./agent-light";
import { AgentsPanel, AgentBar, ConnectAgents, BesideMenu, BesideAsk, BesideNotice, TakeoverNotice, agentOn, isWorking, type AgentRow, type ChangeEntry, type BesideNoticeEvent, type TakeoverNoticeEvent } from "./agents-ui";
import { DEFAULT_PARTS } from "../pointer";
declare global {
  interface Window {
    nami: {
      call: (method: string, args?: any) => Promise<any>;
      subscribe: (cb: (event: any) => void) => () => void;
      pathFor?: (file: File) => string;
    };
  }
}
type State = {
  exportJobs?: import("../../../packages/export/types").ExportJob[];
  project: Project | null;
  workspace: string;
  projectDirectory: string;
  canUndo: boolean;
  canRedo: boolean;
  capturing: boolean;
  /** The running capture records a Material (Record material). */
  captureQuick?: boolean;
  fullScreen?: boolean;
  undoStep?: { label: string; agent?: string } | null;
  redoStep?: { label: string; agent?: string } | null;
  busy: string;
  mcpEnabled: boolean;
  mcpCommand: string;
  agents?: AgentRow[];
  beside?: import("./agents-ui").BesideState | null;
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
/** 00:25.4 */
const shortTimecode = (t: number) => {
  const s = seconds(t);
  return `${String(Math.floor(s / 60)).padStart(2, "0")}:${(s % 60).toFixed(1).padStart(4, "0")}`;
};
const timecode = (t: number) => {
  const s = seconds(t);
  return `${String(Math.floor(s / 60)).padStart(2, "0")}:${(s % 60).toFixed(2).padStart(5, "0")}`;
};
/** The timeline playhead: moved by `transform` only (no layout), on every stored-time change (30 a second while
 * playing, like the panels) and after renders (zoom, scroll). */
function TimelinePlayhead({ clock, zoom, scrollLeft }: { clock: PlaybackClock; zoom: number; scrollLeft: number }) {
  const el = useRef<HTMLDivElement>(null), last = useRef("");
  const write = () => {
    const value = `translateX(${Math.round((144 + seconds(clock.get()) * zoom - scrollLeft) * 100) / 100}px)`;
    if (el.current && value !== last.current) el.current.style.transform = last.current = value;
  };
  useLayoutEffect(write);
  useLayoutEffect(() => clock.subscribe(write));
  return <div ref={el} className="playhead timeline-playhead"><span /></div>;
}
function canvasBackground(canvas: Project["canvas"]) {
  if (backgroundAsset(canvas))
    return `url("nami-media://asset/${encodeURIComponent(backgroundAsset(canvas)!)}")`;
  if (canvas.wallpaperId)
    return `url("${wallpaperDataURL(canvas.wallpaperId)}")`;
  return backdropStyle(canvas);
}
const mediaURL = (id: string) => `nami-media://asset/${encodeURIComponent(id)}`;
function Icon({ name, size = 18 }: { name: string; size?: number }) {
  const paths: Record<string, React.ReactNode> = {
    refresh: <><path d="M20 7v5h-5M4 17v-5h5"/><path d="M6 7a7 7 0 0 1 12-1l2 6M4 12l2 6a7 7 0 0 0 12-1"/></>,
    position: <><rect x="5" y="5" width="14" height="14" rx="1"/><path d="M2 8V2h6M16 2h6v6M22 16v6h-6M8 22H2v-6"/></>,
    clock: <><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></>,
    more: <><circle cx="5" cy="12" r="1"/><circle cx="12" cy="12" r="1"/><circle cx="19" cy="12" r="1"/></>,
    copy: <><rect x="8" y="8" width="12" height="12" rx="2"/><path d="M15 8V4H4v11h4"/></>,
    chevron: <path d="m9 5 7 7-7 7" />,
    expand: <path d="M15 3h6v6M9 21H3v-6M21 3l-7 7M3 21l7-7" />,
    closePanel: <><rect x="3.5" y="4.5" width="17" height="15" rx="2.5" /><path d="M9.5 4.5v15" /><path d="m16 10-2 2 2 2" /></>,
    panels: <><rect x="3.5" y="4.5" width="17" height="15" rx="2.5" /><path d="M8.5 4.5v9.5M15.5 4.5v9.5M3.5 14h17" /></>,
    panelTranscript: <><rect x="4" y="3.5" width="16" height="17" rx="2.5" /><path d="M8 8.5h8M8 12h8M8 15.5h5" /></>,
    panelSide: <><rect x="3.5" y="4.5" width="17" height="15" rx="2.5" /><path d="M9.5 4.5v15" /></>,
    panelTimeline: <><rect x="3.5" y="4.5" width="17" height="15" rx="2.5" /><path d="M3.5 13h17M7 16.5h5M14 16.5h3" /></>,
    panelBig: <><rect x="3.5" y="5.5" width="17" height="13" rx="2" /><path d="M8 9.5v-1h1.5M16 9.5v-1h-1.5M8 14.5v1h1.5M16 14.5v1h-1.5" /></>,
    panelReset: <><path d="M4 12a8 8 0 1 0 2.4-5.7" /><path d="M4 4v4.5h4.5" /></>,
    panelCheck: <path d="m5 12.5 4.5 4.5L19 7.5" />,
    shrink: <path d="M4 14h6v6M20 10h-6V4M14 10l7-7M3 21l7-7" />,
    layers: <><path d="m12 3 10 5-10 5L2 8Z"/><path d="m2 12 10 5 10-5M2 16l10 5 10-5"/></>,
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
    skipStart: <><path d="M6 5v14" /><path d="m18 5-9 7 9 7Z" /></>,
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
    page: <><path d="M6 3h8l4 4v14H6Z" /><path d="M14 3v4h4M9 12h6M9 16h6" /></>,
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
    minus: <path d="M5 12h14" />,
    chevronDown: <path d="m6 9 6 6 6-6" />,
    splitAt: <path d="M12 3v18M4 7h5v10H4M20 7h-5v10h5" />,
    pin: <><path d="M12 17v5" /><path d="M9 10.8a2 2 0 0 1-1.1 1.8l-1.8.9A2 2 0 0 0 5 15.2v.8a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-.8a2 2 0 0 0-1.1-1.8l-1.8-.9a2 2 0 0 1-1.1-1.8V7a1 1 0 0 1 1-1 2 2 0 0 0 0-4H8a2 2 0 0 0 0 4 1 1 0 0 1 1 1Z" /></>,
    close: <path d="m6 6 12 12M18 6 6 18" />,
    zoom: <><circle cx="10.5" cy="10.5" r="6.5" /><path d="m20 20-4.8-4.8M10.5 7.5v6M7.5 10.5h6" /></>,
  };
  return (
    <svg
      aria-hidden="true"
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
type GroupItem = { id: string; name: string; start: number; duration: number; kind: string };
type SceneLabel = { id: string; n: number; name: string; start: number; end: number; selected: boolean };
function TimelineGroup({ id, name, icon, items, collapsed, zoom, onToggle, onChoose, children, scenes, onScene, lit, markers }: {
  id: string; name: string; icon: string; items: GroupItem[]; collapsed: boolean; zoom: number;
  onToggle: () => void; onChoose: (id: string) => void; children: React.ReactNode;
  /** Scene names over each scene's span (read-only; a click selects the scene). */
  markers?: React.ReactNode; scenes?: SceneLabel[]; onScene?: (id: string) => void; lit?: boolean;
}) {
  return <div className={`timeline-group ${collapsed ? "is-collapsed" : ""} ${lit ? "scenes-lit" : ""}`} data-group-id={id}>
    <div className="timeline-group-header">
      <div className="track-label">
        <button className="timeline-group-toggle" aria-expanded={!collapsed} aria-controls={`timeline-group-${id}`}
          aria-label={`${collapsed ? "Expand" : "Collapse"} ${name}`} onClick={onToggle}>
          <span className="group-chevron"><Icon name="chevron" size={12}/></span>
          <Icon name={icon} size={16}/><span className="group-name">{name}</span><span className="group-count">{items.length}</span>
        </button>
      </div>
      {markers}
      {collapsed && <div className="group-overview" aria-label={`${name} clip positions`}>
        {packTimelineRows(items).flatMap((row, i) => row.map(item => <button key={item.id} data-agent-item={item.id} className={`group-mark mark-${item.kind}`}
          style={{left: seconds(item.start) * zoom, width: Math.max(3, seconds(item.duration) * zoom), top: 5 + Math.min(i,3) * 7, height: 5}}
          title={`${item.name} · ${timecode(item.start)}`} aria-label={`Reveal ${item.name}`}
          onClick={() => onChoose(item.id)}/>))}
      </div>}
      {!collapsed && !!scenes?.length && <div className="group-scenes" aria-label="Scenes on the timeline">
        {scenes.map(sc => <button key={sc.id} className={`scene-label ${sc.selected ? "sel" : ""}`}
          style={{left: seconds(sc.start) * zoom, width: Math.max(4, seconds(sc.end - sc.start) * zoom)}}
          title={`${sc.n} · ${sc.name}`} onClick={() => onScene?.(sc.id)}><b>{sc.n}</b><span>{sc.name}</span></button>)}
      </div>}
    </div>
    <div id={`timeline-group-${id}`} hidden={collapsed}>{children}</div>
  </div>;
}
function App() {
  const [state, setState] = useState<State>(empty),
    stateRef = useRef(state);
  stateRef.current = state;
  const [showSettings, setShowSettings] = useState(false);
  const [showLibrary, setShowLibrary] = useState(false);
  const [replaceFor, setReplaceFor] = useState<string | null>(null);
  const [sceneChoice, setSceneChoice] = useState<{ id: string; name: string; plan: SceneLengthPlan } | null>(null);
  const [settingsPanel, setSettingsPanel] = useState<
    "models" | "agents" | "publishing" | null
  >(null);
  // "Add a sender…" on the Send card opens Settings → Publishing.
  useEffect(() => {
    const open = (e: Event) => setSettingsPanel((e as CustomEvent).detail);
    window.addEventListener("namicut:open-settings", open);
    return () => window.removeEventListener("namicut:open-settings", open);
  }, []);
  // Per project: folded by default when the project has a screen recording (set once the project is known, below).
  const [transcriptCollapsed,setTranscriptCollapsed]=useState(false);
  const [transcriptRange,setTranscriptRange]=useState<TranscriptRange|null>(null);
  const [collapsedGroups, setCollapsedGroups] = useState<Record<string, boolean>>({});
  const [compactTimeline, setCompactTimeline] = useState(localStorage.getItem("compactTimeline") === "true");
  const [previewRate, setPreviewRate] = useState(1);
  const [multi, setMulti] = useState<string[]>([]);
  const [selectedGap, setSelectedGap] = useState<(TimelineGap & { trackId: string }) | null>(null);
  /** A Materials card dragged over a lane: where it would land (the ghost) and on which lane. */
  const [dropGhost, setDropGhost] = useState<{ shownOn: string; row: number; trackId: string | null; start: number; duration: number } | null>(null);
  useEffect(() => {
    const clear = () => setDropGhost(null);
    document.addEventListener("dragend", clear);
    document.addEventListener("drop", clear);
    return () => { document.removeEventListener("dragend", clear); document.removeEventListener("drop", clear); };
  }, []);
  const [context, setContext] = useState<{
    x: number;
    y: number;
    clipId?: string;
    trackId?: string;
    gap?: TimelineGap;
    seam?: Seam;
  } | null>(null);
  const [sceneId, setSceneId] = useState("");
  const [overlayTrack, setOverlayTrack] = useState("motion");
  const timelineScroll = useRef<HTMLDivElement>(null);
  const layoutScroll = useRef<HTMLDivElement>(null);
  const zoomScroll = useRef<HTMLDivElement>(null);
  const [zoomSide, setZoomSide] = useState<"zoom" | "cursor">("zoom");
  const timelineViewport = useRef<HTMLDivElement>(null);
  const horizontalScroll = useRef<HTMLDivElement>(null);
  const timelineView = useRef({zoom: 55, scrollLeft: 0});
  const pendingZoomScroll = useRef<number | null>(null);
  const manualTimelineUntil = useRef(0);
  const timelineRef = useRef<HTMLElement>(null);
  const inspectorRef = useRef<HTMLElement>(null);
  const [timelineTool, setTimelineTool] = useState<"select" | "blade">(
    "select",
  );
  const [layoutCursor, setLayoutCursor] = useState(0);
  const [home, setHome] = useState(true);
  type ProjectTab = "edit" | "page" | "publish";
  const [projectTab, setProjectTab] = useState<ProjectTab>("edit");
  const tabMemory = useRef(new Map<string, ProjectTab>());
  const [redoTarget, setRedoTarget] = useState("");
  const [replaced, setReplaced] = useState(false);
  const starting = useRef(false);
  const recordFromHome = useRef(false);
  const overview = projectTab !== "edit";
  function showTab(next: ProjectTab, id = stateRef.current.project?.id) {
    if (id) tabMemory.current.set(id, next);
    setProjectTab(next);
    setPlaying(false);
  }
  function enterProject(v: any) {
    if (!v?.project) return;
    const project = v.project;
    showTab(v.waitingPublishReview ? "publish" : tabMemory.current.get(project.id) ?? (project.clips.length ? "edit" : "page"), project.id);
    setHome(false);
  }
  function openRecord(target = "") {
    recordMaterialRef.current = null;
    setRecordMaterial(null);
    setRedoTarget(target);
    setReviewTake("");
    setRecord(true);
    setPlaying(false);
  }
  // Record material (Page / Materials entries): the same Record window, aimed at Materials and a Page spot.
  const [recordMaterial, setRecordMaterial] = useState<RecordMaterialSession | null>(null);
  const recordMaterialRef = useRef<RecordMaterialSession | null>(null);
  recordMaterialRef.current = recordMaterial;
  const [materialClips, setMaterialClips] = useState<{ assetId: string; name: string; cameraId?: string }[]>([]);
  useEffect(() => onRecordMaterial((o) => {
    if (stateRef.current.capturing) return;
    const opened = { ...o, session: uid() };
    recordMaterialRef.current = opened;
    setRecordMaterial(opened);
    setMaterialClips([]);
    setRedoTarget("");
    setReviewTake("");
    setRecord(true);
    setPlaying(false);
  }), []);
  const [delivery, setDelivery] = useState<DeliveryManifest>({
    schemaVersion: 1,
    exports: [],
    finalExportId: null,
  });
  const [showExport, setShowExport] = useState(false);
  const [exportQueueOpen, setExportQueueOpen] = useState(false);
  const [projectParent, setProjectParent] = useState("");
  const [leftWidth, setLeftWidth] = useState(
    Number(localStorage.getItem("leftWidth")) || 332,
  );
  const [rightWidth, setRightWidth] = useState(
    Number(localStorage.getItem("rightWidth")) || 270,
  );
  const [timelineHeight, setTimelineHeight] = useState(
    Number(localStorage.getItem("timelineHeight")) || 290,
  );
  // Panels: side panel, timeline and compact timeline show/hide + the Big preview memory (global, remembered).
  const [layout, setLayout] = useState<PanelLayout>(() => loadLayout(localStorage));
  useEffect(() => saveLayout(localStorage, layout), [layout]);
  const endBig = () => setLayout((l) => (l.big ? { ...l, big: null } : l));
  /** Switching the side panel to a panel also opens it when it's closed (every journey into it keeps working). */
  const setRight = (id: string) => { setRightPanel(id); setLayout(openSide); };
  const [panelsMenu, setPanelsMenu] = useState(false);
  // The Panels menu closes on a click outside it, Esc, and any switch of view; it never comes back by itself.
  useEffect(() => {
    if (!panelsMenu) return;
    const outside = (e: MouseEvent) => { if (!(e.target as HTMLElement).closest?.(".panels-menu")) setPanelsMenu(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") { e.stopPropagation(); setPanelsMenu(false); } };
    document.addEventListener("mousedown", outside, true);
    document.addEventListener("keydown", esc, true);
    return () => { document.removeEventListener("mousedown", outside, true); document.removeEventListener("keydown", esc, true); };
  }, [panelsMenu]);
  // Full screen video: the preview box itself goes full screen (same stage, same paint loop).
  const [fullScreen, setFullScreen] = useState(false);
  const [wholeTakeSpeed, setWholeTakeSpeed] = useState(false);
  // Canvas › Padding while its slider is dragged: the preview follows before the edit is saved.
  const [paddingDraft, setPaddingDraft] = useState<number | null>(null);
  const [clipPane, setClipPane] = useState("design");
  const [rangeIn, setRangeIn] = useState<number | null>(null);
  // O marks out; without it the range runs from I to the playhead (as before).
  const [rangeOut, setRangeOut] = useState<number | null>(null);
  const [selectedPartId, setSelectedPartId] = useState("");
  const clearRange = () => { setRangeIn(null); setRangeOut(null); setSelectedPartId(""); };
  const well = useRef<HTMLDivElement>(null);
  const seekGeneration=useRef(0);
  const [wellSize, setWellSize] = useState({ width: 800, height: 450 });
  // The playhead lives outside React state: a tick redraws only the parts that show it, not the whole editor.
  const clock = useMemo(() => new PlaybackClock(), []), setTime = clock.set, now = clock.get, setPlaybackReady = clock.ready.set;
  const [tab, setTab] = useState("text"),
    [right, setRightPanel] = useState("media"),
    [selected, setSelected] = useState(""),
    [playing, setPlaying] = useState(false),
    [error, setError] = useState(""),
    [projects, setProjects] = useState<ProjectRow[]>([]),
    [record, setRecord] = useState(false),
    [reviewTake, setReviewTake] = useState(""),
    [captureStatus, setCaptureStatus] = useState(""),
    [countdown, setCountdown] = useState(0),
    [review, setReview] = useState(false),
    [words, setWords] = useState<string[]>([]),
    [zoom, setZoom] = useState(55);
  useEffect(() => {
    const element = well.current;
    if (!element || home || overview) return;
    const measure = () => {
      const style = getComputedStyle(element);
      const width = element.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
      const height = element.clientHeight - parseFloat(style.paddingTop) - parseFloat(style.paddingBottom);
      // Hidden project/overview panels have zero geometry. Never persist that
      // as the preview size; remeasure when the editor becomes visible.
      if (width > 0 && height > 0) setWellSize({ width, height });
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [home, overview]);
  const p = state.project;
  // Pinch zoom in the preview: view only, off in full screen.
  const viewerZoom = useViewerZoom({ well, view: wellSize, canvas: p?.canvas, projectId: p?.id,
    enabled: !!p?.clips.length && !home && !overview && !record && !fullScreen });
  const previewProject = useMemo(() => p && paddingDraft !== null ? { ...p, layoutStyle: { ...p.layoutStyle, padding: paddingDraft } } : p, [p, paddingDraft]);
  const [changes, setChanges] = useState<ChangeEntry[]>([]);
  const projectIdRef = useRef<string | undefined>(undefined);
  projectIdRef.current = p?.id;
  const loadChanges = (projectId?: string) => {
    if (!projectId) return setChanges([]);
    void window.nami
      .call("changes", { projectId })
      .then((v) => projectIdRef.current === projectId && setChanges(v || []))
      .catch(() => setChanges([]));
  };
  useEffect(() => loadChanges(p?.id), [p?.id]);
  const lastChange = changes.findLast((c) => !c.undone);
  const onScreenAgent = agentOn(state.agents, p?.id);
  // Side by side with an agent's chat, the clips it just changed, and what the user points at.
  const [besideNotice, setBesideNotice] = useState<BesideNoticeEvent | null>(null);
  const [takeoverNotice, setTakeoverNotice] = useState<TakeoverNoticeEvent | null>(null);
  const [glow, setGlow] = useState<{ projectId: string; ids: string[] } | null>(null);
  const glowTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const flash = (projectId: string, ids: string[]) => {
    setGlow({ projectId, ids });
    clearTimeout(glowTimer.current);
    glowTimer.current = setTimeout(() => setGlow(null), 2200);
  };
  const [reviewNotes, setReviewNotes] = useState<string[]>([]);
  const [windowWidth, setWindowWidth] = useState(window.innerWidth);
  useEffect(() => {
    const resize = () => setWindowWidth(window.innerWidth);
    window.addEventListener("resize", resize);
    return () => window.removeEventListener("resize", resize);
  }, []);
  const beside = state.beside;
  // While NamiCut sits beside a chat, its menu lives in the first row under the top bar (next to Review in Edit,
  // the page head on Page, the top of Publish), never in the top bar, so it can't cover Page / Edit / Publish.
  const besideBox = beside?.active && beside.hostVisible ? <BesideMenu beside={beside} send={send} /> : null;
  // Narrow windows (beside a chat, or resized by hand): side panels open one at a time in their own
  // slot and the video shrinks; extra tools move into ⋯ menus. Text keeps its size.
  const narrow = windowWidth < 1100;
  const tight = windowWidth < 860;
  // Home sidebar: hidden completely or shown (remembered). Below 860 px it opens over the content.
  const [sidebarHidden, setSidebarHidden] = useState(() => localStorage.getItem("projectsCollapsed") === "true");
  const [sidebarOverlay, setSidebarOverlay] = useState(false);
  const sidebarOpen = tight ? sidebarOverlay : !sidebarHidden;
  function toggleSidebar() {
    if (tight) return setSidebarOverlay((v) => !v);
    const next = !sidebarHidden;
    setSidebarHidden(next);
    localStorage.setItem("projectsCollapsed", String(next));
  }
  useEffect(() => { if (!tight) setSidebarOverlay(false); }, [tight]);
  const [homeFolder, setHomeFolder] = useState<{ id: string; name: string; projectIds: string[] } | null>(null);
  const [homeStage, setHomeStage] = useState("All stages");
  const [newMenu, setNewMenu] = useState(false);
  const [sidebarSearch, setSidebarSearch] = useState(false);
  function showSidebar() {
    if (tight) setSidebarOverlay(true);
    else if (sidebarHidden) { setSidebarHidden(false); localStorage.setItem("projectsCollapsed", "false"); }
  }
  const [drawer, setDrawer] = useState(false);
  const [narrowTranscript, setNarrowTranscript] = useState(false);
  // ⤢ on a box (video, side panel, transcript) makes it fill the editor; press again to restore.
  const [expanded, setExpanded] = useState<"" | "viewer" | "panel" | "transcript">("");
  const [toolsMenu, setToolsMenu] = useState(false);
  const [viewMenu, setViewMenu] = useState(false);
  useEffect(() => { if (!narrow) { setDrawer(false); setNarrowTranscript(false); setToolsMenu(false); setViewMenu(false); } }, [narrow]);
  const transcriptFolded = narrow ? !narrowTranscript : transcriptCollapsed;
  const openPanel = (id: string) => { setRight(id); if (narrow) { setDrawer(true); setNarrowTranscript(false); } if (expanded && expanded !== "panel") setExpanded(""); };
  const closePanels = () => { setDrawer(false); setNarrowTranscript(false); setExpanded(""); };
  // A box that is closed can't stay expanded.
  useEffect(() => {
    if ((expanded === "panel" && (narrow ? !drawer : !layout.side)) || (expanded === "transcript" && transcriptFolded)) setExpanded("");
  }, [expanded, narrow, drawer, transcriptFolded, layout.side]);
  const closeSide = () => {
    if (expanded === "panel") setExpanded("");
    if (narrow) setDrawer(false);
    else setLayout((l) => ({ ...l, side: false }));
  };
  /** Full screen video: Esc, the exit button or ⌃⌘F again leave it; the window comes back as it was. */
  function toggleFullScreen() {
    if (document.fullscreenElement) { void document.exitFullscreen().catch(() => {}); return; }
    const el = well.current;
    if (!el || !stateRef.current.project?.clips.length || home || overview || record) return;
    setPanelsMenu(false);
    void el.requestFullscreen().catch((err) => setError("Full screen isn't available: " + String(err?.message || err)));
  }
  const toggleFullScreenRef = useRef(toggleFullScreen);
  toggleFullScreenRef.current = toggleFullScreen;
  useEffect(() => {
    const change = () => setFullScreen(!!well.current && document.fullscreenElement === well.current);
    // The View menu's "Full screen video" (a real click, so the page may go full screen).
    const menu = () => toggleFullScreenRef.current();
    document.addEventListener("fullscreenchange", change);
    window.addEventListener("namicut:fullscreen-video", menu);
    return () => { document.removeEventListener("fullscreenchange", change); window.removeEventListener("namicut:fullscreen-video", menu); };
  }, []);
  const closeButton = (
    <button className="box-expand panel-close" aria-label="Close panel" data-tip="Close panel" data-more="Click the lit rail icon to close it too" onClick={closeSide}>
      <Icon name="closePanel" size={15} />
    </button>
  );
  const expandButton = (box: "viewer" | "panel" | "transcript") => (
    <button
      className={"box-expand" + (expanded === box ? " on" : "")}
      aria-pressed={expanded === box}
      aria-label={expanded === box ? "Restore size" : "Fill the editor"}
      title={expanded === box ? "Restore size" : "Fill the editor"}
      onClick={() => setExpanded(expanded === box ? "" : box)}
    >
      <Icon name={expanded === box ? "shrink" : "expand"} size={15} />
    </button>
  );
  const pointerClips = [selected, ...multi].filter((id, i, all) => id && all.indexOf(id) === i && p?.clips.some((c) => c.id === id));
  useEffect(() => {
    if (!p || !state.mcpEnabled) return;
    // Agents read this with editor_pointer when the user says "fix this". Nothing is pushed to them.
    const t = setTimeout(() => {
      void window.nami.call("pointerSet", { projectId: p.id, clipIds: pointerClips, wordKeys: words, noteIds: reviewNotes, playhead: 0, parts: DEFAULT_PARTS }).catch(() => {});
    }, 200);
    return () => clearTimeout(t);
  }, [p?.id, pointerClips.join(","), words.join(","), reviewNotes.join(","), state.mcpEnabled]);
  const timelineWordsByClip = useMemo(() => p ? timelineWordIndex(p) : new Map<string, TimelineWord[]>(), [p]);
  const attachedAudio = useMemo(() => p ? recordingAudio(p) : { byPicture: new Map<string,Clip>(), folded: new Set<string>() }, [p]);
  const takeNames = useMemo(() => new Map(p?.takes.map(t => [t.id,p.scenes?.find(s => s.id === t.sceneId)?.name]) ?? []), [p]);
  const timelineRows = useMemo(() => new Map(p?.tracks.map(t => [t.id, packTimelineRows(p.clips.filter(c => c.trackId === t.id && !attachedAudio.folded.has(c.id)))]) ?? []), [p, attachedAudio]);
  // Ripple trim drag (main footage or its linked audio): later clips, graphics, captions and layouts slide live while the
  // edge moves; the edit itself runs once on release (one undo step).
  const [rippleDrag, setRippleDrag] = useState<{ ids: Set<string>; mode: string; span: RippleSpan } | null>(null);
  const rippleIds = useMemo(() => {
    if (!p) return new Set<string>();
    const main = mainFootageTrack(p);
    return new Set(p.clips.filter((c) => linkedClips(p, c).some((v) => v.trackId === main && v.assetId && !v.motionId)).map((c) => c.id));
  }, [p]);
  const clipSourceDuration = (c: Clip) => {
    if (c.motionId) return p?.motions.find((m) => m.id === c.motionId)?.duration;
    const a = p?.assets.find((x) => x.id === c.assetId);
    return a?.kind === "image" ? Infinity : a?.duration;
  };
  function trimDrag(c: Clip, mode: string, delta: number | null) {
    const span = delta === null || !p ? null : rippleSpan(c, mode, trimGesture(c, mode, delta, clipSourceDuration(c), true));
    setRippleDrag(span && p ? { ids: new Set(linkedClips(p, c).map((v) => v.id)), mode, span } : null);
  }
  const rippleTailCuts = useMemo(() => rippleDrag && p ? rippleTails(p.clips, rippleDrag.span) : null, [rippleDrag, p]);
  const rippleShift = (c: { id: string; start: number }) =>
    rippleDrag && !rippleDrag.ids.has(c.id) ? rippleStart(rippleDrag.span, c.start) - c.start : 0;
  const rippleRange = <T extends { start: number; duration: number }>(r: T): T => rippleDrag
    ? { ...r, start: rippleStart(rippleDrag.span, r.start), duration: rippleEnd(rippleDrag.span, r.start + r.duration) - rippleStart(rippleDrag.span, r.start) }
    : r;
  const total = p ? duration(p) : 0;
  // An open mark (I pressed, O not yet) ends at the playhead; a closed one never follows it.
  const openMarkEnd = useClockValue(clock, t => rangeIn !== null && rangeOut === null ? t : 0);
  const markRange = rangeIn === null ? null : { start: Math.min(rangeIn, rangeOut ?? openMarkEnd), end: Math.max(rangeIn, rangeOut ?? openMarkEnd) };
  async function cutMarked() {
    if (!markRange || markRange.end <= markRange.start) return;
    const r = await edit({ type: "cutRange", start: markRange.start, end: markRange.end, ripple: true });
    if (r) { clearRange(); seek(markRange.start); }
  }
  // The toolbar Delete does what ⌫ does: a range, words, a gap, a zoom/layout/caption or a clip. Footage gaps close.
  const canDeleteSelection = !!(markRange && markRange.end > markRange.start) || words.length > 0 || !!selectedGap || !!selected;
  async function deleteSelection() {
    if (markRange && markRange.end > markRange.start && !words.length) return cutMarked();
    if (!selected && words.length && p) {
      const start = wordRanges(p, words)[0]?.start;
      const result = await edit({ type: "cutWords", ids: words });
      if (result) { setWords([]); setTranscriptRange(null); if (start !== undefined) seek(start); }
      return;
    }
    if (selectedGap) return closeGap(selectedGap);
    if (!selected || !p) return;
    if (p.zooms?.some((z) => z.id === selected)) { setSelected(""); return edit({ type: "zoomRemove", id: selected }); }
    if (p.layouts?.some((l) => l.id === selected)) return edit({ type: "layoutRemove", id: selected });
    if (p.captions?.some((c) => c.id === selected)) return edit({ type: "removeCaption", id: selected });
    return deleteClip(selected);
  }
  async function deleteClip(clipId: string) {
    if (!p) return;
    const cmd = deleteClipCommand(p, clipId);
    if (!cmd) return;
    const r = await edit(cmd);
    if (r) {
      setSelected("");
      setMulti([]);
      setSelectedGap(null);
      if (cmd.type === "cutRange") {
        if (now() >= cmd.start && now() < cmd.end) seek(cmd.start);
        else if (now() >= cmd.end) seek(now() - (cmd.end - cmd.start));
      }
    }
  }
  async function closeGap(gap: TimelineGap) {
    const r = await edit({ type: "cutRange", start: gap.start, end: gap.end, ripple: true });
    if (r) {
      setSelectedGap(null);
      if (now() >= gap.start && now() < gap.end) seek(gap.start);
      else if (now() >= gap.end) seek(now() - (gap.end - gap.start));
    }
  }
  useEffect(() => {
    if (!selectedGap || !p) return;
    const stillExists = trackGaps(p, selectedGap.trackId).some(
      (g) => g.start === selectedGap.start && g.end === selectedGap.end,
    );
    if (!stillExists) setSelectedGap(null);
  }, [p, selectedGap]);
  const cursorVersion = useCursorTracks(p ?? undefined, (m, a) => window.nami.call(m, a));
  const hasScreenClips = !!p && screenClips(p).length > 0;
  const selectedZoom = p?.zooms?.find((z) => z.id === selected);
  const zoomLaneShown = hasScreenClips && (right === "zoom" || !!p?.zooms?.length);
  function openZoom(id = "") {
    setRight("zoom");
    setZoomSide("zoom");
    setSelected(id);
    setMulti([]);
    if (narrow) { setDrawer(true); setNarrowTranscript(false); }
  }
  function addZoomAtPlayhead() {
    if (!p) return;
    const next = zoomAtPlayhead(p, now());
    if (!next) return setError("Move the playhead over a screen recording, away from other zooms, to add a zoom.");
    if ("select" in next) return openZoom(next.select);
    const before = new Set((p.zooms || []).map((z) => z.id));
    void edit(next).then((r) => {
      const added = (r?.project ?? stateRef.current.project)?.zooms?.find((z: { id: string }) => !before.has(z.id));
      openZoom(added?.id || "");
    });
  }
  // The compact timeline shows one lane: the main footage (screen, else camera).
  const mainLane = p?.clips.some((c) => c.trackId === "video") || !p?.clips.some((c) => c.trackId === "camera") ? "video" : "camera";
  useEffect(() => setPanelsMenu(false), [home, overview, record]);
  const hasVisualClips = !!p?.clips.some(c => c.motionId ||
    p.assets.some(a => a.id === c.assetId && a.kind !== "audio"));
  const [timelineViewportWidth, setTimelineViewportWidth] = useState(900);
  const [timelineScrollLeft, setTimelineScrollLeft] = useState(0);
  /** The timeline and transcript follow the playhead until the user scrolls by hand; play, F or the pill resume it. */
  const followPlayhead = useRef(true);
  useEffect(() => {
    const element = timelineScroll.current;
    if (!element || home || overview) return;
    const measure = () => {
      if (element.clientWidth > 0) setTimelineViewportWidth(element.clientWidth);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [home, overview]);
  const timelineWidth = Math.max(timelineViewportWidth, seconds(total) * zoom + 220);
  const rulerTicks = useMemo(
    () =>
      visibleRulerTicks({
        zoom,
        scrollLeft: timelineScrollLeft,
        viewportWidth: timelineViewportWidth,
        timelineWidth,
        fps: p?.canvas.fps || 30,
      }),
    [zoom, timelineScrollLeft, timelineViewportWidth, timelineWidth, p?.canvas.fps],
  );
  const transcription = useTranscriptionState(p?.id, send);
  function transcribeSingleAsset(assetId: string) {
    if (!transcription.modelReady) {
      foldTranscript(false);
      setError("Download a local transcription model in the Transcript panel first.");
      return;
    }
    void transcription.enqueue([assetId], { onlyMissing: false });
  }
  // Rail: 8 panels, ⌘1–⌘8 in this order. An item that can't act is greyed and still opens to say why.
  const RAIL: [string, string, string, string, string][] = [
    ["canvas", "Canvas", "canvas", "⌘1", "Video size, padding and background"],
    ["layout", "Layout", "layout", "⌘2", "Where the screen and camera sit"],
    ["zoom", "Zoom", "zoom", "⌘3", "Zoom blocks and the cursor"],
    ["properties", "Clip", "media", "⌘4", "Timing, speed, audio and transitions"],
    ["motion", "Graphics", "motion", "⌘5", "Titles, graphics and My Library"],
    ["media", "Media", "folder", "⌘6", "Film and Materials"],
    ["page", "Page", "page", "⌘7", "Your script beside the video"],
    ["agent", "Agents", "agent", "⌘8", "Let AI agents edit"],
  ];
  const railWhy = (id: string) => !p ? undefined
    : id === "layout" && !hasVisualClips ? "Needs a screen or camera clip on the timeline. Click to see how to add one."
    : id === "zoom" && !hasScreenClips ? "Needs a screen recording on the timeline. Click to see how to add one."
    : undefined;
  const [railTip, setRailTip] = useState<{ x: number; y: number; bottom?: number; centre?: boolean; label: string; key: string; text: string } | null>(null);
  const railTipRef = useRef<HTMLDivElement>(null);
  // Above/below tips sit centred on their control; they shift only as far as needed to stay 8 px inside the window.
  useLayoutEffect(() => {
    const el = railTipRef.current;
    if (!el || !railTip?.centre) return;
    const w = el.offsetWidth;
    el.style.left = `${Math.round(Math.max(8, Math.min(railTip.x - w / 2, innerWidth - w - 8)))}px`;
  }, [railTip]);
  // One tooltip look for the rail and every [data-tip] control: name, key, one line.
  useEffect(() => {
    let shown: Element | null = null;
    const over = (e: MouseEvent) => {
      const el = (e.target as HTMLElement).closest?.("[data-tip]") as HTMLElement | null;
      if (el === shown) return;
      shown = el;
      if (!el) { setRailTip(null); return; }
      // Beside (rail), below (top of the window) or above by its bottom edge, so a 2-line tip never covers its own control.
      const r = el.getBoundingClientRect(), below = r.top < 120, side = el.dataset.tipSide === "right";
      setRailTip({
        x: Math.round(side ? r.right + 8 : r.left + r.width / 2), centre: !side,
        y: Math.round(side ? r.top + r.height / 2 - 18 : below ? r.bottom + 6 : 0),
        bottom: side || below ? undefined : Math.round(innerHeight - r.top + 6),
        label: el.dataset.tip!, key: el.dataset.keys || "", text: el.dataset.more || "",
      });
    };
    const leave = () => { shown = null; setRailTip(null); };
    const focus = (e: FocusEvent) => { const el = e.target as HTMLElement; if (el.matches?.("[data-tip]:focus-visible")) over({ target: el } as unknown as MouseEvent); else if (shown) leave(); };
    // A mouse click doesn't leave focus on a button, switch, tab or slider, so Space and the shortcuts keep working.
    const click = (e: MouseEvent) => {
      if (e.detail === 0) return;
      const a = document.activeElement as HTMLElement | null;
      if (a && a.matches("button, [role=button], [role=switch], [role=tab], input[type=range], input[type=checkbox], input[type=radio]")
        && !a.closest("details, [role=menu], [role=dialog], .modal, .st, .export-queue, .sp-menu, .editor-context-menu, .view-more-menu")) a.blur();
    };
    document.addEventListener("mouseover", over);
    document.addEventListener("mouseleave", leave);
    document.addEventListener("mousedown", leave, true);
    document.addEventListener("click", click);
    document.addEventListener("focusin", focus);
    return () => { document.removeEventListener("focusin", focus); document.removeEventListener("mouseover", over); document.removeEventListener("mouseleave", leave); document.removeEventListener("mousedown", leave, true); document.removeEventListener("click", click); };
  }, []);
  function railOpen(id: string) {
    if (narrow && drawer && right === id) { closePanels(); return; }
    // The lit icon again closes the side panel; any icon opens it on that panel.
    if (!narrow && railClick(layout, right, id).close) { closeSide(); return; }
    if (expanded && expanded !== "panel") setExpanded("");
    setReview(false);
    if (id === "layout" && hasVisualClips) openLayout(selectedLayout || activeLayout, now());
    else if (id === "zoom") { setRight("zoom"); if (!selectedZoom) setSelected(""); }
    else setRight(id);
    if (narrow) { setDrawer(true); setNarrowTranscript(false); }
  }
  const selectedLayout = p?.layouts?.find((l) => l.id === selected);
  const glideMarks = useMemo(() => (p ? glideStarts(p, total) : []), [p, total]);
  /** A layout segment whose start or end carries a glide chip keeps its label clear of the chip. */
  const chipSides = (start: number, end: number) =>
    (glideMarks.includes(start) ? " chip-start" : "") + (glideMarks.includes(end) ? " chip-end" : "");
  const activeLayout = useClockValue(clock, t => p ? evaluateLayout(p, t) : undefined);
  const defaultLayoutSelected = right === "layout" && !selected && hasVisualClips;
  const canSplitLayout = useClockValue(clock, t => {
    const range = selectedLayout ?? (defaultLayoutSelected && p
      ? layoutGaps(p, total).find(g => t >= g.start && t < g.start + g.duration)
      : undefined);
    return !!range && t > range.start && t < range.start + range.duration;
  });
  // The Layout panel shows the selected section; with a screen/camera picked on the video it shows the section there.
  const pickedSource = !!p && right === "layout" && !!selected && p.clips.some((c) => c.id === selected && (c.trackId === "video" || c.trackId === "camera"));
  const panelLayout = selectedLayout ?? (pickedSource ? p!.layouts?.find((l) => layoutCursor >= l.start && layoutCursor < l.start + l.duration) : undefined);
  const layoutTarget = panelLayout;
  const gap = p
    ? layoutGaps(p, total).find(
        (g) => layoutCursor >= g.start && layoutCursor < g.start + g.duration,
      )
    : undefined;
  const layoutStart = panelLayout?.start ?? gap?.start ?? layoutCursor;
  const layoutEnd = panelLayout
    ? panelLayout.start + panelLayout.duration
    : gap
      ? gap.start + gap.duration
      : layoutStart;
  useEffect(() => {
    if (inspectorRef.current) inspectorRef.current.scrollTop = 0;
  }, [right, selectedLayout?.id, layoutCursor]);
  useEffect(() => {
    setSelected("");
    clearRange();
    setLayoutCursor(0);
    setTimelineTool("select");
    setCollapsedGroups({});
  }, [p?.id]);
  // A project opens with its lanes at the top (not the last project's scroll, which can leave a lane half under the ruler).
  // Done once the editor is visible: a hidden timeline ignores scrollTop.
  const lanesReset = useRef("");
  useEffect(() => {
    if (!p || home || overview || lanesReset.current === p.id) return;
    lanesReset.current = p.id;
    requestAnimationFrame(() => { if (timelineScroll.current) timelineScroll.current.scrollTop = 0; });
  }, [p?.id, home, overview]);
  useEffect(() => {
    if (!p || !selected) return;
    const c = p.clips.find(c => c.id === selected);
    if (p.zooms?.some((z) => z.id === selected)) return;
    const group = c ? timelineGroupForClip(p, c) : p.layouts?.some(l => l.id === selected) ? "layout" : "captions";
    setCollapsedGroups(groups => groups[group] ? { ...groups, [group]: false } : groups);
  }, [selected, p?.id]);
  function toggleGroup(id: string) { setCollapsedGroups(groups => ({...groups, [id]: !groups[id]})); }
  function revealGroupedClip(id: string, group: string) {
    setCollapsedGroups(groups => ({...groups, [group]: false}));
    setSelected(id); setRight(group === "layout" ? "layout" : "properties");
    requestAnimationFrame(() => {
      const node = [...(timelineRef.current?.querySelectorAll<HTMLElement>("[data-clip-id]") ?? [])].find(n => n.dataset.clipId === id);
      node?.scrollIntoView({block:"nearest", inline:"nearest"}); node?.focus({preventScroll:true});
    });
  }
  function openLayout(l?: LayoutSegment, at = now()) {
    setRight("layout");
    setSelected(l?.id || "");
    setMulti([]);
    setLayoutCursor(at);
    setPlaying(false);
    if (l && (now() < l.start || now() >= l.start + l.duration)) seek(l.start);
    else if (!l) seek(at);
    if (inspectorRef.current) inspectorRef.current.scrollTop = 0;
  }
  async function changeLayout(
    value: Partial<LayoutSegment>,
    override?: LayoutSegment | null,
    resetBackground = false,
  ) {
    if (!p) return;
    const target = override === undefined ? panelLayout : override;
    if (target) {
      if (now() < target.start || now() >= target.start + target.duration)
        seek(target.start);
      return edit({
        type: "layoutUpdate",
        id: target.id,
        value,
        resetBackground,
      });
    }
    const at = override === null ? now() : layoutCursor;
    const range = layoutGaps(p, total).find(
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
  async function splitLayout(l: LayoutSegment | undefined, at: number) {
    const result = await edit({ type: "layoutSplit", id: l?.id, at });
    if (result?.project) {
      const next = evaluateLayout(result.project, at);
      openLayout(next, at);
      seek(at);
    }
  }
  async function patchVisual(id: string, value: Partial<Clip>) {
    const c = p?.clips.find((c) => c.id === id);
    const source =
      c?.trackId === "video"
        ? "screen"
        : c?.trackId === "camera"
          ? "camera"
          : null;
    const computed = source && p ? layoutStateAt(p, now()) : undefined;
    if (source && p && computed) {
      // Computed layouts: the camera snaps to a spot, its size is project-wide, crop stays on the clip.
      if (value.crop) return edit({ type: "patch", id, value: { crop: value.crop } });
      if (value.appearance?.shape && source === "camera")
        return edit({ type: "layoutStyle", value: { cameraShape: value.appearance.shape === "circle" ? "circle" : "rounded" } });
      if (!value.rect || source !== "camera" || computed.kind !== "bubble") return;
      const l = evaluateLayout(p, now());
      const snap = snapBubble(p, computed, value.rect);
      if (snap.size !== undefined) await edit({ type: "layoutStyle", value: { cameraSize: snap.size } });
      const v = { position: snap.position };
      if (l?.kind) return edit({ type: "layoutUpdate", id: l.id, value: v });
      return changeLayout({ kind: "bubble", name: "Screen + camera", ...v }, l ?? null);
    }
    if (source && p) {
      const l = evaluateLayout(p, now());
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
  function exportVideo() {
    setPlaying(false);
    setShowExport(true);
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
  const clipIsVisual = !!clip && clip.sourceStream !== "audio" && (!!motion || p?.assets.find(a => a.id === clip.assetId)?.kind !== "audio");
  const sourceClipCount = motion?.package ? p!.clips.filter(c =>
    motionSourceKey(p!.motions.find(m => m.id === c.motionId)?.package) === motionSourceKey(motion.package),
  ).length : 0;
  // Screen/camera are placed by Layout; Clip opens on the first tab that does something for this clip.
  const layoutPlaced = !!clip && !motion && (clip.trackId === "video" || clip.trackId === "camera");
  const clipLayers = clip && p ? layerChoices(clip, p.tracks, p.assets.find(a => a.id === clip.assetId)?.kind) : null;
  const clipHasSound = !!clip && !!p && clipSettings(clip, p.assets, p.motions).sound;
  useEffect(() => { setClipPane(motion ? "design" : clipIsVisual && !layoutPlaced ? "position" : "timing"); }, [clip?.id]);
  // Right-click › Speed… / Transition…: Clip opens on Timing, scrolled so the section is fully in view (8 px under the
  // header), with a short soft highlight and the keyboard in the speed box / the In choice.
  const [clipJump, setClipJump] = useState<{ id: string; section: "speed" | "transitions" | "audio"; n: number; ready?: boolean } | null>(null);
  const openClipSection = (id: string, section: "speed" | "transitions" | "audio") => {
    setSelected(id); setRight("properties"); setClipJump({ id, section, n: Date.now() });
  };
  useEffect(() => {
    if (!clipJump || clip?.id !== clipJump.id || right !== "properties") return;
    // First pass: pick Timing after the clip's default tab is chosen (same commit, so this one wins).
    if (!clipJump.ready || clipPane !== "timing") { setClipPane("timing"); setClipJump({ ...clipJump, ready: true }); return; }
    const jump = clipJump; setClipJump(null);
    requestAnimationFrame(() => {
      const body = document.querySelector<HTMLElement>("aside.inspector .pc-body");
      const sec = body?.querySelector<HTMLElement>(`.pc-sec[aria-label="${jump.section === "speed" ? "Speed" : jump.section === "audio" ? "Audio" : "Transitions"}"]`);
      if (!body || !sec) return;
      body.scrollTop += sec.getBoundingClientRect().top - body.getBoundingClientRect().top - 8;
      sec.classList.remove("pc-flash"); void sec.offsetWidth; sec.classList.add("pc-flash");
      window.setTimeout(() => sec.classList.remove("pc-flash"), 1400);
      const target = jump.section === "speed"
        ? sec.querySelector<HTMLElement>('input.pc-box[aria-label="Speed value"]')
        : jump.section === "audio" ? sec.querySelector<HTMLElement>('input[aria-label="Volume value"]') : sec.querySelector<HTMLElement>('[role="group"][aria-label="In"] button[aria-pressed="true"]');
      target?.focus({ preventScroll: true });
      // The value is selected, so typing replaces it (the box's own select can lose to the click that opened it).
      if (target instanceof HTMLInputElement) window.setTimeout(() => { if (document.activeElement === target) target.select(); }, 60);
    });
  }, [clipJump, clip?.id, clipPane, right]);
  const clipChip = clip && p ? (() => {
    const asset = p.assets.find((a) => a.id === clip.assetId);
    const role = motion ? "Graphic" : clip.trackId === "video" ? "Screen" : clip.trackId === "camera" ? "Camera" : asset?.kind === "audio" ? "Audio" : "Overlay";
    const take = asset?.takeId ? p.takes?.find((t) => t.id === asset.takeId)?.name : undefined;
    const track = p.tracks.find((t) => t.id === clip.trackId)?.name;
    return [role, take || (track !== role ? track : undefined)].filter(Boolean).join(" · ");
  })() : undefined;
  const reviewPlaybackEnd = useRef<number | null>(null);
  const playingRef = useRef(playing);
  playingRef.current = playing;
  const busy = !!state.busy || state.capturing;
  async function updateScene(id: string, name: string, length?: SceneLength) {
    const result = await send("motionRefresh", { id, revision: stateRef.current.project!.revision, length });
    setSceneChoice(result?.needsChoice ? { id, name, plan: result } : null);
  }
  const projectListRequest = useRef(0);
  async function send(method: string, args: any = {}) {
    try {
      setError("");
      const listRequest = method === "projects" ? ++projectListRequest.current : 0;
      const value = await window.nami.call(method, args);
      if (value?.state?.project !== undefined) {
        stateRef.current = value.state;
        setState(value.state);
      }
      if (value?.project !== undefined) {
        stateRef.current = value;
        setState(value);
      }
      if (listRequest && listRequest === projectListRequest.current) setProjects(value || []);
      if (method === "projectAction")
        await send("projects");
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
      if (["importBackground", "backgroundPresets"].includes(method)) throw e;
      return null;
    }
  }
  const edit = (command: Command) =>
    send("edit", { command, revision: stateRef.current.project?.revision });
  /** The lane and time a dragged Materials card lands on: the lane under the pointer when the file fits it,
   * at the pointer's time, moved to the first free spot so it never covers a clip. */
  const materialLanding = (e: React.DragEvent<HTMLElement>, track: Project["tracks"][number], row: number) => {
    const d = draggingMaterial, project = stateRef.current.project;
    const asset = d && project?.assets.find((a) => a.id === d.assetId);
    if (!d || !project || !asset) return null;
    const audio = asset.kind === "audio", fits = audio ? track.kind === "audio" : track.kind !== "audio";
    const trackId = fits ? track.id : audio ? project.tracks.find((t) => t.kind === "audio")?.id ?? null : "video";
    const length = asset.kind === "image" ? ticks(5) : asset.duration;
    const companions = (d.with ?? []).map((id) => project.assets.find((a) => a.id === id)).filter(Boolean) as Project["assets"];
    const lanes = [trackId, ...companions.map((a) => (a.kind === "audio" ? project.tracks.find((t) => t.kind === "audio")?.id ?? null : trackId === "camera" ? "video" : "camera"))]
      .filter((id): id is string => !!id);
    let at = Math.max(0, ticks((e.clientX - e.currentTarget.getBoundingClientRect().left - 144) / zoom));
    for (let moved = true, guard = 0; moved && guard < 100; guard++) {
      moved = false;
      for (const lane of new Set(lanes)) {
        const next = freeSpot(project.clips.filter((c) => c.trackId === lane), at, length);
        if (next !== at) { at = next; moved = true; }
      }
    }
    return { shownOn: fits ? track.id : trackId ?? track.id, row: fits ? row : 0, trackId, start: at, duration: length };
  };
  // The open panel tints the lane(s) it edits (Canvas and Agents edit none).
  const litTracks = new Set<string>(
    right === "properties" ? (clip ? [clip.trackId] : selectedCaption ? ["captions"] : [])
    : right === "zoom" && zoomSide === "cursor" ? ["video"]
    : right === "motion" ? (p?.tracks.filter((t) => t.kind === "motion").map((t) => t.id) ?? [])
    : [],
  );
  const partsFile = useParts(p?.id || "");
  const litLayout = right === "layout", litZoom = right === "zoom" && zoomSide === "zoom", litScenes = right === "media", litParts = right === "page" && partsFile.parts.length > 0;
  // Lanes end on a lane edge. Every lane keeps its own height; a plain filler under the last lane (the timeline background
  // and the lane-label column, no border) takes the leftover space: the few pixels that let scrolling to the end land on a
  // lane edge (no lane part-way under the ruler), or the empty space when all lanes fit.
  useEffect(() => {
    const box = timelineScroll.current, content = box?.querySelector<HTMLElement>(".timeline-content");
    if (!box || !content) return;
    let frame = 0;
    const fit = () => {
      const filler = content.querySelector<HTMLElement>(":scope > .lane-filler");
      if (!filler) return;
      const ruler = box.querySelector<HTMLElement>(".ruler")?.offsetHeight ?? 30, view = box.clientHeight - ruler;
      const rows = [...box.querySelectorAll<HTMLElement>(".track, .timeline-group-header")].filter((r) => r.offsetParent);
      const last = rows[rows.length - 1], had = filler.offsetHeight;
      if (!last || view <= 0) { if (had) filler.style.height = "0px"; return; }
      const top0 = box.getBoundingClientRect().top - box.scrollTop + ruler;
      const at = (e: Element) => e.getBoundingClientRect().top - top0;
      const over = at(last) + last.offsetHeight - view, edge = rows.map(at).find((e) => e >= over - 0.5);
      const h = over > 0 ? (edge !== undefined ? Math.round(edge - over) : 0) : Math.floor(-over);
      if (h !== had) filler.style.height = h + "px";
    };
    const later = () => { cancelAnimationFrame(frame); frame = requestAnimationFrame(fit); };
    const watch = new ResizeObserver(later); watch.observe(box); watch.observe(content);
    const rowsChange = new MutationObserver(later); rowsChange.observe(content, { childList: true, subtree: true, attributes: true, attributeFilter: ["class", "hidden"] });
    later();
    return () => { cancelAnimationFrame(frame); watch.disconnect(); rowsChange.disconnect(); };
  }, [p?.id, home, overview]);
  useEffect(() => {
    // A lit lane that is out of view scrolls in by the least amount (like scrollIntoView "nearest"), landing on a lane
    // edge so no lane sits part-way under the ruler. A lane already fully in view never scrolls.
    const box = timelineScroll.current, lane = box?.querySelector<HTMLElement>(".lane-lit");
    if (!box || !lane) return;
    const ruler = box.querySelector<HTMLElement>(".ruler")?.offsetHeight ?? 30;
    const view = box.clientHeight - ruler, st = box.scrollTop, top0 = box.getBoundingClientRect().top - st + ruler;
    const at = (e: Element) => e.getBoundingClientRect().top - top0;
    const top = at(lane), bottom = top + lane.offsetHeight;
    if (top >= st - 0.5 && bottom <= st + view + 0.5) return;
    const edges = [...box.querySelectorAll<HTMLElement>(".track, .timeline-group-header")].filter((r) => r.offsetParent).map(at).sort((x, y) => x - y);
    box.scrollTop = top < st ? top : (edges.find((e) => e >= bottom - view - 0.5 && e <= top + 0.5) ?? top);
  }, [right, zoomSide, clip?.trackId]);
  useEffect(() => {
    if (!p) return;
    const saved = localStorage.getItem("transcriptCollapsed:" + p.id);
    setTranscriptCollapsed(saved === null ? screenClips(p).length > 0 : saved === "true");
  }, [p?.id]);
  function setFold(value: boolean) {
    setTranscriptCollapsed(value);
    if (p) localStorage.setItem("transcriptCollapsed:" + p.id, String(value));
  }
  function foldTranscript(value: boolean) {
    if (value && expanded === "transcript") setExpanded("");
    if (narrow) { setNarrowTranscript(!value); if (!value) setDrawer(false); return; }
    setFold(value);
    endBig();
  }
  /** Panels menu: Big preview / Reset set the whole layout at once (transcript fold included). */
  function applyPanels(next: Panels) {
    setLayout({ side: next.side, timeline: next.timeline, compact: next.compact, big: next.big });
    if (next.transcript === transcriptCollapsed) setFold(!next.transcript);
    setExpanded("");
    setDrawer(false);
    setNarrowTranscript(false);
  }
  function panelsAction(action: "transcript" | "side" | "timeline" | "big" | "reset") {
    setPanelsMenu(false);
    if (action === "transcript") foldTranscript(!transcriptFolded);
    else if (action === "side") {
      if (narrow) { setDrawer(!drawer); setNarrowTranscript(false); }
      else if (layout.side) closeSide();
      else setLayout((l) => ({ ...openSide(l), big: null }));
    } else if (action === "timeline") setLayout((l) => ({ ...l, timeline: !l.timeline, big: null }));
    else if (action === "big") applyPanels(toggleBig({ ...layout, transcript: !transcriptCollapsed }));
    else {
      applyPanels(resetPanels());
      setRightWidth(DEFAULT_SIZES.rightWidth); localStorage.setItem("rightWidth", String(DEFAULT_SIZES.rightWidth));
      setLeftWidth(DEFAULT_SIZES.leftWidth); localStorage.setItem("leftWidth", String(DEFAULT_SIZES.leftWidth));
      setTimelineHeight(DEFAULT_SIZES.timelineHeight); localStorage.setItem("timelineHeight", String(DEFAULT_SIZES.timelineHeight));
    }
  }
  // Status bar path + Parts lane labels: read-only Page snapshot (never syncs scenes).
  const [editorPage, setEditorPage] = useState<Page | null>(null);
  useEffect(() => {
    const id = p?.id; setEditorPage(null);
    if (!id) return;
    const read = () => void window.nami.call("pageRead", { projectId: id }).then((page) => { if (projectIdRef.current === id) setEditorPage(page); }).catch(() => {});
    read();
    const off = window.nami.subscribe((e: any) => { if (e.type === "page" && e.projectId === id) read(); });
    window.addEventListener("focus", read);
    return () => { off(); window.removeEventListener("focus", read); };
  }, [p?.id]);
  useEffect(() => {
    void send("state");
    return window.nami.subscribe((e) => {
      if (e.type === "previews") setPreviewRows(e.previews, e.paused);
      if (e.type === "agents") setState((old: any) => { const next = { ...old, agents: e.rows }; stateRef.current = next; return next; });
      if (e.type === "beside") {
        // "Show me in NamiCut" always lands in the editor on that video, even from the Projects page.
        if (e.beside?.active && e.beside.sessionId && e.beside.sessionId !== stateRef.current.beside?.sessionId) { setHome(false); showTab("edit"); }
        setState((old: any) => { const next = { ...old, beside: e.beside }; stateRef.current = next; return next; });
      }
      if (e.type === "besideNotice") setBesideNotice({ text: e.text, undo: e.undo, backSessionId: e.backSessionId, backLabel: e.backLabel });
      if (e.type === "changes" && e.projectId === projectIdRef.current) loadChanges(e.projectId);
      if (e.type === "takeover") setTakeoverNotice({ projectId: e.projectId, takeoverId: e.takeoverId, text: e.text });
      if (e.type === "review-seek") { seekGeneration.current++; reviewPlaybackEnd.current=null; setPlaying(false); setTime(e.time); }
      if(e.type === "exportJobs"){const previous=stateRef.current;const completed=e.jobs.some((j:any)=>j.stage==="completed"&&j.projectId===previous.project?.id&&previous.exportJobs?.find((old:any)=>old.id===j.id)?.stage!=="completed");setState((old:any)=>{const next={...old,exportJobs:e.jobs};stateRef.current=next;return next;}); if(completed)void window.nami.call("delivery").then(setDelivery).catch(()=>{});}
      if (e.type === "state") {
        if (
          e.state.exportStatus?.stage === "completed" &&
          e.state.exportStatus.projectId === e.state.project?.id
        )
          void window.nami
            .call("delivery")
            .then(setDelivery)
            .catch((err) => setError(String(err)));
        stateRef.current = e.state;
        setState(e.state);
        setPreviewRows(e.state.previews);
      }
      if (e.type === "review" && e.projectId === stateRef.current.project?.id && e.review.requestedBy === "agent" && e.review.status === "waiting") {
        setHome(false); showTab("publish");
      }
      // A recorded Material: back to its Record window, the clip listed there (nothing on the timeline).
      // Only this window's own clips: one from an earlier window is saved and placed, but not adopted here.
      const mine = clipForWindow(recordMaterialRef.current, stateRef.current.project?.id, e);
      if (mine) {
        setMaterialClips((list) => [...list, mine.clip]);
        const next = { ...recordMaterialRef.current!, place: mine.place };
        recordMaterialRef.current = next;
        setRecordMaterial(next);
        setRecord(true);
      }
      if (e.type === "takeReady" && e.projectId === stateRef.current.project?.id) {
        setReplaced(!!e.replaced);
        setRedoTarget("");
        setHome(false);
        showTab("edit");
        setSelected(e.id);
        setTime(e.time);
        setRight("media");
        if (e.sceneId) setSceneId(e.sceneId);
        setReviewTake(e.takeId || "");
        setRecord(true);
      }
      if (e.type === "error") {
        setError(e.message);
        setCountdown(0);
      }
      if (e.type === "capture") {
        // Warnings go to the recorder bar; they are not a recording state.
        if (e.event !== "warning") setCaptureStatus(e.event);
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
    setTranscriptRange(null);
    setSceneId("");
    setOverlayTrack("motion");
  }, [p?.id]);
  const playbackRuns = useMemo(() => p ? audioRuns(p) : [], [p]);
  // Canvas, transcript and motion-source edits must not restart an unchanged sound mix.
  const cuts = useRef<number[]>([]);
  cuts.current = useMemo(() => (p ? cutTimes(p) : []), [p]);
  const previewVersion = usePreviewVersion();
  const audioPlanKey = useMemo(() => JSON.stringify([p?.id, state.projectDirectory, playbackRuns, previewVersion]), [p?.id, state.projectDirectory, playbackRuns, previewVersion]);
  const audioPool=useMemo(()=>new PreviewAudioPool(),[]);
  useEffect(()=>()=>audioPool.dispose(),[audioPool]);
  const transport=useMemo(()=>new PlaybackTransport(playbackRuns,assetId=>audioPool.create(previewURL(assetId)),media=>audioPool.release(media)),[audioPlanKey]);
  useEffect(() => () => transport.dispose(), [transport]);
  // The player: one engine for picture and sound. View → "Use old player" (one release) goes back to the media tags.
  const [newPlayer, setNewPlayer] = useState(newPlayerEnabled);
  useEffect(() => {
    const use = (e: Event) => {
      const old = !!(e as CustomEvent<boolean>).detail;
      localStorage.setItem("oldPlayer", String(old));
      setNewPlayer(newPlayerEnabled());
    };
    window.addEventListener("namicut:old-player", use);
    return () => window.removeEventListener("namicut:old-player", use);
  }, []);
  const { engine, unsupported } = useMemo(() => {
    const why = newPlayer ? engineUnsupported() : "";
    if (!newPlayer || why) return { engine: null, unsupported: why };
    try { return { engine: new EnginePlayer(), unsupported: "" }; } catch (e) { return { engine: null, unsupported: String((e as Error)?.message || e) }; }
  }, [newPlayer]);
  const [engineError, setEngineError] = useState("");
  const playerError = unsupported ? `Player could not start: ${unsupported}` : engineError;
  useEffect(() => {
    setEngineError(engine?.startError ?? "");
    if (engine) engine.onStartError = (message) => { setEngineError(message); if (message) setPlaying(false); };
    (window as any).__namiEngine = engine;
    // A video the decoder can't play (ProRes…) plays from its preview copy, made first, in Full too.
    if (engine) engine.onUnsupported = (assetId) => void window.nami.call("previewRequire", { assetId }).catch(() => {});
    return () => engine?.dispose();
  }, [engine]);
  useEffect(() => {
    if (!engine || !previewProject) return;
    engine.setModel(playbackModel(previewProject, (id) => ({ url: previewURL(id), stillUrl: stillURL(id) })));
    engine.setLayers(previewProject, now(), mediaURL);
  }, [engine, previewProject, previewVersion]);
  useEffect(() => { if (engine && !playing) engine.seek(now()); }, [engine, playing, p?.revision, previewVersion]);
  useClockEffect(clock, (t) => { if (engine && !playingRef.current) engine.seek(t); });
  const player = engine ?? transport;
  // Copies switch in only while paused; copy-making waits while the preview plays.
  const previewRunning = playing && !home && !overview;
  useEffect(() => {
    setPreviewPlaying(previewRunning);
    void window.nami.call("previewPlaying", { playing: previewRunning }).catch(() => {});
  }, [previewRunning]);
  const previewQuality = usePreviewQuality();
  useEffect(() => { void window.nami.call("previewQuality", { quality: previewQuality }).catch(() => {}); }, [previewQuality]);
  useEffect(() => {
    (window as any).__namiPreviewOriginals = (on: boolean) => { setPreviewOriginals(on); return true; };
    return () => { delete (window as any).__namiPreviewOriginals; };
  }, []);
  useEffect(() => {
    if (!playing || home || overview || playerError) {
      player.pause(); setPlaybackReady(false); clock.sync(null);
      if (home || overview || playerError) setPlaying(false);
      return;
    }
    player.start(seconds(now()), previewRate, performance.now());
    const generation=seekGeneration.current;
    let frame = 0, nextPaint = performance.now(), shown = now(), lastStep = performance.now();
    const smooth = new SmoothTime();
    function step() {
      if(generation!==seekGeneration.current)return;
      const now=performance.now();
      const sound = ticks(player.tick(now));
      const running = player.state === "playing";
      // The sound's position moves in uneven steps; the picture runs on evenly between them.
      const next = smooth.at(sound, now, running ? previewRate * 1000 : 0);
      // Videos steer to this, not to the painted time: that one is up to a frame and a half old.
      clock.sync({ time: next, at: now, rate: running ? previewRate * 1000 : 0 });
      setPlaybackReady(running);
      if (player.error) { setError(player.error); setPlaying(false); return; }
      // Stop the picture in the same update as the last time, not one render later.
      if (next >= total) { setPlaybackReady(false); setTime(total); setPlaying(false); return; }
      const rangeEnd = reviewPlaybackEnd.current;
      if (rangeEnd !== null && next >= rangeEnd) { setPlaybackReady(false); setTime(rangeEnd); setPlaying(false); reviewPlaybackEnd.current = null; return; }
      // Preserve the 30fps phase instead of restarting the interval after each
      // paint; small RAF jitter otherwise turns every other frame into every third.
      // A cut is painted on the animation frame before the position reaches it. Waiting for the 30fps tick
      // showed one or two frames of the removed range first.
      const cut = running ? cutAhead(cuts.current, shown, next, Math.min(20, Math.max(4, now - lastStep)) * previewRate * 1000) : null;
      lastStep = now;
      if (cut !== null && cut < total) setTime(shown = cut);
      else if (now >= nextPaint - 0.5) {
        setTime(shown = Math.max(shown, next));
        nextPaint += 1000 / 30;
        if(nextPaint < now)nextPaint=now+1000/30;
      }
      // Panels follow the stored time 30 times a second; the picture is painted from the exact time on every
      // frame. A cut painted ahead (above) holds until the position reaches it, so nothing steps back.
      clock.paint(Math.max(shown, next));
      frame = requestAnimationFrame(step);
    }
    frame = requestAnimationFrame(step);
    return () => { cancelAnimationFrame(frame); player.pause(); clock.sync(null); clock.paint(null); };
  }, [playing, total, previewRate, player, home, overview, playerError]);
  function scrollTimeline(left: number) {
    const el = horizontalScroll.current;
    const value = Math.max(0, Math.min(left, el ? el.scrollWidth - el.clientWidth : left));
    if (el && el.scrollLeft !== value) el.scrollLeft = value;
    if (timelineScroll.current) timelineScroll.current.scrollLeft = value;
    if (layoutScroll.current) layoutScroll.current.scrollLeft = value;
    if (zoomScroll.current) zoomScroll.current.scrollLeft = value;
    timelineView.current.scrollLeft = value;
    setTimelineScrollLeft(value);
  }
  function zoomTimeline(value: number, pointerX?: number) {
    const current = timelineView.current;
    const anchor = pointerX ?? Math.max(144, Math.min(timelineViewportWidth, 144 + seconds(now()) * current.zoom - current.scrollLeft));
    const next = anchoredZoom(current.zoom, value, current.scrollLeft, anchor);
    timelineView.current = next; pendingZoomScroll.current = next.scrollLeft;
    manualTimelineUntil.current = performance.now() + 1500;
    setZoom(next.zoom);
  }
  function fitTimeline() {
    const nextZoom = fitTimelineZoom(total, timelineViewportWidth);
    timelineView.current = { zoom: nextZoom, scrollLeft: 0 };
    pendingZoomScroll.current = 0;
    manualTimelineUntil.current = performance.now() + 1500;
    setZoom(nextZoom);
  }
  useLayoutEffect(() => {
    timelineView.current.zoom = zoom;
    scrollTimeline(pendingZoomScroll.current ?? timelineView.current.scrollLeft);
    pendingZoomScroll.current = null;
  }, [zoom, timelineViewportWidth, total, hasVisualClips]);
  useEffect(() => {
    const viewport = timelineViewport.current;
    if (!viewport) return;
    let frame = 0;
    const wheel = (event: WheelEvent) => {
      if (event.ctrlKey) {
        event.preventDefault();
        const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? viewport.clientHeight : 1;
        const current = timelineView.current;
        const next = anchoredZoom(current.zoom, current.zoom * Math.exp(-event.deltaY * unit * 0.01), current.scrollLeft, event.clientX - viewport.getBoundingClientRect().left);
        timelineView.current = next; pendingZoomScroll.current = next.scrollLeft;
        manualTimelineUntil.current = performance.now() + 1500;
        if (!frame) frame = requestAnimationFrame(() => { frame = 0; setZoom(timelineView.current.zoom); });
      } else {
        // A trackpad swipe up or down always carries a few px sideways. Only a mostly-sideways swipe scrolls the
        // timeline (and stops following); the rest scrolls the lanes.
        const delta = event.shiftKey ? (event.deltaX || event.deltaY) : Math.abs(event.deltaX) > Math.abs(event.deltaY) ? event.deltaX : 0;
        if (delta) {
          event.preventDefault(); manualTimelineUntil.current = performance.now() + 1500; followPlayhead.current = false;
          scrollTimeline(timelineView.current.scrollLeft + delta * (event.deltaMode === 1 ? 16 : 1));
          if (!event.shiftKey && timelineScroll.current) timelineScroll.current.scrollTop += event.deltaY;
        } else if (event.deltaX || (event.target as HTMLElement).closest(".timeline-layout-scroll")) {
          event.preventDefault(); if (timelineScroll.current) timelineScroll.current.scrollTop += event.deltaY;
        }
      }
    };
    viewport.addEventListener("wheel", wheel, {passive: false});
    return () => { viewport.removeEventListener("wheel", wheel); cancelAnimationFrame(frame); };
  }, [home, overview]);
  /** A page turn while playing glides (280 ms); a manual scroll or zoom stops it. */
  const followGlide = useRef(0);
  function glideTimeline(to: number) {
    cancelAnimationFrame(followGlide.current);
    const from = timelineView.current.scrollLeft, start = performance.now();
    const step = (now: number) => {
      if (!followPlayhead.current || now < manualTimelineUntil.current) { followGlide.current = 0; return; }
      const k = Math.min(1, (now - start) / 280);
      scrollTimeline(from + (to - from) * (1 - (1 - k) ** 3));
      followGlide.current = k < 1 ? requestAnimationFrame(step) : 0;
    };
    followGlide.current = requestAnimationFrame(step);
  }
  useEffect(() => () => cancelAnimationFrame(followGlide.current), []);
  function followPlayheadPage() {
    if (!timelineScroll.current || !followPlayhead.current || followGlide.current || performance.now() < manualTimelineUntil.current) return;
    const to = followPage(144 + seconds(now()) * timelineView.current.zoom, timelineView.current.scrollLeft, timelineScroll.current.clientWidth);
    if (to != null) playingRef.current ? glideTimeline(to) : scrollTimeline(to);
  }
  useClockEffect(clock, followPlayheadPage);
  useEffect(followPlayheadPage, [playing]);
  useEffect(() => { if (playing) backToPlayhead(false); }, [playing]);
  /** Pill, F or play: follow again and bring the playhead (timeline) and current line (transcript) into view. */
  function backToPlayhead(scroll = true) {
    followPlayhead.current = true;
    manualTimelineUntil.current = 0;
    const el = timelineScroll.current, to = el && followPage(144 + seconds(now()) * timelineView.current.zoom, timelineView.current.scrollLeft, el.clientWidth);
    if (scroll && to != null) scrollTimeline(to);
    window.dispatchEvent(new Event("nami:follow-playhead"));
  }
  function seek(t: number) {
    followPlayhead.current = true;
    seekGeneration.current++;
    reviewPlaybackEnd.current=null;
    setPlaying(false);
    setTime(Math.max(0, Math.min(total, t)));
  }
  const seekRef = useRef(seek);
  seekRef.current = seek;
  // QA: move the playhead from DevTools (µs), like a click on the timeline.
  useEffect(() => { (window as any).__namiSeek = (t: number) => { seekRef.current(t); return true; }; return () => { delete (window as any).__namiSeek; }; }, []);
  const frameSteps = useMemo(() => new FrameSteps((flush) => requestAnimationFrame(flush), (t) => seekRef.current(t)), []);
  useClockEffect(clock, t => frameSteps.sync(t));
  useEffect(() => {
    function key(e: KeyboardEvent) {
      if (e.metaKey && e.ctrlKey && !e.altKey && !e.shiftKey && e.key.toLowerCase() === "f") {
        e.preventDefault();
        if (!e.repeat) toggleFullScreenRef.current();
        return;
      }
      // Full screen: play, frame and second steps, Esc. Nothing that edits.
      if (document.fullscreenElement && document.fullscreenElement === well.current) {
        const t = e.target as HTMLElement;
        if (t.matches?.("select") && e.key !== "Escape") return;
        if (e.code === "Space") { e.preventDefault(); if (!e.repeat) { if (now() >= total) setTime(0); setPlaying((v) => !v); } }
        else if (e.key === "Escape") { e.preventDefault(); toggleFullScreenRef.current(); }
        else if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
          e.preventDefault();
          if (e.shiftKey) seek(now() + (e.key === "ArrowLeft" ? -1_000_000 : 1_000_000));
          else frameSteps.step(p?.canvas.fps || 30, e.key === "ArrowLeft" ? -1 : 1, total);
        } else if (e.metaKey || e.ctrlKey || e.key.length === 1 || e.key === "Backspace" || e.key === "Delete") e.preventDefault();
        return;
      }
      if (
        home ||
        overview ||
        record ||
        sceneChoice ||
        replaceFor ||
        showSettings ||
        settingsPanel
      )
        return;
      // Typing in a field keeps every key. A focused slider keeps its arrows; switches and checkboxes keep Space.
      const target = e.target as HTMLElement;
      if (typingIn(target)) return;
      if (target.matches("input[type=range]") && /^(Arrow|Home|End|Page)/.test(e.key)) return;
      if (
        (e.target as HTMLElement).closest(
          "[contenteditable=true],.modal,[role=dialog],[data-review-ui]",
        )
      )
        return;
      const tool = timelineToolShortcut(e);
      if (tool) {
        e.preventDefault();
        setTimelineTool(tool);
        return;
      }
      if (busy && e.key !== " ") return;
      if (e.code === "Space") {
        // Space plays, unless a switch or checkbox has keyboard focus (it toggles that).
        if (e.defaultPrevented || target.closest("[role=switch],[role=checkbox],input[type=checkbox],a[href]")) return;
        e.preventDefault();
        if (!e.repeat) setPlaying((v) => !v);
        return;
      }
      const plain = !e.metaKey && !e.ctrlKey && !e.altKey;
      if (plain && !e.shiftKey && (e.key === "i" || e.key === "o" || e.key === "x" || e.key === "q" || e.key === "w")) {
        e.preventDefault();
        if (e.repeat) return;
        if (e.key === "i") { setRangeIn(now()); setRangeOut(null); }
        else if (e.key === "o") { setRangeOut(now()); if (rangeIn === null) setRangeIn(0); }
        else if (e.key === "x") clearRange();
        else if (clip && now() > clip.start && now() < clip.start + clip.duration) {
          // Q / W: trim the selected clip's start / end to the playhead (linked tracks follow).
          const speed = clip.speed ?? 1;
          void edit({ type: "patch", id: clip.id, value: e.key === "q"
            ? { start: now(), in: clip.in + Math.round((now() - clip.start) * speed), duration: clip.start + clip.duration - now() }
            : { duration: now() - clip.start } });
        }
        return;
      }
      if ((e.key === "Backspace" || e.key === "Delete") && markRange && markRange.end > markRange.start && !words.length) {
        e.preventDefault();
        if (!e.repeat) void cutMarked();
        return;
      }
      if (plain && !e.shiftKey && e.key.toLowerCase() === "f") {
        e.preventDefault();
        if (!e.repeat) backToPlayhead();
        return;
      }
      if (plain && e.shiftKey && e.key.toLowerCase() === "z") {
        e.preventDefault();
        if (!e.repeat) fitTimeline();
        return;
      }
      if ((e.metaKey || e.ctrlKey) && !e.altKey && (e.key === "=" || e.key === "+" || e.key === "-")) {
        e.preventDefault();
        const factor = e.key === "-" ? 1 / 1.35 : 1.35;
        zoomTimeline(timelineView.current.zoom * factor);
        return;
      }
      if (e.shiftKey && plain && (e.key === "ArrowLeft" || e.key === "ArrowRight")) {
        e.preventDefault();
        seek(now() + (e.key === "ArrowLeft" ? -1_000_000 : 1_000_000));
        return;
      }
      if ((e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === "t") {
        e.preventDefault();
        foldTranscript(!transcriptFolded);
        return;
      }
      if ((e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey && /^[1-8]$/.test(e.key)) {
        e.preventDefault();
        railOpen(RAIL[Number(e.key) - 1][0]);
        return;
      }
      if ((e.metaKey || e.ctrlKey) && e.key === "z") {
        e.preventDefault();
        void send("history", {
          direction: e.shiftKey ? "redo" : "undo",
          revision: stateRef.current.project?.revision,
        });
      }
      if ((e.key === "Backspace" || e.key === "Delete") && !selected && words.length &&
          timelineRef.current?.contains(e.target as Node)) {
        e.preventDefault();
        if (!e.repeat) {
          const start = p ? wordRanges(p, words)[0]?.start : undefined;
          void edit({type:"cutWords", ids:words}).then(result => {
            if (result) {setWords([]); setTranscriptRange(null); if (start !== undefined) seek(start);}
          });
        }
        return;
      }
      if (e.key === "z" && !e.metaKey && !e.ctrlKey && !e.altKey && !e.shiftKey && hasScreenClips) {
        e.preventDefault();
        if (!e.repeat) addZoomAtPlayhead();
        return;
      }
      if ((e.key === "Backspace" || e.key === "Delete") && selectedGap) {
        e.preventDefault();
        if (!e.repeat) void closeGap(selectedGap);
        return;
      }
      if ((e.key === "Backspace" || e.key === "Delete") && selected) {
        e.preventDefault();
        if (selectedZoom) { setSelected(""); void edit({ type: "zoomRemove", id: selected }); }
        else if (selectedLayout) void edit({ type: "layoutRemove", id: selected });
        else if (p?.captions?.some((c) => c.id === selected))
          void edit({ type: "removeCaption", id: selected });
        else if (!e.repeat) void deleteClip(selected);
      }
      if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
        e.preventDefault();
        frameSteps.step(p?.canvas.fps || 30, e.key === "ArrowLeft" ? -1 : 1, total);
      }
      if ((e.metaKey || e.ctrlKey) && e.key === "d" && selected) {
        e.preventDefault();
        void edit(
          selectedLayout
            ? { type: "layoutDuplicate", id: selected }
            : { type: "duplicate", id: selected },
        );
      }
      if (e.key === "s" && !e.metaKey && !e.ctrlKey && !e.altKey) {
        const at = selectedZoom && p ? screenClips(p).find((c) => now() >= c.start && now() < c.start + c.duration) : undefined;
        if (selectedZoom && at) {
          const s = toSource(at, now());
          if (at.assetId === selectedZoom.assetId && s > selectedZoom.start && s < selectedZoom.end) void edit({ type: "zoomSplit", id: selectedZoom.id, at: s });
        } else if (selectedLayout || defaultLayoutSelected) {
          if (canSplitLayout) void splitLayout(selectedLayout, now());
        } else if (clip) void edit({ type: "split", id: selected, at: now() });
      }
    }
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [
    words,
    selected,
    selectedGap,
    selectedLayout,
    defaultLayoutSelected,
    canSplitLayout,
    clip,
    busy,
    home,
    overview,
    record,
    sceneChoice,
    replaceFor,
    showSettings,
    settingsPanel,
    right,
    hasVisualClips,
    hasScreenClips,
    narrow,
    drawer,
    expanded,
    activeLayout,
    transcriptFolded,
    p?.id,
    p?.revision,
    rangeIn,
    rangeOut,
    markRange?.start,
    markRange?.end,
  ]);
  // Project actions (menus on cards, sidebar rows and the top-bar name) refresh the lists after.
  const [trashing, setTrashing] = useState<{ id: string; name: string } | null>(null);
  async function trashProject(id: string) {
    // The open project closes first: go Home, then its folder goes to the Trash.
    if (stateRef.current.project?.id === id) {
      setHome(true);
      setPlaying(false);
    }
    await send("projectAction", { type: "trash", id });
  }
  // Home shortcuts: ⌘N New video, ⌘K search projects, ⌘\ hide or show the sidebar.
  useEffect(() => {
    if (!home) return;
    const key = (e: KeyboardEvent) => {
      if (!e.metaKey || e.altKey || e.ctrlKey || document.querySelector(".modal-backdrop")) return;
      const k = e.key.toLowerCase();
      if (k === "\\") { e.preventDefault(); toggleSidebar(); }
      else if (k === "k") { e.preventDefault(); showSidebar(); setSidebarSearch(true); }
      else if (k === "n" && !e.shiftKey && state.workspace) { e.preventDefault(); showSidebar(); setNewMenu(true); }
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  });
  // Going Home leaves the open project; an empty draft started from Home is dropped then.
  useEffect(() => {
    if (home && p?.id) void send("leaveProject", { id: p.id });
  }, [home]);
  useEffect(() => {
    if (!state.workspace) return;
    const refresh = () => { void send("projects"); };
    refresh();
    if (home) {
      window.addEventListener("focus", refresh);
      return () => window.removeEventListener("focus", refresh);
    }
  }, [home, state.workspace, p?.id, p?.name]);
  async function chooseWorkspace() {
    const v = await send("workspace");
    if (v?.workspace !== state.workspace) setProjectParent("");
    return v;
  }
  async function beginNew(kind: string, folderId: string | null = null) {
    if (starting.current) return;
    starting.current = true;
    try {
      if (!state.workspace && !(await chooseWorkspace())?.workspace) return;
      const v = await send("create", { parent: projectParent || undefined });
      if (!v?.project) return;
      setProjectParent("");
      if (folderId) await send("organize", { type: "moveProject", id: v.project.id, parentId: folderId });
      showTab(kind === "page" ? "page" : "edit", v.project.id);
      setHome(false);
      recordFromHome.current = kind === "record";
      if (kind === "record") openRecord();
      if (kind === "import") {
        const after = await send("import", { revision: v.project.revision });
        // Cancelled the file picker: nothing was made, so go back to Home (the draft is dropped).
        if (!after?.project?.assets?.some((a: any) => !Object.values(after.project.canvas?.wallpaperSet?.assets ?? {}).includes(a.id)))
          setHome(true);
      }
      await send("projects");
    } finally { starting.current = false; }
  }
  useEffect(() => {
    if (record) setPlaying(false);
  }, [record]);
  return (
    <div
      className={"app" + (!home && !overview && !record ? " editor-theme" : "") + (home ? " home-frame" : "") + (home && sidebarOpen && !tight ? " sb-docked" : "") + (beside?.mode === "mini" ? " beside-mini" : "") + (narrow ? " narrow" : "") + (tight ? " tight" : "")}
      style={
        {
          "--left-width": leftWidth + "px",
          "--right-width": `${rightWidth}px`,
          "--timeline-height": `${layout.compact ? COMPACT_TIMELINE : timelineHeight}px`,
        } as React.CSSProperties
      }
    >
      {context && p && (<LiveTime clock={clock}>{time =>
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
          onDeleteClip={deleteClip}
          onCloseGap={closeGap}
          onTranscribeAsset={transcribeSingleAsset}
          close={() => setContext(null)}
          openClip={openClipSection}
        />
      }</LiveTime>)}
      {trashing && (
        <TrashDialog
          name={trashing.name}
          onCancel={() => setTrashing(null)}
          onConfirm={async () => {
            await trashProject(trashing.id);
            setTrashing(null);
          }}
        />
      )}
      {beside?.ask && <BesideAsk beside={beside} send={send} />}
      {besideNotice && !settingsPanel && !showSettings && <BesideNotice notice={besideNotice} send={send} onClose={() => setBesideNotice(null)} />}
      {takeoverNotice && <TakeoverNotice notice={takeoverNotice} send={send} onClose={() => setTakeoverNotice(null)} />}
      {showLibrary && <LiveTime clock={clock}>{time => <LibraryBrowser key={state.workspace} project={state.project} start={time} trackId={overlayTrack} onAdded={value=>{setState(value);stateRef.current=value;setSelected(value.project.clips.at(-1).id);setRight("properties");setShowLibrary(false);}} onClose={()=>setShowLibrary(false)} onState={value=>{setState(value);stateRef.current=value;}} />}</LiveTime>}
      {showSettings && (
        <SettingsDialog
          workspace={state.workspace}
          busy={busy}
          onClose={() => setShowSettings(false)}
          onWorkspace={chooseWorkspace}
          onModels={() => setSettingsPanel("models")}
          onAgents={() => setSettingsPanel("agents")}
          onPublishing={() => setSettingsPanel("publishing")}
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
                : settingsPanel === "publishing" ? "Publishing" : "Connect your agents"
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
                  : settingsPanel === "publishing" ? "Publishing" : "Connect your agents"}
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
            ) : settingsPanel === "publishing" ? (
              <PublishingSettings />
            ) : (
              <ConnectAgents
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
      <header className={`topbar ${home ? "is-home" : "is-project"}`}>
        <div className="tb-left">
          {(!home || !sidebarOpen || tight) && (
            <WindowPill fullScreen={!!state.fullScreen}>
              {home ? (
                <button className="pill-button" aria-label={sidebarOpen ? "Hide sidebar" : "Show sidebar"}
                  data-tip={sidebarOpen ? "Hide sidebar" : "Show sidebar"} data-keys="⌘\\" onClick={toggleSidebar}>
                  <PillIcon name="sidebar" />
                </button>
              ) : (
                <button className="pill-button" aria-label="All projects" data-tip="All projects" disabled={busy}
                  onClick={() => { setHome(true); setPlaying(false); }}>
                  <PillIcon name="back" />
                </button>
              )}
            </WindowPill>
          )}
          {!home && p && (
            <TopbarName key={p.id} busy={busy} send={send}
              project={{ id: p.id, name: p.name, stage: projects.find((row) => row.id === p.id)?.stage, blocked: projects.find((row) => row.id === p.id)?.blocked }}
              onRename={(name) => void send("projectAction", { type: "rename", id: p.id, name })}
              onTrash={() => setTrashing({ id: p.id, name: p.name })} />
          )}
        </div>
        <div className="tb-center">
          {home ? <Brand /> : p && (
            <div className="project-view-tabs">
              {(["page", "edit", "publish"] as const).map(t => <button key={t} className={projectTab === t ? "active" : ""} aria-pressed={projectTab === t} onClick={() => showTab(t)}>
                {t === "page" ? "Page" : t === "edit" ? "Edit" : "Publish"}{t === "publish" && delivery.exports.length > 0 && <small>{delivery.exports.length}</small>}
              </button>)}
            </div>
          )}
        </div>
        <div className="tb-right">
          {state.busy && (
            <span className="saved" role="status">{state.busy}</span>
          )}
          {p && !home && !overview && !record && (
            <div className="view-more panels-menu">
              <button className="home-button" aria-label="Panels" aria-haspopup="menu" aria-expanded={panelsMenu}
                data-tip={narrow ? "Panels" : "Show or hide panels"} data-more={narrow ? undefined : "Transcript, side panel and timeline"}
                onClick={() => setPanelsMenu(!panelsMenu)}>
                <Icon name="panels" size={14} /><span className="tb-label">Panels</span>
                <svg className="chev" aria-hidden="true" width="10" height="10" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"><path d="m3 4.5 3 3 3-3" /></svg>
              </button>
              {panelsMenu && (() => {
                const on = { transcript: !transcriptFolded, side: narrow ? drawer : layout.side, timeline: layout.timeline, big: !!layout.big };
                const row = (act: "transcript" | "side" | "timeline" | "big" | "reset", icon: string, name: string, key?: string, sub?: string) => (
                  <button role={act === "reset" ? "menuitem" : "menuitemcheckbox"} aria-checked={act === "reset" ? undefined : on[act]} onClick={() => panelsAction(act)}>
                    <Icon name={icon} size={16} />
                    <span className="pm-text"><span>{name}</span>{sub && <small>{sub}</small>}</span>
                    {key && <kbd>{key}</kbd>}
                    <span className="pm-check" aria-hidden="true">{act !== "reset" && on[act] && <Icon name="panelCheck" size={14} />}</span>
                  </button>
                );
                return (
                  <div className="clip-options-menu panels-list" role="menu" aria-label="Panels">
                    {row("transcript", "panelTranscript", "Transcript", "⌘T")}
                    {row("side", "panelSide", "Side panel")}
                    {row("timeline", "panelTimeline", "Timeline")}
                    <hr />
                    {row("big", "panelBig", "Big preview", undefined, "Hide both panels, small timeline")}
                    {row("reset", "panelReset", "Reset layout", undefined, "Show everything at default sizes")}
                  </div>
                );
              })()}
            </div>
          )}
          {!home && p && (
            <>
              <button className="tb-icon" onClick={() => send("history", { direction: "undo", revision: p?.revision })}
                disabled={!state.canUndo || busy} aria-label="Undo"
                data-tip={state.canUndo && state.undoStep ? `Undo ${state.undoStep.label}` : state.canUndo ? "Undo" : "Nothing to undo"}
                data-keys="⌘Z" data-more={state.canUndo && state.undoStep?.agent ? `by ${state.undoStep.agent}` : undefined}>
                <Icon name="undo" />
              </button>
              <button className="tb-icon" onClick={() => send("history", { direction: "redo", revision: p?.revision })}
                disabled={!state.canRedo || busy} aria-label="Redo"
                data-tip={state.canRedo && state.redoStep ? `Redo ${state.redoStep.label}` : state.canRedo ? "Redo" : "Nothing to redo"}
                data-keys="⇧⌘Z" data-more={state.canRedo && state.redoStep?.agent ? `by ${state.redoStep.agent}` : undefined}>
                <span className="flip"><Icon name="undo" /></span>
              </button>
              <button className="topbar-record" disabled={busy} aria-label="Record" data-tip={tight ? "Record" : undefined}
                title={tight ? undefined : "Record screen, camera, or both"} onClick={() => openRecord()}>
                <i aria-hidden="true" /><span className="tb-label">Record</span>
              </button>
            </>
          )}
          <ExportQueue jobs={state.exportJobs||[]} open={exportQueueOpen} setOpen={setExportQueueOpen} canExport={!home && !!p?.clips.length && !busy} onNewExport={exportVideo}/>
        </div>
      </header>
      <div className="workspace-shell">
        {(home || overview) && (
          <ProjectNavigation
            workspace={state.workspace}
            projects={projects.filter((row) => row.stage !== "Archived")}
            agents={state.agents || []}
            current={home ? undefined : p?.id}
            busy={busy}
            send={send}
            onOpen={async (id) => {
              setPlaying(false);
              enterProject(await send("open", { id }));
            }}
            onNew={(kind, folderId) => beginNew(kind, folderId || null)}
            onSettings={() => setShowSettings(true)}
            open={sidebarOpen && (home || !tight)}
            overlay={tight}
            onToggle={toggleSidebar}
            withPill={home}
            fullScreen={!!state.fullScreen}
            folderId={homeFolder?.id ?? null}
            onFolder={(folder) => { setHomeFolder(folder); if (folder && homeStage === "Archived") setHomeStage("All stages"); if (!home) { setHome(true); setPlaying(false); } }}
            archivedCount={projects.filter((row) => row.stage === "Archived").length}
            archived={home && homeStage === "Archived"}
            onArchived={() => { setHomeStage(homeStage === "Archived" ? "All stages" : "Archived"); setHomeFolder(null); if (!home) { setHome(true); setPlaying(false); } }}
            onTrash={(row) => setTrashing({ id: row.id, name: row.name })}
            newMenu={newMenu}
            setNewMenu={setNewMenu}
            searching={sidebarSearch}
            setSearching={setSidebarSearch}
          />
        )}
        <div className={"document-area" + (layout.timeline ? "" : " timeline-hidden")}>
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
                {state.captureQuick ? "Stop" : "Stop & save take"}
              </button>
            </div>
          )}
          {home && (
            <WorkspaceHome
              key={state.workspace}
              agents={state.agents || []}
              openFolder={async (id) => {
                const v = await send("openProjectFolder", { id });
                if (v) {
                  await send("projects");
                  enterProject(v);
                }
              }}
              workspace={state.workspace}
              projects={projects}
              busy={busy}
              location={projectParent}
              chooseLocation={async () => { const parent = await send("chooseProjectParent"); if (parent) setProjectParent(parent); }}
              clearLocation={() => setProjectParent("")}
              chooseWorkspace={chooseWorkspace}
              create={beginNew}
              open={async (id) => {
                enterProject(await send("open", { id }));
              }}
              rename={(id, name) => send("projectAction", { type: "rename", id, name })}
              send={send}
              onTrash={(row) => setTrashing({ id: row.id, name: row.name })}
              stage={homeStage}
              setStage={setHomeStage}
              folder={homeFolder}
              clearFolder={() => setHomeFolder(null)}
            />
          )}
          {!home && overview && p && (
            <ProjectOverview
              project={p}
              tab={projectTab === "publish" ? "publish" : "page"}
              beside={besideBox}
              send={send}
              onRecord={() => openRecord()}
              delivery={delivery}
              busy={busy}
              previewURL={(r) => `nami-media://export/${r.id}`}
              onEdit={() => showTab("edit")}
              onSeek={(t) => {
                showTab("edit");
                seek(t);
              }}
              onPlayAt={(t) => {
                reviewPlaybackEnd.current = null;
                seekGeneration.current++;
                showTab("edit");
                setTime(Math.max(0, Math.min(total, t)));
                setPlaying(true);
              }}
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
            className={"editor-body"+(transcriptFolded?" transcript-collapsed":"")+(!narrow&&!layout.side?" side-closed":"")+(narrow&&drawer?" drawer-open":"")+(narrow&&!transcriptFolded?" transcript-drawer":"")+(expanded?" expand-"+expanded:"")}
            onKeyDown={(e)=>{if(e.key!=="Escape")return;if(expanded)setExpanded("");else if(narrow)closePanels();}}
            style={{ display: home || overview ? "none" : undefined }}
          >
            <nav className="editor-rail" aria-label="Editor panels">
              {RAIL.map(([id, label, icon, key, what], index) => {
                const why = railWhy(id);
                return (
                  <React.Fragment key={id}>
                    {id === "agent" && <span className="rail-spacer" aria-hidden="true" />}
                    <button
                      data-rail={label}
                      className={why ? "rail-off" : undefined}
                      aria-pressed={right === id && (narrow ? drawer : layout.side) && expanded !== "viewer" && expanded !== "transcript"}
                      aria-label={label}
                      aria-keyshortcuts={`Meta+${index + 1}`}
                      data-shortcut={key}
                      data-tip={label} data-keys={key} data-more={why || what} data-tip-side="right"
                      onClick={() => railOpen(id)}
                    >
                      <Icon name={icon} />
                      <span>{label}</span>
                    </button>
                  </React.Fragment>
                );
              })}
              <button
                className="rail-settings"
                aria-label="Settings"
                title="Settings"
                onClick={() => setShowSettings(true)}
              >
                ⚙
                <UpdateDot />
              </button>
            </nav>
            {railTip && (
              <div ref={railTipRef} className="rail-tip" role="tooltip" style={railTip.bottom !== undefined ? { left: railTip.centre ? 0 : railTip.x, bottom: railTip.bottom } : { left: railTip.centre ? 0 : railTip.x, top: railTip.y }}>
                <b>{railTip.label}</b>{railTip.key && railTip.key.split(" ").map((k) => <React.Fragment key={k}> <kbd>{k}</kbd></React.Fragment>)}
                {railTip.text && <small>{railTip.text}</small>}
              </div>
            )}
            <TranscriptSidebar project={p} clock={clock} selected={words} onSelect={ids=>{setWords(ids);if(ids.length){setSelected("");setMulti([]);}}}
              seek={seek} edit={edit} send={send} busy={busy} collapsed={transcriptFolded}
              expandButton={expandButton("transcript")}
              onCollapse={foldTranscript}
              onTogglePlayback={()=>setPlaying(v=>!v)} onPausePlayback={()=>setPlaying(false)}
              onRangeSelect={range=>{setRangeIn(null);setTranscriptRange(range);}}
              timelineRange={markRange}
              transcription={transcription}/>
            <Splitter
              label="Transcript panel width"
              reverse
              value={leftWidth}
              min={TRANSCRIPT_MIN}
              max={Math.min(420, window.innerWidth - rightWidth - 350)}
              onChange={(v) => {
                setLeftWidth(v);
                localStorage.setItem("leftWidth", String(v));
              }}
              snap={{
                closed: transcriptFolded,
                drag: (start, delta, closed) => dragWidth(start, delta, TRANSCRIPT_MIN, Math.min(420, window.innerWidth - rightWidth - 350), closed),
                onSnap: (closed) => foldTranscript(closed),
              }}
            />
            <main className="viewer">
              {agentsOnVideo(state.agents, p?.id).length > 1 ? <AgentGroupBar rows={agentsOnVideo(state.agents, p?.id)} lastChange={lastChange?.author.kind === "agent" ? lastChange.summary : undefined}
                onChanges={() => openPanel("agent")} onStopAll={() => agentsOnVideo(state.agents, p?.id).forEach((r) => send("agentStop", { id: r.id }))} /> : onScreenAgent && (
                <AgentBar
                  row={onScreenAgent}
                  lastChange={lastChange?.author.kind === "agent" ? lastChange.summary : undefined}
                  onSeeChanges={() => openPanel("agent")}
                  onReview={() => { setReview(true); setPlaying(false); setRight("review"); }}
                  onStop={() => send("agentStop", { id: onScreenAgent.id })}
                  onPull={() => send("besidePull", { sessionId: onScreenAgent.id })}
                  beside={!!beside?.active && beside.sessionId === onScreenAgent.id}
                />
              )}
              <div className="viewer-toolbar">
                <div>
                  {besideBox}
                  <button
                    className={review ? "selected-tool" : ""}
                    onClick={() => {
                      setReview(!review);
                      setPlaying(false);
                      setRight(review ? "media" : "review");
                      if (narrow) { setDrawer(!review); setNarrowTranscript(false); }
                    }}
                    disabled={!p}
                  >
                    <Icon name="comment" /><span className="review-word"> Review</span>
                  </button>
                  {p && (
                    <button className="size-label" title="Video size · change it in Canvas (⌘1)" aria-label={`Video size ${p.canvas.width} × ${p.canvas.height}. Change it in Canvas`}
                      onClick={() => openPanel("canvas")}>{p.canvas.width} × {p.canvas.height}</button>
                  )}
                  {p && expandButton("viewer")}
                </div>
              </div>
              <div className={`preview-well ${review && right === "review" ? "review-open" : ""}`} ref={well}>
                {p && !p.clips.length ? (
                  <div className="flow-empty"><button onClick={() => openRecord()}>◉ Record</button><button onClick={() => send("import", {revision:p.revision})}>＋ Import media</button><button onClick={() => showTab("page")}>Plan on Page</button></div>
                ) : p ? (<StageTime clock={clock} project={previewProject!} live={!!engine && playing}>{(time, playbackReady) =>
                  <div
                    className={`stage ${review ? "reviewing" : ""}`}
                    data-project-id={p.id} data-revision={p.revision} data-time={time} data-playing={playing}
                    style={{
                      width: Math.min(
                        wellSize.width,
                        (wellSize.height * p.canvas.width) / p.canvas.height,
                      ),
                      height: Math.min(
                        wellSize.height,
                        (wellSize.width * p.canvas.height) / p.canvas.width,
                      ),
                      background: `${canvasBackground(evaluatedCanvas(p, time))} center / cover no-repeat`,
                    }}
                  >
                    {engine && <EngineCanvas engine={engine} canvas={p.canvas} />}
                    <Preview
                      engine={engine}
                      stopped={!!playerError}
                      clock={clock}
                      cursorVersion={cursorVersion}
                      suspended={home || overview}
                      project={previewProject!}
                      time={time}
                      playing={playing && playbackReady}
                      transportPlaying={playing}
                      previewRate={previewRate}
                      selected={selected}
                      disabled={review || playing || busy || fullScreen}
                      patch={patchVisual}
                      select={(id) => {
                        if (review || fullScreen) return;
                        setSelected(id); setMulti([]); setWords([]);
                        // Screen/camera are placed by Layout; graphics and overlays are edited in Clip.
                        const c = p.clips.find((c) => c.id === id);
                        if (c && (c.trackId === "video" || c.trackId === "camera")) { setLayoutCursor(now()); openPanel("layout"); }
                        else if (c) openPanel("properties");
                      }}
                    />
                    <AgentLightPicture project={p} time={time} />
                  </div>
                }</StageTime>) : (
                  <div className="welcome">
                    <img src="./brand-mark.svg" alt="" />
                    <span className="eyebrow">NAMICUT</span>
                    <h1>
                      From first take
                      <br />
                      to final thought.
                    </h1>
                    <p>A home for your recordings, edits and motion.</p>
                    <button
                      className="primary"
                      onClick={state.workspace ? () => setHome(true) : chooseWorkspace}
                    >
                      <Icon name="folder" />
                      {state.workspace
                        ? "Create or open a project"
                        : "Choose a workspace"}
                    </button>
                    <small>Your files stay in a folder you choose.</small>
                  </div>
                )}
                {viewerZoom.pill}
                {p && p.clips.length > 0 && playerError && <div className="player-error" role="alert">{playerError}</div>}
                {fullScreen && p && (
                  <FullscreenControls host={well.current} clock={clock} total={total} playing={playing} rate={previewRate} timecode={timecode}
                    onPlay={() => { if (now() >= total) setTime(0); setPlaying((v) => !v); }}
                    onStart={() => seek(0)} onSeek={seek} onRate={setPreviewRate} onExit={toggleFullScreen} />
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
                    className="skip-start"
                    onClick={() => seek(0)}
                    disabled={!total}
                    aria-label="Back to start" data-tip="Back to start"
                  >
                    <Icon name="skipStart" />
                  </button>
                  <button
                    className="play"
                    data-tip="Play / pause" data-keys="Space" data-more="← → one frame · ⇧← ⇧→ one second"
                    disabled={!total}
                    onClick={() => {
                      if (now() >= total) setTime(0);
                      setPlaying((v) => !v);
                    }}
                    aria-label={playing ? "Pause" : "Play"}
                  >
                    <Icon name={playing ? "pause" : "play"} />
                  </button>
                  <span>
                    <ClockDigits clock={clock} text={timecode} /> <i>/ {timecode(total)}</i>
                  </span>
                </div>
                <select
                  className="preview-speed"
                  aria-label="Preview playback speed"
                  title="Playback speed of the preview — not the clip speed, does not change the export"
                  value={previewRate}
                  onChange={(e) => setPreviewRate(Number(e.target.value))}
                >
                  {[0.25, 0.5, 0.75, 1, 1.25, 1.5, 2, 3, 4].map((v) => (
                    <option key={v} value={v}>
                      Playback {v}×
                    </option>
                  ))}
                </select>
                <button className="fs-open" aria-label="Full screen" data-tip="Full screen" data-keys="Cmd Ctrl F"
                  disabled={!p?.clips.length} onClick={toggleFullScreen}>
                  {fullScreenIcon(16)}
                </button>
              </div>
            </main>
              <Splitter
                label="Layout panel width"
                value={rightWidth}
                min={SIDE_MIN}
                max={Math.min(400, window.innerWidth - leftWidth - 350)}
                onChange={(v) => {
                  setRightWidth(v);
                  localStorage.setItem("rightWidth", String(v));
                }}
                snap={{
                  closed: !layout.side,
                  drag: (start, delta, closed) => dragWidth(start, delta, SIDE_MIN, Math.min(400, window.innerWidth - leftWidth - 350), closed),
                  onSnap: (closed) => { if (closed) closeSide(); else setLayout((l) => ({ ...openSide(l), big: null })); },
                }}
              />
            <aside
              className="inspector"
              ref={inspectorRef}
            >
              {right === "review" && <span className="inspector-head-end">{closeButton}{expandButton("panel")}</span>}
              <PanelExpand.Provider value={<>{closeButton}{expandButton("panel")}</>}>
              {right === "properties" &&
                (selectedCaption ? (
                  <Panel title="Clip" chip="Caption" key={selectedCaption.id}>
                    <label className="pc-row pc-field"><span className="pc-l1"><span className="pc-label">Caption text</span></span>
                    <textarea className="pc-textarea"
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
                    /></label>
                    <div className="field-grid pc-grid">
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
                    </div>
                    <div className="pc-btns one">
                    <button
                      onClick={() =>
                        edit({ type: "removeCaption", id: selectedCaption.id })
                      }
                    >
                      Remove caption
                    </button>
                    </div>
                  </Panel>
                ) : clip ? (
                  <Panel title="Clip" chip={clipChip} key={clip.id}>
                  <div className="clip-inspector">
                    <div className="clip-heading-row">
                      <Icon name={motion ? "motion" : clipIsVisual ? "media" : "audio"} size={17}/>
                      <h3 title={clip.name}>{clip.name}</h3>
                      <details
                        className="clip-options"
                        onClick={e => { if ((e.target as HTMLElement).closest("button")) e.currentTarget.open = false; }}
                        onBlur={e => { if (!e.currentTarget.contains(e.relatedTarget)) e.currentTarget.open = false; }}
                        onKeyDown={e => {
                          if (e.key === "Escape") {
                            e.currentTarget.open = false;
                            e.currentTarget.querySelector("summary")?.focus();
                            e.stopPropagation();
                          }
                        }}
                      >
                        <summary aria-label="Clip actions" title="Clip actions"><Icon name="more" size={18}/></summary>
                        <div className="clip-options-menu">
                          {motion && <>
                            {motion.package && <button disabled={busy} onClick={() => void updateScene(motion.id, clip.name)}>
                              <Icon name="refresh"/> Update source · {sourceClipCount} {sourceClipCount === 1 ? "clip" : "clips"}
                            </button>}
                            <button onClick={() => send("saveTemplate", { id: motion.id })}>
                              <Icon name="motion"/> Save as template…
                            </button>
                          </>}
                          <button onClick={() => edit({ type: "duplicate", id: clip.id })}>
                            <Icon name="copy"/> Duplicate <kbd>⌘D</kbd>
                          </button>
                          {p && replaceTargets(p, clip.id).length > 0 && (
                            <button disabled={busy} title="Replace footage" onClick={() => setReplaceFor(clip.id)}>
                              <Icon name="media"/> Replace…
                            </button>
                          )}
                          <button className="danger" onClick={() => void deleteClip(clip.id)}>
                            <Icon name="trash"/> Remove from timeline <kbd>⌫</kbd>
                          </button>
                        </div>
                      </details>
                    </div>
                    <PageTabs label="Clip properties" value={clipPane} onPick={setClipPane} tabs={[
                      ["design", <Icon name="motion" size={16}/>, "Design", motion ? undefined : "Only for graphics"],
                      ["position", <Icon name="position" size={16}/>, "Position", !clipIsVisual ? "Audio has no picture" : layoutPlaced ? "Set in Layout (⌘2)" : undefined],
                      ["timing", <Icon name="clock" size={16}/>, "Timing"],
                    ]} />
                    {!motion && clipPane === "design" && <div className="pc-empty">Design is only for graphics. This clip has no design settings.</div>}
                    {!clipIsVisual && clipPane === "position" && <div className="pc-empty">Audio has no picture, so it has no position or size.</div>}
                    {motion && (
                      <section className="clip-property-page motion-controls" hidden={clipPane!=="design"} aria-label="Design controls"><div className="inspector-section-body">
                        {p && resolveMotion(p,clip).issues.map(issue=><p role="alert" key={issue}>{issue}. Relink this cue or remove its binding.</p>)}
                        {p && (issue=>issue && <p role="alert">{issue}</p>)(sceneLengthIssue(p,clip.id))}
                        {Object.entries(motion.parameters).map(([key,value])=>{
                          const declaration=motion.package?.variables.find(d=>d.id===key);
                          const save=(v:string|number|boolean)=>edit({type:"motionUpdate",id:motion.id,clipId:clip.id,parameters:{[key]:v}});
                          return <label className={`form-label${typeof value==="boolean"?" motion-checkbox":typeof value==="number"||declaration?.type==="enum"||declaration?.type==="image"||declaration?.type==="color"||/^#[0-9a-f]{6}$/i.test(String(value))?" motion-control-row":""}`} key={key}>
                            {declaration?.label || key.replace(/([a-z])([A-Z])/g,"$1 $2").replace(/^./,c=>c.toUpperCase())}
                            {typeof value==="boolean" ? <button type="button" role="switch" aria-checked={value} aria-label={declaration?.label || key} className={"pc-sw"+(value?" on":"")} onClick={e=>{e.preventDefault();void save(!value);}}/>
                              :declaration?.type==="enum" ? <select value={String(value)} onChange={e=>void save(e.target.value)}>{declaration.options?.map(o=><option key={o.value} value={o.value}>{o.label||o.value}</option>)}</select>
                              :declaration?.type==="image" ? <select aria-label={declaration.label||key} value={String(value)} onChange={e=>void save(e.target.value)}>{(()=>{const name=(v:string)=>{const m=v.match(/^materials\/([^/.]+)\./),a=m&&p?.assets.find(x=>x.id===m[1]);return a?`Project · ${a.name}`:v.split("/").at(-1)!;};const seen=new Map<string,string>();for(const o of declaration.options||[])seen.set(o.value,o.label||name(o.value));for(const f of motion.package?.files||[])if(/\.(png|jpe?g|webp|svg)$/i.test(f.path)&&!seen.has(f.path))seen.set(f.path,name(f.path));if(!seen.has(String(value)))seen.set(String(value),name(String(value)));return [...seen.entries()].map(([v,l])=><option key={v} value={v}>{l}</option>);})()}{(p?.assets||[]).filter(x=>x.kind==="image"&&!String(value).startsWith(`materials/${x.id}.`)).map(x=><option key={x.id} value={`asset:${x.id}`}>Project · {x.name}</option>)}</select>
                              :typeof value==="string" && declaration?.type!=="color" && !/^#[0-9a-f]{6}$/i.test(value) ? <textarea key={motion.id+key+motion.revision} rows={value.length>80?3:1} defaultValue={value} onBlur={e=>{if(e.target.value!==value)void save(e.target.value);}}/>
                              :<input key={motion.id+key+motion.revision} type={/^#[0-9a-f]{6}$/i.test(String(value))?"color":typeof value==="number"?"number":"text"}
                                step="any" title={String(value)} defaultValue={String(value)} onBlur={e=>{
                                  if(typeof value==="number"&&!Number.isFinite(e.target.valueAsNumber)){e.target.value=String(value);return;}
                                  if(e.target.value!==String(value))void save(typeof value==="number"?e.target.valueAsNumber:e.target.value);
                                }}/>}</label>;
                        })}
                        {p && <MotionBindings key={clip.id} project={p} clip={clip} motion={motion} edit={edit} disabled={busy}/>}
                        </div>
                      </section>
                    )}
                    {clipIsVisual && <section className="clip-property-page" hidden={clipPane!=="position"} aria-label="Position and size">
                    {layoutPlaced ? (<>
                      <div className="pc-empty">Where the {clip.trackId === "camera" ? "camera" : "screen"} appears is set in Layout.</div>
                      <div className="pc-btns one"><button onClick={() => openLayout(activeLayout, now())}>Open Layout <kbd>⌘2</kbd></button></div>
                    </>) : (<Section title="Position and size">
                    <div className="field-grid pc-grid">
                      {(["x", "y", "width", "height"] as const).map((key) => (
                        <Field
                          key={key}
                          label={`${key.charAt(0).toUpperCase()+key.slice(1)} (%)`}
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
                    <label className="pc-row pc-field">
                      <span className="pc-l1"><span className="pc-label">Fit</span></span>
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
                    </Section>)}
                    </section>}
                    <section className="clip-property-page" hidden={clipPane!=="timing"} aria-label="Timing and audio">
                    {clipLayers && (
                      <label className="pc-row pc-field">
                        <span className="pc-l1"><span className="pc-label">Track</span></span>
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
                          {clipLayers.map((t) => (
                              <option key={t.id} value={t.id}>
                                {t.name}
                              </option>
                            ))}
                        </select>
                      </label>
                    )}
                    <Section title="Timing">
                    <div className="pc-tc">
                      <TimecodeBox label="Start" value={clip.start} format={timecodeText} parse={parseTimecode} onCommit={(start) => edit({ type: "patch", id: clip.id, value: { start } })} />
                      <TimecodeBox label="Duration" value={clip.duration} format={timecodeText} parse={parseTimecode} onCommit={(duration) => edit({ type: "patch", id: clip.id, value: { duration } })} />
                      <TimecodeBox label="Source in" value={clip.in} format={timecodeText} parse={parseTimecode} onCommit={(v) => edit({ type: "patch", id: clip.id, value: { in: v } })} />
                    </div>
                    {clip.punch && (
                      <p className="pc-why">
                        Old punch-in from an earlier version.{" "}
                        <button className="link-button" onClick={() => edit({ type: "patch", id: clip.id, value: { punch: undefined } })}>Remove</button>
                      </p>
                    )}
                    </Section>
                    <Section title="Speed" reason={motion ? "Graphics play at their own speed." : undefined}>
                    <NumberRow label="Speed" value={clip.speed ?? 1} def={1} show={(v) => v.toFixed(2) + "×"}
                      spec={{ min: 0.25, max: 4, step: 0.05, snaps: [0.5, 1, 1.5, 2] }}
                      onCommit={(speed) => edit({ type: "speed", id: clip.id, speed, wholeTake: wholeTakeSpeed })} />
                    {p?.assets.find((a) => a.id === clip.assetId)?.takeId && (
                      <ToggleRow label="Whole take" checked={wholeTakeSpeed} onChange={setWholeTakeSpeed} />
                    )}
                    </Section>
                    <ClipTransitions clip={clip} patch={(value) => edit({ type: "patch", id: clip.id, value })} />
                    <Section title="Audio" reason={clipHasSound ? undefined : motion ? "Graphics have no sound." : "This clip has no sound."}>
                    <NumberRow label="Volume" value={clip.volume} def={1} {...units.percent()} spec={{ min: 0, max: 2, step: 0.01 }}
                      onCommit={(volume) => edit({ type: "patch", id: clip.id, value: { volume } })} />
                    <ToggleRow label="Mute" checked={clip.muted} onChange={(muted) => edit({ type: "patch", id: clip.id, value: { muted } })} />
                    </Section>
                    </section>
                  </div>
                  </Panel>
                ) : (
                  <Panel title="Clip">
                    <div className="pc-empty">Click a clip on the timeline to change it.</div>
                  </Panel>
                ))}
              {right === "canvas" && p && (
                <LiveTime clock={clock}>{time => <CanvasPanel
                  onPaddingDraft={setPaddingDraft}
                  project={p}
                  time={time}
                  send={send}
                  edit={edit}
                  busy={busy}
                />}</LiveTime>
              )}
              {right === "zoom" && p && !hasScreenClips && (
                <Panel title="Zoom" chip="No screen recording">
                  <div className="pc-empty">Zooms need a screen recording on the timeline. Record your screen, or import a screen recording.</div>
                  <div className="pc-btns"><button onClick={() => openRecord()}><i className="pc-rec-dot" aria-hidden="true" />Record</button><button disabled={busy} onClick={() => send("import", { revision: p.revision })}>Import</button></div>
                </Panel>
              )}
              {right === "layout" && p && !hasVisualClips && (
                <Panel title="Layout" chip="No screen or camera">
                  <div className="pc-empty">Layout places the screen and camera. Add a screen or camera clip first.</div>
                  <div className="pc-btns"><button disabled={busy} onClick={() => send("import", { revision: p.revision })}>Import</button><button onClick={() => openRecord()}><i className="pc-rec-dot" aria-hidden="true" />Record</button></div>
                </Panel>
              )}
              {right === "zoom" && p && hasScreenClips && (<LiveTime clock={clock}>{time =>
                <ZoomPanel
                  project={p}
                  time={time}
                  selected={selectedZoom}
                  side={zoomSide}
                  setSide={setZoomSide}
                  edit={edit}
                  busy={busy}
                  range={markRange && markRange.end > markRange.start ? markRange : null}
                  addZoom={addZoomAtPlayhead}
                  select={setSelected}
                />
              }</LiveTime>)}
              {right === "layout" && p && hasVisualClips && (
                <LayoutPanel
                  key={p.id + ":" + (panelLayout?.id || layoutStart)}
                  onCrop={(id) => {
                    const c = p.clips.find((c) => c.id === id);
                    if (!c) return;
                    setSelected(id); setMulti([]); setPlaying(false);
                    if (now() < c.start || now() >= c.start + c.duration) seek(Math.max(c.start, layoutStart));
                    requestAnimationFrame(() => requestAnimationFrame(() => window.dispatchEvent(new CustomEvent("namicut:crop", { detail: id }))));
                  }}
                  project={p}
                  target={layoutTarget}
                  start={layoutStart}
                  end={layoutEnd}
                  workspace={state.workspace}
                  send={send}
                  edit={edit}
                  busy={busy || layoutEnd <= layoutStart}
                  change={(value, reset) =>
                    changeLayout(value, undefined, reset)
                  }
                  resetBackground={async () => {
                    if (panelLayout)
                      return edit({
                        type: "layoutBackgroundReset",
                        id: panelLayout.id,
                      });
                  }}
                />
              )}
              {right === "media" && p && (
                <MediaPanel now={now} key={p.id} project={p} busy={busy} send={send} edit={edit} onRecord={openRecord} onSeek={seek}
                  onSelectClip={setSelected} previewStatus={id => <PreviewCopyLine assetId={id} />} />
              )}
              {right === "motion" && (
                <Panel title="Graphics" className="graphics-panel">
                  <div className="library-connect graphics-library-row">
                    <button className="graphics-library-button" disabled={!state.workspace || busy} onClick={()=>{setPlaying(false);setShowLibrary(true);}}><Icon name="folder" size={16}/>My Library</button>
                    <button className="graphics-import-button" aria-label="Import component" title="Import component" disabled={!p || busy} onClick={()=>send("motionFile",{start:now(),trackId:overlayTrack})}><Icon name="plus" size={18}/></button>

                  </div>
                  <FieldRow label="Add to" className="overlay-choice">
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
                  </FieldRow>
                  <Section title="Quick add">
                  <div className="template-list pc-block">
                    {state.templates.map((t) => (
                      <TemplateCard
                        key={t.id}
                        template={t}
                        disabled={!p || busy}
                        onAdd={async () => {
                          const v = await send("motion", {
                            templateId: t.id,
                            trackId: overlayTrack,
                            start: now(),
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
                  <details className="template-help pc-block">
                    <summary>Using templates</summary>
                    <p>
                      Add a graphic, then select it on the timeline to edit its
                      text, colour and timing in Clip. Use Save as template to
                      keep a reusable copy in a folder.
                    </p>
                  </details>
                  </Section>
                </Panel>
              )}
              {right === "page" && p && !home && !overview && (<LiveTime clock={clock}>{time =>
                <PagePanel
                  key={"page-" + p.id}
                  projectId={p.id}
                  onSeek={seek}
                  project={p}
                  partsFile={partsFile}
                  time={time}
                  onOpenFull={() => {
                    showTab("page");
                  }}
                />
              }</LiveTime>)}
              {right === "agent" && (
                <Panel title="Agents"><div className="pc-block">
                <AgentsPanel
                  enabled={state.mcpEnabled}
                  agents={state.agents || []}
                  projectId={p?.id}
                  changes={changes}
                  canUndo={state.canUndo && !busy}
                  send={send}
                  onView={async (id) => {
                    setPlaying(false);
                    if (await send("open", { id })) setHome(false);
                  }}
                  onUndo={() => send("history", { direction: "undo", revision: p?.revision })}
                  onManage={() => setSettingsPanel("agents")}
                  besideSession={beside?.active ? beside.sessionId : ""}
                  onJump={(f) => {
                    if (!p) return;
                    if (f.clipIds[0]) { setSelected(f.clipIds[0]); setMulti([]); setWords([]); }
                    if (f.start >= 0) seek(f.start);
                    flash(p.id, f.clipIds);
                  }}
                />
                </div></Panel>
              )}
              </PanelExpand.Provider>
              {p && <ReviewWorkspace key={p.id} onSelectNotes={setReviewNotes} agents={state.agents || []} project={p} clock={clock} playing={playing} enabled={review && right === "review" && !home && !overview} seek={seek} agentEnabled={state.mcpEnabled} playRange={(start,end)=>{reviewPlaybackEnd.current=Math.min(total,end);setTime(Math.min(total,start));setPlaying(true);}}/>}

            </aside>
          </div>
          {!home && !overview && (
            <Splitter
              label="Timeline height"
              value={layout.compact ? COMPACT_TIMELINE : timelineHeight}
              min={160}
              max={Math.min(500, window.innerHeight - 370)}
              vertical
              reverse
              onChange={(v) => {
                setTimelineHeight(v);
                localStorage.setItem("timelineHeight", String(v));
              }}
              snap={{
                closed: layout.compact,
                drag: (start, delta, compact) => dragTimeline(start, delta, Math.min(500, window.innerHeight - 370), compact),
                onSnap: (compact) => setLayout((l) => ({ ...l, compact, big: null })),
              }}
            />
          )}
          <section
            className={`timeline tool-${timelineTool} ${compactTimeline ? "timeline-compact" : ""}${layout.compact ? " tl-compact" : ""}`}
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
              <div className="tb-row">
                <ToolPill tool={timelineTool} onTool={setTimelineTool} />
                <i className="tb-sep" aria-hidden="true" />
                <div className="tb-group">
                  <button className="tb-btn" disabled={!p || busy} onClick={() => edit({ type: "overlayTrack" })}>
                    <Icon name="plus" size={14} />Overlay
                  </button>
                  <button
                    className={"tb-btn " + (p?.captionsEnabled !== false ? "cc-enabled" : "")}
                    disabled={!p?.captions?.length || busy}
                    onClick={() => edit({ type: "captionsEnabled", enabled: p?.captionsEnabled === false })}
                  >
                    {p?.captionsEnabled === false ? "Show captions" : "Hide captions"}
                  </button>
                </div>
                <i className="tb-sep" aria-hidden="true" />
                <div className="tb-group">
                  <button
                    className="tb-btn tb-icon"
                    aria-label="Split at playhead"
                    disabled={busy || (selectedLayout || defaultLayoutSelected ? !canSplitLayout : !clip)}
                    data-tip="Split at playhead" data-keys="S" data-more="Mark in I · Mark out O · trim to playhead Q W"
                    onClick={() =>
                      selectedLayout || defaultLayoutSelected
                        ? splitLayout(selectedLayout, now())
                        : edit({ type: "split", id: selected, at: now() })
                    }
                  >
                    <Icon name="splitAt" size={16} />
                  </button>
                  <button
                    className="tb-btn tb-icon"
                    disabled={!canDeleteSelection || busy}
                    aria-label="Delete" data-tip="Delete" data-keys="⌫" data-more="Clip, words, range or gap · the gap closes"
                    onClick={() => void deleteSelection()}
                  >
                    <Icon name="trash" size={16} />
                  </button>
                  {rangeIn !== null && (
                    <button className="tb-btn tb-icon" aria-label="Clear range" data-tip="Clear range" data-keys="X" onClick={clearRange}>
                      <Icon name="close" size={14} />
                    </button>
                  )}
                </div>
              </div>
              {narrow && (
                <button className="timeline-more-button tb-btn tb-icon" aria-label="More timeline tools" aria-expanded={toolsMenu} onClick={() => setToolsMenu(!toolsMenu)}>⋯</button>
              )}
              <div className={"timeline-toolbar-more" + (narrow ? " as-menu" : "") + (narrow && toolsMenu ? " open" : "")}>
                <div className="tb-group tb-zoom">
                  <input
                    type="range"
                    aria-label="Timeline zoom"
                    step="1"
                    min="0"
                    max={ZOOM_SLIDER_STEPS}
                    value={zoomToSlider(zoom)}
                    onChange={(e) => zoomTimeline(sliderToZoom(Number(e.target.value)))}
                  />
                </div>
                <i className="tb-sep" aria-hidden="true" />
                <div className="tb-group">
                  <button className="tb-btn" aria-label="Toggle all track groups" title="Expand or collapse all track groups"
                    onClick={() => setCollapsedGroups(Object.values(collapsedGroups).some(Boolean) ? {} : {visual:true,audio:true,captions:true})}>
                    <Icon name="layers" size={15}/>{Object.values(collapsedGroups).some(Boolean) ? "Expand" : "Collapse"}
                  </button>
                  <button className="tb-btn" aria-pressed={compactTimeline} aria-label="Compact timeline" onClick={() => {
                    setCompactTimeline(v => { localStorage.setItem("compactTimeline", String(!v)); return !v; });
                  }}>Compact</button>
                </div>
              </div>
            </div>
            <div className="timeline-viewport" ref={timelineViewport}>
            <div
              className="timeline-scroll"
              ref={timelineScroll}
              onScroll={(e) => {
                if (isManualScroll(e.currentTarget.scrollLeft, timelineView.current.scrollLeft)) {
                  followPlayhead.current = false;
                  scrollTimeline(e.currentTarget.scrollLeft);
                }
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
                  {rulerTicks.frames.map((t) => (
                    <i className="tick-frame" key={t.key} style={{ left: t.left }} aria-hidden="true" />
                  ))}
                  {rulerTicks.minor.map((t) => (
                    <i className="tick-minor" key={t.key} style={{ left: t.left }} aria-hidden="true" />
                  ))}
                  {rulerTicks.major.map((t) => (
                    <span className="tick" key={t.key} style={{ left: t.left }}>
                      {t.label}
                    </span>
                  ))}
                  <AgentLightRuler projectId={p?.id} zoom={zoom} rows={state.agents} />
                  {markRange && <i className="ruler-range" aria-hidden="true" style={{left:144+seconds(markRange.start)*zoom,width:seconds(markRange.end-markRange.start)*zoom}}/>}
                  {p?.reviews?.map(n=><button key={n.id} className="review-marker" title={`${n.text} · ${n.status}`} aria-label={`Feedback: ${n.text}`} style={{left:144+seconds(n.current.time)*zoom}} onClick={e=>{e.stopPropagation();seek(n.current.time);setRight("review");setReview(true);}}/>)}
                </div>
                {!!p?.captions?.length && (
                  <TimelineGroup id="captions" name="Captions" icon="text" zoom={zoom}
                    items={p.captions.map(c => ({...c, name:c.text, kind:"caption"}))}
                    collapsed={!!collapsedGroups.captions} onToggle={() => toggleGroup("captions")}
                    onChoose={id => revealGroupedClip(id, "captions")}>
                  <div className={"track track-captions" + (litTracks.has("captions") ? " lane-lit" : "")}>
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
                        shift={rippleShift(c)}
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
                  </TimelineGroup>
                )}
                {(["visual", "audio"] as const).map(group => {
                  const tracks = (p?.tracks ?? []).filter(track => (track.kind === "audio") === (group === "audio")
                    && (track.kind !== "audio" || dropGhost?.shownOn === track.id || p?.clips.some(c => c.trackId === track.id && !attachedAudio.folded.has(c.id))));
                  if (!tracks.length) return null;
                  const items = (p?.clips ?? []).filter(c => tracks.some(t => t.id === c.trackId) && !attachedAudio.folded.has(c.id))
                    .map(c => ({...c, kind: c.motionId ? "motion" : group === "audio" ? "audio" : "video"}));
                  return <TimelineGroup key={group} id={group} name={group === "visual" ? "Visuals" : "Audio"}
                    icon={group === "visual" ? "layers" : "audio"} items={items} zoom={zoom}
                    collapsed={!!collapsedGroups[group] && !tracks.some(t => t.id === dropGhost?.shownOn)} onToggle={() => toggleGroup(group)} onChoose={id => revealGroupedClip(id, group)}
                    markers={group === "visual" && p && partsFile.parts.length > 0 && (
                  <PartsLane
                    project={p}
                    partsFile={partsFile}
                    page={editorPage}
                    zoom={zoom}
                    clock={clock}
                    selectedPartId={selectedPartId}
                    lit={litParts}
                    onSelectPiece={(piece) => {
                      setSelectedPartId(piece.part.id);
                      setRangeIn(piece.start);
                      setRangeOut(piece.end);
                      seek(piece.start);
                    }}
                    onSeek={seek}
                  />
                )}
                    scenes={group === "visual" && p && (p.scenes?.length || 0) > 1 ? sceneSpans(p).filter(sp => showTimelineSceneLabel(p, sp.scene)).map(sp => ({ id: sp.scene.id, n: p.scenes!.indexOf(sp.scene) + 1,
                      name: sp.scene.name, start: sp.start, end: sp.end, selected: sp.scene.id === activeScene })) : undefined}
                    lit={group === "visual" && (litParts || litScenes)}
                    onScene={(id) => { setSceneId(id); const sp = p && sceneSpans(p).find(v => v.scene.id === id); if (sp) seek(sp.start); }}>
                {(
                  tracks
                )
                  .filter(
                    (track) =>
                      track.id !== "audio" ||
                      p?.clips.some((c) => c.trackId === "audio") ||
                      // A sound being dragged in shows its ghost on the Audio lane, even before it has clips.
                      dropGhost?.shownOn === track.id,
                  )
                  .flatMap((track) => (timelineRows.get(track.id) ?? [[]]).map((row, rowIndex) => (
                    <div
                      className={`track track-${track.kind}${track.id === mainLane && rowIndex === 0 ? " compact-main" : ""} ${rowIndex > 0 ? "track-overlap" : ""} ${row.some(c => attachedAudio.byPicture.has(c.id) || (c.sourceStream !== "picture" && p?.assets.some(a => a.id === c.assetId && a.hasAudio))) ? "track-with-words" : ""} ${litTracks.has(track.id) && (right !== "properties" || row.some(c => c.id === clip?.id)) ? "lane-lit" : ""}`}
                      key={`${track.id}-${rowIndex}`}
                      data-track-id={track.id}
                      onDragOver={(e) => {
                        if (![...e.dataTransfer.types].includes(MATERIAL_DRAG) || busy) return;
                        const landing = materialLanding(e, track, rowIndex);
                        if (!landing) return;
                        e.preventDefault();
                        e.dataTransfer.dropEffect = "copy";
                        setDropGhost((g) => g && g.shownOn === landing.shownOn && g.row === landing.row && g.start === landing.start ? g : landing);
                      }}
                      onDragLeave={(e) => {
                        if (!e.currentTarget.contains(e.relatedTarget as Node)) setDropGhost(null);
                      }}
                      onDrop={(e) => {
                        if (![...e.dataTransfer.types].includes(MATERIAL_DRAG)) return;
                        e.preventDefault();
                        const landing = materialLanding(e, track, rowIndex), d = draggingMaterial;
                        setDropGhost(null);
                        if (!landing || !d || busy) return;
                        void edit({ type: "insert", assetId: d.assetId, start: landing.start, free: true,
                          ...(landing.trackId ? { trackId: landing.trackId } : {}), ...(d.with?.length ? { with: d.with } : {}) })
                          .catch((err) => setError(String(err)));
                      }}
                      onContextMenu={(e) => {
                        e.preventDefault();
                        const clickTime = ticks(
                          (e.clientX -
                            e.currentTarget.getBoundingClientRect().left -
                            144) /
                            zoom,
                        );
                        const gap = p ? findTrackGapAt(p, track.id, clickTime) : null;
                        if (gap) {
                          setSelected("");
                          setMulti([]);
                          setSelectedGap({ trackId: track.id, ...gap });
                        }
                        setContext({
                          x: e.clientX,
                          y: e.clientY,
                          trackId: track.id,
                          ...(gap ? { gap } : {}),
                        });
                      }}
                      onClick={(e) => {
                        if (e.target === e.currentTarget) {
                          setSelectedGap(null);
                          seek(
                            ticks(
                              (e.clientX -
                                e.currentTarget.getBoundingClientRect().left -
                                144) /
                                zoom,
                            ),
                          );
                        }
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
                        <span title={rowIndex ? `${track.name} · overlapping clips, same track controls` : track.name}>{track.name}{rowIndex > 0 ? ` · ${rowIndex + 1}` : ""}</span>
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
                          {track.kind === "audio" && <span className="track-slot" aria-hidden="true" />}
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
                      {row.map((c) => {
                        const asset = p?.assets.find(a => a.id === c.assetId);
                        const soundClip = attachedAudio.byPicture.get(c.id) ?? (asset?.hasAudio && c.sourceStream !== "picture" ? c : undefined);
                        const soundAsset = soundClip === c ? asset : p?.assets.find(a => a.id === soundClip?.assetId);
                        return (
                          <TimelineClip
                            key={c.id}
                            clip={c}
                            timelineWords={soundClip && timelineWordsByClip.get(soundClip.id)}
                            soundClip={soundClip}
                            soundAsset={soundAsset}
                            displayName={asset?.takeId ? takeNames.get(asset.takeId) : undefined}
                            selectedWords={words}
                            onWordsSelect={(chosen, extend) => {
                              const lane = p!.clips.filter(x => x.trackId === (soundClip ?? c).trackId).flatMap(x => timelineWordsByClip.get(x.id) ?? []);
                              const ids = extend ? extendWordSelection(lane, words, chosen) : chosen.map(w => w.key);
                              setWords(ids); setSelected(""); setMulti([]);
                              const ranges = wordRanges(p!, ids);
                              setTranscriptRange(ranges.length ? {start:ranges[0].start, end:ranges.at(-1)!.end} : null);
                              if (chosen.length) seek(chosen[0].start);
                            }}
                            cutMode={timelineTool === "blade"}
                            fps={p?.canvas.fps}
                            onCut={(at) =>
                              edit({ type: "split", id: c.id, at })
                            }
                            asset={p?.assets.find((a) => a.id === c.assetId)}
                            sourceDuration={clipSourceDuration(c)}
                            ripple={rippleIds.has(c.id)}
                            onTrimDrag={(mode, d) => trimDrag(c, mode, d)}
                            shift={rippleShift(c)}
                            rippleEdit={rippleDrag?.ids.has(c.id) ? rippleGroupValue(c, rippleDrag.mode, rippleDrag.span)
                              : rippleTailCuts?.has(c.id) ? { duration: rippleTailCuts.get(c.id) } : undefined}
                            zoom={zoom}
                            scrollLeft={timelineScrollLeft}
                            viewportWidth={timelineViewportWidth}
                            transcribeState={
                              soundAsset && !p?.transcript.some(w => w.assetId === soundAsset.id)
                                ? transcription.queue.active?.assetId === soundAsset.id
                                  ? { kind: "active", message: transcription.queue.active.message, percent: transcription.queue.active.percent }
                                  : transcription.queue.queued.some(q => q.assetId === soundAsset.id) ? { kind: "queued" } : { kind: "missing" }
                                : undefined
                            }
                            onTranscribeAsset={transcribeSingleAsset}
                            glow={!!glow && glow.projectId === p?.id && glow.ids.includes(c.id)}
                            selected={
                              c.id === selected ||
                              multi.includes(c.id) ||
                              (!!c.linkId && c.linkId === clip?.linkId)
                            }
                            disabled={busy}
                            pinned={track.kind === "motion" && !!p && !!footageAt(p, c.start)}
                            onContextMenu={(e) => {
                              e.preventDefault();
                              e.stopPropagation();
                              setSelectedGap(null);
                              // Right-click where two clips meet opens the joint menu (bring back, transition, join).
                              const box = (e.currentTarget as HTMLElement).getBoundingClientRect();
                              const seam = p && track.kind !== "motion"
                                ? seamNear(p, track.id, c.start + ticks((e.clientX - box.left) / zoom), ticks(SEAM_HIT_PX / zoom))
                                : undefined;
                              if (seam) {
                                setContext({ x: e.clientX, y: e.clientY, seam });
                                return;
                              }
                              setSelected(c.id);
                              setContext({
                                x: e.clientX,
                                y: e.clientY,
                                clipId: c.id,
                              });
                            }}
                            onSelect={(add) => {
                              setSelectedGap(null);
                              setWords([]); setTranscriptRange(null);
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
                        ); })}
                      {dropGhost && dropGhost.shownOn === track.id && dropGhost.row === rowIndex && (
                        <div className="timeline-drop-ghost" aria-hidden="true"
                          style={{ left: 144 + seconds(dropGhost.start) * zoom, width: Math.max(6, seconds(dropGhost.duration) * zoom) }} />
                      )}
                      {p && rowIndex === 0 && trackGaps(p, track.id).map((gap) => {
                        const isGapSelected =
                          !!selectedGap &&
                          selectedGap.trackId === track.id &&
                          selectedGap.start === gap.start &&
                          selectedGap.end === gap.end;
                        return (
                          <button
                            key={`gap-${gap.start}-${gap.end}`}
                            type="button"
                            className={`timeline-gap ${isGapSelected ? "selected" : ""}`}
                            style={{
                              left: 144 + seconds(gap.start) * zoom,
                              width: Math.max(8, seconds(gap.end - gap.start) * zoom),
                            }}
                            data-gap-start={gap.start}
                            data-gap-end={gap.end}
                            aria-label={`Empty gap ${timecode(gap.start)}–${timecode(gap.end)}`}
                            aria-pressed={isGapSelected}
                            title="Empty gap · press Delete or right-click to close"
                            disabled={busy}
                            onClick={(e) => {
                              e.stopPropagation();
                              setSelected("");
                              setMulti([]);
                              setWords([]);
                              setTranscriptRange(null);
                              setSelectedGap({ trackId: track.id, ...gap });
                            }}
                            onContextMenu={(e) => {
                              e.preventDefault();
                              e.stopPropagation();
                              setSelected("");
                              setMulti([]);
                              setSelectedGap({ trackId: track.id, ...gap });
                              setContext({ x: e.clientX, y: e.clientY, trackId: track.id, gap });
                            }}
                          >
                            <span>Gap</span>
                          </button>
                        );
                      })}
                    </div>
                  )))}
                  </TimelineGroup>;
                })}
                <div className="lane-filler" aria-hidden="true"><i /></div>
                {transcriptRange && rangeIn===null && <div className="timeline-range transcript-timeline-range"
                  style={{left:144+seconds(transcriptRange.start)*zoom,width:seconds(transcriptRange.end-transcriptRange.start)*zoom}}/>}

                {markRange && (
                  <div
                    className="timeline-range"
                    style={{
                      left: 144 + seconds(markRange.start) * zoom,
                      width: seconds(markRange.end - markRange.start) * zoom,
                    }}
                  />
                )}

              </div>
            </div>
            {hasVisualClips && <div
              className="timeline-layout-scroll"
              style={{ width: timelineViewportWidth }}
              ref={layoutScroll}
            >
              <div className="layout-timeline-content" style={{width:timelineWidth}}>
              <div className={"track track-layouts" + (litLayout ? " lane-lit" : "")}>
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
                    onClick={() => openLayout(activeLayout, now())}
                  >
                    +
                  </button>
                </div>
                {p &&
                  layoutGaps(p, total).map((g) => (
                    <DefaultLayoutClip key={g.start} range={rippleRange(g)} zoom={zoom} fps={p.canvas.fps} chips={chipSides(g.start, g.start + g.duration)}
                      label={p.layoutStyle?.auto ? autoLabel(p, g.start) : "Default layout"}
                      cutMode={timelineTool === "blade"} disabled={busy}
                      selected={defaultLayoutSelected && layoutCursor >= g.start && layoutCursor < g.start + g.duration}
                      cursor={now} onSelect={at => openLayout(undefined, at)}
                      onCut={at => splitLayout(undefined, at)} />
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
                    rippleEdit={rippleDrag ? rippleRange({ start: l.start, duration: l.duration }) : undefined}
                    chips={chipSides(l.start, l.start + l.duration)}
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
                {glideMarks.map((t) => (
                  <i key={t} className="layout-glide-marker" title="Glides in" aria-hidden="true"
                    style={{ left: 144 + seconds(rippleDrag ? rippleStart(rippleDrag.span, t) : t) * zoom }}>⟿</i>
                ))}
              </div>
              </div>
            </div>}
            {zoomLaneShown && p && <div
              className="timeline-layout-scroll timeline-zoom-scroll"
              style={{ width: timelineViewportWidth }}
              ref={zoomScroll}
            >
              <div className="layout-timeline-content" style={{width:timelineWidth}}>
              <div className={"track track-layouts track-zooms" + (litZoom ? " lane-lit" : "")}>
                <div className="track-label">
                  <ZoomIcon size={14} />
                  <span>Zoom</span>
                  <button data-tip="Add zoom at playhead" data-keys="Z" aria-label="Add zoom at playhead" disabled={busy} onClick={addZoomAtPlayhead}>+</button>
                </div>
                <ZoomLaneBlocks project={p} zoom={zoom} selected={selected} busy={busy} cutMode={timelineTool === "blade"}
                  panelOpen={right === "zoom"} select={openZoom} edit={edit} />
              </div>
              </div>
            </div>}
            <div className="timeline-playhead-layer" style={{clipPath: `inset(0 0 0 ${PLAYHEAD_CLIP_LEFT}px)`, width: timelineViewportWidth}} aria-hidden="true">
              <TimelinePlayhead clock={clock} zoom={zoom} scrollLeft={timelineScrollLeft} />
              {context?.seam && <i className="timeline-seam-mark" style={{left: 144 + seconds(context.seam.at) * zoom - timelineScrollLeft - 1}} />}
            </div>
            <AgentLightTimeline project={p} zoom={zoom} rows={state.agents} />
            {p && <LiveTime clock={clock}>{time => {
              const x = 144 + seconds(time) * zoom - timelineScrollLeft;
              if (!playheadOffscreen(x, timelineViewportWidth)) return null;
              const right = x > timelineViewportWidth;
              return (
                <button className="playhead-pill timeline-pill"
                  onClick={() => backToPlayhead()}>
                  {!right && "← "}Back to playhead · {shortTimecode(time)}{right && " →"} <kbd className="keybox">F</kbd>
                </button>
              );
            }}</LiveTime>}
            </div>
            <div className="timeline-horizontal-scroll" ref={horizontalScroll} style={{width:timelineViewportWidth}}
              aria-label="Timeline horizontal scroll" onScroll={e => {
                if (isManualScroll(e.currentTarget.scrollLeft, timelineView.current.scrollLeft)) {
                  manualTimelineUntil.current = performance.now() + 1500;
                  followPlayhead.current = false;
                }
                scrollTimeline(e.currentTarget.scrollLeft);
              }}>
              <div style={{width:timelineWidth,height:1}} />
            </div>
          </section>
          <footer
            className="statusbar"
            style={{ display: home || overview ? "none" : undefined }}
          >
            <span className="status-workspace">
              <span className="status-dot" />
              <span className="status-workspace-name">{state.workspace
                ? state.workspace.split("/").at(-1)
                : "No workspace selected"}</span>
              {p && (
                <button className="status-folder" aria-label="Show project folder" title="Show project folder" onClick={() => send("reveal")}>
                  <svg width="13" height="13" viewBox="0 0 13 13" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinejoin="round" aria-hidden="true"><path d="M1.5 3.5v6.5a1 1 0 0 0 1 1h8a1 1 0 0 0 1-1V5a1 1 0 0 0-1-1H6.2L5 2.5H2.5a1 1 0 0 0-1 1z" /></svg>
                </button>
              )}
            </span>
            <span className="status-right">
            <PreviewCopyStatus />
            <button
              className={`agents-status ${state.mcpEnabled ? "on" : ""}`}
              onClick={() => { setHome(false); showTab("edit"); openPanel("agent"); }}
            >
              {state.mcpEnabled
                ? `● Agents on · ${(state.agents || []).filter(isWorking).length} working`
                : "Agent access off"}
            </button>
            </span>
          </footer>
        </div>
      </div>
      {replaceFor && state.project && (
        <ReplaceSourceDialog
          targets={replaceTargets(state.project, replaceFor)}
          check={async (assetId) => (await send("replaceMediaCheck", { revision: stateRef.current.project!.revision, replacements: [{ assetId }] }))?.checks?.[0] ?? null}
          replace={async (replacements, transcript) => !!(await send("replaceMedia", { revision: stateRef.current.project!.revision, replacements, transcript }))}
          close={() => setReplaceFor(null)}
        />
      )}
      {sceneChoice && (
        <SceneLengthDialog
          name={sceneChoice.name}
          plan={sceneChoice.plan}
          choose={(length) => void updateScene(sceneChoice.id, sceneChoice.name, length)}
          cancel={() => setSceneChoice(null)}
        />
      )}
      {p && (
        <RecordingStudio
          key={p.id}
          onRename={name => void send("projectAction", {type:"rename", id:p.id, name})}
          open={record}
          material={recordMaterial ? { ...recordMaterial, clips: materialClips } : null}
          continueEditing={() => {
            setRecord(false);
            setHome(false);
            showTab("edit");
          }}
          project={p}
          directory={state.projectDirectory}
          busy={!!state.busy}
          countdown={countdown}
          capturing={state.capturing}
          redoTarget={redoTarget}
          onRedoTarget={setRedoTarget}
          page={editorPage}
          review={reviewTake}
          replaced={replaced}
          close={() => {
            setRecord(false); setReviewTake("");
            // Closed a recording started from Home before recording anything: back to Home.
            if (recordFromHome.current && !p?.takes.length) setHome(true);
            recordFromHome.current = false;
          }}
          edit={edit}
          start={async (config) => {
            setCountdown(3);
            setCaptureStatus("preparing");
            const v = await send("capture", config);
            if (!v) setCountdown(0);
          }}
        />
      )}
      {showExport && p && (
        <ExportDialog
          project={p}
          directory={state.projectDirectory}
          close={() => setShowExport(false)}
          complete={() => {setShowExport(false);setExportQueueOpen(true);}}
        />
      )}
    </div>
  );
}
/** Typing in a field: every key belongs to it (sliders, switches and checkboxes are not fields). */
function typingIn(el: HTMLElement) {
  if (el.closest("[contenteditable=true], .modal, [role=dialog], [data-review-ui]")) return true;
  if (el.matches("textarea, select, [role=separator]")) return true;
  return el.matches("input") && !el.matches("input[type=range], input[type=checkbox], input[type=radio], input[type=button], input[type=color]");
}
/** Clip › Transitions: In = None / Fade / Slide / Wipe (+ direction, duration); Fade out. Fade writes fadeIn. */
function ClipTransitions({ clip, patch }: { clip: Clip; patch: (v: Partial<Clip>) => unknown }) {
  const now = transitionIn(clip), moves = now.kind === "slide" || now.kind === "wipe";
  const set = (kind: InKind, dir: InDir | null, duration: number) => patch(transitionInPatch(kind, dir, duration) as Partial<Clip>);
  const dirs: [InDir, string, string][] = [["left", "←", "Slide or wipe in towards the left"], ["right", "→", "Towards the right"], ["up", "↑", "Towards the top"], ["down", "↓", "Towards the bottom"]];
  return (
    <Section title="Transitions">
      <ChoiceRow label="In" value={now.kind} options={[["none", "None"], ["fade", "Fade"], ["slide", "Slide"], ["wipe", "Wipe"]]}
        onPick={(kind) => set(kind, now.dir || "left", now.kind === "none" ? 400_000 : now.duration)} />
      <NumberRow label="In duration" value={now.kind === "none" ? 0.4 : seconds(now.duration)} def={0.4} {...units.seconds()} spec={{ min: 0.1, max: 2, step: 0.05 }}
        reason={now.kind === "none" ? "Pick Fade, Slide or Wipe first" : undefined}
        onCommit={(v) => set(now.kind, now.dir, ticks(v))} />
      <ChoiceRow label="Direction" value={moves ? now.dir : null} reason={moves ? undefined : "Only for Slide and Wipe"}
        options={dirs.map(([d, arrow, why]) => [d, arrow, now.kind === "wipe" && (d === "up" || d === "down") ? "Wipe goes left or right" : why, now.kind === "wipe" && (d === "up" || d === "down")])}
        onPick={(d) => set(now.kind, d, now.duration)} note={moves ? undefined : "Only for Slide and Wipe."} />
      <NumberRow label="Fade out" value={seconds(clip.fadeOut || 0)} def={0} {...units.seconds()} spec={{ min: 0, max: 5, step: 0.05 }}
        onCommit={(v) => patch({ fadeOut: v > 0 ? ticks(v) : undefined })} />
    </Section>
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
  engine = null,
  stopped = false,
  clock,
  cursorVersion,
  suspended,
  previewRate,
  project,
  time: playhead,
  playing,
  transportPlaying = playing,
  selected,
  select,
  disabled,
  patch,
}: {
  /** The new player draws the videos and images on its canvases: no media tags here. */
  engine?: EnginePlayer | null;
  /** "Player could not start" shows: no media tags either (the old player's videos would load under the line). */
  stopped?: boolean;
  clock: PlaybackClock;
  cursorVersion: number;
  suspended: boolean;
  previewRate: number;
  disabled: boolean;
  patch: (id: string, value: Partial<Clip>) => unknown;
  project: Project;
  time: number;
  playing: boolean;
  transportPlaying?: boolean;
  selected: string;
  select: (id: string) => void;
}) {
  const segments = useMemo(() => captionSegments(project), [project]);
  const runKeys = useMemo(() => visualRunKeys(project), [project]);
  const runOut = useMemo(() => runEnds(project, runKeys), [project, runKeys]);
  // At the end of the timeline, draw the last exported frame rather than an empty canvas.
  const total = duration(project);
  const time = viewerTime(total, project.canvas.fps, playhead);
  const readyRuns = useRef(new Set<string>());
  const [, bumpReady] = useState(0);
  const lastVideoByTrack = useRef(new Map<string, { clip: Clip; runKey: string; time: number }>());
  const heldByTrack = useRef(
    new Map<string, { clip: Clip; runKey: string; holdTime: number; incomingKey: string; startedAt: number }>(),
  );
  useEffect(() => {
    readyRuns.current.clear();
    lastVideoByTrack.current.clear();
    heldByTrack.current.clear();
  }, [project.id]);
  const onMediaReady = useCallback((key: string, ready: boolean) => {
    const had = readyRuns.current.has(key);
    if (ready === had) return;
    if (ready) {
      readyRuns.current.add(key);
      bumpReady((n) => n + 1);
    } else {
      readyRuns.current.delete(key);
    }
  }, []);

  const keys = new Set<string>();
  const resolvedMotions=useMemo(()=>new Map(project.clips.filter(c=>c.motionId).map(c=>[c.id,resolveMotion(project,c)])),[project]);
  const caption = activeCaption(project, time, segments);
  const layoutState = layoutStateAt(project, time);
  // Bubble snap spots (centres) for dragging the camera in Screen + camera.
  const bubbleSnaps = (box: { width: number }) => {
    const { width: W, height: H } = project.canvas, portrait = isPortrait(project.canvas),
      s = box.width * W, e = (portrait ? 0.05 : 0.022) * W;
    return bubbleSpots(portrait).map((a) => ({ x: (e + a.x * (W - 2 * e - s) + s / 2) / W, y: (e + a.y * (H - 2 * e - s) + s / 2) / H }));
  };

  const baseClips = previewClips(project, time, experimentalMotionPlayer).filter(
    (c) => c.sourceStream !== "audio" && !project.assets.some((a) => a.id === c.assetId && a.kind === "audio"),
  );
  const warmVideos = engine || stopped ? [] : upcomingVideoClips(project, time, runKeys);

  // During playback, if an incoming video clip at a real cut is not decoded yet, keep the outgoing
  // clip visible on its last frame until the incoming decoder has a frame ready at the right time.
  const activeVideoByTrack = new Map<string, { clip: Clip; runKey: string }>();
  for (const original of baseClips) {
    const active = time >= original.start && time < original.start + original.duration;
    if (!active) continue;
    const track = project.tracks.find((t) => t.id === original.trackId);
    const asset = project.assets.find((a) => a.id === original.assetId);
    // A graphic (default player) holds the outgoing graphic on its lane the same way, until its first frame is drawn.
    if (track?.hidden || (asset?.kind !== "video" && !(original.motionId && experimentalMotionPlayer))) continue;
    activeVideoByTrack.set(original.trackId, {
      clip: original,
      runKey: runKeys.get(original.id) ?? original.id,
    });
  }
  if (!transportPlaying || engine) {
    heldByTrack.current.clear();
  } else {
    const now = performance.now();
    for (const [trackId, held] of heldByTrack.current) {
      const cur = activeVideoByTrack.get(trackId);
      if (
        !cur ||
        readyRuns.current.has(cur.runKey) ||
        cur.runKey === held.runKey ||
        now - held.startedAt > (held.clip.motionId ? 1200 : 2000)
      ) {
        heldByTrack.current.delete(trackId);
      } else if (held.incomingKey !== cur.runKey) {
        held.incomingKey = cur.runKey;
      }
    }
    for (const [trackId, cur] of activeVideoByTrack) {
      if (!readyRuns.current.has(cur.runKey) && !heldByTrack.current.has(trackId)) {
        const prev = lastVideoByTrack.current.get(trackId);
        if (prev && prev.runKey !== cur.runKey && readyRuns.current.has(prev.runKey)) {
          heldByTrack.current.set(trackId, {
            clip: prev.clip,
            runKey: prev.runKey,
            holdTime: prev.time,
            incomingKey: cur.runKey,
            startedAt: now,
          });
        }
      }
    }
  }
  for (const trackId of [...lastVideoByTrack.current.keys()]) {
    if (!activeVideoByTrack.has(trackId)) lastVideoByTrack.current.delete(trackId);
  }
  for (const [trackId, cur] of activeVideoByTrack) {
    if (readyRuns.current.has(cur.runKey)) {
      lastVideoByTrack.current.set(trackId, { clip: cur.clip, runKey: cur.runKey, time });
    }
  }

  type RenderEntry =
    | { role: "held"; clip: Clip; runKey: string; holdTime: number }
    | { role: "base"; clip: Clip; runKey: string }
    | { role: "upcoming"; clip: Clip; runKey: string };
  const entries: RenderEntry[] = [];
  const usedRunKeys = new Set<string>();
  for (const held of heldByTrack.current.values()) {
    entries.push({ role: "held", clip: held.clip, runKey: held.runKey, holdTime: held.holdTime });
    usedRunKeys.add(held.runKey);
  }
  for (const original of baseClips) {
    const rk = runKeys.get(original.id) ?? original.id;
    if (usedRunKeys.has(rk)) continue; // an outgoing graphic that is being held
    entries.push({ role: "base", clip: original, runKey: rk });
    usedRunKeys.add(rk);
  }
  for (const upcoming of warmVideos) {
    const rk = runKeys.get(upcoming.id) ?? upcoming.id;
    if (usedRunKeys.has(rk)) continue;
    entries.push({ role: "upcoming", clip: upcoming, runKey: rk });
    usedRunKeys.add(rk);
  }
  const trackOrder = new Map(project.tracks.map((t, i) => [t.id, i]));
  const clipOrder = new Map(project.clips.map((c, i) => [c.id, i]));
  // New player: media lanes above a graphics lane are drawn on a canvas of their own, above that lane.
  const bands = useMemo(() => (engine ? playbackBands(project) : []), [engine, project]);
  const roleOrder = { held: 0, base: 1, upcoming: 2 } as const;
  // Lane, then the clip's place in the project: a graphic keeps its place when it turns held, because moving
  // its frame in the page would reload it.
  entries.sort(
    (a, b) =>
      (trackOrder.get(a.clip.trackId) ?? 0) - (trackOrder.get(b.clip.trackId) ?? 0) ||
      (clipOrder.get(a.clip.id) ?? 0) - (clipOrder.get(b.clip.id) ?? 0) ||
      roleOrder[a.role] - roleOrder[b.role],
  );

  const layers = entries.map((entry) => {
        const original = entry.clip;
        const evalTime = entry.role === "held" ? entry.holdTime : entry.role === "upcoming" ? original.start : time;
        const active = entry.role === "base" && time >= original.start && time < original.start + original.duration;
        const c = evaluatedClip(project, original, evalTime);
        const track = project.tracks.find((t) => t.id === c.trackId);
        const a = project.assets.find((a) => a.id === c.assetId),
          m = resolvedMotions.get(c.id)?.motion;
        const held = heldByTrack.current.get(c.trackId);
        const waitingForHold = entry.role === "base" && !!held && held.incomingKey === entry.runKey;
        const visible =
          entry.role === "held"
            ? !track?.hidden && c.layoutVisible !== false
            : entry.role === "upcoming"
              ? false
              : active && !track?.hidden && c.layoutVisible !== false && !waitingForHold;
        // A graphic about to enter (or just after a seek, the next one) warms up: drawn faintly and run once hidden.
        const warmup = !!m && experimentalMotionPlayer && entry.role === "base" && original.start > time && original.start - time <= MOTION_WARMUP_US;
        const warmLayer =
          entry.role === "upcoming" ||
          waitingForHold ||
          (experimentalMotionPlayer && !!m && !active && entry.role !== "held")
            ? (warmup ? "paint" as const : true)
            : false;
        const key = layerKey(entry.runKey, c.id, keys);
        // The same choices at any playhead time, for the paint loop: it shows and hides layers, and moves zoom,
        // punch and transitions, on every screen frame between renders.
        const at = (playhead: number): LayerFrame => {
          if (entry.role === "held") return { clip: c, time: evalTime, hidden: !visible, warm: warmLayer };
          const now = viewerTime(total, project.canvas.fps, playhead);
          const on = now >= original.start && now < original.start + original.duration;
          const t = on || entry.role === "base" ? now : original.start;
          const clip = t === evalTime ? c : evaluatedClip(project, original, t);
          const shows = on && !track?.hidden && clip.layoutVisible !== false && !waitingForHold;
          const warm = (entry.role === "upcoming" && !on) || waitingForHold || (experimentalMotionPlayer && !!m && !on)
            ? (experimentalMotionPlayer && !!m && entry.role === "base" && original.start > now && original.start - now <= MOTION_WARMUP_US ? "paint" as const : true)
            : false;
          return { clip, time: t, hidden: !shows, warm };
        };
        // The new player draws videos and images itself; the layer here keeps the handles and the cursor.
        const engineDraws = !!engine && !m && (a?.kind === "video" || a?.kind === "image");
        // The page still moves the cursor and device-frame chrome on this layer while playing.
        const overlay = engineDraws && ((c.trackId === "video" && a?.kind === "video" && !!cursorTrack(a.id)) ||
          (c.appearance?.shape !== "circle" && !!c.appearance?.frame && c.appearance.frame !== "none") || !!c.appearance?.padding);
        // An upcoming clip runs hidden through the last moments before its cut, so the cut is only a switch.
        const roll = entry.role === "upcoming" ? preroll(original, time, previewRate, transportPlaying) : null;
        const mediaTime = roll
          ? seconds(roll.time)
          : seconds((evalTime - c.start) * (c.speed ?? 1) + c.in);
        const mediaPlaying = roll
          ? roll.rolling && playing
          : entry.role === "base" && playing && active && !track?.hidden;
        return (
          <CanvasLayer
            key={key}
            clip={c}
            clock={clock}
            at={at}
            time={evalTime}
            hidden={!visible}
            warm={warmLayer}
            asset={a}
            canvas={project.canvas}
            selected={active && !waitingForHold && selected === c.id}
            disabled={disabled || !active || waitingForHold}
            select={() => select(c.id)}
            patch={(v) => patch(c.id, v)}
            layoutControlled={!!layoutState && (c.trackId === "video" || c.trackId === "camera")}
            engine={engineDraws ? { frozen: transportPlaying && !overlay, override: (record) => engine!.override(c.trackId, record) } : undefined}
            snaps={layoutState?.kind === "bubble" && !layoutState.gliding && c.trackId === "camera" ? bubbleSnaps(c.rect) : undefined}
          >
            {m ? (
              experimentalMotionPlayer ? <MotionPlayer
                active={visible}
                clipId={c.id}
                suspended={suspended}
                motion={m}
                time={motionPreviewTime(c, waitingForHold ? c.start : evalTime)}
                clock={clock}
                timeAt={(playhead) => motionPreviewTime(c, viewerTime(total, project.canvas.fps, playhead))}
                playing={playing && visible && entry.role === "base"}
                rate={(c.speed ?? 1) * previewRate}
                warmup={warmup}
                onStatus={(status) => onMediaReady(entry.runKey, status.kind === "ready")}
              /> : <MotionFrame
                clipId={c.id}
                motion={m}
                time={seconds((time - c.start) * (c.speed ?? 1) + c.in)}
              />
            ) : a?.kind === "image" ? (
              engineDraws || stopped ? null : <img src={mediaURL(a.id)} style={{ objectFit: c.fit }} />
            ) : a ? (
              <>
                {!engine && !stopped && <Media
                  assetId={a.id}
                  time={mediaTime}
                  // Keep a layout-hidden active source advancing silently; paused
                  // frame-by-frame seeks otherwise thrash long-GOP video decoders.
                  playing={mediaPlaying}
                  transportPlaying={entry.role === "base" && transportPlaying}
                  standby={entry.role === "upcoming"}
                  clock={clock}
                  place={original}
                  out={original.in + Math.round(((runOut.get(entry.runKey) ?? original.start + original.duration) - original.start) * (original.speed ?? 1))}
                  onReady={(ready) => onMediaReady(entry.runKey, ready)}
                  clip={{ ...c, muted: true }}
                  previewRate={previewRate}
                />}
                {active && !waitingForHold && c.trackId === "video" && a.kind === "video" && cursorVersion >= 0 && <CursorOverlay project={project} clip={original} time={time} clock={clock} timeAt={(playhead) => viewerTime(total, project.canvas.fps, playhead)} />}
              </>
            ) : null}
          </CanvasLayer>
        );
      });
  // Each band's canvas goes before the first layer of its lowest lane (after the graphics below it).
  for (let b = bands.length - 1; b >= 1; b--) {
    const from = trackOrder.get(bands[b][0]) ?? 0;
    let at = entries.findIndex((e) => (trackOrder.get(e.clip.trackId) ?? 0) >= from);
    if (at < 0) at = layers.length;
    layers.splice(at, 0, <EngineCanvas key={`engine-band-${b}`} engine={engine!} band={b} canvas={project.canvas} />);
  }
  return (
    <>
      {layers}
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
/**
 * What is on the stage at `time`, as one string: which layers are mounted and showing, graphics warming up, the
 * caption, the layout kind and the background section. Between two changes of it nothing on the stage needs React.
 */
const captionCache = new WeakMap<Project, ReturnType<typeof captionSegments>>();
function stageKey(project: Project, playhead: number) {
  const time = viewerTime(duration(project), project.canvas.fps, playhead);
  let key = "";
  for (const c of previewClips(project, time, experimentalMotionPlayer)) {
    const on = time >= c.start && time < c.start + c.duration;
    key += c.id + (on ? "+" : c.motionId && c.start > time && c.start - time <= MOTION_WARMUP_US ? "~" : "-");
  }
  let segments = captionCache.get(project);
  if (!segments) captionCache.set(project, (segments = captionSegments(project)));
  const caption = activeCaption(project, time, segments);
  const layout = layoutStateAt(project, time);
  return `${key}|${caption ? caption.start + caption.text : ""}|${layout ? layout.kind + layout.gliding : ""}|${evaluateLayout(project, playhead)?.id ?? ""}`;
}
/**
 * Renders the stage. Paused (and with the old player): on every time change. New player playing: only when
 * `stageKey` changes; the engine draws the picture and painters on the clock move the overlays in between.
 */
function StageTime({ clock, project, live, children }: { clock: PlaybackClock; project: Project; live: boolean; children: (time: number, ready: boolean) => React.ReactNode }) {
  useClockValue<string | number>(clock, (t) => (live && project ? stageKey(project, t) : t));
  const ready = useSyncExternalStore(clock.ready.subscribe, clock.ready.get);
  return <>{children(clock.get(), ready)}</>;
}
/** Graphics warm up this long before they enter. */
const MOTION_WARMUP_US = 2_000_000;
/** One layer per split run; falls back to the clip id if a run key is already on screen. */
function layerKey(run: string, id: string, used: Set<string>) {
  const key = used.has(run) ? id : run;
  used.add(key);
  return key;
}
/** Under a heavy video in Media: how far its light preview copy is. */
function PreviewCopyLine({ assetId }: { assetId: string }) {
  const row = usePreviewRow(assetId);
  if (!row) return null;
  const text = row.state === "ready" ? "Preview copy ready" : row.state === "making" ? `Preview copy ${Math.floor(row.progress * 100)}%` : row.state === "failed" ? "Copy failed · plays original" : "Preview copy soon";
  return <small className={`asset-preview-copy is-${row.state}`} title={row.error || "A light copy for smooth preview. Export always uses the original."}>{text}</small>;
}
function PreviewCopyStatus() {
  const s = usePreviewSummary();
  if (!s.making) return null;
  return <span className="status-preview-copies" title="Light copies for smooth preview. Export always uses the originals.">{s.paused ? "Preview copies paused" : `Making preview copies ${Math.min(s.index, s.total)} of ${s.total}`}</span>;
}
function Media({
  previewRate,
  assetId,
  time,
  playing,
  transportPlaying = playing,
  standby = false,
  onReady,
  clip,
  clock,
  place,
  out,
}: {
  previewRate: number;
  assetId: string;
  time: number;
  playing: boolean;
  transportPlaying?: boolean;
  standby?: boolean;
  /** With `place` (the clip on the timeline), a playing video steers itself to the playback clock. */
  clock?: PlaybackClock;
  place?: { start: number; in: number; speed?: number };
  /** Source time (µs) where this video's run ends: it stops on its last frame before that. */
  out?: number;
  onReady?: (ready: boolean) => void;
  clip: Clip;
}) {
  const ref = useRef<HTMLVideoElement | null>(null);
  const wanted = usePreviewSource(assetId);
  // Swapping a <video>'s file empties it until the new file's first frame. So before the swap, the frame on
  // screen is copied to a canvas over the video, and the canvas goes away once the new file shows the same time.
  const [src, setSrc] = useState(wanted);
  const cover = useRef<HTMLCanvasElement | null>(null);
  const [covering, setCovering] = useState(false);
  useLayoutEffect(() => {
    if (wanted === src) return;
    const v = ref.current, c = cover.current;
    if (v && c && v.readyState >= 2 && v.videoWidth) {
      const scale = Math.min(1, 1920 / v.videoWidth);
      c.width = Math.round(v.videoWidth * scale);
      c.height = Math.round(v.videoHeight * scale);
      try { c.getContext("2d")?.drawImage(v, 0, 0, c.width, c.height); setCovering(true); } catch {}
    }
    setSrc(wanted);
  }, [wanted, src]);
  const uncover = (v: HTMLVideoElement) => {
    if (!covering || v.readyState < 2 || v.seeking || Math.abs(v.currentTime - target.current.time) > 0.05) return;
    const done = () => setCovering(false);
    v.requestVideoFrameCallback ? v.requestVideoFrameCallback(done) : done();
  };
  useEffect(() => {
    if (!covering) return;
    const timer = setTimeout(() => setCovering(false), 3000); // a file that never shows a frame
    return () => clearTimeout(timer);
  }, [covering]);
  // Sharp when paused (see preview-source): the original on top, shown once it is on the exact paused frame.
  const stillSrc = usePreviewStill(assetId);
  const still = useRef<HTMLVideoElement | null>(null);
  const [stillAt, setStillAt] = useState<number | null>(null);
  const stillWant = useRef(NaN), stillBusy = useRef(false);
  const paused = !(playing || transportPlaying);
  const stillOn = !!stillSrc && !standby;
  const pausedRef = useRef(paused);
  pausedRef.current = paused;
  const seekStill = (v: HTMLVideoElement, t: number) => {
    stillWant.current = t;
    stillBusy.current = true;
    setStillAt(null);
    v.currentTime = t + 1.5e-6;
  };
  const stillSeeked = (v: HTMLVideoElement) => {
    const t = stillWant.current;
    let settled = false;
    const done = () => {
      if (settled) return;
      settled = true;
      stillBusy.current = false;
      const want = target.current.time;
      if (!pausedRef.current) return;
      if (t === want) setStillAt(t);
      else if (Number.isFinite(want)) seekStill(v, want);
    };
    v.requestVideoFrameCallback?.(done);
    setTimeout(done, 250);
  };
  useEffect(() => {
    const v = still.current;
    if (!v || !stillOn) return;
    if (!v.paused) v.pause();
    if (!paused || v.readyState < 1 || stillBusy.current || !Number.isFinite(time)) return;
    if (stillWant.current !== time || stillAt === null) seekStill(v, time);
  }, [time, paused, stillOn, stillSrc]);
  const lastCorrection = useRef(0);
  // `requested` is the last source time asked of the <video>. A seek is `busy` until its frame is on screen:
  // seeking again before that can leave an older frame showing while currentTime reads the new time.
  const target = useRef({ time, playing, standby }),
    requested = useRef(NaN),
    busy = useRef(0),
    seeks = useRef(0),
    frameReady = useRef(false),
    onReadyRef = useRef(onReady),
    atOut = useRef(false),
    // Source seconds per video frame, measured from the frames it presents (0 until known).
    frameStep = useRef(0);
  target.current = { time, playing, standby };
  onReadyRef.current = onReady;
  useEffect(() => () => {
    if (frameReady.current) {
      frameReady.current = false;
      onReadyRef.current?.(false);
    }
  }, []);
  const markReady = (v: HTMLVideoElement) => {
    if (frameReady.current) return;
    const wanted = target.current.time;
    if (
      v.readyState >= 2 &&
      v.videoWidth > 0 &&
      !v.seeking &&
      Number.isFinite(wanted) &&
      Math.abs(v.currentTime - wanted) < 0.5
    ) {
      frameReady.current = true;
      onReadyRef.current?.(true);
    }
  };
  // Like export, a frame that starts within 1 µs after `time` is showing. Chromium cuts seek times down to whole
  // microseconds and rounds frame times, so a seek to a frame's exact start could show the frame before it.
  const seekTo = (v: HTMLVideoElement, s: number) => {
    if (v.readyState < 1) return;
    const id = (busy.current = ++seeks.current);
    requested.current = s;
    v.currentTime = s + 1.5e-6;
    lastCorrection.current = performance.now();
    setTimeout(() => {
      if (busy.current === id) {
        busy.current = 0;
        settle(v);
        markReady(v);
      }
    }, 1000); // a seek that never ends
  };
  // Then catch up if the playhead moved while this seek ran (fast arrow presses).
  const settle = (v: HTMLVideoElement) => {
    const { time, playing } = target.current;
    if (!playing && !busy.current && Number.isFinite(time) && requested.current !== time) seekTo(v, time);
  };
  const seeked = (v: HTMLVideoElement) => {
    const id = seeks.current,
      done = () => {
        if (busy.current === id) {
          busy.current = 0;
          lastCorrection.current = performance.now();
          settle(v);
          markReady(v);
        }
      };
    v.requestVideoFrameCallback?.(done);
    setTimeout(done, target.current.standby ? 100 : 250); // in case no new frame is drawn
  };
  useEffect(() => {
    const v = ref.current;
    if (!v) return;
    v.muted = clip.muted;
    // The preview video is always silent (sound comes from the transport). With pitch-keeping on, every change
    // away from normal speed stalls the element about 27 ms, which made the steering below chase its own tail.
    if (v.preservesPitch) v.preservesPitch = false;
    // While it plays, the steering loop below owns its speed and place.
    const steered = playing && !v.paused && !!clock && !!place;
    if (!steered && v.playbackRate !== (clip.speed ?? 1) * previewRate) v.playbackRate = (clip.speed ?? 1) * previewRate;
    v.volume = Math.min(1, clip.volume);
    if (
      v.readyState >= 1 &&
      Number.isFinite(time) &&
      // If paused and we already landed on this exact requested time, do not re-seek
      // (Chromium rounds v.currentTime to frame/timescale boundaries, which can exceed 0.5 ms).
      !(v.paused && Math.abs(requested.current - time) < 1e-6) &&
      // Paused, any difference can be another frame (one frame at 60 fps is under 17 ms).
      // During playback (including brief preparing frames at cuts), give hardware 4K60 decoders room without seek-thrashing.
      !steered &&
      Math.abs(v.currentTime - time) > (playing || transportPlaying ? 0.08 : 0.0005) &&
      (!(playing || transportPlaying) || performance.now() - lastCorrection.current > 500)
    )
      if (!busy.current) {
        seekTo(v, time);
      }
    if (playing && v.paused && !atOut.current) void v.play().catch(() => {});
    else if (!playing && !v.paused) v.pause();
    markReady(v);
  }, [time, playing, transportPlaying, standby, clip.muted, clip.volume, clip.speed, previewRate]);
  // Stop on the last frame before the out-point. Left running, the video shows one or two frames of the removed
  // range before the editor hides it.
  useEffect(() => {
    const v = ref.current;
    if (!playing || out === undefined || !v?.requestVideoFrameCallback) return;
    const end = seconds(out);
    let handle = 0, last = NaN, frame = 0, timer = 0;
    const stop = () => {
      window.clearTimeout(timer);
      if (v.paused) return;
      atOut.current = true;
      v.pause();
    };
    const seen = (_now: number, meta: VideoFrameCallbackMetadata) => {
      const step = meta.mediaTime - last;
      if (step > 0.002 && step < 0.2) frameStep.current = frame = frame ? Math.min(frame, step) : step;
      last = meta.mediaTime;
      if (frame && !v.paused && lastFrameBeforeOut(meta.mediaTime, frame, end)) return stop();
      // A paused video keeps showing the last frame it handed to the screen, and it hands a frame over up to one
      // screen frame before that frame's time. So the pause has to land after the last frame was handed over and
      // before the next one is: between the last frame's time and one screen frame before the out-point (23 ms
      // at 1×, 15 ms at 1.5×, 7 ms at 2× for 25 fps; measured). This callback usually comes in time at 1×. At
      // 1.5× and 2× it came late now and then and one removed frame showed, so each frame also sets a timer to
      // the middle of that window.
      if (frame) {
        const rate = v.playbackRate, aim = end - frame + Math.max(0, frame - rate / 60) / 2;
        const left = (aim - v.currentTime) / rate;
        window.clearTimeout(timer);
        if (left < 0.25) timer = window.setTimeout(stop, Math.max(0, left * 1000));
      }
      handle = v.requestVideoFrameCallback(seen);
    };
    handle = v.requestVideoFrameCallback(seen);
    return () => {
      v.cancelVideoFrameCallback(handle);
      window.clearTimeout(timer);
      atOut.current = false;
    };
  }, [playing, out]);
  // A playing video follows the playback clock by small speed changes (at most 10 %), not by jumps.
  // Hidden, rolling in before its cut, it is steered finely, so it is on its first frame at the switch; nobody
  // sees its frames then. Shown, it is left alone while it is within 80 ms (as before, when it ran free and was
  // jumped back past 80 ms; at 1.5× that jump came about twice a second) and then eased back to 8 ms. Not finer:
  // one speed change can cost a shown 4K60 video up to 8 frames in the next 3 s, and in one run of three a 1080p
  // video went on dropping a frame every quarter second for many seconds after one (measured).
  useEffect(() => {
    if (!playing || !clock || !place) return;
    const speed = place.speed ?? 1, base = speed * previewRate;
    let frame = 0, lastFrame = 0, screen = 1 / 60, drift = 0, correcting = false;
    const steer = (stamp: number) => {
      frame = requestAnimationFrame(steer);
      // Seconds per screen frame: the shortest time between two animation frames.
      if (lastFrame && stamp - lastFrame > 3) screen = Math.min(screen, (stamp - lastFrame) / 1000);
      lastFrame = stamp;
      // Not the frame's own timestamp: that is earlier than the clock's last report made in this same frame.
      const now = performance.now();
      const v = ref.current;
      if (!v || v.paused || v.seeking || busy.current || v.readyState < 2) return;
      const target = seconds((clock.at(now) - place.start) * speed + place.in) + (standby ? switchLead(frameStep.current || 1 / 30, screen, base) : 0);
      const error = v.currentTime - target;
      if (Math.abs(error) > 0.25) {
        drift = 0;
        if (now - lastCorrection.current > 500) seekTo(v, target);
        return;
      }
      let rate = base;
      if (standby) rate = base * rollNudge(error);
      else {
        drift += (error - drift) * 0.2; // one reading is 2–5 ms off either way
        correcting = Math.abs(drift) > (correcting ? 0.008 : 0.08);
        // One steady 5 % step until it is back, so the speed changes twice and not on every frame.
        if (correcting) rate = base * (drift > 0 ? 0.95 : 1.05);
      }
      if (Math.abs(v.playbackRate - rate) > 0.004) v.playbackRate = rate;
    };
    frame = requestAnimationFrame(steer);
    return () => {
      cancelAnimationFrame(frame);
      if (ref.current && ref.current.playbackRate !== base) ref.current.playbackRate = base;
    };
  }, [playing, standby, clock, place?.start, place?.in, place?.speed, previewRate]);
  return (
    <>
    <video
      ref={ref}
      data-review-time={time}
      src={src}
      muted
      style={{ objectFit: clip.fit }}
      onLoadedMetadata={(e) => {
        const v = e.currentTarget;
        v.playbackRate = (clip.speed ?? 1) * previewRate;
        const wanted = target.current.time;
        if (Number.isFinite(wanted) && Math.abs(v.currentTime - wanted) > 0.0005) seekTo(v, wanted);
        else markReady(v);
        if (target.current.playing && v.paused) void v.play().catch(() => {});
      }}
      onLoadedData={(e) => { markReady(e.currentTarget); uncover(e.currentTarget); }}
      onCanPlay={(e) => { markReady(e.currentTarget); uncover(e.currentTarget); }}
      onSeeked={(e) => { seeked(e.currentTarget); uncover(e.currentTarget); }}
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
    <canvas ref={cover} className="preview-swap-cover" aria-hidden="true" style={{ display: covering ? "block" : "none", objectFit: clip.fit }} />
    {stillOn && (
      <video
        ref={still}
        className="preview-still"
        src={stillSrc}
        muted
        playsInline
        preload="auto"
        data-review-time={time}
        style={{ objectFit: clip.fit, visibility: showStill({ paused, stillAt, time }) ? "visible" : "hidden" }}
        onLoadedMetadata={(e) => { if (pausedRef.current && Number.isFinite(target.current.time)) seekStill(e.currentTarget, target.current.time); }}
        onSeeked={(e) => stillSeeked(e.currentTarget)}
      />
    )}
    </>
  );
}
function MotionFrame({ motion, time, clipId }: { motion: Motion; time: number; clipId?:string }) {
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
      data-review-motion={time}
      data-review-parameters={JSON.stringify(motion.parameters)}
      src={`nami-motion://composition/${motion.id}?revision=${motion.revision}&clipId=${encodeURIComponent(clipId || "")}`}
      sandbox="allow-scripts"
      title={motion.name}
      onLoad={() => setReady((v) => !v)}
    />
  );
}
function autoLabel(p: Project, at: number) {
  const s = layoutStateAt(p, at);
  return s ? "Auto · " + kindLabel(s.kind, isPortrait(p.canvas)) : "Default layout";
}
function DefaultLayoutClip({range, zoom, fps, cutMode, disabled, selected, cursor, onSelect, onCut, label = "Default layout", chips = ""}: {
  range: {start: number; duration: number}; zoom: number; fps: number; label?: string; chips?: string;
  cutMode: boolean; disabled: boolean; selected: boolean; cursor: () => number;
  onSelect: (at: number) => void; onCut: (at: number) => unknown;
}) {
  const [hoverCut, setHoverCut] = useState<number | null>(null);
  const atPointer = (e: React.MouseEvent<HTMLButtonElement>) =>
    bladeTime(range.start, range.duration, e.clientX - e.currentTarget.getBoundingClientRect().left, zoom, fps);
  return <button className={`layout-gap ${selected ? "selected" : ""}${chips}`} disabled={disabled}
    style={{left: 144 + seconds(range.start) * zoom, width: Math.max(8, seconds(range.duration) * zoom)}}
    aria-label="Default layout" aria-pressed={selected} data-cuttable="true"
    title={cutMode ? "Cut default layout" : "Default layout · select to edit or split"}
    onMouseMove={e => { if (cutMode) setHoverCut(atPointer(e)); }} onMouseLeave={() => setHoverCut(null)}
    onClick={e => {
      if (cutMode && e.detail !== 0) { const at = atPointer(e); if (at !== null) onCut(at); }
      else { const at = cursor(); onSelect(e.detail !== 0 ? atPointer(e) ?? range.start
        : at >= range.start && at < range.start + range.duration ? at : range.start); }
    }}>
    <span className="clip-text">{label}</span>
    {cutMode && hoverCut !== null && <i className="blade-guide" style={{left: seconds(hoverCut - range.start) * zoom}} />}
  </button>;
}

type TimelineTool = "select" | "blade";
const TOOLS: { id: TimelineTool; label: string; icon: string; keys: string; more: string }[] = [
  { id: "select", label: "Select", icon: "pointer", keys: "Ctrl A", more: "Pick, move and trim clips" },
  { id: "blade", label: "Split", icon: "cut", keys: "Ctrl S", more: "Click a clip to split it there" },
];
/** One pill shows the tool you're on; click it for the list (CapCut style). Ctrl A / Ctrl S switch from anywhere. */
function ToolPill({ tool, onTool }: { tool: TimelineTool; onTool: (t: TimelineTool) => void }) {
  const [open, setOpen] = useState(false);
  // No tooltip over the open menu, and none again until the pointer leaves the pill and comes back.
  const [quiet, setQuiet] = useState(false);
  const wrap = useRef<HTMLDivElement>(null), pill = useRef<HTMLButtonElement>(null);
  const current = TOOLS.find((t) => t.id === tool) ?? TOOLS[0];
  useEffect(() => {
    if (!open) return;
    wrap.current?.querySelector<HTMLButtonElement>('[aria-checked="true"]')?.focus();
    const down = (e: MouseEvent) => { if (!wrap.current?.contains(e.target as Node)) setOpen(false); };
    window.addEventListener("mousedown", down);
    return () => window.removeEventListener("mousedown", down);
  }, [open]);
  const choose = (t: TimelineTool) => { onTool(t); setOpen(false); pill.current?.focus({ preventScroll: true }); };
  return (
    <div className="tool-pill-wrap" ref={wrap}>
      <button ref={pill} className="tool-pill" aria-haspopup="menu" aria-expanded={open} aria-label={`Tool: ${current.label}`}
        {...(open || quiet ? {} : { "data-tip": current.label, "data-keys": current.keys, "data-more": "Click to switch tools" })}
        onClick={() => { setQuiet(true); setOpen(!open); }}
        onMouseLeave={() => { if (!open) setQuiet(false); }}
        onKeyDown={(e) => { if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); setOpen(true); } }}>
        <Icon name={current.icon} size={16} />
        <span className="tool-pill-chev"><Icon name="chevronDown" size={12} /></span>
      </button>
      {open && (
        <div className="tool-menu" role="menu" aria-label="Timeline tool"
          onKeyDown={(e) => {
            const items = [...e.currentTarget.querySelectorAll<HTMLButtonElement>("button")];
            const i = items.indexOf(document.activeElement as HTMLButtonElement);
            if (e.key === "ArrowDown" || e.key === "ArrowUp") {
              e.preventDefault();
              items[(i + (e.key === "ArrowDown" ? 1 : items.length - 1)) % items.length]?.focus();
            } else if ((e.key === "Enter" || e.key === " ") && i >= 0) {
              e.preventDefault(); e.stopPropagation(); choose(TOOLS[i].id);
            } else if (e.key === "Escape" || e.key === "Tab") {
              e.preventDefault(); e.stopPropagation(); setOpen(false); pill.current?.focus({ preventScroll: true });
            }
          }}>
          {TOOLS.map((t) => (
            <button key={t.id} role="menuitemradio" aria-checked={t.id === tool} onClick={() => choose(t.id)} title={t.more}>
              <span className="tool-tick" aria-hidden="true">{t.id === tool && <Icon name="check" size={14} />}</span>
              <Icon name={t.icon} size={16} />
              <span className="tool-name">{t.label}</span>
              <kbd className="keybox">{t.keys}</kbd>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

// Keep event handlers current even when an unchanged timeline tile skips a playback render.
function TimelineClip(props: Parameters<typeof TimelineClipBody>[0]) {
  const latest=useRef(props);latest.current=props;
  const handlers=useMemo(()=>({
    onCut:(t:number)=>latest.current.onCut?.(t),
    onContextMenu:(e:React.MouseEvent)=>latest.current.onContextMenu?.(e),
    onWordsSelect:(words:TimelineWord[],extend:boolean)=>latest.current.onWordsSelect?.(words,extend),
    onSelect:(add?:boolean)=>latest.current.onSelect(add),
    onSeek:(t:number)=>latest.current.onSeek(t),
    onPatch:(v:Partial<Clip>)=>latest.current.onPatch(v),
    onTrimDrag:(mode:string,d:number|null)=>latest.current.onTrimDrag?.(mode,d),
    onTranscribeAsset:(assetId:string)=>latest.current.onTranscribeAsset?.(assetId),
  }),[]);
  return <StableTimelineClip {...props} {...handlers}/>;
}
// Project objects and the indexed word arrays are immutable and memoized above.
// Deep serialization here scales with source waveform/transcript size per tick.
const StableTimelineClip=React.memo(TimelineClipBody);
function TimelineClipBody({
  cutMode = false,
  fps = 30,
  onCut,
  onContextMenu,
  clip,
  sourceDuration = Infinity,
  timelineWords = [], selectedWords = [], onWordsSelect,
  asset, soundAsset, soundClip, displayName,
  zoom,
  scrollLeft,
  viewportWidth,
  transcribeState,
  onTranscribeAsset,
  selected,
  glow = false,
  pinned = false,
  chips = "",
  ripple = false,
  onTrimDrag,
  shift = 0,
  rippleEdit,
  disabled,
  onSelect,
  onSeek,
  onPatch,
}: {
  glow?: boolean;
  /** A graphic/overlay pinned to the footage under its start (it moves with those words). */
  pinned?: boolean;
  /** Layout lane: " chip-start" / " chip-end" when a glide chip sits on that edge. */
  chips?: string;
  /** Main footage (or linked to it): trimming an edge ripples, and the app shows later items sliding while dragging. */
  ripple?: boolean;
  onTrimDrag?: (mode: string, delta: number | null) => void;
  /** Ripple drag in progress elsewhere: this item slides by `shift`, or (dragged group, layouts) takes `rippleEdit`. */
  shift?: number;
  rippleEdit?: Partial<Clip>;
  cutMode?: boolean;
  fps?: number;
  onCut?: (time: number) => unknown;
  clip: Clip;
  sourceDuration?: number;
  timelineWords?: TimelineWord[];
  selectedWords?: string[];
  onWordsSelect?: (words: TimelineWord[], extend: boolean) => void;
  asset?: Project["assets"][number];
  soundAsset?: Project["assets"][number];
  soundClip?: Clip;
  displayName?: string;
  zoom: number;
  scrollLeft?: number;
  viewportWidth?: number;
  transcribeState?: { kind: "missing" } | { kind: "queued" } | { kind: "active"; message: string; percent: number };
  onTranscribeAsset?: (assetId: string) => unknown;
  selected: boolean;
  disabled: boolean;
  onContextMenu?: (e: React.MouseEvent) => void;
  onSelect: (add?: boolean) => void;
  onSeek: (time: number) => void;
  onPatch: (value: Partial<Clip>) => unknown;
}) {
  const wordBlocks = useMemo(() => timelineWordBlocks(timelineWords, zoom), [timelineWords, zoom]);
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
    // A ripple trim's preview (this clip, its linked clips and everything after) is drawn by the app.
    const rippling = ripple && (kind === "left" || kind === "right");
    // Screen and camera clips stay on their own lane (layouts place them by role); overlays move freely.
    const laneUnder = (event: MouseEvent) => document.elementFromPoint(event.clientX, event.clientY)
      ?.closest<HTMLElement>("[data-track-id]")?.dataset.trackId;
    const blocked = (target?: string) => kind === "move" && !!target && target !== clip.trackId && !laneMoveAllowed(clip.trackId, target);
    function move(event: MouseEvent) {
      if (rippling) onTrimDrag?.(kind, ticks((event.clientX - origin) / zoom));
      else setDelta(ticks((event.clientX - origin) / zoom));
      document.documentElement.classList.toggle("lane-blocked", blocked(laneUnder(event)));
    }
    function clear() {
      document.documentElement.classList.remove("lane-blocked");
      window.removeEventListener("mousemove", move, true);
      window.removeEventListener("mouseup", finish, true);
      window.removeEventListener("blur", cancel);
      window.removeEventListener("keydown", escape);
      cleanup.current = null;
    }
    function cancel() {
      clear();
      setDelta(0);
      if (rippling) onTrimDrag?.(kind, null);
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
      ) {
        if (rippling) onTrimDrag?.(kind, null);
        return;
      }
      const target = laneUnder(event);
      if (blocked(target)) return; // dropped on a lane it can't go to: snaps back
      const done = onPatch({
        ...trimGesture(
          clip,
          kind,
          ticks((event.clientX - origin) / zoom),
          sourceDuration,
          rippling,
        ),
        ...(kind === "move" && target ? { trackId: target } : {}),
      });
      // Keep the slid preview until the edit lands (it sets the new project first), so nothing jumps back.
      if (rippling) Promise.resolve(done).finally(() => onTrimDrag?.(kind, null));
    }
    cleanup.current = cancel;
    window.addEventListener("mousemove", move, true);
    window.addEventListener("mouseup", finish, true);
    window.addEventListener("blur", cancel);
    window.addEventListener("keydown", escape);
  }
  const preview = {
    ...clip,
    ...(rippleEdit ?? trimGesture(clip, mode, delta, sourceDuration)),
  };
  const startTime = preview.start + shift,
    len = preview.duration;
  // Words stay on their footage while an edge is trimmed: offset the strip by the source the edge took or gave.
  const wordShift = -(preview.in - clip.in) / (clip.speed ?? 1);
  const clipLeftPx = seconds(startTime) * zoom;
  const clipWidthPx = Math.max(8, seconds(len) * zoom);
  const sound = soundClip && soundAsset;
  const showFilm = asset && asset.kind !== "audio" && !sound && clip.sourceStream !== "audio";
  const name = displayName || clip.name;
  const audioStart = soundClip ? soundClip.in + Math.round((preview.start - soundClip.start) * (soundClip.speed ?? 1)) : 0;
  const waveStart = soundClip?.id === clip.id ? preview.in : audioStart;
  const showWordZone = wordBlocks.length > 0 || !!transcribeState;
  return (
    <div
      className={`timeline-clip ${sound || showFilm ? "source-clip" : ""} ${showWordZone ? "has-word-strip" : ""} ${sound ? "has-namebar" : ""} ${selected ? "selected" : ""} ${glow ? "agent-glow" : ""} ${clip.trackId === "captions" ? "caption-clip" : clip.motionId ? "motion-clip" : (asset?.kind === "audio" || clip.sourceStream === "audio") ? "audio-clip" : clip.trackId === "camera" ? "camera-clip" : ""}${chips}`}
      style={{
        left: 144 + clipLeftPx,
        width: clipWidthPx,
      }}
      data-clip-id={clip.id}
      data-agent-item={soundClip && soundClip.id !== clip.id ? soundClip.id : undefined}
      role="button"
      tabIndex={0}
      aria-label={name}
      title={name}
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
      {sound && soundClip && (
        <Waveform
          assetId={sound.id}
          sourceDuration={sound.duration}
          start={waveStart}
          duration={Math.round(len * (soundClip.speed ?? 1))}
          clipLeft={clipLeftPx}
          clipWidth={clipWidthPx}
          scrollLeft={scrollLeft}
          viewportWidth={viewportWidth}
        />
      )}
      {showFilm && <ClipFilmstrip asset={asset} width={clipWidthPx} offset={(scrollLeft ?? 0) - clipLeftPx} viewport={viewportWidth ?? 1440} start={preview.in} zoom={zoom} rate={clip.speed ?? 1}/>}
      {!!wordBlocks.length && <div className="timeline-word-strip" aria-label="Timed transcript">
        {wordBlocks.map(block => <button key={block.words[0].key}
          className={block.words.some(w => selectedWords.includes(w.key)) ? "chosen" : ""}
          style={{left:seconds(block.start-clip.start+wordShift)*zoom, width:Math.max(1,seconds(block.end-block.start)*zoom)}}
          title={`${block.text} · ${timecode(block.start)}–${timecode(block.end)}${block.words.some(w=>w.timingUncertain) ? " · Uncertain timing" : ""}`}
          aria-label={`${block.text}, ${timecode(block.start)}`} disabled={disabled}
          onMouseDown={e => { if (!cutMode) e.stopPropagation(); }}
          onKeyDown={e => { if (e.key === "Enter" || e.key === " ") e.stopPropagation(); }}
          onClick={e => { e.stopPropagation(); if (!cutMode) onWordsSelect?.(block.words,e.shiftKey); }}>
          {block.text}
        </button>)}
      </div>}
      {!wordBlocks.length && transcribeState && (
        <div
          className={`timeline-word-strip clip-untranscribed-strip ${transcribeState.kind !== "missing" ? "working" : ""}`}
          aria-label={transcribeState.kind === "missing" ? "Untranscribed clip" : "Transcribing clip"}
        >
          {transcribeState.kind === "active" ? (
            <span className="clip-untranscribed-text">
              Transcribing… {transcribeState.percent}%
            </span>
          ) : transcribeState.kind === "queued" ? (
            <span className="clip-untranscribed-text">Queued for transcription…</span>
          ) : (
            <>
              {clipWidthPx >= 150 && <span className="clip-untranscribed-text">No transcript</span>}
              {clipWidthPx >= 72 && sound && onTranscribeAsset && (
                <button
                  className="clip-transcribe-btn"
                  onMouseDown={(e) => e.stopPropagation()}
                  onClick={(e) => {
                    e.stopPropagation();
                    void onTranscribeAsset(sound.id);
                  }}
                >
                  Transcribe
                </button>
              )}
            </>
          )}
        </div>
      )}
      {sound || showFilm ? (
        // The file name sits on its own strip above the waveform, never on it. Full name on hover.
        <div className="clip-namebar" aria-hidden="true">
          {name}
          {(clip.speed ?? 1) !== 1 ? ` · ${clip.speed}×` : ""}
        </div>
      ) : (
        <div className="clip-label">
          {pinned && <span className="clip-pin" title="Pinned to the words under its start"><Icon name="pin" size={12} /></span>}
          <span className="clip-text">
            {clip.name}
            {(clip.speed ?? 1) !== 1 ? ` · ${clip.speed}×` : ""}
          </span>
          {clip.needsSync && seconds(len) * zoom >= SYNC_BADGE_MIN_PX && (
            <span className="clip-sync" role="img" aria-label="Needs sync" data-tip="A cut went through this graphic."
              data-more="Ask your agent to fix tagged graphics, or adjust its timing yourself.">
              <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20 11a8 8 0 0 0-14.3-4.9L4 8" /><path d="M4 3v5h5" /><path d="M4 13a8 8 0 0 0 14.3 4.9L20 16" /><path d="M20 21v-5h-5" /></svg>
            </span>
          )}
        </div>
      )}
      {clip.needsSync?.filter((n) => n.at > 0 && n.at < len).map((n) => (
        <i key={`${n.cutId}-${n.at}`} className="clip-cut-mark" aria-hidden="true" style={{ left: seconds(n.at) * zoom }} />
      ))}
      <span className="trim right" onMouseDown={(e) => start(e, "right")} />
    </div>
  );
}
createRoot(document.getElementById("root")!).render(<App />);
