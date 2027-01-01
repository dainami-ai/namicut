import { shortcuts } from "./shortcuts";
import "./tokens.css";
import { previousHome, rememberHome } from "./home-index";
import type { WallpaperDraft } from "./background-picker";
import { canvasBackground } from "./canvas-background";
import { ClipFilmstrip } from "./clip-filmstrip";
import { forgetFilm, holdFilm } from "./film-tiles";
import { isInstant, PendingEdits } from "./pending-edits";
import { nearestSnap, snapDrag, snapTargets } from "./timeline-snap";
import {motionSourceKey} from "../../../packages/project-core/index";
import { sceneLengthIssue, type SceneLength, type SceneLengthPlan } from "../../../packages/project-core/scene-length";
import { SceneLengthDialog } from "./scene-length-dialog";
import {MotionBindings} from "./motion-bindings";
import { graphicFootage, resolveMotion } from "../../../packages/project-core/motion-bindings";
import { ReviewMarkers } from "./review-list";
import { ReviewWorkspace } from "./review-ui";
import { PlaybackClock, LiveTime, SmoothTime, useClockValue, useClockEffect, usePainter, writeStyle, ClockDigits, cutTimes, cutAhead } from "./playback-clock";
import { viewTime, scrollForTime, timeForScroll, outOfView, followLine, scrollRenderBucket, SCROLL_RENDER_STEP } from "./view-time";
import {
  anchoredZoom,
  PLAYHEAD_CLIP_LEFT,
  isManualScroll,
  ZOOM_SLIDER_STEPS,
  zoomToSlider,
  sliderToZoom,
  fitTimelineZoom,
  visibleRulerTicks,
} from "./timeline-viewport";
import { layoutDisplayEnd, recordingAudio, packTimelineRows, timelineWordIndex, timelineWordBlocks, timelineGroupForClip, extendWordSelection, type TimelineWord } from "./timeline-view";
import { previewClips, motionPreviewTime } from "../../../packages/motion/preview-clips";
import { MotionPlayer } from "./motion-player";
import { experimentalMotionPlayer } from "../../../packages/motion/config";
import { ProjectTitle } from "./project-title";
import { RecordingStudio } from "./recording-studio";
import { clipForWindow, onRecordMaterial, recordOnPage, type RecordMaterialSession } from "./record-material";
import { ExportQueue } from "./export-queue";
import { ExportDialog } from "./export-dialog";
import { TrashDialog } from "./project-menu";
import { Brand, PillIcon, TopbarName, WindowPill } from "./topbar";
import { WorkspaceHome, type ProjectRow } from "./workspace-home";
import { WorkspaceStep } from "./workspace-step";
import "./delivery-home.css";
import { ProjectOverview } from "./project-overview";
import type { DeliveryManifest } from "../../../packages/project-core/delivery";
import {
  evaluateLayout,
  evaluatedClip,
  evaluatedCanvas,
  canvasFade,
} from "../../../packages/project-core/layouts";
import { layoutStateAt, snapBubble, glideStarts, bubbleSpots, kindLabel, isPortrait } from "../../../packages/project-core/layout-kinds";
import { SettingsDialog, UpdateDot, type SettingsTab } from "./settings-ui";
import { LibraryBrowser, type LibraryOpen } from "./library-browser";
import { StyleChip, StyleNext, undoStyle } from "./library-use";
import { Toast, toast } from "./toast";
import { UpdateButton, UpdateCard } from "./update-notice";
import { TimelineMenu } from "./timeline-menu";
import { seamNear, type Seam } from "../../../packages/project-core/seams";
import { footageAt, mainFootageTrack } from "../../../packages/project-core/pinned";
/** How close (px) to where two clips meet a right-click opens the joint menu. */
const SEAM_HIT_PX = 8;
/** The needs-sync badge hides on graphics too narrow to show it beside their name. */
const SYNC_BADGE_MIN_PX = 64;
import { ProjectNavigation } from "./project-navigation";
import { useFolders } from "./use-folders";
import { useHomePlace } from "./home-place";
import { noteOpened } from "./home-memory";
import { PostsPage, usePostsWaiting } from "./posts-page";
import { MediaPanel } from "./media-panel";

import { sceneSpans, showTimelineSceneLabel } from "../../../packages/project-core/scenes";
import { TranscriptSidebar } from "./transcript-sidebar";
import type { TranscriptRange } from "./transcript-panel";
import {
  activeCaption,
  captionSegments,
  captionSVG,
} from "../../../packages/project-core/captions";
import { useTranscriptionState } from "./transcription-ui";
import { CanvasLayer, type LayerFrame } from "./canvas-tools";
import { EngineCanvas } from "./engine/engine-canvas";
import { EnginePlayer, engineUnsupported } from "./engine/engine-player";
import { playbackBands, playbackModel } from "../../../packages/project-core/playback-model";
import { cursorTrack } from "../../../packages/project-core/zooms";
import { previewURL, stillURL, setPreviewOriginals, setPreviewPlaying, setPreviewRows, usePreviewSummary, usePreviewVersion } from "./preview-source";
import { LayoutPanel, CanvasPanel } from "./layout-panel";
import { EffectsLane, MaskFileLabel } from "./effects-lane";
import { CompositePreview } from "./composite-preview";
import { ClipLook, MaskHandles, maskOf } from "./clip-look";
import { CutoutStatus } from "./cutout-status";
import { ZoomPanel, ZoomLaneBlocks, ZoomIcon, CursorOverlay, useCursorTracks, zoomAtPlayhead } from "./zoom-panel";
import { PartsLane, useParts } from "./parts-lane";
import type { Page } from "../../../packages/project-core/page";
import { screenClips, toSource } from "../../../packages/project-core/zooms";
import {
  layoutGaps,
  bladeTime,
  timelineToolShortcut,
} from "../../../packages/project-core/layout-presets";
import React, { useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import "./sound-pane.css";
import { denoisePercent } from "../../../packages/project-core/sound";
import { SoundPane, Speaker, NoiseIcon, useSoundJob } from "./sound-pane";
import { ConnectHost, connectAccounts } from "./connect-accounts";
import { createRoot } from "react-dom/client";
import {
  captionGaps, captionSize,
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
  stackOrder,
  visualOrder,
  lanesFrontToBack,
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
import { trimGesture, rippleSpan, rippleStart, rippleSection, layoutJoint, rippleGroupValue, rippleTails, rippleLead, type RippleSpan } from "../../../packages/project-core/gestures";
import { viewerTime } from "../../../packages/project-core/frames";
import { FrameSteps } from "./frame-steps";
import { visualRunKeys } from "../../../packages/project-core/visual-runs";
import { deleteClipCommand, trackGaps, findTrackGapAt, type TimelineGap } from "../../../packages/project-core/timeline-gaps";
import { replaceTargets } from "../../../packages/project-core/replace-media";
import { ReplaceSourceDialog } from "./replace-source-dialog";
import { Splitter, Waveform, TemplateCard } from "./workspace-ui";
import { COMPACT_TIMELINE, DEFAULT_SIZES, SIDE_MIN, TRANSCRIPT_MIN, dragTimeline, dragWidth, loadLayout, openSide, railClick, resetPanels, saveLayout, toggleBig, type PanelLayout, type Panels } from "./editor-layout";
import { FullscreenControls, fullScreenIcon } from "./fullscreen-view";
import { useViewerZoom } from "./viewer-zoom";
import { fitLaneSize, LANE_SIZES, showWordLine, speedBadge, type LaneKind, type LaneSize } from "./timeline-look";
import "./timeline-look.css";
import { PagePanel } from "./page-blocks";
import { Panel, PanelExpand, PageTabs, FieldRow, Section, NumberRow, ToggleRow, ChoiceRow, TimecodeBox } from "./panel-controls";
import { units, transitionIn, transitionInPatch, timecodeText, parseTimecode, laneMoveAllowed, layerChoices, clipSettings, type InKind, type InDir } from "./panel-values";
import { AgentGroupBar, AgentLightTimeline, agentsOnVideo, edited, hearEdits } from "./agent-light";
import { ProjectSharing, RequestNotice } from "./project-sharing";
import { AgentsPanel, AgentBar, TakeoverNotice, agentOn, isWorking, type AgentRow, type ChangeEntry, type TakeoverNoticeEvent } from "./agents-ui";
import { DEFAULT_PARTS } from "../pointer";
import { onApp } from "./app-events";
declare global {
  interface Window {
    namiPrepareReveal?: () => Promise<boolean | string>;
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
  cutouts?: import("../../../packages/project-core/cutout").CutoutJob[];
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
/** The timeline playhead: moved by `transform` only (no layout or render), on every painted frame, stored-time change
 * and timeline scroll. */
function TimelinePlayhead({ clock, view, scrolled }: { clock: PlaybackClock; view: { current: { zoom: number; scrollLeft: number } }; scrolled: Set<() => void> }) {
  const el = useRef<HTMLDivElement>(null), last = useRef("");
  const write = (t = clock.shown()) => {
    const value = `translateX(${Math.round((144 + seconds(t) * view.current.zoom - view.current.scrollLeft) * 100) / 100}px)`;
    if (el.current && value !== last.current) el.current.style.transform = last.current = value;
  };
  usePainter(clock, write);
  useLayoutEffect(() => clock.subscribe(() => write()), [clock]);
  useLayoutEffect(() => { const fn = () => write(); scrolled.add(fn); return () => { scrolled.delete(fn); }; }, [scrolled]);
  return <div ref={el} className="playhead timeline-playhead"><span /></div>;
}
type TimelineMarks = { snap: (at: number | null) => void; blade: (at: number | null) => void };
const NO_MARKS: TimelineMarks = { snap: () => {}, blade: () => {} };
/** The snap line and the blade's time tag: moved straight in the page, so a drag or a hover draws nothing else. */
function TimelineMarkLayer({ marks, view, fps }: { marks: { current: TimelineMarks }; view: { current: { zoom: number; scrollLeft: number } }; fps: number }) {
  const snap = useRef<HTMLElement>(null), blade = useRef<HTMLSpanElement>(null), text = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    const put = (el: HTMLElement | null, at: number | null, centred = "") => {
      if (!el) return;
      el.hidden = at === null;
      if (at !== null) el.style.transform = `translateX(${144 + seconds(at) * view.current.zoom - view.current.scrollLeft}px)${centred}`;
    };
    marks.current = {
      snap: (at) => put(snap.current, at),
      blade: (at) => { if (at !== null && text.current) text.current.textContent = timecode(at); put(blade.current, at, " translateX(-50%)"); },
    };
    return () => { marks.current = NO_MARKS; };
  }, [marks, view, fps]);
  return <><i ref={snap} className="timeline-snap" hidden /><span ref={blade} className="blade-tag" hidden><Icon name="cut" size={12} /><span ref={text} /></span></>;
}
/** One Back to playhead pill for the timeline and the transcript: shown while following is off. */
function FollowPill({ clock, onBack }: { clock: PlaybackClock; onBack: () => void }) {
  const [on, setOn] = useState(viewTime.following());
  useEffect(() => viewTime.subscribeFollow(setOn), []);
  if (on) return null;
  return <LiveTime clock={clock}>{time => (
    <button className="playhead-pill timeline-pill" onClick={onBack}>
      Back to playhead · {shortTimecode(time)} <kbd className="keybox">F</kbd>
    </button>
  )}</LiveTime>;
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
          <Icon name={icon} size={14}/><span className="group-name">{name}</span>
          <span className="group-chevron"><Icon name="chevron" size={12}/></span>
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
/** Below this a caption's text is unreadable, so only its block shows (the full text is on hover). */
const CAPTION_TEXT_MIN_PX = 36;
/** `lead` moves the whole timeline, so a held left edge stays under the pointer (see rippleLead). */
type RippleDrag = { ids: Set<string>; mode: string; span: RippleSpan; lead: number } | null;
function TrimPreview({ update, onLead, children }: {
  update: React.MutableRefObject<(v: RippleDrag) => void>;
  /** Runs in the same frame as the drawn change. */
  onLead: (lead: number) => void;
  children: (v: RippleDrag) => React.ReactNode;
}) {
  const [drag, setDrag] = useState<RippleDrag>(null);
  React.useLayoutEffect(() => {
    update.current = setDrag;
    return () => { update.current = () => {}; };
  }, [update]);
  React.useLayoutEffect(() => { onLead(drag?.lead ?? 0); }, [drag?.lead ?? 0]);
  return children(drag);
}

function App() {
  const [state, setState] = useState<State>(empty),
    stateRef = useRef(state);
  stateRef.current = state;
  const [settingsTab, setSettingsTab] = useState<SettingsTab | null>(null);
  const openSettings = (tab: SettingsTab = "general") => {
    if (tab !== "agents") setInviteProject(undefined);
    setSettingsTab(tab);
  };
  const [showLibrary, setShowLibrary] = useState<null | (LibraryOpen & { projectId?: string | null })>(null);
  /** The video a style was just put on: it gets the next step until the user closes it. */
  const [styleNext, setStyleNext] = useState("");
  const [replaceFor, setReplaceFor] = useState<string | null>(null);
  const [sceneChoice, setSceneChoice] = useState<{ id: string; name: string; plan: SceneLengthPlan } | null>(null);
  const [sharing,setSharing] = useState<{id:string;name:string}>();
  const [inviteProject,setInviteProject] = useState<string>();
  useEffect(() => {
    const share = (e: Event) => setSharing((e as CustomEvent).detail);
    window.addEventListener("namicut-share",share);
    return () => window.removeEventListener("namicut-share",share);
  }, []);
  // Per project: folded by default when the project has a screen recording (set once the project is known, below).
  const [transcriptCollapsed,setTranscriptCollapsed]=useState(false);
  const [transcriptRange,setTranscriptRange]=useState<TranscriptRange|null>(null);
  const [collapsedGroups, setCollapsedGroups] = useState<Record<string, boolean>>({});
  const [laneSize, setLaneSizeState] = useState<LaneSize>(() => {
    const saved = localStorage.getItem("laneSize");
    return saved === "small" || saved === "large" ? saved : saved === "normal" ? "normal" : localStorage.getItem("compactTimeline") === "true" ? "small" : "normal";
  });
  const setLaneSize = (size: LaneSize) => { localStorage.setItem("laneSize", size); localStorage.removeItem("compactTimeline"); setLaneSizeState(size); };
  const laneMenu = useRef<HTMLDetailsElement>(null);
  /** Fit all lanes: the biggest lane size where every lane shows without scrolling. */
  function fitLanes() {
    const scroll = timelineScroll.current;
    if (!scroll) return;
    const lanes = [...scroll.querySelectorAll<HTMLElement>(".track[data-lane]")].map(t => t.dataset.lane as LaneKind);
    const fixed = [...scroll.querySelectorAll<HTMLElement>(".ruler, .timeline-group-header, .track:not([data-lane])")].reduce((sum, el) => sum + el.offsetHeight, 0);
    setLaneSize(fitLaneSize(lanes, scroll.clientHeight - fixed));
  }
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
  const timelinePress = useRef<EventTarget | null>(null);
  const inspectorRef = useRef<HTMLElement>(null);
  const [timelineTool, setTimelineTool] = useState<"select" | "blade">(
    "select",
  );
  const [layoutCursor, setLayoutCursor] = useState(0);
  const [home, setHome] = useState(true);
  // Home shows the Posts page instead of the projects (sidebar Posts); postShown = a post to open in its review sheet.
  const nav = useHomePlace({
    home,
    show: () => { setHome(true); setPlaying(false); if (tight) setSidebarOverlay(false); },
    // Search was opened from a video's page. An empty draft is gone by now: stay on Home then.
    reopen: async (id) => {
      const v = await window.nami.call("open", { id }).catch(() => null);
      if (v?.project) { accept(v); enterProject(v); }
    },
  });
  const postsPage = nav.view === "posts", libraryPage = nav.view === "library";
  const [postShown, setPostShown] = useState<string | null>(null);
  const postsWaiting = usePostsWaiting();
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
    showTab(tabMemory.current.get(project.id) ?? (project.clips.length ? "edit" : "page"), project.id);
    setHome(false);
  }
  /** Something from the Library is on a video now. */
  function libraryUsed(v: State, kind: string, name: string, before?: Project) {
    setShowLibrary(null);
    if (!v.project) return;
    if (home) enterProject(v);
    if (kind === "style") {
      setStyleNext(v.project.id);
      const old = before?.library?.style, after = v.project;
      if (old && (old.ref.itemId !== after.library?.style?.ref.itemId || old.ref.collectionId !== after.library.style.ref.collectionId)) toast(`${old.name} was taken off`, () => void undoStyle(send, after));
    } else if (kind === "instruction") toast(`${name} is on this video`);
    else {
      const added = v.project.clips.find((c) => !before?.clips.some((o) => o.id === c.id));
      if (added) { showTab("edit", v.project.id); setSelected(added.id); setRight("properties"); }
      toast(`${name} added`);
    }
  }
  function openRecord(target = "") {
    recordMaterialRef.current = null;
    setRecordMaterial(null);
    setRedoTarget(target);
    setReviewTake("");
    setRecord(true);
    setPlaying(false);
  }
  /** Top-bar Record: on the Page it records a Material onto the spot the user was last in; elsewhere the film. */
  function recordHere() {
    if (!home && projectTab === "page" && recordOnPage()) return;
    openRecord();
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
  const [wallpaperDraft, setWallpaperDraft] = useState<WallpaperDraft | null>(null);
  const [showExport, setShowExport] = useState(false);
  const [exportQueueOpen, setExportQueueOpen] = useState(false);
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
  /** The mask whose handles show on the preview (picked in the clip's Masks list). */
  const [maskFocus, setMaskFocus] = useState<string | null>(null);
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
    [saveError, setSaveError] = useState(""),
    [projects, setProjects] = useState<ProjectRow[]>([]),
    [record, setRecord] = useState(false),
    [reviewTake, setReviewTake] = useState(""),
    [captureStatus, setCaptureStatus] = useState(""),
    [countdown, setCountdown] = useState(0),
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
  const [takeoverNotice, setTakeoverNotice] = useState<TakeoverNoticeEvent | null>(null);
  const [reviewNotes, setReviewNotes] = useState<string[]>([]);
  const [windowWidth, setWindowWidth] = useState(window.innerWidth);
  // Narrow windows: side panels open one at a time in their own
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
  const [newMenu, setNewMenu] = useState(false);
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
  const review = right === "review" && (narrow ? drawer : layout.side) && expanded !== "viewer" && expanded !== "transcript" && !home && !overview;
  useEffect(() => {
    const resize = () => {
      // Crossing the drawer breakpoint must not end a live pass.
      if (review && !narrow && window.innerWidth < 1100) setDrawer(true);
      if (review && narrow && window.innerWidth >= 1100) setLayout((l) => openSide(l));
      setWindowWidth(window.innerWidth);
    };
    window.addEventListener("resize", resize);
    return () => window.removeEventListener("resize", resize);
  }, [review, narrow]);
  const [reviewDrafts, setReviewDrafts] = useState<{time:number;text:string}[]>([]);
  const reviewJump = useRef<((id: string) => void) | null>(null);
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
      aria-label={expanded === box ? "Restore size" : box==="transcript"?"Expand transcript":"Fill the editor"}
      title={expanded === box ? "Restore size" : box==="transcript"?"Expand transcript":"Fill the editor"}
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
  const attachedAudio = useMemo(() => p ? recordingAudio(p) : { byPicture: new Map<string,Clip>(), owner: new Map<string,string>(), folded: new Set<string>() }, [p]);
  const takeNames = useMemo(() => new Map(p?.takes.map(t => [t.id,p.scenes?.find(s => s.id === t.sceneId)?.name]) ?? []), [p]);
  const timelineRows = useMemo(() => new Map(p?.tracks.map(t => [t.id, packTimelineRows(p.clips.filter(c => c.trackId === t.id && !attachedAudio.folded.has(c.id)))]) ?? []), [p, attachedAudio]);
  // Ripple trim drag (main footage or its linked audio): later clips, graphics, captions and layouts slide live while the
  // edge moves; the edit itself runs once on release (one undo step).
  const rippleUpdate = useRef<(v: RippleDrag) => void>(() => {});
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
  // Pointer moves can come faster than frames: draw the latest one once per frame.
  const trimFrame = useRef(0), trimNext = useRef<RippleDrag>(null);
  useEffect(() => () => cancelAnimationFrame(trimFrame.current), []);
  const trimLanded = useRef(false);
  function trimDrag(c: Clip, mode: string, delta: number | null, landed = false) {
    const span = delta === null || !p ? null : rippleSpan(c, mode, trimGesture(c, mode, delta, clipSourceDuration(c), true));
    const last = trimNext.current;
    if (span && last && last.mode === mode && last.span.at === span.at && last.span.shift === span.shift) return;
    trimLanded.current = landed;
    // The red line stays on its picture while the left edge moves under it (cut away: it waits at the edge).
    const line = timelineViewport.current?.querySelector(".timeline-playhead"), follows = mode === "left" && now() > c.start;
    line?.classList.toggle("on-footage", !!span && follows);
    if (landed && last && follows) seek(Math.max(c.start, now() + last.span.shift));
    trimNext.current = span && p ? { ids: new Set(linkedClips(p, c).map((v) => v.id)), mode, span, lead: rippleLead(c, mode, span) } : null;
    if (!trimNext.current) { cancelAnimationFrame(trimFrame.current); trimFrame.current = 0; rippleUpdate.current(null); return; }
    if (!trimFrame.current) trimFrame.current = requestAnimationFrame(() => { trimFrame.current = 0; rippleUpdate.current(trimNext.current); });
  }
  const marks = useRef<TimelineMarks>(NO_MARKS);
  const showBlade = (at: number | null) => marks.current.blade(at);
  const snapOff = (e: MouseEvent | React.MouseEvent) => (shortcuts.mac ? e.metaKey : e.ctrlKey);
  /** Starts a drag: gives back what turns the pointer's move into a snapped one (null = the drag is over). */
  function startSnap(c: Clip, kind: string, ripple: boolean) {
    const group = new Set(p ? [c.id, ...linkedClips(p, c).map((v) => v.id)] : [c.id]);
    const zoomNow = timelineView.current.zoom, end = c.start + c.duration;
    // A ripple trim slides everything after the edge: only what stays put (inside the clip) and the red line can be met.
    const targets = !p ? [] : snapTargets(p, group, now()).filter((t) => !ripple || (t > c.start && t < end) || (kind === "right" && t === now()));
    return (delta: number | null, e?: MouseEvent) => {
      if (delta === null) { marks.current.snap(null); return 0; }
      const hit = e && snapOff(e) ? { delta, at: null } : snapDrag(c, kind, delta, targets, zoomNow);
      marks.current.snap(hit.at);
      return hit.delta;
    };
  }
  /** Press and drag in the ruler moves the red line; it snaps to clip edges on the way. */
  function scrubRuler(e: React.MouseEvent<HTMLDivElement>) {
    if (e.button !== 0 || !p || (e.target as HTMLElement).closest("button")) return;
    e.preventDefault();
    const ruler = e.currentTarget, from = e.clientX, targets = snapTargets(p, new Set());
    const at = (x: number) => ticks((x - ruler.getBoundingClientRect().left - 144) / timelineView.current.zoom);
    if (at(e.clientX) < 0) return;
    let dragging = false;
    seek(at(e.clientX), "pointer");
    const move = (event: MouseEvent) => {
      if (!dragging && Math.abs(event.clientX - from) < 3) return;
      dragging = true;
      const raw = Math.max(0, at(event.clientX)), hit = snapOff(event) ? null : nearestSnap(raw, targets, timelineView.current.zoom);
      marks.current.snap(hit);
      seekRef.current(hit ?? raw, "pointer");
    };
    const stop = () => {
      window.removeEventListener("mousemove", move, true); window.removeEventListener("mouseup", stop, true); window.removeEventListener("blur", stop);
      marks.current.snap(null);
      finishScrub("pointer");
    };
    window.addEventListener("mousemove", move, true); window.addEventListener("mouseup", stop, true); window.addEventListener("blur", stop);
  }
  const leadPx = useRef(0), leadBack = useRef<Animation | null>(null);
  /** Move the timeline under a held left edge. On release the scroll takes over, so nothing jumps; what it cannot take
   * (the start of the video is already in view) glides back. */
  function moveTimeline(lead: number) {
    const el = timelineViewport.current;
    if (!el) return;
    leadBack.current?.cancel(); leadBack.current = null;
    const px = seconds(lead) * timelineView.current.zoom;
    el.classList.toggle("trim-lead", !!px);
    el.style.setProperty("--trim-lead", `${px}px`);
    let rest = px ? 0 : leadPx.current;
    leadPx.current = px;
    if (!rest) return;
    if (trimLanded.current) {
      const before = timelineView.current.scrollLeft;
      scrollTimeline(Math.max(0, before - rest));
      rest -= before - timelineView.current.scrollLeft;
    }
    if (Math.abs(rest) < 1) return;
    el.classList.add("trim-lead");
    const back = leadBack.current = el.animate([{ "--trim-lead": `${rest}px` }, { "--trim-lead": "0px" }] as Keyframe[], { duration: 140, easing: "ease-out" });
    back.onfinish = () => { if (leadBack.current === back) { leadBack.current = null; el.classList.remove("trim-lead"); } };
  }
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
  /** Scroll rounded down to SCROLL_RENDER_STEP: the virtualized parts render only when it changes (drawn one step wider). */
  const [timelineScrollLeft, setTimelineScrollLeft] = useState(0);
  const shownScrollBucket = useRef(0);
  const timelineScrolled = useRef(new Set<() => void>()).current;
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
        viewportWidth: timelineViewportWidth + SCROLL_RENDER_STEP,
        timelineWidth,
        fps: p?.canvas.fps || 30,
      }),
    [zoom, timelineScrollLeft, timelineViewportWidth, timelineWidth, p?.canvas.fps],
  );
  const [redoSource,setRedoSource] = useState<string>();
  const transcription = useTranscriptionState(p?.id, send);
  function transcribeSingleAsset(assetId: string) {
    if (!transcription.modelReady) {
      foldTranscript(false);
      openSettings("downloads");
      return;
    }
    if (p?.transcript.some(w=>w.assetId===assetId)) {
      foldTranscript(false);
      setRedoSource(assetId);
      return;
    }
    void transcription.enqueue([assetId], { onlyMissing: false });
  }
  function transcribeLane(assetIds: string[]) {
    if (!transcription.modelReady) {
      foldTranscript(false);
      openSettings("downloads");
      return;
    }
    void transcription.enqueue(assetIds, { onlyMissing: true });
  }
  // Rail: 8 panels, ⌘1–⌘8 in this order. An item that can't act is greyed and still opens to say why.
  const RAIL: [string, string, string, string, string][] = [
    ["canvas", "Canvas", "canvas", shortcuts.label("1"), "Video size, padding and background"],
    ["layout", "Layout", "layout", shortcuts.label("2"), "Where the screen and camera sit"],
    ["zoom", "Zoom", "zoom", shortcuts.label("3"), "Zoom blocks and the cursor"],
    ["properties", "Clip", "media", shortcuts.label("4"), "Timing, speed, audio and transitions"],
    ["motion", "Graphics", "motion", shortcuts.label("5"), "Titles, graphics and My Library"],
    ["media", "Media", "folder", shortcuts.label("6"), "Film and Materials"],
    ["page", "Page", "page", shortcuts.label("7"), "Your script beside the video"],
    ["agent", "Agents", "agent", shortcuts.label("8"), "Let AI agents edit"],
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
    if (id === "layout" && hasVisualClips) openLayout(selectedLayout || activeLayout, now());
    else if (id === "zoom") { setRight("zoom"); if (!selectedZoom) setSelected(""); }
    else setRight(id);
    if (narrow) { setDrawer(true); setNarrowTranscript(false); }
  }
  const selectedLayout = p?.layouts?.find((l) => l.id === selected);
  const layoutLaneEnd = useMemo(() => p ? layoutDisplayEnd(p, total) : 0, [p, total]);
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
  useEffect(() => forgetFilm, [p?.id]);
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
  function openLayout(l?: LayoutSegment, at = now(), jump = true) {
    setRight("layout");
    setSelected(l?.id || "");
    setMulti([]);
    setLayoutCursor(at);
    setPlaying(false);
    if (l && jump && (now() < l.start || now() >= l.start + l.duration)) seek(l.start);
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
    if (c?.freePlacement) return edit({ type: "patch", id, value });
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
    if (wallpaperDraft) {
      if (!window.confirm("Wallpaper is still loading. Cancel that selection and export with the saved background?")) return;
      wallpaperDraft.cancel();
    }
    setPlaying(false);
    void pending.idle().then(() => setShowExport(true));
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
  /** A video or picture clip: its Design page holds Background, Masks, Effects and Look. */
  const clipIsPicture = clipIsVisual && !motion && !!(clip?.assetId || clip?.adjust);
  const sourceClipCount = motion?.package ? p!.clips.filter(c =>
    motionSourceKey(p!.motions.find(m => m.id === c.motionId)?.package) === motionSourceKey(motion.package),
  ).length : 0;
  // Screen/camera are placed by Layout; Clip opens on the first tab that does something for this clip.
  const layoutPlaced = !!clip && !motion && !clip.freePlacement && (clip.trackId === "video" || clip.trackId === "camera");
  const clipLayers = clip && p ? layerChoices(clip, lanesFrontToBack(p), p.assets.find(a => a.id === clip.assetId)?.kind) : null;
  const audioTarget = clip && (attachedAudio.byPicture.get(clip.id) ?? clip);
  const clipHasSound = !!audioTarget && !!p && clipSettings(audioTarget, p.assets, p.motions).sound;
  useEffect(() => { if (clipPane === "sound" && clipHasSound) return; setClipPane(motion || clip?.adjust || clip?.effects?.length || clip?.masks?.length ? "design" : clipIsVisual && !layoutPlaced ? "position" : "timing"); }, [clip?.id, clipHasSound]);
  // Right-click › Speed… / Transition…: Clip opens on Timing, scrolled so the section is fully in view (8 px under the
  // header), with a short soft highlight and the keyboard in the speed box / the In choice.
  const [clipJump, setClipJump] = useState<{ id: string; section: "speed" | "transitions" | "audio"; n: number; ready?: boolean } | null>(null);
  const openClipSection = (id: string, section: "speed" | "transitions" | "audio") => {
    setSelected(id); setRight("properties"); setClipJump({ id, section, n: Date.now() });
  };
  useEffect(() => {
    if (!clipJump || clip?.id !== clipJump.id || right !== "properties") return;
    if (clipJump.section === "audio") {
      openPanel("properties"); setClipPane("sound"); setClipJump(null);
      requestAnimationFrame(() => document.querySelector<HTMLInputElement>('.sd [aria-label="Volume percent"]')?.focus());
      return;
    }
    // First pass: pick Timing after the clip's default tab is chosen (same commit, so this one wins).
    if (!clipJump.ready || clipPane !== "timing") { setClipPane("timing"); setClipJump({ ...clipJump, ready: true }); return; }
    const jump = clipJump; setClipJump(null);
    requestAnimationFrame(() => {
      const body = document.querySelector<HTMLElement>("aside.inspector .pc-body");
      const sec = body?.querySelector<HTMLElement>(`.pc-sec[aria-label="${jump.section === "speed" ? "Speed" : "Transitions"}"]`);
      if (!body || !sec) return;
      body.scrollTop += sec.getBoundingClientRect().top - body.getBoundingClientRect().top - 8;
      sec.classList.remove("pc-flash"); void sec.offsetWidth; sec.classList.add("pc-flash");
      window.setTimeout(() => sec.classList.remove("pc-flash"), 1400);
      const target = jump.section === "speed"
        ? sec.querySelector<HTMLElement>('input.pc-box[aria-label="Speed value"]')
        : sec.querySelector<HTMLElement>('[role="group"][aria-label="In"] button[aria-pressed="true"]');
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
  const listed = useRef(false);
  /** A cut shows at once and is saved behind (pending-edits.ts). */
  type EditView = { selected: string; multi: string[]; time: number };
  const pendingRef = useRef<PendingEdits<EditView> | null>(null);
  const pending = pendingRef.current ??= new PendingEdits<EditView>({
    call: (method, args) => window.nami.call(method, args),
    current: () => stateRef.current,
    show: (next) => { edited(stateRef.current.project, next.project); stateRef.current = next as State; setState(next as State); },
    failed: (reason, view, projectName) => {
      if (view) { setSelected(view.selected); setMulti(view.multi); seekRef.current(view.time); }
      const why = /\bENOSPC\b/.test(reason) ? "The disk is full." : /\b(EACCES|EPERM|EROFS|ENOENT)\b/.test(reason) ? "The project folder can't be written to."
        : reason.replace(/^(Error: )?Error invoking remote method 'nami:call': (Error: )?/, "");
      setSaveError("Couldn't save changes to “" + projectName + "”. " + why + " Check the timeline and retry the edit.");
    },
  });
  /** Shows a state from the main process, keeping edits that are still being saved on screen. */
  function accept(value: State) {
    const next = pending.receive(value);
    edited(stateRef.current.project, next.project);
    stateRef.current = next;
    setState(next);
  }
  const editView = (): EditView => ({ selected, multi, time: now() });
  async function send(method: string, args: any = {}) {
    const listRoot = stateRef.current.workspace;
    const listRequest = method === "projects" ? ++projectListRequest.current : 0;
    try {
      setError("");
      const value = await window.nami.call(method, args);
      if ((method === "history" || method === "edit") && args.projectId && args.projectId !== stateRef.current.project?.id) return null;
      if (value?.state?.project !== undefined) {
        accept(value.state);
      }
      if (value?.project !== undefined) {
        accept(value);
      }
      if (listRequest && listRequest === projectListRequest.current && listRoot === stateRef.current.workspace) {
        listed.current=true;
        setProjects(value || []);
        if (listRoot && value) rememberHome(listRoot, value);
      }
      if (method === "projectAction")
        await send("projects");
      return value;
    } catch (e) {
      if (listRequest) {
        if (listRequest !== projectListRequest.current || listRoot !== stateRef.current.workspace) return null;
        listed.current=true;
        setProjects([]);
        if (listRoot) rememberHome(listRoot, []);
      }
      if (
        /AbortError|operation was aborted|Transcription cancelled/i.test(
          String(e),
        )
      )
        return null;
      if (["agentConnect", "agentInstall", "agentDismiss", "agentDisconnect", "agentCheck", "agentConfig", "mcp"].includes(method)) throw e;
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
  async function edit(command: Command) {
    if (isInstant(command)) {
      try {
        const next = pending.edit(command, editView());
        if (next) { setError(""); return next; }
      } catch (e) {
        setError(String((e as Error)?.message ?? e));
        return null;
      }
    }
    const before = stateRef.current.project;
    if (!before || (pending.waiting && !(await pending.confirmed(before.id, before.revision)))) return null;
    const value = await send("edit", { command, projectId: before.id, revision: before.revision });
    const after = stateRef.current.project;
    if (value && after?.id === before.id && after.revision === before.revision + 1) pending.remember(before, after);
    return value;
  }
  async function undoRedo(direction: "undo" | "redo") {
    if (pending.history(direction, editView())) { setError(""); return; }
    // An older undo can wait behind a cut. Never redirect it to a newly opened project.
    const before = stateRef.current.project;
    if (!before || (pending.waiting && !(await pending.confirmed(before.id, before.revision)))) return;
    await send("history", { direction, projectId: before.id, revision: before.revision });
  }
  const soundJob = useSoundJob(p?.id, send, (id, revision) => pending.confirmed(id, revision));
  const soundOpen = clipPane === "sound" && clipHasSound && right === "properties" &&
    (narrow ? drawer : layout.side) && expanded !== "viewer" && expanded !== "transcript";
  const captionsOn = !!p?.captions?.length && p.captionsEnabled !== false;
  const captionSources = useMemo(() => p?.assets.filter(a => !transcription.excluded.includes(a.id)).map(a => a.id),
    [p, transcription.excluded]);
  const gaps = useMemo(() => captionsOn && p ? captionGaps(p, captionSources, timelineWordsByClip) : [], [p, captionsOn, captionSources, timelineWordsByClip]);
  useEffect(() => {
    if (!captionsOn && selectedCaption) setSelected("");
  }, [captionsOn, selectedCaption]);
  const addCaptions = (range: { start: number; end: number }) => p && edit({
    type: "captions", wordsPerCaption: captionSize(p), mode: "fill", range,
    assetIds: captionSources,
  });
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
    const off = onApp((e: any) => { if (e.type === "page" && e.projectId === id) read(); });
    window.addEventListener("focus", read);
    return () => { off(); window.removeEventListener("focus", read); };
  }, [p?.id]);
  const [loaded, setLoaded] = useState(false);
  const [reveal, setReveal] = useState<{ key: string; tab: ProjectTab | "library"; displayed: string; workspace: string }>();
  function openSampleAgent() {
    const dialogs = document.querySelectorAll('[aria-modal="true"]');
    const dialog = dialogs[0];
    if (dialogs.length !== 1 || !dialog.matches(".nami-settings-dialog") ||
        dialog.querySelector("input, textarea, [contenteditable=true]")) return;
    return dialog.querySelector<HTMLElement>("[data-sample-agent]")?.dataset.sampleAgent;
  }
  useLayoutEffect(() => {
    window.namiPrepareReveal = async () => {
      if (!loaded || busy || record || sharing || showExport || pending.waiting) return false;
      const sample = settingsTab && openSampleAgent();
      if (!sample && (settingsTab || document.querySelector('[aria-modal="true"]:not(.library-browser)'))) return false;
      if (await window.namiFlushDocuments?.() !== true) return false;
      return sample || true;
    };
    return () => { delete window.namiPrepareReveal; };
  });
  useLayoutEffect(() => {
    if (!reveal) return;
    const shown = reveal.workspace === state.workspace && reveal.displayed === (p?.id ?? "") &&
      (reveal.tab === "library" ? showLibrary?.key === reveal.key : !home && !showLibrary && projectTab === reveal.tab);
    void window.nami.call("revealDone", { key: reveal.key, shown });
    setReveal(undefined);
  }, [reveal, state.workspace, p?.id, home, projectTab, showLibrary]);
  useEffect(() => {
    void send("state").then(() => setLoaded(true));
    return onApp((e) => {
      if (e.type === "reveal") {
        const current = stateRef.current;
        if (e.expires <= Date.now() || e.workspace !== current.workspace || e.displayed !== (current.project?.id ?? "") ||
            (e.sampleAgent && openSampleAgent() !== e.sampleAgent)) {
          void window.nami.call("revealDone", { key: e.key, shown: false });
          return;
        }
        if (e.sampleAgent) setSettingsTab(null);
        const tab = e.tab === "post" ? "publish" : e.tab;
        if (tab === "library") {
          setPlaying(false);
          setShowLibrary({ key: e.key, ids: e.ids, side: e.ids.length ? undefined : "mine", projectId: e.projectId });
        } else {
          setShowLibrary(null);
          setHome(false);
          showTab(tab, e.displayed);
        }
        setReveal({ key: e.key, tab, workspace: e.workspace, displayed: e.displayed });
      }
      if (e.type === "projectsChanged") void send("projects");
      if (e.type === "previews") setPreviewRows(e.previews, e.paused);
      if (e.type === "agents") setState((old: any) => { const next = { ...old, agents: e.rows }; stateRef.current = next; return next; });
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
        hearEdits(e.made);
        accept(e.state);
        setPreviewRows(e.state.previews);
      }
      // Stages, posts and waiting sends change Home's cards (stage dots, the Board's Approve).
      // A new picked cover is the project's picture.
      if (e.type === "stage" || e.type === "posts" || e.type === "review" || e.type === "picture") void send("projects");
      // An export was deleted (Post tab).
      if (e.type === "delivery" && e.projectId === stateRef.current.project?.id) void window.nami.call("delivery").then(setDelivery).catch(() => {});
      // The notification's Review (or an Approve that couldn't go): the post opens on the Posts page.
      // An agent asked NamiCut to post with nothing connected: the Connect accounts pop-up, on that video's Post tab
      // when it is the video on screen (another open video is left as it is).
      if (e.type === "connectAccounts") {
        if (e.projectId === stateRef.current.project?.id) { setShowLibrary(null); setSettingsTab(null); setHome(false); showTab("publish", e.projectId); }
        void connectAccounts();
      }
      if (e.type === "showPost") { nav.openView("posts"); setPostShown(e.reviewId); }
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
        if (e.event === "stopped" || e.event === "error") setCountdown(0);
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
  const cuts = useRef<number[]>([]);
  cuts.current = useMemo(() => (p ? cutTimes(p) : []), [p]);
  const previewVersion = usePreviewVersion();
  // The player: one engine for picture and sound. If it can't run, the preview says why instead.
  const { engine, unsupported } = useMemo(() => {
    const why = engineUnsupported();
    if (why) return { engine: null, unsupported: why };
    try { return { engine: new EnginePlayer(), unsupported: "" }; } catch (e) { return { engine: null, unsupported: String((e as Error)?.message || e) }; }
  }, []);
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
  const lastSeekNotice = useRef(-Infinity);
  useClockEffect(clock, (t) => {
    if (!engine || playingRef.current) return;
    engine.seek(t, { scrubbing: clock.scrubbing });
    const stamp = performance.now();
    if (stamp - lastSeekNotice.current > 150) {
      lastSeekNotice.current = stamp;
      void window.nami.call("previewSeeking", { projectId: p?.id, time: t }).catch(() => {});
    }
  });
  // Copies switch in only while paused; copy-making waits while the preview plays.
  const previewRunning = playing && !home && !overview;
  useEffect(() => {
    setPreviewPlaying(previewRunning);
    void window.nami.call("previewPlaying", { playing: previewRunning }).catch(() => {});
  }, [previewRunning]);
  useEffect(() => {
    (window as any).__namiPreviewOriginals = (on: boolean) => { setPreviewOriginals(on); return true; };
    return () => { delete (window as any).__namiPreviewOriginals; };
  }, []);
  useEffect(() => {
    if (!engine || !playing || home || overview || playerError) {
      engine?.pause(); setPlaybackReady(false);
      if (!engine || home || overview || playerError) setPlaying(false);
      return;
    }
    const player = engine;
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
    return () => { cancelAnimationFrame(frame); player.pause(); clock.paint(null); };
  }, [playing, total, previewRate, engine, home, overview, playerError]);
  function scrollTimeline(left: number) {
    const el = horizontalScroll.current;
    const value = Math.max(0, Math.min(left, el ? el.scrollWidth - el.clientWidth : left));
    if (el && el.scrollLeft !== value) el.scrollLeft = value;
    if (timelineScroll.current) timelineScroll.current.scrollLeft = value;
    if (layoutScroll.current) layoutScroll.current.scrollLeft = value;
    if (zoomScroll.current) zoomScroll.current.scrollLeft = value;
    timelineView.current.scrollLeft = value;
    // Same step: skip the call too (React may still run the editor once before it bails out).
    const bucket = scrollRenderBucket(value);
    if (bucket !== shownScrollBucket.current) setTimelineScrollLeft(shownScrollBucket.current = bucket);
    for (const fn of timelineScrolled) fn();
  }
  /** Where the line holds near the right edge while playing (view-time.ts); null: decide again. */
  const lineHold = useRef<number | null>(null);
  /** A person scrolled the timeline: stop following and bring the transcript to the same time. */
  function handScrollTimeline(left: number) {
    lineHold.current = null;
    viewTime.follow(false);
    scrollTimeline(left);
    viewTime.set(timeForScroll(timelineView.current.scrollLeft, timelineView.current.zoom), "timeline");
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
    lineHold.current = null;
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
          event.preventDefault(); manualTimelineUntil.current = performance.now() + 1500;
          handScrollTimeline(timelineView.current.scrollLeft + delta * (event.deltaMode === 1 ? 16 : 1));
          if (!event.shiftKey && timelineScroll.current) timelineScroll.current.scrollTop += event.deltaY;
        } else if (event.deltaX || (event.target as HTMLElement).closest(".timeline-layout-scroll")) {
          event.preventDefault(); if (timelineScroll.current) timelineScroll.current.scrollTop += event.deltaY;
        }
      }
    };
    viewport.addEventListener("wheel", wheel, {passive: false});
    return () => { viewport.removeEventListener("wheel", wheel); cancelAnimationFrame(frame); };
  }, [home, overview]);
  // One view time for the timeline and the transcript (view-time.ts). Playing: the line runs across the timeline and the
  // transcript keeps the word at its anchor, on every painted frame. Paused jumps: each side scrolls only if the time left its view.
  useEffect(() => viewTime.subscribe((t, from) => {
    const el = timelineScroll.current;
    if (from === "timeline" || !el) return;
    const { zoom, scrollLeft } = timelineView.current, x = 144 + seconds(t) * zoom;
    if (from === "play") {
      const next = followLine(x, scrollLeft, el.clientWidth, lineHold.current);
      lineHold.current = next.hold;
      if (next.left !== scrollLeft) scrollTimeline(next.left);
      return;
    }
    if (from === "seek" && !outOfView(x, scrollLeft, el.clientWidth)) return;
    scrollTimeline(scrollForTime(t, zoom));
  }), []);
  const followsNow = () => viewTime.following() && performance.now() >= manualTimelineUntil.current;
  useEffect(() => clock.onPaint(t => { if (playingRef.current && followsNow()) viewTime.set(t, "play"); }), [clock]);
  useClockEffect(clock, t => { if (!playingRef.current && followsNow()) viewTime.set(t, "seek"); });
  useEffect(() => { if (playing) followPlayhead(); }, [playing]);
  /** Play: follow again. The timeline only moves if the line is out of view. */
  function followPlayhead() {
    manualTimelineUntil.current = 0;
    lineHold.current = null;
    viewTime.follow(true);
    viewTime.set(now(), "play");
  }
  /** Pill or F: also bring the playhead (timeline) and current word (transcript) to their anchor. */
  function backToPlayhead() {
    followPlayhead();
    scrollTimeline(scrollForTime(now(), timelineView.current.zoom));
    lineHold.current = null;
  }
  function finishScrub(kind: "pointer" | "keys") {
    if (clock.finishScrub(kind) && !playingRef.current && engine?.state === "paused") engine.seek(now());
  }
  function seek(t: number, kind?: "pointer" | "keys") {
    viewTime.follow(true);
    seekGeneration.current++;
    reviewPlaybackEnd.current=null;
    setPlaying(false);
    const target = Math.max(0, Math.min(total, t));
    frameSteps.reset(target);
    if (clock.seek(target, kind) && !playingRef.current && engine?.state === "paused") engine.seek(target);
  }
  const seekRef = useRef(seek);
  seekRef.current = seek;
  // QA: editor renders so far (a scroll or a trim must not render the editor once per event).
  (window as any).__namiEditorRenders = ((window as any).__namiEditorRenders ?? 0) + 1;
  // QA: move the playhead from DevTools (µs), like a click on the timeline.
  useEffect(() => { (window as any).__namiSeek = (t: number) => { seekRef.current(t); return true; }; return () => { delete (window as any).__namiSeek; }; }, []);
  const frameSteps = useMemo(() => new FrameSteps((flush) => requestAnimationFrame(flush), (t, repeat) => seekRef.current(t, repeat ? "keys" : undefined)), []);
  useClockEffect(clock, t => frameSteps.sync(t));
  useLayoutEffect(() => { frameSteps.reset(now()); }, [frameSteps, playing, p?.id]);
  useEffect(() => {
    const release = (event: KeyboardEvent | FocusEvent) => {
      if ("key" in event && event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
      frameSteps.release();
      finishScrub("keys");
    };
    window.addEventListener("keyup", release);
    window.addEventListener("blur", release);
    return () => {
      window.removeEventListener("keyup", release);
      window.removeEventListener("blur", release);
    };
  }, [frameSteps, engine]);
  useEffect(() => {
    function key(e: KeyboardEvent) {
      if (shortcuts.fullScreen(e) && e.key.toLowerCase() === "f") {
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
          if (e.shiftKey) seek(now() + (e.key === "ArrowLeft" ? -1_000_000 : 1_000_000), e.repeat ? "keys" : undefined);
          else frameSteps.step(p?.canvas.fps || 30, e.key === "ArrowLeft" ? -1 : 1, total, e.repeat);
        } else if (e.metaKey || e.ctrlKey || e.key.length === 1 || e.key === "Backspace" || e.key === "Delete") e.preventDefault();
        return;
      }
      if (
        home ||
        overview ||
        record ||
        sceneChoice ||
        replaceFor ||
        settingsTab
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
      const tool = timelineToolShortcut(e, shortcuts.mac);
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
        seek(now() + (e.key === "ArrowLeft" ? -1_000_000 : 1_000_000), e.repeat ? "keys" : undefined);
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
      if ((e.metaKey || e.ctrlKey) && !e.altKey && e.key.toLowerCase() === "z") {
        e.preventDefault();
        void undoRedo(e.shiftKey ? "redo" : "undo");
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
        frameSteps.step(p?.canvas.fps || 30, e.key === "ArrowLeft" ? -1 : 1, total, e.repeat);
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
    settingsTab,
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
  const [trashing, setTrashing] = useState<{ id: string; name: string; revision?: number; workspace:string } | null>(null);
  async function trashProject(id: string, bin: boolean) {
    await window.namiFlushDocuments?.();
    const shown = stateRef.current.project?.id === id;
    const value = await window.nami.call("projectAction", { type: bin ? "bin" : "trash", id, workspace:trashing?.workspace, revision:trashing?.revision });
    stateRef.current = value;
    setState(value);
    if (shown) { setPlaying(false); setHome(true); }
    await send("projects");
  }
  // Keep Home shortcuts available under the same conditions as the sidebar buttons. Inside a video only the sidebar one.
  useEffect(() => {
    if (!home && tight) return;
    const key = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.isComposing || !shortcuts.primary(e) || document.querySelector(".modal-backdrop")) return;
      const k = e.key.toLowerCase();
      if (k === "\\") { e.preventDefault(); toggleSidebar(); }
      else if (!home) return;
      else if (k === "k" && state.workspace) { e.preventDefault(); nav.search(); }
      else if (k === "n" && state.workspace && !busy) { e.preventDefault(); showSidebar(); setNewMenu(true); }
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
    if (!projectListRequest.current && home) {
      const root=state.workspace;
      const cached=previousHome(root);
      if (cached.length) void window.nami.call("workspaceBin",{}).then((bin:{id:string}[])=>{
        if (stateRef.current.workspace===root && !listed.current)
          setProjects(cached.filter(row=>!bin.some(item=>item.id===row.id)));
      }).catch(()=>{});
    }
    const refresh = () => { void send("projects"); };
    refresh();
    // A user can rename the active folder in Finder while editing.
    window.addEventListener("focus", refresh);
    return () => window.removeEventListener("focus", refresh);
  }, [home, state.workspace, p?.id, p?.name]);
  async function chooseWorkspace() {
    const v = await send("workspace");
    if (v && v.workspace !== state.workspace) setProjects([]);
    return v;
  }
  // Folders: read once for Home and the sidebar. A folder that is gone leaves you on the front page.
  const liveProjects = useMemo(() => projects.filter((row) => row.stage !== "Archived"), [projects]);
  const folders = useFolders(state.workspace, liveProjects, home || overview, send);
  const folderOpen = nav.place.page === "folder" && folders.tree.get(nav.place.id) ? nav.place.id : null;
  const onHomeList = home && nav.view === "projects" && nav.stage !== "Archived";
  function newVideoIn(id: string) {
    nav.go({ page: "folder", id });
    showSidebar();
    setNewMenu(true);
  }
  /** Its projects and folders move up one level; if you were in it, so do you. */
  async function removeFolder(id: string) {
    const parent = folders.tree.get(id)?.parentId;
    if (await folders.remove(id) && folderOpen === id && parent) nav.go({ page: "folder", id: parent });
  }
  useEffect(() => { if (!home && p?.id && state.workspace) noteOpened(state.workspace, p.id); }, [home, p?.id, state.workspace]);
  async function beginNew(kind: string, folderId: string | null = null) {
    if (starting.current) return;
    starting.current = true;
    try {
      if (!state.workspace) return;
      const v = await send("create");
      if (!v?.project) return;
      if (folderId) await folders.file(v.project.id, folderId);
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
      className={"app" + (!home && !overview && !record ? " editor-theme" : "") + (home ? " home-frame" : "") + (home && sidebarOpen && !tight ? " sb-docked" : "") + (narrow ? " narrow" : "") + (tight ? " tight" : "")}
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
          transcription={transcription}
          onTranscribeAsset={transcribeSingleAsset}
          onTranscribeLane={transcribeLane}
          close={() => setContext(null)}
          openClip={openClipSection}
        />
      }</LiveTime>)}
      {trashing && (
        <TrashDialog
          name={trashing.name}
          onCancel={() => setTrashing(null)}
          onConfirm={async bin => {
            await trashProject(trashing.id,bin);
            setTrashing(null);
          }}
        />
      )}
      {takeoverNotice && <TakeoverNotice notice={takeoverNotice} send={send} onClose={() => setTakeoverNotice(null)} />}
      {showLibrary && <LiveTime clock={clock}>{time => <LibraryBrowser projects={projects} workspace={state.workspace} key={showLibrary.key || state.workspace} start={showLibrary}
        connectAgent={!state.mcpEnabled ? ()=>{setShowLibrary(null);openSettings("agents");} : undefined}
        project={home || (showLibrary.key && showLibrary.projectId !== state.project?.id) ? null : state.project} time={time} trackId={overlayTrack}
        onUsed={libraryUsed} onClose={()=>setShowLibrary(null)} onState={accept} />}</LiveTime>}
      {!home && p && styleNext === p.id && !showLibrary && !settingsTab && !record && !state.capturing &&
        <StyleNext key={"next-" + p.id} project={p} agentOn={state.mcpEnabled} busy={busy} send={send} onRecord={() => openRecord()} onConnect={() => openSettings("agents")} done={() => setStyleNext("")} />}
      <Toast />
      <ConnectHost />
      {loaded && !state.workspace && <WorkspaceStep send={send} />}
      {settingsTab && (
        <SettingsDialog
          initialTab={settingsTab}
          workspace={state.workspace}
          busy={busy}
          transcription={transcription}
          agents={state.agents || []}
          mcpEnabled={state.mcpEnabled}
          initialProject={inviteProject ?? (!home ? p?.id : undefined)}
          send={send}
          onClose={() => setSettingsTab(null)}
          onWorkspace={chooseWorkspace}
        />
      )}
      {!sharing && !settingsTab && <div className="corner-notices">
        {state.mcpEnabled && <RequestNotice workspace={state.workspace} open={setSharing}/>}
        {loaded && home && state.workspace && !state.capturing && <UpdateCard />}
      </div>}
      {sharing && <ProjectSharing key={state.workspace+sharing.id} workspace={state.workspace} project={sharing} enabled={state.mcpEnabled}
        close={()=>setSharing(undefined)} connect={()=>{setInviteProject(sharing.id);setSharing(undefined);setSettingsTab("agents")}}/>}
      <header className={`topbar ${home ? "is-home" : "is-project"}`}>
        <div className="tb-left">
          {(!home || !sidebarOpen || tight) && (
            <WindowPill fullScreen={!!state.fullScreen}>
              {home ? (
                <button className="pill-button" aria-label={sidebarOpen ? "Hide sidebar" : "Show sidebar"}
                  data-tip={sidebarOpen ? "Hide sidebar" : "Show sidebar"} data-keys={shortcuts.label("\\")} onClick={toggleSidebar}>
                  <PillIcon name="sidebar" />
                </button>
              ) : (
                <>
                  {/* Inside a video the sidebar hides and shows the same way (a tight window has no sidebar there). */}
                  {!tight && (
                    <button className="pill-button" aria-label={sidebarOpen ? "Hide sidebar" : "Show sidebar"}
                      data-tip={sidebarOpen ? "Hide sidebar" : "Show sidebar"} data-keys={shortcuts.label("\\")} onClick={toggleSidebar}>
                      <PillIcon name="sidebar" />
                    </button>
                  )}
                  <button className="pill-button" aria-label="Home" data-tip="Home" disabled={busy}
                    onClick={() => { setHome(true); setPlaying(false); }}>
                    <PillIcon name="back" />
                  </button>
                </>
              )}
            </WindowPill>
          )}
          {!home && p && (
            <TopbarName key={p.id} busy={busy} send={send}
              project={{ id: p.id, name: p.name, stage: projects.find((row) => row.id === p.id)?.stage, blocked: projects.find((row) => row.id === p.id)?.blocked }}
              onRename={(name) => void send("projectAction", { type: "rename", id: p.id, name })}
              onTrash={() => setTrashing({ id: p.id, name: p.name, revision: p.revision, workspace: state.workspace })} />
          )}
          {!home && p?.library?.style && projectTab !== "publish" && (
            <StyleChip key={"style-" + p.id} project={p} busy={busy} send={send}
              onOpen={(id) => { setPlaying(false); setShowLibrary(id ? { ids: [id] } : { pinned: true }); }}
              onChange={() => { setPlaying(false); setShowLibrary({ side: "community" }); }} />
          )}
        </div>
        <div className="tb-center">
          {home ? <Brand /> : p && (
            <div className="project-view-tabs">
              {(["page", "edit", "publish"] as const).map(t => <button key={t} className={projectTab === t ? "active" : ""} aria-pressed={projectTab === t} onClick={() => showTab(t)}>
                {t === "page" ? "Page" : t === "edit" ? "Edit" : "Post"}
              </button>)}
            </div>
          )}
        </div>
        <div className="tb-right">
          {state.busy && (
            <span className="saved" role="status">{state.busy}</span>
          )}
          {!state.capturing && <UpdateButton />}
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
                    {row("transcript", "panelTranscript", "Transcript", shortcuts.label("T"))}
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
              <button className="tb-icon" onClick={() => undoRedo("undo")}
                disabled={!state.canUndo || busy} aria-label="Undo"
                data-tip={state.canUndo && state.undoStep ? `Undo ${state.undoStep.label}` : state.canUndo ? "Undo" : "Nothing to undo"}
                data-keys={shortcuts.label("Z")} data-more={state.canUndo && state.undoStep?.agent ? `by ${state.undoStep.agent}` : undefined}>
                <Icon name="undo" />
              </button>
              <button className="tb-icon" onClick={() => undoRedo("redo")}
                disabled={!state.canRedo || busy} aria-label="Redo"
                data-tip={state.canRedo && state.redoStep ? `Redo ${state.redoStep.label}` : state.canRedo ? "Redo" : "Nothing to redo"}
                data-keys={shortcuts.label("Z", true)} data-more={state.canRedo && state.redoStep?.agent ? `by ${state.redoStep.agent}` : undefined}>
                <span className="flip"><Icon name="undo" /></span>
              </button>
              <button className="topbar-record" disabled={busy} aria-label="Record" data-tip={tight ? "Record" : undefined}
                title={tight ? undefined : "Record screen, camera, or both"} onClick={recordHere}>
                <i aria-hidden="true" /><span className="tb-label">Record</span>
              </button>
            </>
          )}
          {home && (
            <button className="home-button connect-agent" aria-haspopup="dialog"
              onClick={() => { setInviteProject(undefined); openSettings("agents"); }}>
              <Icon name="agent" size={16} />
              Connect agent
            </button>
          )}
          <ExportQueue jobs={state.exportJobs||[]} open={exportQueueOpen} setOpen={setExportQueueOpen} canExport={!home && !!p?.clips.length && !busy} onNewExport={exportVideo}/>
        </div>
      </header>
      <div className="workspace-shell">
        {(home || overview) && (
          <ProjectNavigation
            workspace={state.workspace}
            projects={liveProjects}
            folders={folders}
            agents={state.agents || []}
            current={home ? undefined : p?.id}
            busy={busy}
            send={send}
            onOpen={async (id) => {
              setPlaying(false);
              enterProject(await send("open", { id }));
            }}
            onNew={(kind, folderId) => beginNew(kind, folderId || null)}
            onSettings={() => openSettings("general")}
            open={sidebarOpen && (home || !tight)}
            overlay={tight}
            onToggle={toggleSidebar}
            withPill={home}
            fullScreen={!!state.fullScreen}
            folderId={folderOpen}
            onFolder={(id) => nav.go({ page: "folder", id })}
            onNewVideoIn={newVideoIn}
            onNewFolderIn={nav.nameFolderIn}
            onRemoveFolder={(id) => void removeFolder(id)}
            libraryOn={home && libraryPage}
            onLibrary={() => nav.openView("library")}
            homeOn={onHomeList && !folderOpen && nav.place.page !== "search"}
            onHome={() => nav.go({ page: "home" })}
            postsOn={home && postsPage}
            postsWaiting={postsWaiting}
            onPosts={() => nav.openView("posts")}
            archivedCount={projects.filter((row) => row.stage === "Archived").length}
            archived={home && nav.view === "projects" && nav.stage === "Archived"}
            onArchived={() => home && nav.view === "projects" && nav.stage === "Archived" ? nav.go({ page: "home" }) : nav.go({ page: "all" }, "Archived")}
            onTrash={(row) => setTrashing({ id: row.id, name: row.name, revision:row.revision, workspace:state.workspace })}
            newMenu={newMenu}
            setNewMenu={setNewMenu}
            searching={onHomeList && nav.place.page === "search"}
            onSearch={() => nav.search(home ? undefined : p?.id)}
          />
        )}
        <div className={"document-area" + (layout.timeline ? "" : " timeline-hidden")}>
          {saveError && (
            <div className="error" role="alert">
              <span>{saveError}</span>
              <button aria-label="Dismiss save error" onClick={() => setSaveError("")}>
                <Icon name="close" />
              </button>
            </div>
          )}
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
          {home && postsPage && (
            <PostsPage key={state.workspace} busy={busy} shown={postShown} setShown={setPostShown}
              edit={async (id) => { const v = await send("open", { id }); if (v?.project) { enterProject(v); showTab("publish", v.project.id); } }} />
          )}
          {home && libraryPage && <LibraryBrowser embedded projects={projects} suspended={!!showLibrary} connectAgent={!state.mcpEnabled ? ()=>openSettings("agents") : undefined} key={state.workspace} project={null} time={0} trackId={overlayTrack}
            workspace={state.workspace} onClose={()=>nav.go({page:"home"})} onUsed={libraryUsed} onState={accept} />}
          {home && !postsPage && !libraryPage && (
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
              create={beginNew}
              open={async (id) => {
                enterProject(await send("open", { id }));
              }}
              rename={(id, name) => send("projectAction", { type: "rename", id, name })}
              send={send}
              onTrash={(row) => setTrashing({ id: row.id, name: row.name, revision:row.revision, workspace:state.workspace })}
              folders={folders}
              nav={nav}
              newVideoIn={newVideoIn}
              removeFolder={(id) => void removeFolder(id)}
              listed={listed.current}
            />
          )}
          {!home && overview && p && (
            <ProjectOverview
              project={p}
              stage={projects.find((row) => row.id === p.id)?.stage}
              tab={projectTab === "publish" ? "publish" : "page"}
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
                      aria-keyshortcuts={`${shortcuts.ariaModifier}+${index + 1}`}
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
                onClick={() => openSettings("general")}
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
            <TranscriptSidebar key={p?.id} project={p} openSettings={()=>openSettings(transcription.modelReady ? "general" : "downloads")}
              redoSource={redoSource} clearRedo={()=>setRedoSource(undefined)} clock={clock} selected={words} onSelect={ids=>{setWords(ids);if(ids.length){setSelected("");setMulti([]);}}}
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
                  onReview={() => { setPlaying(false); openPanel("review"); }}
                  onStop={() => send("agentStop", { id: onScreenAgent.id })}
                />
              )}
              <div className="viewer-toolbar">
                <div>
                  {p && <button className="share-video" title="Share this project" aria-label="Share this project" onClick={()=>setSharing({id:p.id,name:p.name})}>
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"><circle cx="9" cy="8" r="3.5"/><path d="M2 20v-1q0-5 7-5t7 5v1M19 7v6M16 10h6"/></svg>
                  </button>}
                  <button
                    className={review ? "selected-tool" : ""}
                    onClick={() => {
                      setPlaying(false);
                      if (review) { setRight("media"); closePanels(); } else openPanel("review");
                    }}
                    disabled={!p}
                  >
                    <Icon name="comment" /><span className="review-word"> Review</span>
                  </button>
                  {p && (
                    <button className="size-label" title={`Video size · change it in Canvas (${shortcuts.label("1")})`} aria-label={`Video size ${p.canvas.width} × ${p.canvas.height}. Change it in Canvas`}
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
                      background: `${canvasBackground(evaluatedCanvas(p, time), wallpaperDraft?.url, wallpaperDraft ? evaluateLayout(p, time) : undefined)} center / cover no-repeat`,
                    }}
                  >
                    <BackgroundFade project={p} clock={clock} draft={wallpaperDraft?.url} />
                    {engine && <EngineCanvas engine={engine} canvas={p.canvas} />}
                    {engine && <MaskFileLabel engine={engine} />}
                    <Preview
                      engine={engine}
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
                    {!playing && !review && (() => {
                      const owner = p.clips.find((c) => c.id === selected), m = maskOf(owner, maskFocus);
                      if (!owner || m?.source.kind !== "shape" || time < owner.start || time >= owner.start + owner.duration) return null;
                      const box = evaluatedClip(p, owner, time).rect;
                      return <MaskHandles key={m.id} box={box} mask={m} onCommit={(b, path) => void edit({ type: "maskUpdate", id: m.id, value: { source: { ...(m.source as any), box: b, ...(path ? { path } : {}) } } })} />;
                    })()}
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
                      onClick={() => setHome(true)}
                    >
                      <Icon name="folder" />
                      Create or open a project
                    </button>
                    <small>Your files stay in a folder you choose.</small>
                  </div>
                )}
                {viewerZoom.pill}
                {p && p.clips.length > 0 && playerError && <div className="player-error" role="alert">{playerError}</div>}
                {fullScreen && p && (
                  <FullscreenControls host={well.current} clock={clock} total={total} playing={playing} rate={previewRate} timecode={timecode}
                    onPlay={() => { if (now() >= total) setTime(0); setPlaying((v) => !v); }}
                    onStart={() => seek(0)} onSeek={seek} onRelease={() => finishScrub("pointer")} onRate={setPreviewRate} onExit={toggleFullScreen} />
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
                    data-tip="Play / pause" data-keys="Space" data-more={shortcuts.mac ? "← → one frame · ⇧← ⇧→ one second" : "← → one frame · Shift ← → one second"}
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
                <button className="fs-open" aria-label="Full screen" data-tip="Full screen" data-keys={shortcuts.fullScreenLabel}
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
                            <Icon name="copy"/> Duplicate <kbd>{shortcuts.label("D")}</kbd>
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
                      ["design", <Icon name="motion" size={16}/>, "Design", motion || clipIsPicture ? undefined : "Only for graphics"],
                      ["position", <Icon name="position" size={16}/>, "Position", !clipIsVisual ? "Audio has no picture" : layoutPlaced ? `Set in Layout (${shortcuts.label("2")})` : undefined],
                      ["timing", <Icon name="clock" size={16}/>, "Timing"],
                      ...(clipHasSound ? [["sound", <Speaker off={false}/>, "Sound"] as [string, React.ReactNode, string]] : []),
                    ]} />
                    {!motion && !clipIsPicture && clipPane === "design" && <div className="pc-empty">Design is only for graphics. This clip has no design settings.</div>}
                    {clipIsPicture && p && (
                      <section className="clip-property-page" hidden={clipPane!=="design"} aria-label="Design controls">
                        <ClipLook key={clip.id} project={p} clip={clip} edit={edit} focus={maskFocus} setFocus={setMaskFocus} />
                      </section>
                    )}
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
                      <div className="pc-btns one"><button onClick={() => openLayout(activeLayout, now())}>Open Layout <kbd>{shortcuts.label("2")}</kbd></button></div>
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
                    <section className="clip-property-page" hidden={clipPane!=="timing"} aria-label="Timing">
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
                    </section>
                    {clipHasSound && audioTarget && p && clipPane === "sound" && <section className="clip-property-page" aria-label="Sound">
                      <SoundPane key={audioTarget.id} project={p} clip={audioTarget} picked={multi.map(id => attachedAudio.byPicture.get(id)?.id ?? id)}
                        edit={edit} job={soundJob} onGo={(c) => {
                          setMulti([]); setSelected(attachedAudio.folded.has(c.id) ? attachedAudio.owner.get(c.id) ?? c.id : c.id); seek(c.start);
                        }} />
                    </section>}
                  </div>
                  </Panel>
                ) : (
                  <Panel title="Clip">
                    <div className="pc-empty">Click a clip on the timeline to change it.</div>
                  </Panel>
                ))}
              {right === "canvas" && p && (
                <LiveTime clock={clock}>{time => <CanvasPanel
                  onWallpaperDraft={setWallpaperDraft}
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
                  onSelectClip={setSelected} />
              )}
              {right === "motion" && (
                <Panel title="Graphics" className="graphics-panel">
                  <div className="library-connect graphics-library-row">
                    <button className="graphics-library-button" disabled={!state.workspace || busy} onClick={()=>{setPlaying(false);setShowLibrary({});}}><Icon name="folder" size={16}/>Library</button>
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
                  projectId={p!.id}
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
                  onUndo={() => undoRedo("undo")}
                  onManage={() => openSettings("agents")}
                  onJump={(f) => {
                    if (!p) return;
                    if (f.clipIds[0]) { setSelected(f.clipIds[0]); setMulti([]); setWords([]); }
                    if (f.start >= 0) seek(f.start);
                  }}
                />
                </div></Panel>
              )}
              </PanelExpand.Provider>
              {p && <ReviewWorkspace key={p.id} showViewer={() => setExpanded("")} onSelectNotes={setReviewNotes} agents={state.agents || []} project={p} clock={clock} playing={playing} enabled={review} onPassNotes={setReviewDrafts} jump={reviewJump} seek={seek} agentEnabled={state.mcpEnabled} playRange={(start,end)=>{reviewPlaybackEnd.current=Math.min(total,end);setTime(Math.min(total,start));setPlaying(true);}}/>}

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
            className={`timeline tool-${timelineTool} lanes-${laneSize}${layout.compact ? " tl-compact" : ""}`}
            ref={timelineRef}
            tabIndex={0}
            onMouseDownCapture={(e) => {
              timelinePress.current = e.target;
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
                    aria-label="Delete" data-tip="Delete" data-keys={shortcuts.mac ? "⌫" : "Del"} data-more="Clip, words, range or gap · the gap closes"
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
                  <details className="lane-size" ref={laneMenu}>
                    <summary className="tb-btn" aria-label="Lane height">Lanes</summary>
                    <div className="lane-size-menu" role="menu">
                      {LANE_SIZES.map(size => (
                        <button key={size} role="menuitemradio" aria-checked={laneSize === size}
                          onClick={() => { setLaneSize(size); laneMenu.current?.removeAttribute("open"); }}>
                          {size[0].toUpperCase() + size.slice(1)}
                        </button>
                      ))}
                      <i aria-hidden="true" />
                      <button role="menuitem" onClick={() => { fitLanes(); laneMenu.current?.removeAttribute("open"); }}>Fit all lanes</button>
                    </div>
                  </details>
                </div>
              </div>
            </div>
            <TrimPreview update={rippleUpdate} onLead={moveTimeline}>{rippleDrag => {
              // Draw what the moved timeline brings into view on either side.
              const lead = seconds(rippleDrag?.lead ?? 0) * zoom;
              const drawnFrom = Math.max(0, timelineScrollLeft - Math.max(0, lead));
              const drawnWidth = timelineViewportWidth + SCROLL_RENDER_STEP + Math.abs(lead);
              const ticksShown = lead && p
                ? visibleRulerTicks({ zoom, scrollLeft: drawnFrom, viewportWidth: drawnWidth, timelineWidth, fps: p.canvas.fps || 30 }) : rulerTicks;
              const rippleTailCuts = rippleDrag && p ? rippleTails(p.clips, rippleDrag.span) : null;
              const rippleShift = (c: { id: string; start: number }) =>
                rippleDrag && !rippleDrag.ids.has(c.id) ? rippleStart(rippleDrag.span, c.start) - c.start : 0;
              const joint = rippleDrag ? layoutJoint(p?.layouts, rippleDrag.span.at, p?.canvas.fps) : 0;
              const rippleRange = <T extends { start: number; duration: number }>(r: T): T => rippleDrag ? rippleSection(rippleDrag.span, rippleDrag.mode, joint, r) : r;
              // Only blocks near the view are drawn. The selected and dragged ones stay (a drag must not lose its clip).
              const drawn = (c: { id: string; start: number; duration: number; motionId?: string }) => {
                if (c.id === selected || rippleDrag?.ids.has(c.id)) return true;
                const x = seconds(c.start + rippleShift(c)) * zoom;
                return x < drawnFrom + drawnWidth + SCROLL_RENDER_STEP && x + Math.max(8, seconds(c.duration) * zoom) > drawnFrom - SCROLL_RENDER_STEP;
              };
              return <div className="timeline-viewport" ref={timelineViewport}>
            <div
              className="timeline-scroll"
              ref={timelineScroll}
              onScroll={(e) => {
                if (isManualScroll(e.currentTarget.scrollLeft, timelineView.current.scrollLeft)) handScrollTimeline(e.currentTarget.scrollLeft);
              }}
            >
              <div
                className="timeline-content"
                style={{ width: timelineWidth }}
              >
                <div
                  className="ruler" data-review={review || undefined}
                  onMouseDown={scrubRuler}
                >
                  <span className="track-label">TRACKS</span>
                  {ticksShown.frames.map((t) => (
                    <i className="tick-frame" key={t.key} style={{ left: t.left }} aria-hidden="true" />
                  ))}
                  {ticksShown.minor.map((t) => (
                    <i className="tick-minor" key={t.key} style={{ left: t.left }} aria-hidden="true" />
                  ))}
                  {ticksShown.major.map((t) => (
                    <span className="tick" key={t.key} style={{ left: t.left }}>
                      {t.label}
                    </span>
                  ))}
                  {markRange && <i className="ruler-range" aria-hidden="true" style={{left:144+seconds(markRange.start)*zoom,width:seconds(markRange.end-markRange.start)*zoom}}/>}
                  {review && p && <ReviewMarkers drafts={reviewDrafts} notes={p.reviews ?? []} zoom={zoom} onJump={reviewJump} />}
                </div>
                {captionsOn && p?.captions && (
                  <div className={"track track-captions" + (litTracks.has("captions") ? " lane-lit" : "")} data-lane="caption">
                    <div className="track-label"><Icon name="text" size={14} /><span>Captions</span>
                      <button aria-label="Turn captions off" data-tip="Turn captions off" onClick={(e) => { e.stopPropagation(); void edit({ type: "captionsEnabled", enabled: false }); }}>◉</button></div>
                    {gaps.map((g) => <button key={g.start} type="button" disabled={busy} className="cap-gap" aria-label="Add captions here" data-tip="Add captions here"
                      style={{ left: 144 + seconds(g.start) * zoom, width: seconds(g.end - g.start) * zoom }} onMouseDown={(e) => e.stopPropagation()} onClick={(e) => { e.stopPropagation(); void addCaptions(g); }}><Icon name="plus" size={14} /></button>)}
                    {p.captions.filter(drawn).map((c) => (
                      <TimelineClip
                        projectId={p!.id}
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
                        onSeek={seek} onSnap={startSnap} onBlade={showBlade}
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
                {(["visual", "audio"] as const).map(group => {
                  // Picture lanes front first (the top lane is the front layer); sound lanes in stored order.
                  const tracks = (p ? (group === "visual" ? lanesFrontToBack(p) : p.tracks) : []).filter(track => (track.kind === "audio") === (group === "audio")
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
                  .flatMap((track) => (timelineRows.get(track.id) ?? [[]]).map((row, rowIndex) => (<React.Fragment key={`${track.id}-${rowIndex}`}>
                    <div
                      className={`track track-${track.kind}${track.id === mainLane && rowIndex === 0 ? " compact-main" : ""} ${rowIndex > 0 ? "track-overlap" : ""} ${row.some(c => attachedAudio.byPicture.has(c.id) || (c.sourceStream !== "picture" && p?.assets.some(a => a.id === c.assetId && a.hasAudio))) ? "track-with-words" : ""} ${litTracks.has(track.id) && (right !== "properties" || row.some(c => c.id === clip?.id)) ? "lane-lit" : ""}`}
                      key={`${track.id}-${rowIndex}`}
                      data-track-id={track.id}
                      data-lane={track.kind === "motion" ? "graphic" : track.kind === "audio" ? "sound" : row.some(c => attachedAudio.byPicture.has(c.id) || (c.sourceStream !== "picture" && p?.assets.some(a => a.id === c.assetId && a.hasAudio))) ? "speech" : "picture"}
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
                        // A cut or a drag that began on a clip can end over the bare lane: that is not a click on it.
                        if (e.target === e.currentTarget && timelinePress.current === e.currentTarget) {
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
                      <div className="track-label"
                        onPointerDown={(e) => {
                          // Drag a lane name onto another lane of its kind to move it there (one moveTrack).
                          if (e.button || busy || (e.target as HTMLElement).closest("button")) return;
                          // Only this pointer's release counts; a cancelled drag (or another pointer) moves nothing.
                          const pointer = e.pointerId;
                          const end = (up: PointerEvent) => {
                            if (up.pointerId !== pointer) return;
                            window.removeEventListener("pointerup", end);
                            window.removeEventListener("pointercancel", end);
                            if (up.type !== "pointerup") return;
                            const onto = document.elementFromPoint(up.clientX, up.clientY)?.closest<HTMLElement>(".track[data-track-id]")?.dataset.trackId;
                            const kin = (p?.tracks ?? []).filter(t => (t.kind === "audio") === (track.kind === "audio"));
                            const from = kin.findIndex(t => t.id === track.id), to = kin.findIndex(t => t.id === onto);
                            if (to >= 0 && to !== from) void edit({ type: "moveTrack", id: track.id, by: to - from }).catch((err) => setError(String(err)));
                          };
                          window.addEventListener("pointerup", end);
                          window.addEventListener("pointercancel", end);
                        }}>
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
                      {row.filter(drawn).map((c) => {
                        const asset = p?.assets.find(a => a.id === c.assetId);
                        const soundClip = attachedAudio.byPicture.get(c.id) ?? (asset?.hasAudio && c.sourceStream !== "picture" ? c : undefined);
                        const soundAsset = soundClip === c ? asset : p?.assets.find(a => a.id === soundClip?.assetId);
                        return (
                          <TimelineClip
                            projectId={p!.id}
                            key={c.id}
                            clip={c}
                            timelineWords={soundClip && showWordLine(laneSize, zoom) ? timelineWordsByClip.get(soundClip.id) : undefined}
                            soundClip={soundClip}
                            soundAsset={soundAsset}
                            noise={soundOpen && soundClip ? denoisePercent(soundClip) : undefined}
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
                            onTrimDrag={(mode, d, landed) => trimDrag(c, mode, d, landed)}
                            shift={rippleShift(c)}
                            rippleEdit={rippleDrag?.ids.has(c.id) ? rippleGroupValue(c, rippleDrag.mode, rippleDrag.span)
                              : rippleTailCuts?.has(c.id) ? { duration: rippleTailCuts.get(c.id) } : undefined}
                            zoom={zoom}
                            scrollLeft={drawnFrom}
                            viewportWidth={drawnWidth}
                            soundMuted={p?.tracks.find(t => t.id === soundClip?.trackId)?.muted}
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
                            onSeek={seek} onSnap={startSnap} onBlade={showBlade}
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
                    {track.kind !== "audio" && <EffectsLane clips={row} zoom={zoom} selected={selected}
                      onSelect={(c, _e, at) => { setClipPane("design"); setSelectedGap(null); setMulti([]); setSelected(c.id); setRight("properties"); seek(at); }} />}
                  </React.Fragment>)))}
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
                  layoutGaps(p, layoutLaneEnd).map((g) => (
                    <DefaultLayoutClip key={g.start} range={rippleRange(g)} zoom={zoom} fps={p.canvas.fps} chips={chipSides(g.start, g.start + g.duration)}
                      label={p.layoutStyle?.auto ? autoLabel(p, g.start) : "Default layout"}
                      cutMode={timelineTool === "blade"} disabled={busy}
                      selected={defaultLayoutSelected && layoutCursor >= g.start && layoutCursor < g.start + g.duration}
                      cursor={now} onBlade={showBlade} onSelect={at => openLayout(undefined, at)}
                      onCut={at => splitLayout(undefined, at)} />
                  ))}
                {(p?.layouts || []).map((l) => (
                  <TimelineClip
                    projectId={p!.id}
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
                    onSelect={() => openLayout(l, now(), false)}
                    onSeek={seek} onSnap={startSnap} onBlade={showBlade}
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
                    style={{ left: 144 + seconds(rippleRange({ start: t, duration: 1 }).start) * zoom }}>⟿</i>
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
              <TimelinePlayhead clock={clock} view={timelineView} scrolled={timelineScrolled} />
              <TimelineMarkLayer marks={marks} view={timelineView} fps={p?.canvas.fps || 30} />
              {context?.seam && <i className="timeline-seam-mark" style={{left: 144 + seconds(context.seam.at) * zoom - timelineView.current.scrollLeft - 1}} />}
            </div>
            <AgentLightTimeline project={p} zoom={zoom} onJump={(start) => handScrollTimeline(scrollForTime(start, timelineView.current.zoom))} />
            {p && <FollowPill clock={clock} onBack={backToPlayhead} />}
            </div>
            }}</TrimPreview>
            <div className="timeline-horizontal-scroll" ref={horizontalScroll} style={{width:timelineViewportWidth}}
              aria-label="Timeline horizontal scroll" onScroll={e => {
                if (isManualScroll(e.currentTarget.scrollLeft, timelineView.current.scrollLeft)) {
                  manualTimelineUntil.current = performance.now() + 1500;
                  handScrollTimeline(e.currentTarget.scrollLeft);
                } else scrollTimeline(e.currentTarget.scrollLeft);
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
            <CutoutStatus projectId={state.project?.id} initial={state.cutouts} />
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
          send={send}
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
  /** The player draws the videos and images on its canvases. Null: it could not start (the preview says why). */
  engine?: EnginePlayer | null;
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
  // At the end of the timeline, draw the last exported frame rather than an empty canvas.
  const total = duration(project);
  const time = viewerTime(total, project.canvas.fps, playhead);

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
  const laneOrder = visualOrder(project), stack = stackOrder(project);
  const entries = baseClips.map((clip) => ({ clip, runKey: runKeys.get(clip.id) ?? clip.id }));
  // Media lanes above a graphics lane are drawn on a canvas of their own, above that lane.
  const bands = useMemo(() => (engine ? playbackBands(project) : []), [engine, project]);
  entries.sort((a, b) => stack(a.clip, b.clip));

  const layers = entries.map((entry) => {
        const original = entry.clip;
        const active = time >= original.start && time < original.start + original.duration;
        const c = evaluatedClip(project, original, time);
        const track = project.tracks.find((t) => t.id === c.trackId);
        const a = project.assets.find((a) => a.id === c.assetId),
          m = resolvedMotions.get(c.id)?.motion;
        const visible = active && !track?.hidden && c.layoutVisible !== false;
        // A graphic about to enter (or just after a seek, the next one) warms up: drawn faintly and run once hidden.
        const warmup = !!m && experimentalMotionPlayer && original.start > time && original.start - time <= MOTION_WARMUP_US;
        const warmLayer = experimentalMotionPlayer && !!m && !active ? (warmup ? "paint" as const : true) : false;
        const key = layerKey(entry.runKey, c.id, keys);
        // The same choices at any playhead time, for the paint loop: it shows and hides layers, and moves zoom,
        // punch and transitions, on every screen frame between renders.
        const at = (playhead: number): LayerFrame => {
          const now = viewerTime(total, project.canvas.fps, playhead);
          const on = now >= original.start && now < original.start + original.duration;
          const clip = now === time ? c : evaluatedClip(project, original, now);
          const shows = on && !track?.hidden && clip.layoutVisible !== false;
          const warm = experimentalMotionPlayer && !!m && !on
            ? (original.start > now && original.start - now <= MOTION_WARMUP_US ? "paint" as const : true)
            : false;
          return { clip, time: now, hidden: !shows, warm };
        };
        // The player draws videos and images itself; the layer here keeps the handles and the cursor.
        const engineDraws = !!engine && !m && (a?.kind === "video" || a?.kind === "image");
        // The page still moves the cursor and device-frame chrome on this layer while playing.
        const overlay = engineDraws && ((c.trackId === "video" && a?.kind === "video" && !!cursorTrack(a.id)) ||
          (c.appearance?.shape !== "circle" && !!c.appearance?.frame && c.appearance.frame !== "none") || !!c.appearance?.padding);
        return (
          <CanvasLayer
            key={key}
            clip={c}
            clock={clock}
            at={at}
            time={time}
            hidden={!visible}
            warm={warmLayer}
            asset={a}
            canvas={project.canvas}
            selected={active && selected === c.id}
            disabled={disabled || !active}
            select={() => select(c.id)}
            patch={(v) => patch(c.id, v)}
            layoutControlled={!c.freePlacement && !!layoutState && (c.trackId === "video" || c.trackId === "camera")}
            engine={engineDraws ? { frozen: transportPlaying && !overlay, override: (record) => engine!.override(c.trackId, record) } : undefined}
            snaps={layoutState?.kind === "bubble" && !layoutState.gliding && c.trackId === "camera" ? bubbleSnaps(c.rect) : undefined}
          >
            {m ? (
              experimentalMotionPlayer ? <MotionPlayer
                active={visible}
                clipId={c.id}
                suspended={suspended}
                motion={m}
                time={motionPreviewTime(c, time)}
                clock={clock}
                timeAt={(playhead) => motionPreviewTime(c, viewerTime(total, project.canvas.fps, playhead))}
                playing={playing && visible}
                rate={(c.speed ?? 1) * previewRate}
                warmup={warmup}
              /> : <MotionFrame
                clipId={c.id}
                motion={m}
                time={seconds((time - c.start) * (c.speed ?? 1) + c.in)}
              />
            ) : a?.kind === "video" && active && c.trackId === "video" && cursorVersion >= 0 ? (
              <CursorOverlay project={project} clip={original} time={time} clock={clock} timeAt={(playhead) => viewerTime(total, project.canvas.fps, playhead)} />
            ) : null}
          </CanvasLayer>
        );
      });
  // Each band's canvas goes before the first layer of its lowest lane (after the graphics below it).
  for (let b = bands.length - 1; b >= 1; b--) {
    const from = laneOrder.get(bands[b][0]) ?? 0;
    let at = entries.findIndex((e) => (laneOrder.get(e.clip.trackId) ?? 0) >= from);
    if (at < 0) at = layers.length;
    layers.splice(at, 0, <EngineCanvas key={`engine-band-${b}`} engine={engine!} band={b} canvas={project.canvas} />);
  }
  return (
    <>
      {layers}
      {!suspended && project.clips.some(c => c.adjust) &&
        <CompositePreview key={project.id + "/" + project.revision} project={project} clock={clock} playing={playing} rate={previewRate} />}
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
 * Renders the stage. Paused: on every time change. Playing: only when
 * `stageKey` changes; the engine draws the picture and painters on the clock move the overlays in between.
 */
function StageTime({ clock, project, live, children }: { clock: PlaybackClock; project: Project; live: boolean; children: (time: number, ready: boolean) => React.ReactNode }) {
  useClockValue<string | number>(clock, (t) => (live && project ? stageKey(project, t) : t));
  const ready = useSyncExternalStore(clock.ready.subscribe, clock.ready.get);
  return <>{children(clock.get(), ready)}</>;
}
/** The background before a glide, over the new one, fading out as the boxes glide (the export draws the same). */
function BackgroundFade({ project, clock, draft }: { project: Project; clock: PlaybackClock; draft?: string }) {
  const el = useRef<HTMLDivElement>(null), last = useRef(new Map<string, string>());
  usePainter(clock, (time) => {
    const fade = canvasFade(project, time);
    writeStyle(el.current, fade
      ? { display: "block", opacity: String(1 - fade.progress), background: `${canvasBackground(fade.from, draft, draft ? evaluateLayout(project, fade.start - 1) : undefined)} center / cover no-repeat` }
      : { display: "none" }, last.current);
  });
  return <div ref={el} aria-hidden="true" style={{ position: "absolute", inset: 0, display: "none", pointerEvents: "none" }} />;
}
/** Graphics warm up this long before they enter. */
const MOTION_WARMUP_US = 2_000_000;
/** One layer per split run; falls back to the clip id if a run key is already on screen. */
function layerKey(run: string, id: string, used: Set<string>) {
  const key = used.has(run) ? id : run;
  used.add(key);
  return key;
}
function PreviewCopyStatus() {
  const s = usePreviewSummary();
  if (!s.making) return null;
  return <span className="status-preview-copies" title="Light copies for smooth preview. Export always uses the originals.">{s.paused ? "Preview copies paused" : `Making preview copies ${Math.min(s.index, s.total)} of ${s.total}`}</span>;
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
      key={JSON.stringify(graphicFootage(motion))}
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
function DefaultLayoutClip({range, zoom, fps, cutMode, disabled, selected, cursor, onSelect, onCut, onBlade, label = "Default layout", chips = ""}: {
  range: {start: number; duration: number}; zoom: number; fps: number; label?: string; chips?: string;
  cutMode: boolean; disabled: boolean; selected: boolean; cursor: () => number;
  onSelect: (at: number) => void; onCut: (at: number) => unknown; onBlade: (at: number | null) => void;
}) {
  const [hoverCut, setHoverCut] = useState<number | null>(null);
  const atPointer = (e: React.MouseEvent<HTMLButtonElement>) =>
    bladeTime(range.start, range.duration, e.clientX - e.currentTarget.getBoundingClientRect().left, zoom, fps);
  return <button className={`layout-gap ${selected ? "selected" : ""}${chips}`} disabled={disabled}
    style={{left: 144 + seconds(range.start) * zoom, width: Math.max(8, seconds(range.duration) * zoom)}}
    aria-label="Default layout" aria-pressed={selected} data-cuttable="true"
    title={cutMode ? "Cut default layout" : "Default layout · select to edit or split"}
    onMouseMove={e => { if (cutMode) { setHoverCut(atPointer(e)); onBlade(atPointer(e)); } }} onMouseLeave={() => { setHoverCut(null); onBlade(null); }}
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
  { id: "select", label: "Select", icon: "pointer", keys: "V", more: "Pick, move and trim clips" },
  { id: "blade", label: "Split", icon: "cut", keys: "B", more: "Click a clip to split it there" },
];
/** One pill shows the tool you're on; click it for the list (CapCut style). Its keys switch from anywhere. */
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
    onTrimDrag:(mode:string,d:number|null,landed?:boolean)=>latest.current.onTrimDrag?.(mode,d,landed),
    onSnap:(c:Clip,kind:string,ripple:boolean)=>latest.current.onSnap?.(c,kind,ripple) ?? ((d:number|null)=>d ?? 0),
    onBlade:(t:number|null)=>latest.current.onBlade?.(t),
  }),[]);
  return <StableTimelineClip {...props} {...handlers}/>;
}
// Project objects and the indexed word arrays are immutable and memoized above.
// Deep serialization here scales with source waveform/transcript size per tick.
const StableTimelineClip=React.memo(TimelineClipBody);
function TimelineClipBody({
  projectId,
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
  soundMuted,
  noise,
  selected,
  pinned = false,
  chips = "",
  ripple = false,
  onTrimDrag,
  onSnap,
  onBlade,
  shift = 0,
  rippleEdit,
  disabled,
  onSelect,
  onSeek,
  onPatch,
}: {
  projectId: string;
  /** A graphic/overlay pinned to the footage under its start (it moves with those words). */
  pinned?: boolean;
  /** Layout lane: " chip-start" / " chip-end" when a glide chip sits on that edge. */
  chips?: string;
  /** Main footage (or linked to it): trimming an edge ripples, and the app shows later items sliding while dragging. */
  ripple?: boolean;
  onTrimDrag?: (mode: string, delta: number | null, landed?: boolean) => void;
  /** Called when a drag starts: turns the pointer's move into one that snaps, and draws the line (null ends it). */
  onSnap?: (clip: Clip, kind: string, ripple: boolean) => (delta: number | null, e?: MouseEvent) => number;
  /** Where the blade would cut, for the time tag. */
  onBlade?: (at: number | null) => void;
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
  soundMuted?: boolean;
  noise?: number;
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
    const adding = e.shiftKey || e.metaKey || e.ctrlKey;
    onSelect(adding);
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
    const releaseFilm = holdFilm();
    const snap = onSnap?.(clip, kind, rippling) ?? ((d: number | null) => d ?? 0);
    const travel = (event: MouseEvent) => snap(ticks((event.clientX - origin) / zoom), event);
    const blocked = (target?: string) => kind === "move" && !!target && target !== clip.trackId && !laneMoveAllowed(clip.trackId, target);
    let moved = false;
    function move(event: MouseEvent) {
      if (Math.abs(event.clientX - origin) < 3 && !moved) return;
      moved = true;
      if (rippling) onTrimDrag?.(kind, travel(event));
      else setDelta(travel(event));
      document.documentElement.classList.toggle("lane-blocked", blocked(laneUnder(event)));
    }
    function clear() {
      releaseFilm();
      snap(null);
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
      const by = travel(event);
      clear();
      setDelta(0);
      if (
        !moved &&
        Math.abs(event.clientX - origin) < 3 &&
        Math.abs(event.clientY - e.clientY) < 3
      ) {
        if (rippling) onTrimDrag?.(kind, null);
        // A plain click also brings the red line here, so S cuts on this spot.
        if (kind === "move" && !adding) onSeek(bladeTime(clip.start, clip.duration, seconds(clickTime - clip.start) * zoom, zoom, fps) ?? clip.start);
        return;
      }
      const target = laneUnder(event);
      if (blocked(target)) return; // dropped on a lane it can't go to: snaps back
      const done = onPatch({
        ...trimGesture(
          clip,
          kind,
          by,
          sourceDuration,
          rippling,
        ),
        ...(kind === "move" && target ? { trackId: target } : {}),
      });
      // Keep the slid preview until the edit lands (it sets the new project first), so nothing jumps back.
      if (rippling) Promise.resolve(done).then((r) => onTrimDrag?.(kind, null, !!r), () => onTrimDrag?.(kind, null));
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
  // Captions follow each other closely: draw their real width, or short ones cover the next.
  const caption = clip.trackId === "captions";
  const clipWidthPx = caption ? Math.max(1, seconds(len) * zoom - 1) : Math.max(8, seconds(len) * zoom);
  const tight = caption && clipWidthPx < CAPTION_TEXT_MIN_PX;
  const sound = soundClip && soundAsset;
  const showFilm = asset && asset.kind !== "audio" && clip.sourceStream !== "audio";
  const name = displayName || clip.name;
  // Linked sound is trimmed with its picture, so its wave follows the held edge too.
  const heardClip = soundClip && soundClip.id !== clip.id && rippleEdit
    ? { ...soundClip, in: Math.max(0, soundClip.in - Math.round(wordShift * (soundClip.speed ?? 1))), duration: soundClip.duration + preview.duration - clip.duration }
    : soundClip;
  const audioStart = heardClip ? heardClip.in + Math.round((preview.start - heardClip.start) * (heardClip.speed ?? 1)) : 0;
  const waveStart = soundClip?.id === clip.id ? preview.in : audioStart;
  const showWordZone = wordBlocks.length > 0;
  const speed = speedBadge(clip.speed);
  // Footage shows no name (it is on hover); a sound-only clip keeps a small name over its waveform.
  const audioOnly = asset?.kind === "audio" || clip.sourceStream === "audio";
  return (
    <div
      className={`timeline-clip ${sound || showFilm ? "source-clip" : ""} ${sound && showFilm ? "with-waveform" : ""} ${showWordZone ? "has-word-strip" : ""} ${sound && audioOnly ? "has-namebar" : ""} ${selected ? "selected" : ""} ${tight ? "tight" : ""} ${caption ? "caption-clip" : clip.motionId ? "motion-clip" : (asset?.kind === "audio" || clip.sourceStream === "audio") ? "audio-clip" : clip.trackId === "camera" ? "camera-clip" : ""}${chips}`}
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
        if (!cutMode || !onCut) return;
        const at = bladeTime(clip.start, clip.duration, e.clientX - e.currentTarget.getBoundingClientRect().left, zoom, fps);
        setHoverCut(at);
        onBlade?.(at);
      }}
      onMouseLeave={() => { setHoverCut(null); onBlade?.(null); }}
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
      {!tight && <span className="trim left" onMouseDown={(e) => start(e, "left")} />}
      {showFilm && <ClipFilmstrip projectId={projectId} asset={asset} width={clipWidthPx} offset={(scrollLeft ?? 0) - clipLeftPx} viewport={viewportWidth ?? 1440} start={preview.in} zoom={zoom} rate={clip.speed ?? 1}/>}
      {sound && soundClip && (
        <Waveform
          key={JSON.stringify([sound.id,sound.path,sound.linked?.hash])}
          assetId={sound.id}
          audio={soundClip.id === clip.id ? preview : heardClip!}
          muted={!!soundMuted || !!soundClip.muted || soundClip.volume === 0}
          trimming={!!rippleEdit || delta !== 0}
          start={waveStart}
          duration={Math.round(len * (soundClip.speed ?? 1))}
          clipLeft={clipLeftPx}
          clipWidth={clipWidthPx}
          scrollLeft={scrollLeft}
          viewportWidth={viewportWidth}
        />
      )}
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
      {noise !== undefined && clipWidthPx > 54 && <div className={"nr-num" + (noise ? "" : " none")}><NoiseIcon size={12} />{noise ? noise + "%" : "Off"}</div>}
      {speed && <b className="clip-speed" aria-label={`Speed ${speed}`}>{speed}</b>}
      {sound || showFilm ? (audioOnly && <div className="clip-namebar" aria-hidden="true"><span>{name}</span></div>) : !tight && (
        <div className="clip-label">
          {pinned && <span className="clip-pin" title="Pinned to the words under its start"><Icon name="pin" size={12} /></span>}
          <span className="clip-text">{clip.name}</span>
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
      {!tight && <span className="trim right" onMouseDown={(e) => start(e, "right")} />}
    </div>
  );
}
createRoot(document.getElementById("root")!).render(<App />);
