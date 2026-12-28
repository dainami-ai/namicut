import { applySound, type SoundCommand } from "./sound";
import { replacementVoices } from "./replace-media";
import { retime, type Ramp } from "./retime";
import { newId } from "./ids";

import { applyGraphicStyle, type GraphicStyle } from "./graphic-matches";
import { changeRecordingLayout, placeRecordingLayout, type RecordingStyle, type RecordingTemplate, type RecordingCommand } from "./recording-layout";
import { validateLibraryContext, type LibraryContext, type GuidancePin } from "./library-context";
import type { MotionBinding } from "./motion-bindings";
import { applyReview, remapReviews, validateReview, type ReviewNote, type ReviewCommand } from "./review";
import type { Gradient, WallpaperSelection } from "./backgrounds";
import {
  type SpeechAnalysis,
  clipQuiet, transcriptBindings, wordPieces,
} from "./speech";
import { cutLayouts, validateLayouts, layoutGaps } from "./layouts";
import { inferSceneLinks, cleanTakeEdits, useTakeInPlace, insertTakeAt, moveScene, nextRecordingName, sceneSpan, syncScenes, type SceneBoard } from "./scenes";
import { browserInfo, validateDemoInfo, replaceDemoStep, type ReplaceDemoStep } from "./browser-demo";
import { validateTakeCapture, type TakeCapture } from "./capture-take";
import type { LayoutKind, LayoutOptions, LayoutStyle } from "./layout-kinds";
import { EditProblem } from "./edit-problem";
export { EditProblem };
import { type Zoom, type ZoomStyle, type AutoCandidate, validateZooms, migratePunches, applyAutoZooms, checkZoomChange, zoomPieces, ZOOM_LEVEL_RANGE } from "./zooms";
import type { CursorStyle } from "./cursor-data";
import type { ScreenLookValue, ScreenLookSource } from "./screen-look";
import { validateGradient } from "./backgrounds";
export type { Zoom, ZoomStyle } from "./zooms";
export type { CursorStyle } from "./cursor-data";
import { rememberCut, rememberClipRemoval, restoreMedia, relocateDeletedJoins, rippleInsert, openLayouts, validateRemovedMedia, type RemovedMedia, type PinnedRestore } from "./removed-media";
import { pinnedClip, cutPinnedClip, cutPinnedLayout, followFootage, trimPinnedTails, tagNeedsSync, mainFootageTrack } from "./pinned";
import { joinPairs } from "./seams";
import { heldAfter } from "./scene-length";
import { layoutJoint } from "./gestures";
import { editGrade, validateGrades, type GradeCommand, type Grade } from "./grade";
import { applyBackground, lookApply, lookSave, type BackgroundStyle, type Look } from "./looks";
import { applyEffectCommand, checkEffects, EFFECT_COMMANDS, type ClipEffect, type EffectCommand } from "./effects";
import type { Mask } from "./masks";
export const SECOND = 1_000_000;
export type Rect = { x: number; y: number; width: number; height: number };
export type Asset = {
  cutoutFor?: string;
  hdr?: boolean;
  processed?: { automatic?: {key:string;report:import("./speech-quality").SpeechReport}; sourceId: string; action: "denoise" | "separate" | "normalize" | "deecho" | "level" | "enhance"; echo?:{delayMs:number;gain:number}; detected?:{delayMs:number;gain:number}; targetLufs?: number; reductionDb?: number; humHz: number; stem: "voice" | "music"; run: string; fingerprint: string };
  recordingLayoutId?: string;
  id: string;
  name: string;
  path: string;
  originalPath?: string;
  linked?: {rootId:string;relative:string;realPath:string;size:number;mtimeMs:number;hash:string};
  kind: "video" | "audio" | "image";
  duration: number;
  width?: number;
  height?: number;
  hasAudio: boolean;
  takeId?: string;
  offset?: number;
  speech?: SpeechAnalysis;
};
export type MotionSource = {
  provenance?: {author?:string;source?:string;license?:string};
  id: string; sourceId?:string; entry: string; originalEntry: string; originalRoot: string; targetId?: string;
  variables: { id: string; type: string; label?: string; default?: string | number | boolean; options?: {value:string;label?:string}[] }[];
  files: {path:string;hash:string;bytes:number;libraryHash?:string}[]; scripts: Record<string,string>; skipped?: string[];
};
export function motionSourceKey(source?:MotionSource){return source?.sourceId || source?.id;}
export type Motion = {
  /** Presentation values before instance-specific edits, for propagating an edited example. */
  graphicBase?: Motion["parameters"];
  id: string;
  name: string;
  engine: "hyperframes/1";
  revision: number;
  source: string;
  templateId?: string;
  templateVersion?: string;
  parameters: Record<string, string | number | boolean>;
  package?: MotionSource;
  media?: {id:string;path:string;start:number;in:number;duration:number;rate:number;volume:number;fadeIn?:number;fadeOut?:number;fadeOffset?:number;fadeDuration?:number;hasAudio:boolean}[];
  duration: number;
};
export type Clip = {
  denoise?: { voiceId: string; percent: number; enabled: boolean; agent?: string };
  /** Original source boundaries of a browser retake, used only for adjacent zoom joins. */
  demoJoin?: { assetId: string; start: number; end: number };
  /** One side of an explicitly separated embedded A/V stream. */
  sourceStream?: "picture" | "audio";
  id: string;
  trackId: string;
  name: string;
  start: number;
  in: number;
  duration: number;
  assetId?: string;
  motionId?: string;
  /** An Adjust item: no media, only `effects`, applied to the composite of every lane below it for its time range. */
  adjust?: true;
  /** Only generated backgrounds may be removed by a background preset. */
  backdropFor?: string;
  freePlacement?: boolean;
  rect: Rect;
  fit: "contain" | "cover";
  speed?: number;
  linkId?: string | null;
  instanceId?: string;
  appearance?: {
    shape?: "rectangle" | "circle" | "rounded";
    frame?:
      | "none"
      | "window"
      | "browser"
      | "macbook"
      | "iphone"
      | "ipad"
      | "android";
    shadow?: number;
    cornerRadius?: number;
    corners?: "all" | "top";
    /** Computed layouts only (never stored): soft two-layer shadow and inner stroke at this pixel scale. */
    elevation?: number;
    padding?: number;
  };
  transition?: {
    kind:
      | "fade"
      | "slide-left"
      | "slide-right"
      | "slide-up"
      | "slide-down"
      | "wipe-left"
      | "wipe-right";
    duration: number;
  };
  crop?: Rect;
  bindings?: MotionBinding[];
  punch?: {at:number;duration:number;scale:number;originX:number;originY:number;easing?:"linear"|"power3.out";returnAt?:number};
  fadeIn?: number;
  fadeOut?: number;
  /** Picture effects, pinned to source time (effects.ts). */
  effects?: ClipEffect[];
  /** What of the picture shows (masks.ts). */
  masks?: Mask[];
  /** Graphics only: ripple cuts that landed inside this graphic (offset from its start, cut length, cut record id).
   * Its start is still on its words; moments inside may be early or late until someone re-syncs it. */
  needsSync?: NeedsSync[];
  volume: number;
  muted: boolean;
};
export type NeedsSync = { at: number; duration: number; cutId?: string };
export type Word = {
  id: string;
  assetId: string;
  text: string;
  start: number;
  end: number;
  timingUncertain?: boolean;
};
export type Comment = {
  id: string;
  text: string;
  time: number;
  itemId?: string;
  sourceTime?: number;
  point?: { x: number; y: number };
  revision: number;
  resolved: boolean;
};
export type Caption = {
  id: string;
  clipId?: string;
  assetId?: string;
  instanceId?: string;
  text: string;
  start: number;
  duration: number;
  /** Present only while the cue still follows generated transcript wording. */
  wordIds?: string[];
};
export type Scene = {
  recordingChunk?: boolean;
  id: string;
  name: string;
  /** The take whose clips are on the timeline for this scene. */
  selectedTakeId?: string;
  /** The clip instance on the timeline for this scene (its span). A user's copy elsewhere is not the scene. */
  instanceId?: string;
  /** Link to a Page scene-board row. Absent = a NamiCut-only scene (quick recording, older projects). */
  board?: { blockId: string; rowId: string };
  /** Snapshot of the row's Spoken / On screen text, refreshed from the Page. */
  script?: string;
  onScreen?: string;
};
/** A take's own edit while it is not on the timeline (option A). Times are relative to the scene start. */
export type TakeEdit = {
  length: number;
  clips: Clip[];
  layouts: LayoutSegment[];
  captions: Caption[];
  savedAt: string;
};
export type Take = {
  recordingLayoutId?: string;
  id: string;
  name: string;
  assetIds: string[];
  sceneId?: string;
  capture?: TakeCapture;
  /** Hidden under "Archived"; never deleted. */
  archived?: boolean;
  createdAt?: string;
  edit?: TakeEdit;
};
export type LayoutSource = {
  rect: Rect;
  crop?: Rect;
  fit?: Clip["fit"];
  appearance?: Clip["appearance"];
  visible?: boolean;
};
export type LayoutSegment = LayoutOptions & {
  recordingLayoutId?: string;
  recordingStyle?: RecordingStyle;
  id: string;
  name?: string;
  start: number;
  duration: number;
  /** Computed layout. Absent: rectangles from `screen`/`camera` (Custom), or the default if neither. */
  kind?: LayoutKind;
  /** How this section arrives from the previous one. Default glide. */
  transitionIn?: "glide" | "cut";
  screen?: LayoutSource;
  camera?: LayoutSource;
  background?: string;
  backdrop?: "solid" | "dusk" | "sand" | "forest" | "graphite";
  backgroundAssetId?: string | null;
  wallpaperId?: string | null;
  gradient?: Gradient | null;
  wallpaperSet?: WallpaperSelection | null;
};
export type Project = {
  schemaVersion: 1;
  library?: LibraryContext;
  id: string;
  name: string;
  revision: number;
  canvas: {
    width: number;
    height: number;
    fps: number;
    background: string;
    backdrop?: "solid" | "dusk" | "sand" | "forest" | "graphite";
    backgroundAssetId?: string | null;
    wallpaperId?: string | null;
    gradient?: Gradient | null;
    wallpaperSet?: WallpaperSelection | null;
  };
  tracks: {
    id: string;
    name: string;
    kind: "video" | "audio" | "motion";
    /** Sound lanes: what they hold (no role = voice). Only voice lanes are checked for speech. */
    role?: LaneRole;
    muted?: boolean;
    hidden?: boolean;
  }[];
  /** Saved looks (looks.ts). */
  looks?: Look[];
  grades?: Grade[];
  assets: Asset[];
  takes: Take[];
  scenes?: Scene[];
  /** Optional recording prompt. A new project starts with the prompt off, at 150 WPM. */
  teleprompter?: { on: boolean; wpm: number; text?: string; source?: string };
  captions?: Caption[];
  captionsEnabled?: boolean;
  captionSize?: number;
  layouts?: LayoutSegment[];
  /** Project-wide layout look: padding, camera shape and size. */
  layoutStyle?: LayoutStyle;
  recordingDefault?: string;
  recordingTemplates?: RecordingTemplate[];
  /** Unnamed recording defaults retained only while in use, separate from saved presets. */
  recordingCustom?: RecordingTemplate[];
  /** Zoom blocks, pinned to each screen recording's own time. */
  zooms?: Zoom[];
  zoomStyle?: Partial<ZoomStyle>;
  /** How the redrawn cursor looks, project-wide. */
  cursorStyle?: Partial<CursorStyle>;
  clips: Clip[];
  motions: Motion[];
  transcript: Word[];
  comments: Comment[];
  reviews?: ReviewNote[];
  removedMedia?: RemovedMedia[];
  /** Display-only whitespace, keyed by source word and stable occurrence identity. */
  transcriptSpacing?: Record<string, string>;
  createdAt: string;
  updatedAt: string;
};
export type PlaceClipInput = {
  id?: string;
  /** Sound without a trackId: land on this role's lane. */
  role?: LaneRole;
  assetId: string;
  trackId?: string;
  name?: string;
  start: number;
  in: number;
  duration: number;
  speed?: number;
  crop?: Rect;
  rect?: Rect;
  fit?: "contain" | "cover";
  muted?: boolean;
  volume?: number;
  appearance?: Clip["appearance"];
  transition?: Clip["transition"];
  fadeIn?: number;
  fadeOut?: number;
};
export type LaneRole = "voice" | "music" | "sfx";
export const LANE_ROLES: LaneRole[] = ["voice", "music", "sfx"];
const ROLE_NAMES: Record<LaneRole, string> = { voice: "Voice", music: "Music", sfx: "Sound effects" };
/** A sound lane's role; picture and graphics lanes have none. */
export const laneRole = (t: Pick<Project["tracks"][number], "kind" | "role">): LaneRole | undefined => t.kind === "audio" ? t.role ?? "voice" : undefined;
export type Command =
  | ReplaceDemoStep
  | Ramp
  | GradeCommand

  | GraphicStyle
  | EffectCommand
  /** Background tile for one picture clip (looks.ts); one undo step. */
  | { type: "background"; clipId: string; style: BackgroundStyle; grow?: number; softness?: number; amount?: number; mediaId?: string; cutoutId?: string }
  | { type: "lookSave"; clipId: string; name: string }
  | { type: "lookApply"; name: string; clipIds?: string[]; speakers?: boolean }
  | { type: "guidanceSelect"; style?: GuidancePin | null; instructions?: GuidancePin[] }
  | ReviewCommand
  | { type: "restoreMedia"; id: string }
  | { type: "transcriptSpacing"; key: string; whitespace: string }
  | { type: "layoutAdd"; layout: Omit<LayoutSegment, "id"> & { id?: string } }
  | {
      type: "layoutUpdate";
      id: string;
      resetBackground?: boolean;
      value: Partial<Omit<LayoutSegment, "id">>;
    }
  | { type: "layoutSplit"; id?: string; at: number }
  | { type: "layoutDuplicate"; id: string; start?: number }
  | { type: "layoutRemove"; id: string }
  | { type: "layoutBackgroundReset"; id: string }
  | RecordingCommand
  | { type: "layoutStyle"; value: Partial<LayoutStyle> }
  | { type: "screenLook"; value: ScreenLookValue; source?: ScreenLookSource }
  /** Copy this section's position, side and split to every section of the same kind. */
  | { type: "layoutApplyAll"; id: string }
  | { type: "zoomAdd"; zoom: Omit<Zoom, "id" | "origin" | "why"> & { id?: string } }
  /** Any change makes the zoom Manual (Auto zoom never replaces it). */
  | { type: "zoomUpdate"; id: string; value: Partial<Pick<Zoom, "start" | "end" | "level" | "focus" | "animation">> }
  | { type: "zoomRemove"; id: string }
  /** `at` is microseconds of the recording (source time). */
  | { type: "zoomSplit"; id: string; at: number }
  /** Copy this zoom's level and animation to every zoom and make it the default level. */
  | { type: "zoomApplyAll"; id: string }
  /** Whole video, or a timeline range. The app fills `candidates` from the recordings' clicks. */
  | { type: "zoomAuto"; range?: { start: number; end: number }; candidates?: AutoCandidate[] }
  | { type: "zoomStyle"; value: Partial<ZoomStyle> }
  | { type: "cursorStyle"; value: Partial<CursorStyle> | null }
  | { type: "scene"; id?: string; name: string }
  /** Without `start`: swap this take into its scene in place. With `start`: add a copy there (old behaviour). */
  | { type: "restoreChunkTake"; takeId: string }
  | { type: "useTake"; takeId: string; start?: number }
  | { type: "takeRename"; id: string; name: string }
  | { type: "takeArchive"; id: string; archived: boolean }
  | { type: "takeEditReset"; takeId: string }
  | { type: "moveScene"; id: string; index: number }
  | { type: "sceneRemove"; id: string }
  | { type: "scenesSync"; board: SceneBoard }
  | { type: "teleprompter"; on?: boolean; wpm?: number; text?: string; source?: string }
  | { type: "moveTake"; takeId: string; direction: "earlier" | "later" }
  | SoundCommand
  | { type: "audioApply"; clipIds: string[]; voiceId: string }
  | { type: "separateAudio"; id: string; sourceId: string }
  | { type: "link"; ids: string[]; linked: boolean }
  | {
      type: "track";
      id: string;
      value: { name?: string; muted?: boolean; hidden?: boolean; role?: LaneRole };
      index?: number;
    }
  | { type: "removeTrack"; id: string }
  /** Moves a lane `by` places among its kind (picture lanes or sound lanes): +1 = one forward (closer to the front). */
  | { type: "moveTrack"; id: string; by: number }
  | { type: "wordText"; id: string; text: string }
  | { type: "overlayTrack"; name?: string }
  | {
      type: "captions";
      assetId?: string;
      assetIds?: string[];
      wordsPerCaption?: number;
      preserveManual?: boolean;
      mode?: "regroup" | "fill";
      range?: { start: number; end: number };
    }
  | {
      type: "caption";
      id: string;
      value: Partial<Pick<Caption, "text" | "start" | "duration">>;
    }
  | { type: "removeCaption"; id: string }
  | { type: "captionsEnabled"; enabled: boolean }
  | { type: "canvas"; value: Partial<Project["canvas"]> }
  | {
      type: "layout";
      screen: Rect;
      camera: Rect;
      background?: string;
      backdrop?: Project["canvas"]["backdrop"];
      screenAppearance?: Clip["appearance"];
      cameraAppearance?: Clip["appearance"];
    }
  | { type: "speed"; id: string; speed: number; wholeTake?: boolean }
  | { type: "duplicate"; id: string }
  | { type: "rename"; name: string }
  | {
      type: "import";
      /** Apply a complete set of verified wallpaper assets in this same undo step. */
      wallpaper?: WallpaperSelection;
      recordedMaterial?: boolean;
      assets: Asset[];
      takeId?: string;
      takeName?: string;
      sceneId?: string;
      chunkAction?: "append" | "replace";
      insert?: boolean;
      /** Where to place the new clips (timeline microseconds); default is the end of the timeline. */
      start?: number;
      /** Explicit track role when importing a standalone video (e.g. "camera" for a talking-head film). */
      trackId?: "video" | "camera";
      /** Sound files land on this role's lane (made when missing). */
      role?: LaneRole;
      /** Native recording details: frame rate, per-source clock offsets, cursor data. */
      capture?: TakeCapture;
      /** Auto zooms made on import (opt-in setting), in the same undo step. */
      zooms?: AutoCandidate[];
    }
  | { type: "assetRelink"; id:string; linked:NonNullable<Asset["linked"]> }
  /** Point every clip of each old asset at a new file. Only assetId changes; words move ("carry") or are removed ("clear"). */
  | { type: "replaceMedia"; replacements:{ from:string; asset:Asset; keepVoice?:boolean }[]; transcript:"carry"|"clear" }
  | {
      type: "insert"; assetId: string; start?: number; asOverlay?: boolean;
      /** Select a source span in microseconds before looking for a free spot. */
      in?: number; duration?: number;
      /** Sound: land on this role's lane (made when missing). */
      role?: LaneRole;
      /** Lane to land on (drag to timeline). Must fit the file: audio on an audio lane, pictures on a video or overlay lane. */
      trackId?: string;
      /** Never cover a clip: a taken spot moves to the first free spot after it on every lane the set uses. */
      free?: boolean;
      /** Files recorded with it (camera, microphone): they land with it as one linked set. */
      with?: string[];
    }
  /** Clean up: forgets file records nothing uses (their files go to the Trash outside the project). */
  | { type: "forgetAssets"; assetIds: string[] }
  | { type: "split"; id: string; at: number }
  | {
      type: "patch";
      id: string;
      value: Partial<
        Pick<
          Clip,
          | "start"
          | "in"
          | "duration"
          | "rect"
          | "fit"
          | "crop"
          | "volume"
          | "muted"
          | "name"
          | "trackId"
          | "freePlacement"
          | "appearance"
          | "transition"
          | "fadeIn"
          | "fadeOut"
          | "punch"
          | "bindings"
        >
      > & { /** Only null (clear) is accepted. */ needsSync?: NeedsSync[] | null };
    }
  | { type: "remove"; id: string }
  /** Merge `id` with the clip after it when both are one continuous piece of the same recording (all linked sources). */
  | { type: "join"; id: string }
  | { type: "cutRange"; start: number; end: number; ripple: boolean }
  | { type: "cutWords"; ids: string[] }
  | {
      type: "transcript";
      words: Word[];
      assetId: string;
      analysis?: SpeechAnalysis;
    }
  | { type: "motion"; motion: Motion; start: number; trackId?: string;
      /** Time on the timeline. Longer than the graphic holds its last picture; embedded media cannot be held. */
      duration?: number }
  | {
      type: "motionUpdate";
      id: string;
      clipId?: string;
      package?: MotionSource;
      media?: Motion["media"];
      source?: string;
      parameters?: Motion["parameters"];
      duration?: number;
    }
  | { type: "motionSourceUpdate"; id:string; source:string; package:MotionSource; mediaById?:Record<string,Motion["media"]>; duration?:number; clipDurations?:Record<string,number> }
  | { type: "comment"; comment: Omit<Comment, "id" | "revision" | "resolved"> }
  | { type: "resolve"; id: string }
  | { type: "batch"; commands: BatchableCommand[] }
  | { type: "applyWalkthrough"; style: GuidancePin; instructions: GuidancePin[];
      graphics: { motion: Motion; start: number; rect: Rect }[];
      effect?: Extract<EffectCommand, { type: "effectAdd" }> }
  | {
      type: "placePart";
      assets?: Asset[];
      moveFilmToCamera?: string;
      clips?: PlaceClipInput[];
      zooms?: (Omit<Zoom, "id" | "origin" | "why"> & { id?: string })[];
      motions?: { motion: Motion; start: number; duration?: number; trackId?: string }[];
      layouts?: (Omit<LayoutSegment, "id"> & { id?: string })[];
      screenLook?: { value: ScreenLookValue; source?: ScreenLookSource };
      /** What this part placed before: removed first, in the same undo step, so a part can be placed again. */
      replace?: { clipIds?: string[]; zoomIds?: string[]; motionIds?: string[]; layoutIds?: string[] };
    };
export type BatchableCommand = Extract<
  Command,
  { type: "cutRange" | "cutWords" | "wordText" | "layoutAdd" | "layoutUpdate" | "restoreMedia" | "patch" | "caption" | "zoomRemove" | EffectCommand["type"] }
>;
const BATCHABLE_COMMANDS = new Set<string>([
  "cutRange",
  "cutWords",
  "wordText",
  "layoutAdd",
  "layoutUpdate",
  "restoreMedia",
  "patch",
  "caption",
  "zoomRemove",
  ...EFFECT_COMMANDS,
]);
export const uid = newId;
const copy = <T>(v: T): T => structuredClone(v);
export const duration = (p: Project) =>
  p.clips.reduce((n, c) => Math.max(n, c.start + c.duration), 0);
export const seconds = (t: number) => t / SECOND;
export const ticks = (s: number) => Math.round(s * SECOND);
export const fullRect = (): Rect => ({ x: 0, y: 0, width: 1, height: 1 });
export function createProject(name = "Untitled video"): Project {
  const now = new Date().toISOString();
  return {
    schemaVersion: 1,
    id: uid(),
    name,
    revision: 0,
    canvas: { width: 1920, height: 1080, fps: 30, background: "#15181d" },
    tracks: [
      { id: "video", name: "Screen", kind: "video" },
      { id: "camera", name: "Camera", kind: "video" },
      { id: "motion", name: "Overlay 1", kind: "motion" },
      { id: "audio", name: "Audio", kind: "audio" },
    ],
    assets: [],
    takes: [],
    scenes: [{ id: uid(), name: "Recording" }],
    captions: [],
    captionsEnabled: true,
    clips: [],
    motions: [],
    transcript: [],
    comments: [],
    createdAt: now,
    updatedAt: now,
  };
}
/**
 * Once, when a project opens: sound lanes from before lane roles get a stored role from their old name (music,
 * bgm, song, soundtrack, instrumental → music; sfx, sound effect(s) → sfx; any other → voice). Lanes that already
 * have a role are left alone, so this runs only once per lane. Speech checks read the stored role only.
 */
export function migrateLaneRoles(p: Project) {
  for (const t of p.tracks) {
    if (t.kind !== "audio" || t.role) continue;
    t.role = /\b(music|bgm|songs?|soundtracks?|instrumentals?)\b/i.test(t.name) ? "music"
      : /\b(sfx|sound ?effects?)\b/i.test(t.name) ? "sfx" : "voice";
  }
  return p;
}
export function upgradeProject(project: Project): Project {
  const p = copy(project);
  p.scenes ??= [{ id: "scene-1", name: "Scene 1" }];
  p.captions ??= [];
  p.captionsEnabled ??= true;
  for (const take of p.takes) take.sceneId ??= p.scenes[0]?.id;
  for (const t of p.tracks) {
    if (t.id === "motion" && t.name === "Motion") t.name = "Overlay 1";
    if (t.id === "video" && t.name === "Screen / video") t.name = "Screen";
  }
  // Only infer links for an intact, aligned legacy recording. Reusing its source
  // files after splits or copies does not make every occurrence one edit group.
  const legacyTakeLinks = new Map<string, boolean>();
  for (const takeId of new Set(
    p.assets.map((a) => a.takeId).filter((id): id is string => !!id),
  )) {
    const clips = p.clips.filter(
      (c) => p.assets.find((a) => a.id === c.assetId)?.takeId === takeId,
    );
    const sourceIds = clips.map((c) => c.assetId);
    const rates = clips.map((c) => c.speed ?? 1);
    const anchors = clips.map((c) => {
      const a = p.assets.find((a) => a.id === c.assetId)!;
      return c.start - (c.in + (a.offset || 0)) / (c.speed ?? 1);
    });
    legacyTakeLinks.set(
      takeId,
      clips.length > 0 &&
        new Set(sourceIds).size === clips.length &&
        clips.every(
          (c) =>
            c.linkId === undefined &&
            (!c.instanceId || c.instanceId === takeId),
        ) &&
        rates.every((rate) => rate === rates[0]) &&
        Math.max(...anchors) - Math.min(...anchors) <= 2,
    );
  }
  for (const c of p.clips) {
    const a = p.assets.find((a) => a.id === c.assetId);
    if (c.trackId === "audio" && a?.takeId) c.trackId = audioTrack(p, a);
    if (a?.takeId) {
      const inferLink = legacyTakeLinks.get(a.takeId) === true;
      c.instanceId ??= inferLink ? a.takeId : c.id;
      if (c.linkId === undefined) c.linkId = inferLink ? a.takeId : null;
    }
  }
  migratePunches(p);
  inferSceneLinks(p);
  cleanTakeEdits(p);
  for (const caption of p.captions) {
    if (caption.assetId) continue;
    const candidates = p.clips.filter(
      (c) =>
        c.assetId &&
        p.transcript.some((w) => w.assetId === c.assetId) &&
        c.start <= caption.start &&
        c.start + c.duration >= caption.start + caption.duration,
    );
    const assets = [...new Set(candidates.map((c) => c.assetId))];
    if (assets.length === 1) {
      caption.assetId = assets[0];
      if (candidates.length === 1)
        caption.instanceId = candidates[0].instanceId;
    }
  }
  for (const caption of p.captions) {
    if (caption.clipId || !caption.assetId) continue;
    const candidates = p.clips.filter(
      (c) =>
        c.assetId === caption.assetId &&
        (!caption.instanceId || c.instanceId === caption.instanceId) &&
        c.start <= caption.start &&
        c.start + c.duration >= caption.start + caption.duration,
    );
    if (candidates.length === 1) {
      caption.clipId = candidates[0].id;
      caption.instanceId = candidates[0].instanceId;
    }
  }

  return p;
}
/**
 * Lane for a new graphic: the first overlay lane (back to front) free over [start, start + length); a new overlay
 * lane in front only when every one is taken there.
 */
export function freeOverlayLane(p: Project, start: number, length: number) {
  const free = p.tracks.find((t) => t.kind === "motion" &&
    !p.clips.some((c) => c.trackId === t.id && c.start < start + length && c.start + c.duration > start));
  if (free) return free.id;
  const id = uid(), at = p.tracks.findLastIndex((t) => t.kind === "motion");
  p.tracks.splice(at + 1, 0, { id, name: `Overlay ${p.tracks.filter((t) => t.kind === "motion").length + 1}`, kind: "motion" });
  return id;
}
function audioTrack(p: Project, a: Asset, role?: LaneRole) {
  if (role !== undefined) assert(LANE_ROLES.includes(role), "Sound role is voice, music or sfx");
  if (role && role !== "voice") {
    const lane = p.tracks.find((t) => t.kind === "audio" && t.role === role);
    if (lane) return lane.id;
    const id = uid();
    p.tracks.push({ id, name: ROLE_NAMES[role], kind: "audio", role });
    return id;
  }
  const id = /microphone/i.test(a.name)
    ? "microphone"
    : /system-audio/i.test(a.name)
      ? "system-audio"
      : "audio";
  if (!p.tracks.some((t) => t.id === id))
    p.tracks.push({
      id,
      name:
        id === "microphone"
          ? "Microphone"
          : id === "system-audio"
            ? "System audio"
            : "Audio",
      kind: "audio",
    });
  return id;
}
/** Finds the words that touch a source range, in transcript order. A long edit asks once per clip. */
function wordsWithin(words: Word[]) {
  const rows = words.map((w, i) => ({ w, i })).sort((a, b) => a.w.start - b.w.start);
  // The latest end so far: every row before the first one that ends after `from` is over by then.
  const ends: number[] = [];
  for (const { w } of rows) ends.push(Math.max(w.end, ends.at(-1) ?? -Infinity));
  return (from: number, to: number) => {
    let low = 0, high = ends.length;
    while (low < high) { const mid = (low + high) >> 1; if (ends[mid] <= from) low = mid + 1; else high = mid; }
    const found: typeof rows = [];
    for (let n = low; n < rows.length && rows[n].w.start < to; n++) if (rows[n].w.end > from) found.push(rows[n]);
    return found.sort((a, b) => a.i - b.i).map((row) => row.w);
  };
}
export function timelineWords(p: Project, assetId: string, bindings = transcriptBindings(p)) {
  const words = p.transcript.filter(w => w.assetId === assetId);
  if (!words.length) return [];
  const quiet = p.assets.find(a => a.id === assetId)?.speech?.quiet;
  const joins = new Set<string>();
  if (quiet?.length) {
    for (const gap of p.removedMedia ?? []) {
      if (!gap.ripple || gap.parentId) continue;
      for (const c of gap.clips) {
        if (c.sourceStream !== "picture" && c.assetId && (bindings.get(c.assetId) ?? c.assetId) === assetId && c.instanceId)
          joins.add(`${c.instanceId}:${c.in + Math.round(c.duration * (c.speed ?? 1))}`);
      }
    }
  }
  const spoken = wordsWithin(words);
  return p.clips
    .filter((c) => c.sourceStream !== "picture" && c.assetId && (bindings.get(c.assetId) ?? c.assetId) === assetId)
    .flatMap((c) =>
      spoken(c.in, c.in + c.duration * (c.speed ?? 1)).flatMap((w) => {
          const rate = c.speed ?? 1,
            start = Math.max(w.start, c.in),
            end = Math.min(w.end, c.in + c.duration * rate);
          // An uncertain timestamp can stretch across a pause into the next
          // take. Its short tail after a ripple cut is not another utterance.
          if (end > start && w.timingUncertain && start === c.in && w.end - w.start > 800_000
              && (w.end - start) * 4 < w.end - w.start && joins.has(`${c.instanceId}:${c.in}`)
              && quiet?.some(q => q.start > w.start && q.start <= start && start <= q.end && q.end - q.start >= 450_000))
            return [];
          return end > start
            ? [
                {
                  ...w,
                  key: `${c.id}-${w.id}`,
                  clipId: c.id,
                  instanceId: c.instanceId,
                  start: c.start + Math.round((start - c.in) / rate),
                  end: c.start + Math.round((end - c.in) / rate),
                },
              ]
            : [];
        }),
    )
    .sort((a, b) => a.start - b.start);
}
/** Follow audible occurrences and authored timed instructions on silent screen recordings. */
type WordIndex = ReadonlyMap<string, ReturnType<typeof timelineWords>>;
export function timelineTranscript(p: Project, assetIds?: string[], index?: WordIndex) {
  const bindings = transcriptBindings(p);
  const authored = new Set(p.transcript.map(w => w.assetId));
  const ids = new Set((assetIds ?? p.assets.filter(a => a.hasAudio || (a.kind === "video" && authored.has(a.id))).map(a => a.id))
    .map(id => bindings.get(id) ?? id));
  const audible = new Set(
    p.clips
      .filter(
        (c) => !c.muted && c.volume !== 0 && !p.tracks.find((t) => t.id === c.trackId)?.muted,
      )
      .map((c) => c.id),
  );
  // The editor has already mapped every placement for the timeline word strip.
  const words = index
    ? [...index.values()].flat().filter(w => ids.has(w.assetId))
    : [...ids].flatMap(id => timelineWords(p, id, bindings));
  return words.filter((w) => audible.has(w.clipId))
    .sort((a, b) => a.start - b.start || a.end - b.end);
}
function assert(v: unknown, message: string): asserts v {
  if (!v) throw new EditProblem(message);
}
function time(n: number) {
  return Number.isSafeInteger(n) && n >= 0;
}
function unique(rows: { id: string }[]) {
  return new Set(rows.map((x) => x.id)).size === rows.length;
}
function validateCaption(c: Caption) {
  assert(
    time(c.start) &&
      time(c.duration) &&
      c.duration > 0 &&
      typeof c.text === "string" &&
      c.text.length <= 2000 &&
      (c.wordIds === undefined || (Array.isArray(c.wordIds) && c.wordIds.length > 0 && c.wordIds.length <= 12 &&
        c.wordIds.every(id => typeof id === "string" && /^[a-zA-Z0-9_-]{1,128}$/.test(id)))),
    "Invalid caption",
  );
}
export function validate(p: Project): void {
  validateGrades(p.grades);
  validateLibraryContext(p.library);
  validateLayouts(p);
  validateZooms(p);
  validateRemovedMedia(p);
  if (p.transcriptSpacing !== undefined) {
    assert(p.transcriptSpacing && typeof p.transcriptSpacing === "object" && !Array.isArray(p.transcriptSpacing), "Invalid transcript formatting");
    for (const [key, whitespace] of Object.entries(p.transcriptSpacing))
      assert(key.length <= 512 && /^[a-zA-Z0-9_:-]+$/.test(key) && typeof whitespace === "string"
        && /^[ \n\t]*$/.test(whitespace) && whitespace.length <= 2000, "Invalid transcript spacing");
  }
  assert(p.schemaVersion === 1, "Unsupported project version");
  assert(
    typeof p.id === "string" && typeof p.name === "string",
    "Invalid project identity",
  );
  assert(time(p.revision), "Invalid project revision");
  assert(p.captionSize === undefined || (Number.isInteger(p.captionSize) && p.captionSize >= 1 && p.captionSize <= 12), "Invalid caption size");
  const { width, height, fps, background } = p.canvas;
  assert(
    Number.isInteger(width) &&
      Number.isInteger(height) &&
      width >= 16 &&
      height >= 16 &&
      width <= 7680 &&
      height <= 7680,
    "Canvas must be 16 to 7680 pixels",
  );
  assert(
    Number.isInteger(fps) && fps >= 1 && fps <= 60,
    "Frame rate must be 1 to 60",
  );
  assert(/^#[0-9a-f]{6}$/i.test(background), "Invalid canvas colour");
  assert(
    [undefined, "solid", "dusk", "sand", "forest", "graphite"].includes(
      p.canvas.backdrop,
    ),
    "Invalid backdrop",
  );
  for (const track of p.tracks) {
    assert(
      ["video", "audio", "motion"].includes(track.kind),
      "Invalid track kind",
    );
    assert(
      track.muted === undefined || typeof track.muted === "boolean",
      "Invalid track mute",
    );
    assert(
      track.hidden === undefined || typeof track.hidden === "boolean",
      "Invalid track visibility",
    );
  }
  for (const rows of [
    p.assets,
    p.clips,
    p.motions,
    p.tracks,
    p.transcript,
    p.comments,
    p.reviews || [],
    p.takes,
    p.scenes || [],
    p.captions || [],
    p.layouts || [],
  ]) {
    assert(unique(rows), "Duplicate object ID");
    for (const row of rows)
      assert(/^[a-zA-Z0-9_-]{1,128}$/.test(row.id), "Invalid object ID");
  }
  const assetIds = p.assets.map((a) => a.id);
  for (const t of p.takes) if (t.capture !== undefined) {
    validateTakeCapture(t.capture, assetIds);
    if (t.capture.browser) {
      const asset = p.assets.find(a => a.id === t.capture!.sources[0].assetId);
      assert(asset?.kind === "video" && asset.takeId === t.id && t.assetIds.length === 1 && t.assetIds[0] === asset.id, "Invalid browser source");
      validateDemoInfo(t.capture.browser, asset.duration);
    }
  }
  for (const c of p.captions || []) validateCaption(c);
  for (const scene of p.scenes || []) {
    assert(
      typeof scene.name === "string" && scene.name.trim().length > 0,
      "Invalid scene",
    );
    assert(scene.board === undefined || (typeof scene.board.blockId === "string" && typeof scene.board.rowId === "string"), "Invalid scene board link");
    for (const v of [scene.script, scene.onScreen, scene.instanceId, scene.selectedTakeId])
      assert(v === undefined || (typeof v === "string" && v.length <= 2000), "Invalid scene");
  }
  for (const t of p.takes) {
    assert(t.archived === undefined || typeof t.archived === "boolean", "Invalid take");
    assert(t.edit === undefined || (Array.isArray(t.edit.clips) && Array.isArray(t.edit.layouts) && Array.isArray(t.edit.captions) && time(t.edit.length)), "Invalid saved take edit");
  }
  if (p.teleprompter?.text !== undefined) assert(typeof p.teleprompter.text === "string" && p.teleprompter.text.length <= 500000, "Prompt exceeds 500,000 characters");
  if (p.teleprompter?.source !== undefined) assert(typeof p.teleprompter.source === "string" && p.teleprompter.source.length <= 512, "Invalid prompt source");
  if (p.teleprompter !== undefined)
    assert(typeof p.teleprompter.on === "boolean" && Number.isInteger(p.teleprompter.wpm) && p.teleprompter.wpm >= 80 && p.teleprompter.wpm <= 240, "Invalid teleprompter setting");
  for (const a of p.assets) {
    assert(
      time(a.duration) &&
        typeof a.path === "string" &&
        typeof a.name === "string",
      "Invalid media asset",
    );
    assert(["video", "audio", "image"].includes(a.kind), "Invalid asset kind");
    if(a.linked)assert(typeof a.linked.rootId==="string"&&typeof a.linked.relative==="string"&&!a.linked.relative.startsWith("/")&&!a.linked.relative.split(/[\\/]/).includes("..")&&typeof a.linked.realPath==="string"&&time(a.linked.size)&&Number.isFinite(a.linked.mtimeMs)&&/^[a-f0-9]{64}$/.test(a.linked.hash),"Invalid linked media identity");
    assert(a.originalPath === undefined || (typeof a.originalPath === "string" && a.originalPath.length < 32768 && !a.originalPath.includes("\0")), "Invalid source provenance");
    if (a.speech) {
      assert(
        a.speech.version === 1 &&
          ["conservative-energy", "silero-vad"].includes(a.speech.method) &&
          time(a.speech.duration),
        "Invalid speech analysis",
      );
      for (const ranges of [a.speech.quiet, a.speech.activity]) {
        assert(Array.isArray(ranges), "Invalid speech ranges");
        for (const [i, r] of ranges.entries())
          assert(
            time(r.start) &&
              time(r.end) &&
              r.end > r.start &&
              r.end <= a.speech.duration &&
              (i === 0 || r.start >= ranges[i - 1].end),
            "Invalid speech range",
          );
      }
    }
  }
  for (const m of p.motions) {
    assert(m.parameters && typeof m.parameters === "object" && !Array.isArray(m.parameters),"Invalid motion parameters");
    for(const value of Object.values(m.parameters)) assert(["string","number","boolean"].includes(typeof value) && (typeof value!=="number" || Number.isFinite(value)),"Invalid motion parameter value");
    if(m.package) {
      assert(/^[a-zA-Z0-9-]+$/.test(m.package.id) && Array.isArray(m.package.files) && Array.isArray(m.package.variables),"Invalid motion package");
      for(const f of m.package.files) assert(typeof f.path==="string" && !f.path.startsWith("/") && !f.path.split(/[\\/]/).includes("..") && /^[a-f0-9]{64}$/.test(f.hash) && (f.libraryHash === undefined || /^[a-f0-9]{64}$/.test(f.libraryHash)) && time(f.bytes),"Invalid motion dependency");
      for(const [key,value] of Object.entries(m.parameters)) {
        const d=m.package.variables.find(d=>d.id===key);assert(d,"Unknown component variable: "+key);
        assert(d.type==="number" ? typeof value==="number" : d.type==="boolean" ? typeof value==="boolean" : typeof value==="string","Invalid variable type: "+key);
        if(d.type==="enum")assert(d.options?.some(o=>o.value===value),"Invalid variable option: "+key);
      }
    }
    if(m.media) for(const media of m.media) {
      assert(m.package?.files.some(f=>f.path===media.path),"Embedded media must be pinned");
      assert(time(media.start)&&time(media.in)&&time(media.duration)&&media.rate>=.25&&media.rate<=4&&media.volume>=0&&media.volume<=1,"Invalid embedded media timing or gain");
      for(const value of [media.fadeIn,media.fadeOut,media.fadeOffset,media.fadeDuration])assert(value===undefined||time(value),"Invalid embedded fade timing");
    }
    assert(
      m.engine === "hyperframes/1" && time(m.duration) && m.duration > 0,
      "Invalid composition",
    );
    assert(
      typeof m.source === "string" && m.source.length <= (m.package ? 8_000_000 : 2_000_000),
      "Invalid composition source",
    );
  }
  for (const c of p.clips) {
    if (c.sourceStream !== undefined) {
      assert(["picture", "audio"].includes(c.sourceStream) &&
        p.assets.some(a => a.id === c.assetId && a.kind === "video" && a.hasAudio),
        "Separated streams require a video with embedded audio");
      assert(p.tracks.some(t => t.id === c.trackId && (t.kind === "audio") === (c.sourceStream === "audio")),
        "Place a separate audio stream on an audio track and its picture on a visual track");
    }
    checkEffects(p, c, (m) => assert(false, m) as never);
    if(c.punch){const v=c.punch;assert(time(v.at)&&time(v.duration)&&v.duration>0&&v.scale>=1&&v.scale<=4&&v.originX>=0&&v.originX<=1&&v.originY>=0&&v.originY<=1&&[undefined,"linear","power3.out"].includes(v.easing)&&(v.returnAt===undefined || (time(v.returnAt)&&v.returnAt>=v.at+v.duration)),"Invalid punch-in");}
    if(c.bindings){
      assert(c.motionId && Array.isArray(c.bindings)&&c.bindings.length<=100,"Bindings require a motion clip");
      assert(!c.bindings.length || !p.motions.find(m=>m.id===c.motionId)?.media?.length,"Transcript-bound graphics require media on normal tracks. Embedded media still supports explicit variable edits.");
      for(const b of c.bindings){const m=p.motions.find(m=>m.id===c.motionId);assert(typeof b.variable==="string"&&Object.hasOwn(m?.parameters||{},b.variable)&&["word","transcript"].includes(b.kind),"Invalid variable binding");assert(b.kind!=="word" || (typeof b.wordId==="string"&&typeof b.instanceId==="string"),"Word binding needs an occurrence and word ID");assert(b.offset===undefined || Number.isSafeInteger(b.offset),"Invalid cue offset");}
      for(const b of c.bindings){const value=p.motions.find(m=>m.id===c.motionId)!.parameters[b.variable];assert(b.index===undefined||(Number.isInteger(b.index)&&b.index>=0&&b.index<100&&b.kind==="word"&&typeof value==="string"),"Cue index requires a comma-separated string variable");assert(b.kind==="transcript"?typeof value==="string":b.index!==undefined||typeof value==="number","Binding does not match the variable type");}
    }
    const embedded=p.motions.find(m=>m.id===c.motionId)?.media || [];
    assert(embedded.every(media=>(c.speed??1)*media.rate>=.25&&(c.speed??1)*media.rate<=4),"Combined clip and embedded-media speed must be 0.25–4×");
    for (const fade of [c.fadeIn,c.fadeOut]) assert(fade === undefined || (time(fade) && fade <= 600_000_000), "Fade must be between zero and 600 seconds");
    assert(
      time(c.start) && time(c.in) && time(c.duration) && c.duration > 0,
      "Invalid clip timing",
    );
    assert(
      p.tracks.some((t) => t.id === c.trackId),
      "Unknown track",
    );
    if (c.adjust) {
      // An Adjust item: only effects, on a graphics lane, changing everything below it.
      assert(c.adjust === true && !c.assetId && !c.motionId && p.tracks.some((t) => t.id === c.trackId && t.kind === "motion"),
        "An Adjust item sits on a graphics lane with no media");
      continue;
    }
    assert(
      !!c.assetId !== !!c.motionId,
      "Clip needs exactly one media or composition source",
    );
    const source = c.assetId
      ? p.assets.find((a) => a.id === c.assetId)
      : p.motions.find((m) => m.id === c.motionId);
    assert(source, "Missing clip source");
    assert(
      ("kind" in source && source.kind === "image") ||
        c.in + Math.round(c.duration * (c.speed ?? 1)) <= source.duration + 1,
      "Clip extends past its source",
    );
    assert(
      Object.values(c.rect).every(Number.isFinite) &&
        c.rect.width > 0 &&
        c.rect.height > 0 &&
        c.rect.width <= 4 &&
        c.rect.height <= 4 &&
        Math.abs(c.rect.x) <= 4 &&
        Math.abs(c.rect.y) <= 4,
      "Invalid layout",
    );
    assert(
      Number.isFinite(c.speed ?? 1) &&
        (c.speed ?? 1) >= 0.25 &&
        (c.speed ?? 1) <= 4,
      "Speed must be 0.25× to 4×",
    );
    assert(c.freePlacement == null || typeof c.freePlacement === "boolean", "Invalid placement");
    if (c.appearance) {
      assert([undefined,"all","top"].includes(c.appearance.corners),"Invalid corner mask");
      assert(
        [undefined, "rectangle", "circle", "rounded"].includes(
          c.appearance.shape,
        ),
        "Invalid clip shape",
      );
      assert(
        [
          undefined,
          "none",
          "window",
          "browser",
          "macbook",
          "iphone",
          "ipad",
          "android",
        ].includes(c.appearance.frame),
        "Invalid frame",
      );
    }
    if (c.transition)
      assert(
        [
          "fade",
          "slide-left",
          "slide-right",
          "slide-up",
          "slide-down",
          "wipe-left",
          "wipe-right",
        ].includes(c.transition.kind) &&
          time(c.transition.duration) &&
          c.transition.duration > 0 &&
          c.transition.duration <= ticks(5),
        "Invalid transition",
      );
    if (c.needsSync !== undefined)
      assert(
        !!c.motionId && Array.isArray(c.needsSync) && c.needsSync.length >= 1 && c.needsSync.length <= 50 &&
          c.needsSync.every((n) => n && time(n.at) && time(n.duration) && n.duration > 0 &&
            (n.cutId === undefined || typeof n.cutId === "string")),
        "Invalid needsSync",
      );
    if (c.crop)
      assert(
        Object.values(c.crop).every(Number.isFinite) &&
          c.crop.x >= 0 &&
          c.crop.y >= 0 &&
          c.crop.width >= 0.02 &&
          c.crop.height >= 0.02 &&
          c.crop.x + c.crop.width <= 1.000001 &&
          c.crop.y + c.crop.height <= 1.000001,
        "Invalid source crop",
      );
    assert(
      Number.isFinite(c.volume) && c.volume >= 0 && c.volume <= 4,
      "Invalid volume",
    );
    if (c.denoise !== undefined) {
      const d = c.denoise, voice = p.assets.find(a => a.id === d?.voiceId);
      assert(d && typeof d.enabled === "boolean" && Number.isInteger(d.percent) && d.percent >= 1 && d.percent <= 100 &&
        (d.agent === undefined || typeof d.agent === "string") && c.sourceStream !== "picture" && c.assetId &&
        voice?.kind === "audio" && voice.hasAudio && voice.processed?.stem === "voice" &&
        voice.processed.action === "denoise" && voice.processed.sourceId === c.assetId, "Invalid denoise mix");
    }
    assert(c.fit === "cover" || c.fit === "contain", "Invalid fit");
  }
  for (const w of p.transcript)
    assert(
      p.assets.some((a) => a.id === w.assetId) &&
        time(w.start) &&
        time(w.end) &&
        w.end > w.start &&
        (w.timingUncertain===undefined||typeof w.timingUncertain==="boolean") &&
        typeof w.text === "string",
      "Invalid transcript timing",
    );
  for (const note of p.reviews || []) validateReview(note, p);
  for (const c of p.comments) {
    assert(
      time(c.time) && typeof c.text === "string" && c.text.length <= 10000,
      "Invalid comment",
    );
    if (c.point)
      assert(
        [c.point.x, c.point.y].every(
          (v) => Number.isFinite(v) && v >= 0 && v <= 1,
        ),
        "Invalid comment position",
      );
  }
}
export function linkedClips(p: Project, c: Clip): Clip[] {
  return c.linkId ? p.clips.filter((v) => v.linkId === c.linkId) : [c];
}
/** The first start at or after `at` where `length` fits between the given clips. */
export function freeSpot(clips: Pick<Clip, "start" | "duration">[], at: number, length: number) {
  let t = at;
  for (const c of [...clips].sort((a, b) => a.start - b.start)) {
    if (c.start + c.duration <= t) continue;
    if (c.start >= t + length) break;
    t = c.start + c.duration;
  }
  return t;
}
function assetClip(p: Project, assetId: string, start: number, roleTrack?: "video" | "camera", role?: LaneRole): Clip {
  const a = p.assets.find((x) => x.id === assetId);
  assert(a, "Asset not found");
  const explicitCamera = roleTrack === "camera" && a.kind === "video";
  const camera = explicitCamera || (roleTrack !== "video" && a.name.toLowerCase().includes("camera"));
  return {
    id: uid(),
    linkId: null,
    instanceId: uid(),
    trackId:
      a.kind === "audio" ? audioTrack(p, a, role) : camera ? "camera" : "video",
    assetId,
    name: a.name,
    start,
    in: 0,
    duration: a.kind === "image" ? ticks(5) : a.duration,
    rect: explicitCamera ? fullRect() : camera ? { x: 0.73, y: 0.68, width: 0.24, height: 0.28 } : fullRect(),
    fit: camera ? "cover" : "contain",
    volume: 1,
    muted: false,
  };
}
/** Keep caption timing attached to the source interval of its exact clip occurrence. */
function remapSourceCaptions(
  p: Project,
  before: Clip[],
  lineage: Map<string, string[]>,
) {
  const bindings = transcriptBindings(p);
  const was = new Map(before.map((c) => [c.id, c])), now = new Map(p.clips.map((c) => [c.id, c]));
  p.captions = (p.captions || []).flatMap((caption) => {
    const old = caption.clipId ? was.get(caption.clipId) : undefined;
    if (!old?.assetId || (bindings.get(old.assetId) ?? old.assetId) !== caption.assetId) return [caption];
    const ids = lineage.get(old.id) || [old.id];
    const next = ids.flatMap((id) => now.get(id) ?? []);
    if (
      next.length === 1 &&
      next[0].id === old.id &&
      next[0].start === old.start &&
      next[0].in === old.in &&
      next[0].duration === old.duration &&
      (next[0].speed ?? 1) === (old.speed ?? 1)
    )
      return [caption];
    const sourceStart = old.in + (caption.start - old.start) * (old.speed ?? 1);
    const sourceEnd =
      old.in +
      (caption.start + caption.duration - old.start) * (old.speed ?? 1);
    const result: Caption[] = [];
    for (const clip of next) {
      const rate = clip.speed ?? 1;
      const start = Math.max(sourceStart, clip.in),
        end = Math.min(sourceEnd, clip.in + clip.duration * rate);
      if (end <= start) continue;
      const mappedStart = clip.start + Math.round((start - clip.in) / rate);
      const mappedEnd = Math.min(
        clip.start + clip.duration,
        clip.start + Math.round((end - clip.in) / rate),
      );
      if (mappedEnd <= mappedStart) continue;
      result.push({
        ...caption,
        id: result.length ? uid() : caption.id,
        clipId: clip.id,
        instanceId: clip.instanceId,
        start: mappedStart,
        duration: mappedEnd - mappedStart,
      });
    }
    return result;
  });
}
/** Ripple edits already changed timeline time; only bind/split cues at new clip edges. */
function bindCutCaptions(p: Project, lineage: Map<string, string[]>) {
  p.captions = (p.captions || []).flatMap((caption) => {
    if (!caption.clipId || !lineage.has(caption.clipId)) return [caption];
    const clips = lineage
      .get(caption.clipId)!
      .flatMap((id) => p.clips.filter((c) => c.id === id));
    const result: Caption[] = [];
    for (const clip of clips) {
      const start = Math.max(caption.start, clip.start);
      const end = Math.min(
        caption.start + caption.duration,
        clip.start + clip.duration,
      );
      if (end > start)
        result.push({
          ...caption,
          id: result.length ? uid() : caption.id,
          clipId: clip.id,
          instanceId: clip.instanceId,
          start,
          duration: end - start,
        });
    }
    return result;
  });
}
/** Merge `left` with the clip after it when both continue the same recording (all linked sources). */
function joinClips(p: Project, left: Clip, lineage?: Map<string, string[]>) {
  const pairs = joinPairs(p, left);
  assert(pairs, "Only clips that continue the same recording can be joined");
  const gone = new Map(pairs.map(([l, r]) => [r.id, l]));
  for (const [l, r] of pairs) {
    l.duration += r.duration; lineage?.set(r.id, [l.id]);
    // Effects of both halves stay (a split keeps the same ids on both).
    const more = (r.effects ?? []).filter((e) => !l.effects?.some((x) => x.id === e.id));
    if (more.length) l.effects = [...(l.effects ?? []), ...more].sort((a, b) => a.from - b.from);
  }
  p.clips = p.clips.filter((c) => !gone.has(c.id));
  for (const cue of p.captions || []) {
    const l = cue.clipId ? gone.get(cue.clipId) : undefined;
    if (l) { cue.clipId = l.id; cue.instanceId = l.instanceId; }
  }
}
/** Ripple trim of a main-footage clip edge by `delta` (start edge: + shortens; end edge: − shortens). Shortening is a
 * ripple cut of the trimmed part. Growing opens time at the edge; if a cut made at that joint continues this clip's
 * source, it is brought back first and the unwanted rest cut again, so graphics and Bring back stay right. */
function rippleTrim(p: Project, c: Clip, group: Clip[], edge: "start" | "end", delta: number) {
  const rate = (v: Clip) => v.speed ?? 1;
  const end = c.start + c.duration;
  if (edge === "end" && delta < 0) return cut(p, end + delta, end, true);
  if (edge === "start" && delta > 0) return cut(p, c.start, c.start + delta, true);
  const grow = Math.abs(delta), at = edge === "end" ? end : c.start;
  const record = (p.removedMedia || []).find((r) => !r.parentId && r.ripple && !r.joinConflict && Math.abs(r.at - at) <= 2 &&
    r.clips.some((s) => s.assetId === c.assetId && !s.motionId && (edge === "end"
      ? s.start === 0 && Math.abs(s.in - (c.in + Math.round(c.duration * rate(c)))) <= 2
      : s.start + s.duration === r.duration && Math.abs(s.in + Math.round(s.duration * rate(s)) - c.in) <= 2)));
  if (record) {
    const length = record.duration, before = new Set(p.clips.map((x) => x.id));
    const layouts = copy(p.layouts), records = new Set((p.removedMedia || []).map((r) => r.id));
    restoreMedia(p, record.id);
    const back = p.clips.find((x) => !before.has(x.id) && x.assetId === c.assetId && !x.motionId && x.trackId === c.trackId);
    // Keep only `grow` of what came back, next to the clip (the rest stays a cut at the new joint).
    if (grow < length) {
      if (edge === "end") cut(p, at + grow, at + length, true);
      else cut(p, at, at + length - grow, true);
    }
    // The clip and what came back are one recording again: merge them.
    const first = p.clips.find((x) => x.id === (edge === "end" ? c.id : back?.id));
    const pairs = first && joinPairs(p, first);
    if (first && pairs) {
      // The dragged clip (and its linked clips) keep their IDs: selection, captions and thumbnails stay with them.
      const ids = pairs.map(([l, r]) => [l, l.id, r.id, r.linkId] as const);
      joinClips(p, first);
      if (edge === "start") for (const [l, old, id, linkId] of ids) {
        l.id = id; l.linkId = linkId;
        for (const cue of p.captions || []) if (cue.clipId === old) cue.clipId = id;
      }
    }
    // What came back takes the dragged clip's layout, and so does the rest if it is brought back later.
    p.layouts = openLayouts(p, layouts, at, Math.min(grow, length), edge);
    const rest = p.removedMedia?.find((r) => !r.parentId && !records.has(r.id));
    if (rest) {
      const edgeAt = layoutJoint(p.layouts, rest.at, p.canvas.fps);
      const own = p.layouts.find((l) => edge === "start" ? l.start <= edgeAt && l.start + l.duration > edgeAt : l.start < edgeAt && l.start + l.duration >= edgeAt);
      rest.layouts = [];
      rest.pinned = [...(rest.pinned || []).filter((o) => o.kind !== "layout"), ...(own ? [{ kind: "layout" as const, id: own.id,
        start: own.start - rest.at, duration: own.duration + rest.duration, after: { start: own.start - rest.at, duration: own.duration } }] : [])];
      if (!rest.pinned.length) delete rest.pinned;
    }
    const now = p.clips.find((x) => x.id === c.id) ?? first;
    if (grow > length && now) rippleTrim(p, now, linkedClips(p, now), edge, edge === "end" ? grow - length : length - grow);
    return;
  }
  rippleInsert(p, at, grow, new Set(group.map((v) => v.id)), edge);
  for (const v of group) {
    if (edge === "start") v.in -= Math.round(grow * rate(v));
    v.duration += grow;
  }
}
function cut(p: Project, start: number, end: number, ripple: boolean) {
  assert(time(start) && time(end) && end > start, "Invalid cut range");
  assert(typeof ripple === "boolean", "cutRange requires ripple. Use true to close the gap or false to leave it open.");
  // Graphics/overlays (and, in a ripple cut, layout sections) are pinned to their words: kept whole or shrunk to one
  // piece, never sliced. Bring back restores the ones a cut moved or shrank.
  const plans = new Map<string, Clip[]>();
  for (const c of p.clips) {
    if (!pinnedClip(p, c) || c.start + c.duration <= start || c.start >= end) continue;
    const plan = cutPinnedClip(c, start, end, ripple);
    if (plan) plans.set(c.id, plan);
  }
  trimPinnedTails(p, plans, start, end, ripple);
  const record = rememberCut(p, start, end, ripple, (c) => plans.has(c.id), ripple);
  if (ripple) tagNeedsSync(p, plans, start, end, record.id);
  const pinned: PinnedRestore[] = [];
  const note = (kind: PinnedRestore["kind"], before: { id: string; start: number; duration: number; in?: number },
    after: { start: number; duration: number; in?: number }, withIn: boolean) => {
    if (before.start === after.start && before.duration === after.duration && (!withIn || before.in === after.in)) return;
    pinned.push({ kind, id: before.id, start: before.start - start, duration: before.duration,
      ...(withIn ? { in: before.in } : {}),
      after: { start: after.start - start, duration: after.duration, ...(withIn ? { in: after.in } : {}) } });
  };
  if (ripple) {
    const before = p.layouts || [];
    p.layouts = before.flatMap((l) => cutPinnedLayout(l, start, end));
    for (const l of before) {
      const next = p.layouts.find((n) => n.id === l.id);
      if (next && (l.start < end && l.start + l.duration > start)) note("layout", l, next, false);
    }
  } else cutLayouts(p, start, end, ripple);
  for (const c of p.clips) {
    const next = plans.get(c.id)?.[0];
    if (next) note("clip", c, next, !c.motionId);
  }
  if (pinned.length) record.pinned = pinned;
  // Only a group spanning the cut needs a new right-hand identity. Moving
  // a whole group must preserve its links, including across receipt undo.
  const splitLinks = new Set(p.clips.filter(c => c.start < start).map(c => c.linkId));
  const rightLinks = new Map<string, string>();
  const lineage = new Map<string, string[]>();
  const rightLink = (c: Clip) => {
    if (!c.linkId || !splitLinks.has(c.linkId)) return c.linkId;
    if (!rightLinks.has(c.linkId)) rightLinks.set(c.linkId, uid());
    return rightLinks.get(c.linkId);
  };
  p.clips = p.clips.flatMap((c) => {
    const ce = c.start + c.duration;
    if (ce <= start) return [c];
    if (c.start >= end)
      return [
        {
          ...c,
          linkId: rightLink(c),
          start: c.start - (ripple ? end - start : 0),
        },
      ];
    const plan = plans.get(c.id);
    if (plan) return plan;
    const result: Clip[] = [];
    if (c.start < start) result.push({ ...c, duration: start - c.start });
    if (ce > end)
      result.push({
        ...c,
        id: result.length ? uid() : c.id,
        linkId: rightLink(c),
        start: ripple ? start : end,
        in: c.in + Math.round((end - c.start) * (c.speed ?? 1)),
        duration: ce - end,
      });
    lineage.set(
      c.id,
      result.map((clip) => clip.id),
    );
    return result;
  });
  p.captions = (p.captions || []).flatMap((c) => {
    const ce = c.start + c.duration;
    if (ce <= start) return [c];
    if (c.start >= end)
      return [{ ...c, start: c.start - (ripple ? end - start : 0) }];
    const before = Math.max(0, start - c.start),
      after = Math.max(0, ce - end);
    if (ripple)
      return before + after
        ? [{ ...c, start: Math.min(c.start, start), duration: before + after }]
        : [];
    return [
      ...(before ? [{ ...c, duration: before }] : []),
      ...(after
        ? [{ ...c, id: before ? uid() : c.id, start: end, duration: after }]
        : []),
    ];
  });
  bindCutCaptions(p, lineage);
  if (ripple)
    p.comments = p.comments.map((c) => ({
      ...c,
      time: c.time >= end ? c.time - (end - start) : Math.min(c.time, start),
    }));
}
export function wordRanges(
  p: Project,
  ids: string[],
): { start: number; end: number }[] {
  const bindings = transcriptBindings(p);
  const selected = new Set(ids),
    ranges: { start: number; end: number }[] = [];
  for (const c of p.clips) {
    if (c.sourceStream === "picture") continue;
    let run: { start: number; end: number } | undefined;
    const source = c.assetId && (bindings.get(c.assetId) ?? c.assetId);
    const words = p.transcript
      .filter((w) => w.assetId === source)
      .sort((a, b) => a.start - b.start);
    for (const w of words) {
      const start = Math.max(w.start, c.in),
        end = Math.min(w.end, c.in + c.duration * (c.speed ?? 1));
      if (end <= start) continue;
      if (!selected.has(w.id) && !selected.has(`${c.id}-${w.id}`)) {
        run = undefined;
        continue;
      }
      const mapped = {
        start: c.start + Math.round((start - c.in) / (c.speed ?? 1)),
        end: c.start + Math.round((end - c.in) / (c.speed ?? 1)),
      };
      if (run) run.end = Math.max(run.end, mapped.end);
      else {
        run = mapped;
        ranges.push(run);
      }
    }
  }
  ranges.sort((a, b) => a.start - b.start);
  const merged: typeof ranges = [];
  for (const r of ranges) {
    const last = merged.at(-1);
    if (last && r.start <= last.end) last.end = Math.max(last.end, r.end);
    else merged.push({ ...r });
  }
  return merged;
}
/** The spans a word cut removes: selected words with nothing else spoken between them are one span, so the
 * pauses between them (also across a clip boundary) go too and no sliver is left to cut again. */
export function wordCutRanges(p: Project, ids: string[]) {
  const ranges = wordRanges(p, ids);
  if (ranges.length < 2) return ranges;
  const selected = new Set(ids);
  const others = timelineTranscript(p).filter((w) => !selected.has(w.id) && !selected.has(w.key));
  const joined = [{ ...ranges[0] }];
  for (const r of ranges.slice(1)) {
    const last = joined.at(-1)!;
    if (others.some((w) => w.start < r.start && w.end > last.end)) joined.push({ ...r });
    else last.end = Math.max(last.end, r.end);
  }
  return joined;
}
type CueWord = ReturnType<typeof timelineTranscript>[number];
function captionWords(p: Project, words: CueWord[]) {
  // A cut can leave a few milliseconds of the adjacent word. Keep the
  // transcript intact for editing, but don't flash that word as a new cue.
  const sourceWords = new Map(p.transcript.map(w => [w.id, w]));
  const clips = new Map(p.clips.map(c => [c.id, c]));
  // Measure the whole contiguous source interval, then anchor the cue to its
  // longest visible piece. Each piece stays independently editable.
  return wordPieces(clips, words).filter(parts => {
    const source = sourceWords.get(parts[0].id);
    const first = clips.get(parts[0].clipId), last = clips.get(parts.at(-1)!.clipId);
    if (!source || !first || !last) return true;
    const overlap = Math.min(source.end, last.in + last.duration * (last.speed ?? 1))
      - Math.max(source.start, first.in);
    return overlap >= 100000 || overlap * 2 >= source.end - source.start;
  }).map(parts => parts.reduce((a, b) => b.end - b.start > a.end - a.start ? b : a));
}

export function captionSize(p: Project) {
  return p.captionSize ?? (p.captions?.length ? p.captions.reduce((n, c) => Math.max(n, c.wordIds?.length ?? 0), 1) : 3);
}

/** Match generated words by placement, including when the same source plays twice. A manual cue reserves its time. */
function captionCoverage(p: Project) {
  const ids = new Set<string>(), manual = (p.captions ?? []).filter(c => !c.wordIds);
  for (const c of p.captions ?? []) for (const id of c.wordIds ?? []) ids.add(c.clipId + "\0" + id);
  return (w: CueWord) => manual.some(c => c.start < w.end && c.start + c.duration > w.start)
    ? "manual" : ids.has(w.clipId + "\0" + w.id) ? "generated" : "empty";
}

export function captionGaps(p: Project, assetIds?: string[], index?: WordIndex) {
  const coverage = captionCoverage(p);
  const gaps: { start: number; end: number }[] = [];
  let last: typeof gaps[number] | undefined;
  for (const w of captionWords(p, timelineTranscript(p, assetIds, index))) {
    if (coverage(w) !== "empty") { last = undefined; continue; }
    if (last && w.start - last.end < 3_000_000) last.end = Math.max(last.end, w.end);
    else { last = { start: w.start, end: w.end }; gaps.push(last); }
  }
  return gaps;
}

function generateCaptions(p: Project, input: CueWord[], size: number, manual: Caption[], include?: (w: CueWord) => boolean): Caption[] {
  const words = captionWords(p, input);
  const reserved = (start: number, end: number) => manual.some(c => c.start < end && c.start + c.duration > start);
  const eligible = include ?? ((w: CueWord) => !reserved(w.start, w.end));
  const captions: Caption[] = [];
  const quietByClip = new Map(p.clips.map(c => [c.id, clipQuiet(p, c)]));
  for (let i = 0; i < words.length; ) {
    // Keep excluded words as boundaries so regrouping cannot span a deleted cue.
    if (!eligible(words[i])) { i++; continue; }
    const chunk = [words[i++]];
    while (
      i < words.length &&
      chunk.length < size &&
      eligible(words[i]) &&
      // An entire manual cue can sit in a pause without touching either word.
      !reserved(chunk.at(-1)!.end, words[i].start) &&
      words[i].start - chunk.at(-1)!.end < 450000 &&
      !quietByClip.get(words[i].clipId)?.some(q =>
        q.start < words[i].start && q.end > chunk.at(-1)!.start) &&
      words[i].clipId === chunk[0].clipId &&
      words[i].instanceId === chunk[0].instanceId &&
      words[i].assetId === chunk[0].assetId &&
      !/[.!?]$/.test(chunk.at(-1)!.text)
    )
      chunk.push(words[i++]);
    captions.push({
      id: uid(),
      clipId: chunk[0].clipId,
      assetId: chunk[0].assetId,
      instanceId: chunk[0].instanceId,
      text: chunk.map((w) => w.text).join(" "),
      wordIds: chunk.map(w => w.id),
      start: chunk[0].start,
      duration: Math.max(1, chunk.at(-1)!.end - chunk[0].start),
    });
  }
  return captions;
}

type CaptionEdit = Extract<Command, { type: "caption" }>;
function editCaption(p: Project, command: CaptionEdit) {
  const c = p.captions!.find((c) => c.id === command.id);
  assert(c, "Caption not found");
  for (const k of Object.keys(command.value))
    assert(
      ["text", "start", "duration"].includes(k),
      "Unsupported caption property",
    );
  Object.assign(c, command.value);
  delete c.wordIds;
  return c;
}

export function apply(
  project: Project,
  command: Command,
  expectedRevision: number,
): Project {
  assert(
    project.revision === expectedRevision,
    `Project changed: expected revision ${expectedRevision}, current ${project.revision}. Read it again before editing.`,
  );
  // Prepared only by the private pack service. Validate every native operation before
  // exposing a single project change, so a failed binding never leaves half a scene.
  if (command.type === "applyWalkthrough") {
    let next = apply(project, { type: "guidanceSelect", style: command.style, instructions: command.instructions }, expectedRevision);
    for (const { motion, start, rect } of command.graphics) {
      next = apply(next, { type: "motion", motion, start }, next.revision);
      const clip = next.clips.find(c => c.motionId === motion.id)!;
      next = apply(next, { type: "patch", id: clip.id, value: { rect } }, next.revision);
    }
    if (command.effect) next = apply(next, command.effect, next.revision);
    next.revision = expectedRevision + 1;
    validate(next);
    return next;
  }
  if (command.type === "batch") {
    assert(
      Array.isArray(command.commands) && command.commands.length >= 1 && command.commands.length <= 200,
      "Batch needs 1–200 commands",
    );
    // A transcript pass may change hundreds of cues. Copy the project once,
    // validating each intermediate cue. Keep per-edit remapping for reviews
    // and legacy captions whose source links can change as timing moves.
    if (!project.reviews?.length &&
        project.captions?.every(c => c.clipId && c.assetId) &&
        command.commands.every((sub): sub is CaptionEdit => sub?.type === "caption")) {
      const p = upgradeProject(project);
      for (const sub of command.commands) validateCaption(editCaption(p, sub));
      p.revision++;
      p.updatedAt = new Date().toISOString();
      validate(p);
      return p;
    }
    let cur = project;
    for (const sub of command.commands) {
      assert(
        sub && typeof sub === "object" && BATCHABLE_COMMANDS.has((sub as Command).type),
        "Batch only supports cutRange, cutWords, wordText, layoutAdd, layoutUpdate, restoreMedia, patch, caption, zoomRemove and effect/mask commands. Send other commands individually with the returned revision.",
      );
      cur = apply(cur, sub, cur.revision);
    }
    cur.revision = project.revision + 1;
    cur.updatedAt = new Date().toISOString();
    validate(cur);
    return cur;
  }
  const p = upgradeProject(project);
  const beforeClips = copy(p.clips);
  const followsFootage = ["patch", "speed", "speedRamp", "moveTake", "split", "remove", "removeTrack", "join"].includes(command.type);
  const beforePinned = followsFootage ? { clips: beforeClips, captions: copy(p.captions), layouts: copy(p.layouts) } : undefined;
  const captionLineage = new Map<string, string[]>();
  /** A ripple trim already moved captions, graphics and layouts (like a cut); the follow-up passes must not again. */
  let rippled = false;
  switch (command.type) {
    case "adjustAdd":
    case "effectAdd":
    case "effectUpdate":
    case "effectRemove":
    case "maskAdd":
    case "maskUpdate":
    case "maskRemove":
      applyEffectCommand(p, command, uid, (m) => assert(false, m) as never);
      break;
    case "background":
      applyBackground(p, command.clipId, command.style, command, uid, (m) => assert(false, m) as never);
      break;
    case "gradeSave":
    case "gradeApply":
    case "gradeRemove":
      editGrade(p, command, uid);
      break;
    case "lookSave":
      lookSave(p, command.clipId, command.name, (m) => assert(false, m) as never);
      break;
    case "lookApply":
      lookApply(p, command.name, command, uid, (m) => assert(false, m) as never);
      break;
    case "guidanceSelect":
      p.library = { ...p.library };
      if (command.style !== undefined) {
        if (command.style) p.library.style = copy(command.style);
        else delete p.library.style;
      }
      if (command.instructions !== undefined) p.library.instructions = copy(command.instructions);
      break;
    case "reviewDeleteComment":
    case "reviewBatch":
    case "reviewDelete":
    case "reviewSave":
    case "reviewStatus":
      applyReview(p, command);
      break;
    case "restoreMedia":
      restoreMedia(p, command.id);
      break;
    case "transcriptSpacing":
      assert(typeof command.key === "string" && command.key.length <= 512
        && /^[a-zA-Z0-9_:-]+$/.test(command.key), "Invalid transcript anchor");
      assert(typeof command.whitespace === "string" && /^[ \n\t]*$/.test(command.whitespace)
        && command.whitespace.length <= 2000, "Use spaces, tabs or line breaks");
      p.transcriptSpacing ??= {};
      if (command.whitespace === " ") delete p.transcriptSpacing[command.key];
      else p.transcriptSpacing[command.key] = command.whitespace;
      break;
    case "zoomAdd": {
      const z = command.zoom, a = p.assets.find((a) => a.id === z.assetId);
      assert(a?.kind === "video", "Add zooms to a screen recording");
      const zoom: Zoom = { id: z.id || uid(), assetId: z.assetId, start: z.start, end: z.end, level: z.level,
        focus: copy(z.focus), animation: z.animation || "smooth", origin: "manual" };
      // Zoom blocks are drawn on the Screen lane only. Anywhere else they would save and never show.
      assert(!p.clips.some((c) => c.assetId === z.assetId) || zoomPieces({ ...p, zooms: [zoom] }).length > 0,
        "This footage is not on the Screen lane, so a zoom block would never show. Use slowZoom {start,end,level} in timeline time, or effectAdd with type zoom on the clip");
      checkZoomChange(p, zoom);
      (p.zooms ||= []).push(zoom);
      p.zooms.sort((a, b) => a.start - b.start);
      break;
    }
    case "zoomUpdate": {
      const z = p.zooms?.find((z) => z.id === command.id);
      assert(z, "Zoom not found");
      for (const k of Object.keys(command.value))
        assert(["start", "end", "level", "focus", "animation"].includes(k), "Unsupported zoom property");
      Object.assign(z, copy(command.value));
      z.origin = "manual";
      delete z.why;
      checkZoomChange(p, z);
      p.zooms!.sort((a, b) => a.start - b.start);
      break;
    }
    case "zoomRemove": {
      const removed = p.zooms?.find(z => z.id === command.id);
      assert(removed, "Zoom not found");
      const info = browserInfo(p, removed.assetId);
      if (info) (info.omitted ??= []).push({start:removed.start,end:removed.end});
      p.zooms = p.zooms!.filter((z) => z.id !== command.id);
      break;
    }
    case "zoomSplit": {
      const z = p.zooms?.find((z) => z.id === command.id);
      assert(z, "Zoom not found");
      assert(time(command.at) && command.at > z.start && command.at < z.end, "Split must be inside the zoom");
      p.zooms!.push({ ...copy(z), id: uid(), start: command.at, origin: "manual" });
      z.end = command.at;
      z.origin = "manual";
      for (const v of p.zooms!) if (v.origin === "manual") delete v.why;
      p.zooms!.sort((a, b) => a.start - b.start);
      break;
    }
    case "zoomApplyAll": {
      const source = p.zooms?.find((z) => z.id === command.id);
      assert(source, "Zoom not found");
      for (const z of p.zooms!)
        if (z !== source && (z.level !== source.level || z.animation !== source.animation)) {
          z.level = source.level;
          z.animation = source.animation;
          z.origin = "manual";
          delete z.why;
        }
      p.zoomStyle = { ...p.zoomStyle, defaultLevel: source.level };
      break;
    }
    case "zoomAuto":
      if (command.range) assert(time(command.range.start) && time(command.range.end) && command.range.end > command.range.start, "Invalid range");
      applyAutoZooms(p, copy(command.candidates || []), uid, command.range);
      break;
    case "zoomStyle":
      for (const k of Object.keys(command.value))
        assert(["follow", "shrinkCamera", "hideCameraUnderCursor", "autoNewRecordings", "defaultLevel"].includes(k), "Unsupported zoom setting");
      p.zoomStyle = { ...p.zoomStyle, ...copy(command.value) };
      break;
    case "cursorStyle":
      if (command.value === null) delete p.cursorStyle;
      else {
        for (const k of Object.keys(command.value))
          assert(["visible", "size", "smoothing", "click", "hideWhenStill", "removeShakes"].includes(k), "Unsupported cursor setting");
        p.cursorStyle = { ...p.cursorStyle, ...copy(command.value) };
      }
      break;
    case "scene": {
      const name = typeof command.name === "string" ? command.name.trim() : "";
      assert(name.length > 0, "Scene name cannot be empty");
      assert(name.length <= 80, "Scene names are up to 80 characters");
      const scene = p.scenes!.find((s) => s.id === command.id);
      if (command.id) {
        assert(scene, "Scene not found");
        scene.name = name;
      } else p.scenes!.push({ id: uid(), name });
      break;
    }
    case "takeRename": {
      const take = p.takes.find((t) => t.id === command.id);
      assert(take, "Take not found");
      const name = typeof command.name === "string" ? command.name.trim() : "";
      assert(name.length > 0, "Take name cannot be empty");
      assert(name.length <= 80, "Take names are up to 80 characters");
      take.name = name;
      break;
    }
    case "takeArchive": {
      const take = p.takes.find((t) => t.id === command.id);
      assert(take, "Take not found");
      const scene = p.scenes!.find((s) => s.id === take.sceneId);
      assert(!command.archived || scene?.selectedTakeId !== take.id || !sceneSpan(p, scene), "Use another take first");
      if (command.archived) take.archived = true;
      else delete take.archived;
      break;
    }
    case "takeEditReset": {
      const take = p.takes.find((t) => t.id === command.takeId);
      assert(take, "Take not found");
      const scene = p.scenes!.find((s) => s.id === take.sceneId);
      assert(scene?.selectedTakeId !== take.id || !sceneSpan(p, scene), "This take is in the video; edit it on the timeline");
      delete take.edit;
      break;
    }
    case "moveScene":
      moveScene(p, command.id, command.index);
      break;
    case "sceneRemove": {
      const scene = p.scenes!.find((s) => s.id === command.id);
      assert(scene, "Scene not found");
      assert(!p.takes.some((t) => t.sceneId === scene.id), "Archive its takes first");
      assert(p.scenes!.length > 1, "A video keeps at least one scene");
      p.scenes = p.scenes!.filter((s) => s !== scene);
      break;
    }
    case "scenesSync": {
      const b = command.board;
      assert(b && typeof b.blockId === "string" && Array.isArray(b.rows) && b.rows.length <= 50, "Invalid scene board");
      for (const r of b.rows)
        assert(typeof r.rowId === "string" && /^[a-zA-Z0-9_-]{1,64}$/.test(r.rowId) && typeof r.spoken === "string" && r.spoken.length <= 2000 &&
          typeof (r.onScreen ?? "") === "string" && (r.onScreen ?? "").length <= 2000 && (r.name === undefined || (typeof r.name === "string" && r.name.length <= 2000)),
          "Invalid scene board row");
      // Nothing to change: no new revision, no undo step.
      if (!syncScenes(p, { blockId: b.blockId, nameColumn: !!b.nameColumn, rows: b.rows.map((r) => ({ ...r, number: String(r.number ?? ""), onScreen: r.onScreen ?? "" })) }))
        return project;
      break;
    }
    case "recordingDefault":
    case "recordingCustom":
    case "recordingTemplate":
    case "materialLayout":
    case "takeLayout":
      changeRecordingLayout(p, command);
      break;
    case "teleprompter": {
      const wpm = command.wpm ?? p.teleprompter?.wpm ?? 150;
      assert(Number.isInteger(wpm) && wpm >= 80 && wpm <= 240, "Teleprompter speed is 80 to 240 words a minute");
      assert(command.on === undefined || typeof command.on === "boolean", "Invalid teleprompter setting");
      p.teleprompter = { ...p.teleprompter, on: command.on ?? p.teleprompter?.on ?? false, wpm };
      if (command.text !== undefined) p.teleprompter.text = command.text;
      if (command.source !== undefined) p.teleprompter.source = command.source;
      break;
    }
    case "restoreChunkTake": {
      const take = p.takes.find(t => t.id === command.takeId);
      assert(take, "Take not found");
      const scene = p.scenes!.find(s => s.id === take.sceneId);
      assert(scene, "Recording target unavailable");
      const previous = p.takes.find(t => t.id === scene.selectedTakeId);
      delete take.archived;
      useTakeInPlace(p, take, (id, start) => assetClip(p, id, start), duration(p));
      if (previous && previous !== take) previous.archived = true;
      break;
    }
    case "useTake": {
      const take = p.takes.find((t) => t.id === command.takeId);
      assert(take, "Take not found");
      const scene = p.scenes!.find((s) => s.id === take.sceneId);
      assert(scene, "Scene not found");
      if (command.start === undefined) {
        useTakeInPlace(p, take, (id, start) => assetClip(p, id, start), duration(p));
        break;
      }
      const at = command.start;
      assert(time(at), "Invalid insertion time");
      const instanceId = uid();
      p.clips.push(
        ...take.assetIds.map((id) => {
          const a = p.assets.find((a) => a.id === id)!;
          return {
            ...assetClip(p, id, at + (a.offset || 0)),
            instanceId,
            linkId: instanceId,
          };
        }),
      );
      const placed = p.clips.filter(c=>c.instanceId===instanceId);
      placeRecordingLayout(p,take.recordingLayoutId,placed,at,Math.max(...placed.map(c=>c.start+c.duration)));
      break;
    }
    case "moveTake": {
      const take = p.takes.find((t) => t.id === command.takeId);
      assert(take, "Take not found");
      const first = p.clips
        .filter((c) => c.assetId && take.assetIds.includes(c.assetId))
        .sort((a, b) => a.start - b.start)[0];
      assert(first?.instanceId, "Add the take to the timeline first");
      const blocks = [
        ...new Set(p.clips.map((c) => c.instanceId).filter(Boolean)),
      ]
        .map((id) => {
          const clips = p.clips.filter((c) => c.instanceId === id);
          return {
            id,
            start: Math.min(...clips.map((c) => c.start)),
            end: Math.max(...clips.map((c) => c.start + c.duration)),
          };
        })
        .sort((a, b) => a.start - b.start);
      const i = blocks.findIndex((b) => b.id === first.instanceId),
        j = i + (command.direction === "earlier" ? -1 : 1);
      assert(blocks[j], "No adjacent take in that direction");
      const left = blocks[Math.min(i, j)],
        right = blocks[Math.max(i, j)];
      assert(
        left.end <= right.start,
        "Overlapping takes must be moved on the timeline",
      );
      const leftShift = right.end - left.end,
        rightShift = left.start - right.start;
      for (const c of p.clips) {
        if (c.instanceId === left.id) c.start += leftShift;
        else if (c.instanceId === right.id) c.start += rightShift;
      }
      break;
    }
    case "sound":
      applySound(p, command);
      break;
    case "audioApply": {
      const voice = p.assets.find(a => a.id === command.voiceId);
      assert(voice?.kind === "audio" && voice.processed?.stem === "voice", "Choose a processed voice asset");
      assert(Array.isArray(command.clipIds) && command.clipIds.length, "Choose clips to clean");
      const selected = new Set(command.clipIds);
      const lane = { id: uid(), kind: "audio" as const, name: "Voice", role: "voice" as const };
      for (const id of selected) {
        const c = p.clips.find(v => v.id === id);
        assert(c && c.assetId === voice.processed.sourceId && c.sourceStream !== "picture", "Voice belongs to another source");
        assert(!c.muted && !p.tracks.find(t => t.id === c.trackId)?.muted, "Original is muted. Check for an existing voice first.");
        const audio = assetClip(p, voice.id, c.start);
        c.linkId ??= uid();
        Object.assign(audio, {trackId:lane.id, in:c.in, duration:c.duration, speed:c.speed, linkId:c.linkId,
          instanceId:c.instanceId, volume:c.volume, fadeIn:c.fadeIn, fadeOut:c.fadeOut});
        c.muted = true;
        // Captions follow the audible occurrence while keeping their original word IDs.
        for (const cue of p.captions ?? []) if (cue.clipId === c.id) cue.clipId = audio.id;
        p.clips.push(audio);
      }
      p.tracks.push(lane);
      break;
    }
    case "separateAudio": {
      const picture = p.clips.find(c => c.id === command.id);
      const source = p.clips.find(c => c.id === command.sourceId);
      assert(picture && source && p.tracks.some(t => t.id === picture.trackId && t.kind !== "audio"), "Choose a picture clip");
      if (picture !== source) {
        assert(source.linkId && source.linkId === picture.linkId && p.tracks.some(t => t.id === source.trackId && t.kind === "audio"), "Audio is not linked to this picture");
        source.linkId = null;
        break;
      }
      assert(!picture.sourceStream && p.assets.some(a => a.id === picture.assetId && a.kind === "video" && a.hasAudio), "This clip has no embedded audio to separate");
      const track = p.tracks.find(t => t.id === "audio");
      assert(track?.kind === "audio", "Audio track missing");
      const audio: Clip = { ...copy(picture), id: uid(), trackId: track.id, sourceStream: "audio", linkId: null,
        muted: picture.muted || !!p.tracks.find(t => t.id === picture.trackId)?.muted };
      // Keep a detached source audible even when the generic audio lane is muted.
      if (track.muted) {
        let dest = p.tracks.find(t => t.kind === "audio" && t.id.startsWith("separated-") && !t.muted);
        if (!dest) { dest = { id: "separated-" + uid(), name: "Separated audio", kind: "audio" }; p.tracks.push(dest); }
        audio.trackId = dest.id;
      }
      delete picture.denoise;
      picture.sourceStream = "picture";
      p.clips.push(audio);
      for (const cue of p.captions || []) if (cue.clipId === picture.id && cue.wordIds) cue.clipId = audio.id;
      break;
    }
    case "link": {
      const clips = p.clips.filter((c) => command.ids.includes(c.id));
      assert(clips.length > 0, "Select clips first");
      const all = new Set(clips.flatMap((c) => linkedClips(p, c)));
      const id = command.linked ? uid() : null;
      for (const c of all) c.linkId = id;
      break;
    }
    case "track": {
      const track = p.tracks.find((t) => t.id === command.id);
      assert(track, "Track not found");
      for (const key of Object.keys(command.value))
        assert(
          ["name", "muted", "hidden", "role"].includes(key),
          "Invalid track property",
        );
      if (command.value.name !== undefined)
        assert(command.value.name.trim().length > 0, "Enter a track name");
      if (command.value.role !== undefined)
        assert(track.kind === "audio" && LANE_ROLES.includes(command.value.role), "Sound lanes are voice, music or sfx");
      Object.assign(track, command.value);
      if (command.index !== undefined) {
        assert(
          Number.isInteger(command.index) &&
            command.index >= 0 &&
            command.index < p.tracks.length,
          "Invalid track order",
        );
        p.tracks = p.tracks.filter((t) => t !== track);
        p.tracks.splice(command.index, 0, track);
      }
      break;
    }
    case "moveTrack": {
      const track = p.tracks.find((t) => t.id === command.id);
      assert(track, "Track not found");
      assert(Number.isInteger(command.by) && command.by !== 0, "Choose how far to move the lane");
      const to = moveTarget(p, command.id, command.by);
      assert(to >= 0, command.by > 0 ? "This lane is already in front" : "This lane is already at the back");
      p.tracks = p.tracks.filter((t) => t !== track);
      p.tracks.splice(to, 0, track);
      break;
    }
    case "removeTrack": {
      const track = p.tracks.find((t) => t.id === command.id);
      assert(track, "Track not found");
      assert(
        !["video", "camera", "audio", "microphone", "system-audio"].includes(
          track.id,
        ),
        "Source tracks can be hidden, but not deleted",
      );
      p.clips = p.clips.filter((c) => c.trackId !== track.id);
      p.tracks = p.tracks.filter((t) => t !== track);
      break;
    }
    case "wordText": {
      const word = p.transcript.find((w) => w.id === command.id);
      assert(word, "Word not found");
      assert(
        typeof command.text === "string" &&
          command.text.trim().length > 0 &&
          command.text.length <= 500,
        "Enter transcript text",
      );
      word.text = command.text.trim();
      for (const caption of p.captions || []) {
        if (caption.wordIds?.includes(word.id))
          caption.text = caption.wordIds.map(id => p.transcript.find(w => w.id === id)?.text || "").join(" ").trim();
      }
      break;
    }
    case "overlayTrack": {
      const id = uid();
      const at = p.tracks.findLastIndex((t) => t.kind === "motion");
      p.tracks.splice(at + 1, 0, {
        id,
        name:
          command.name?.trim() ||
          `Overlay ${p.tracks.filter((t) => t.kind === "motion").length + 1}`,
        kind: "motion",
      });
      break;
    }
    case "captions": {
      const words = timelineTranscript(
        p,
        command.assetIds || (command.assetId ? [command.assetId] : undefined),
      );
      assert(words.length, "Transcribe a source on the timeline first");
      const size = command.wordsPerCaption ?? (command.mode ? captionSize(p) : 1);
      assert(
        Number.isInteger(size) && size >= 1 && size <= 12,
        "Use 1 to 12 words per caption",
      );
      const { mode, range } = command;
      assert(mode === undefined || mode === "fill" || mode === "regroup", "Unknown caption mode");
      assert(range === undefined || (mode === "fill" && range && time(range.start) && time(range.end) && range.start < range.end),
        "Use a timeline range to fill a caption gap");
      const coverage = captionCoverage(p);
      const bindings = transcriptBindings(p);
      const scope = (command.assetIds ?? (command.assetId ? [command.assetId] : undefined))?.map(id => bindings.get(id) ?? id);
      const outsideScope = (c: Caption) => scope && c.assetId && !scope.includes(c.assetId);
      const manual = (p.captions ?? []).filter(c => !c.wordIds && (mode || command.preserveManual || outsideScope(c)));
      const captions = generateCaptions(p, words, size, manual, mode ? w =>
        (!range || (w.start < range.end && w.end > range.start)) &&
        coverage(w) === (mode === "fill" ? "empty" : "generated") : undefined);
      assert(captions.length || mode === "regroup", mode === "fill" ? "No missing captions here" :
        "Only short word fragments remain. Extend the cut to include speech.");
      p.captionSize = size;
      const rebuilt = new Set(captions.map(c => c.clipId));
      const kept = (p.captions || []).filter(c => mode === "fill" || (mode === "regroup" && !rebuilt.has(c.clipId)) ||
        outsideScope(c) || ((mode || command.preserveManual) && !c.wordIds));
      p.captions = [...kept, ...captions].sort((a,b)=>a.start-b.start);
      p.captionsEnabled = true;
      break;
    }
    case "caption":
      editCaption(p, command);
      break;
    case "removeCaption":
      p.captions = p.captions!.filter((c) => c.id !== command.id);
      break;
    case "captionsEnabled":
      p.captionsEnabled = !!command.enabled;
      break;
    case "layoutBackgroundReset": {
      const layout = p.layouts?.find((l) => l.id === command.id);
      assert(layout, "Layout not found");
      delete layout.recordingLayoutId;
      delete layout.background;
      delete layout.backdrop;
      delete layout.backgroundAssetId;
      delete layout.wallpaperId;
      delete layout.gradient;
      delete layout.wallpaperSet;
      break;
    }
    case "layoutAdd": {
      assert(command.layout && typeof command.layout === "object" && !Array.isArray(command.layout), "Use layoutAdd with layout containing start, duration and kind");
      const layout = {
        ...copy(command.layout),
        id: command.layout.id || uid(),
      };
      (p.layouts ||= []).push(layout);
      break;
    }
    case "layoutUpdate": {
      const layout = p.layouts?.find((l) => l.id === command.id);
      assert(layout, "Layout not found");
      for (const key of Object.keys(command.value))
        assert(
          [
            "name",
            "start",
            "duration",
            "screen",
            "camera",
            "background",
            "backdrop",
            "backgroundAssetId",
            "wallpaperId",
            "gradient",
            "wallpaperSet",
            "kind",
            "transitionIn",
            "recordingStyle",
            "position",
            "cameraFirst",
            "split",
          ].includes(key),
          "Unsupported layout property",
        );
      if (command.resetBackground) {
        delete layout.background;
        delete layout.backdrop;
        delete layout.backgroundAssetId;
        delete layout.wallpaperId;
        delete layout.gradient;
        delete layout.wallpaperSet;
      }
      delete layout.recordingLayoutId;
      Object.assign(layout, copy(command.value));
      // null or undefined clears a layout option (Reset, or a Custom section becoming a kind).
      for (const k of ["kind", "transitionIn", "position", "cameraFirst", "split", "screen", "camera"] as const)
        if (layout[k] == null) delete layout[k];
      break;
    }
    case "layoutSplit": {
      // An omitted ID splits the uncovered range in one revision/undo entry.
      // Empty overrides retain each clip's own framing and the base canvas.
      if (command.id === undefined) {
        const gap = layoutGaps(p, duration(p)).find(g =>
          command.at > g.start && command.at < g.start + g.duration);
        assert(time(command.at) && gap, "Split must be inside a default layout range");
        (p.layouts ||= []).push(
          { id: uid(), name: "Layout", start: gap.start, duration: command.at - gap.start },
          { id: uid(), name: "Layout", start: command.at, duration: gap.start + gap.duration - command.at },
        );
        break;
      }
      const layout = p.layouts?.find((l) => l.id === command.id);
      assert(layout, "Layout not found");
      assert(
        time(command.at) &&
          command.at > layout.start &&
          command.at < layout.start + layout.duration,
        "Split must be inside layout",
      );
      delete layout.recordingLayoutId;
      p.layouts!.push({
        ...copy(layout),
        id: uid(),
        start: command.at,
        duration: layout.start + layout.duration - command.at,
      });
      layout.duration = command.at - layout.start;
      break;
    }
    case "layoutDuplicate": {
      const layout = p.layouts?.find((l) => l.id === command.id);
      assert(layout, "Layout not found");
      p.layouts!.push({
        ...copy(layout),
        id: uid(),
        start: command.start ?? layout.start + layout.duration,
        recordingLayoutId: undefined,
      });
      break;
    }
    case "layoutStyle": {
      assert(command.value && typeof command.value === "object" && !Array.isArray(command.value), "Use layoutStyle with value containing style settings such as padding");
      const value = copy(command.value);
      // Padding is a number now; `padded` (older builds, agents) is still accepted. Writing padding also
      // writes padded so older builds show roughly the right look; writing only padded clears padding.
      if (value.padding !== undefined) {
        assert(Number.isFinite(value.padding) && value.padding >= 0 && value.padding <= 0.25, "Padding must be 0 to 0.25");
        value.padding = value.padding < 0.005 ? 0 : value.padding;
        value.padded = value.padding > 0;
      }
      p.layoutStyle = { ...p.layoutStyle, ...value };
      if (value.padding === undefined && value.padded !== undefined) delete p.layoutStyle.padding;
      break;
    }
    case "screenLook": {
      // One undo step: the project-wide layout look, the canvas background and the zoom look. Validation runs on the result.
      const v = copy(command.value);
      assert(v && typeof v === "object" && Object.keys(v).every((k) => ["layoutStyle", "gradient", "zoomStyle"].includes(k)), "Invalid screen look");
      if (v.layoutStyle) {
        assert(typeof v.layoutStyle === "object", "Invalid layout style");
        if (v.layoutStyle.padding !== undefined) {
          assert(Number.isFinite(v.layoutStyle.padding) && v.layoutStyle.padding >= 0 && v.layoutStyle.padding <= 0.25, "Padding must be 0 to 0.25");
          v.layoutStyle.padded = v.layoutStyle.padding > 0;
        }
        p.layoutStyle = { ...p.layoutStyle, ...v.layoutStyle };
      }
      if (v.gradient) {
        validateGradient(v.gradient);
        p.canvas.gradient = v.gradient;
        p.canvas.wallpaperSet = null; p.canvas.wallpaperId = null; p.canvas.backgroundAssetId = null;
        p.canvas.background = v.gradient.stops[v.gradient.stops.length - 1].color.slice(0, 7);
      }
      if (v.zoomStyle) {
        for (const k of Object.keys(v.zoomStyle))
          assert(["follow", "shrinkCamera", "hideCameraUnderCursor", "autoNewRecordings", "defaultLevel"].includes(k), "Unsupported zoom setting");
        p.zoomStyle = { ...p.zoomStyle, ...v.zoomStyle };
      }
      break;
    }
    case "layoutApplyAll": {
      const source = p.layouts?.find((l) => l.id === command.id);
      assert(source?.kind, "Pick a layout for this section first");
      for (const l of p.layouts!)
        if (l !== source && l.kind === source.kind) {
          delete l.recordingLayoutId;
          for (const k of ["position", "cameraFirst", "split"] as const) {
            if (source[k] === undefined) delete l[k];
            else (l as any)[k] = copy(source[k]);
          }
        }
      break;
    }
    case "layoutRemove":
      assert(
        p.layouts?.some((l) => l.id === command.id),
        "Layout not found",
      );
      p.layouts = p.layouts!.filter((l) => l.id !== command.id);
      break;
    case "canvas":
      assert(command.value && typeof command.value === "object" && !Array.isArray(command.value), "Use canvas with value containing width, height or fps");
      // A chosen picture shows: a wallpaper or gradient set before it would cover it.
      p.canvas = { ...p.canvas, ...(command.value.backgroundAssetId ? { wallpaperSet: null, wallpaperId: null, gradient: null } : {}), ...command.value };
      break;
    case "layout":
      if (command.background) p.canvas.background = command.background;
      if (command.backdrop) p.canvas.backdrop = command.backdrop;
      for (const c of p.clips)
        if (c.trackId === "video" || c.trackId === "camera") {
          c.rect = copy(
            c.trackId === "camera" ? command.camera : command.screen,
          );
          c.fit = c.trackId === "camera" ? "cover" : "contain";
          const appearance =
            c.trackId === "camera"
              ? command.cameraAppearance
              : command.screenAppearance;
          if (appearance) c.appearance = copy(appearance);
        }
      break;
    case "speedRamp": {
      const clip=p.clips.find(c=>c.id===command.id);
      assert(clip,"Clip not found");
      retime(p,linkedClips(p,clip),command,uid,captionLineage);
      break;
    }
    case "speed": {
      const c = p.clips.find((c) => c.id === command.id);
      assert(c, "Clip not found");
      delete c.needsSync;
      assert(
        Number.isFinite(command.speed) &&
          command.speed >= 0.25 &&
          command.speed <= 4,
        "Speed must be 0.25× to 4×",
      );
      const clips = command.wholeTake === false ? [c] : linkedClips(p, c);
      const anchor = Math.min(...clips.map((v) => v.start));
      const factor = command.speed / (c.speed ?? 1);
      for (const v of clips) {
        v.start = anchor + Math.round((v.start - anchor) / factor);
        v.duration = Math.max(1, Math.floor(v.duration / factor));
        v.speed = (v.speed ?? 1) * factor;
      }
      break;
    }
    case "duplicate": {
      const c = p.clips.find((c) => c.id === command.id);
      assert(c, "Clip not found");
      const clips = linkedClips(p, c),
        linkId = clips.length > 1 ? uid() : null,
        instanceId = uid();
      const span =
        Math.max(...clips.map((v) => v.start + v.duration)) -
        Math.min(...clips.map((v) => v.start));
      for (const v of clips) {
        const duplicate = {
          ...copy(v),
          id: uid(),
          start: v.start + span,
          linkId,
          instanceId,
        };
        p.clips.push(duplicate);
        captionLineage.set(v.id, [v.id, duplicate.id]);
      }
      break;
    }
    case "rename":
      assert(command.name.trim().length > 0, "Name cannot be empty");
      p.name = command.name.trim();
      break;
    case "assetRelink": {
      const a=p.assets.find(a=>a.id===command.id);assert(a?.linked,"Linked asset not found");
      assert(command.linked.hash===a.linked.hash,"Relink must preserve original media bytes");
      a.linked=copy(command.linked);break;
    }
    case "replaceDemoStep":
      replaceDemoStep(p,command,uid);
      break;
    case "replaceMedia": {
      assert(Array.isArray(command.replacements) && command.replacements.length>0 && command.replacements.length<=10,"Choose 1 to 10 files to replace");
      assert(["carry","clear"].includes(command.transcript),"Transcript must be carry or clear");
      assert(new Set(command.replacements.map(r=>r.from)).size===command.replacements.length,"Each file can only be replaced once");
      for(const {from,asset,keepVoice} of command.replacements) {
        const old=p.assets.find(a=>a.id===from);
        assert(old,"Media to replace not found");
        assert(!browserInfo(p,from),"Use a replacement browser take to keep the pointer bound to the right recording");
        assert(asset && asset.id!==from && !p.assets.some(a=>a.id===asset.id),"Replacement needs a new media record");
        assert(asset.kind===old.kind,`${asset.name} is ${asset.kind}; ${old.name} is ${old.kind}`);
        const { voices, linked, problems, speechIds } = replacementVoices(p,from,asset,keepVoice);
        assert(!problems.length, problems.join(" "));
        const clips=p.clips.filter(c=>c.assetId===from);
        assert(clips.length>0,`${old.name} is not used on the timeline`);
        if (!keepVoice) clips.push(...linked);
        // Re-exports often differ by under a frame; pieces that run into that sliver end it early, with their linked pieces.
        const frame=Math.round(1e6/p.canvas.fps), end=(c:Clip)=>c.in+Math.round(c.duration*(c.speed??1));
        const short=clips.filter(c=>end(c)>asset.duration+frame);
        assert(!short.length,`${asset.name} is too short for ${short.length} piece${short.length>1?"s":""} (needs ${seconds(Math.max(...short.map(end))).toFixed(2)}s, has ${seconds(asset.duration).toFixed(2)}s)`);
        for(const c of clips.filter(c=>end(c)>asset.duration+1)) {
          const cut=c.duration-Math.floor((asset.duration-c.in)/(c.speed??1));
          for(const piece of c.linkId?p.clips.filter(v=>v.linkId===c.linkId&&v.start+v.duration===c.start+c.duration):[c])piece.duration-=cut;
        }
        p.assets.push({...copy(asset),takeId:old.takeId,offset:old.offset,speech:undefined});
        const swap = (c: Clip) => {
          if (!keepVoice && c.assetId && voices.has(c.assetId)) {
            c.name = asset.name;
            if (asset.kind === "video") c.sourceStream = "audio";
          } else if (c.assetId !== from) return;
          delete c.denoise;
          c.assetId = asset.id;
        };
        for (const c of clips) swap(c);
        const clear = command.transcript === "clear";
        const sourceWords = new Set(p.transcript.filter(w => speechIds.has(w.assetId)).map(w => w.id));
        const updateCues = (cues: Caption[]) => {
          if (keepVoice) return cues;
          return cues.filter(c => {
            if (!(c.assetId && speechIds.has(c.assetId)) && !c.wordIds?.some(id => sourceWords.has(id))) return true;
            if (!clear) c.assetId = asset.id;
            else {
              if ((linked.length || speechIds.size > 1) && c.wordIds) return false;
              delete c.wordIds;
              delete c.assetId;
            }
            return true;
          });
        };
        // Removed pieces restore with the new file when it covers them.
        for (const r of p.removedMedia ?? []) {
          for (const c of r.clips) if (end(c) <= asset.duration + 1) swap(c);
          r.captions = updateCues(r.captions);
        }
        for (const t of p.takes) {
          t.assetIds = t.assetIds.map(id => id === from ? asset.id : id);
          for (const s of t.capture?.sources ?? []) if (s.assetId === from) s.assetId = asset.id;
          if (t.edit) {
            for (const c of t.edit.clips) swap(c);
            t.edit.captions = updateCues(t.edit.captions);
            if (t.edit.clips.some(c => c.assetId === asset.id && end(c) > asset.duration + 1)) delete t.edit;
          }
        }
        if (keepVoice) continue;
        if (p.captions) p.captions = updateCues(p.captions);
        if (clear) p.transcript = p.transcript.filter(w => !speechIds.has(w.assetId));
        else for (const w of p.transcript) if (speechIds.has(w.assetId)) w.assetId = asset.id;
      }
      break;
    }
    case "import": {
      if (command.wallpaper) {
        assert(command.insert === false, "Wallpaper imports cannot insert clips");
        Object.assign(p.canvas, { wallpaperSet: copy(command.wallpaper), wallpaperId: null,
          backgroundAssetId: null, gradient: null, backdrop: "solid" });
      }
      if (command.start !== undefined) assert(Number.isSafeInteger(command.start) && command.start >= 0, "Import start must be timeline microseconds");
      const at = command.start ?? duration(p);
      p.assets.push(...command.assets.map(a=>command.recordedMaterial && a.kind==="video"
        ? {...a, recordingLayoutId:p.recordingDefault ?? "auto"} : a));
      if (command.chunkAction) {
        assert(command.takeId && !p.takes.some(t => t.id === command.takeId), "Recording already saved");
        assert(command.sceneId && command.insert !== false, "Recording target required");
        if (command.chunkAction === "append") {
          assert(!p.scenes!.some(s => s.id === command.sceneId), "Recording target already exists");
          p.scenes!.push({ id: command.sceneId, name: nextRecordingName(p), recordingChunk: true });
        } else assert(command.chunkAction === "replace", "Unknown recording action");
      }
      const scene = command.sceneId
        ? p.scenes!.find((s) => s.id === command.sceneId)
        : p.scenes![0];
      if (command.sceneId) assert(scene, "Scene not found");
      // A recording goes into its scene's place when the scene is not on the timeline yet; otherwise it is a spare take.
      const insertTake = !command.takeId || !scene || !sceneSpan(p, scene);
      if (command.takeId)
        p.takes.push({
          createdAt: new Date().toISOString(),
          id: command.takeId,
          name:
            command.takeName ||
            `Take ${p.takes.filter((t) => t.sceneId === scene?.id).length + 1}`,
          sceneId: scene?.id,
          assetIds: command.assets.map((a) => a.id),
          ...(p.recordingDefault ? {recordingLayoutId:p.recordingDefault} : {}),
          ...(command.capture ? { capture: command.capture } : {}),
        });
      if (command.chunkAction === "replace" && scene) {
        assert(sceneSpan(p, scene), "The recording to replace has moved off the timeline");
        const previous = p.takes.find(t => t.id === scene.selectedTakeId);
        const take = p.takes.at(-1)!;
        useTakeInPlace(p, take, (id, start) => assetClip(p, id, start), at);
        if (previous) previous.archived = true;
      } else if (command.takeId && insertTake && scene && command.insert !== false) {
        const take = p.takes.find((t) => t.id === command.takeId)!;
        insertTakeAt(p, scene, take, command.assets.map((a) => assetClip(p, a.id, a.offset || 0)), at);
      } else if (command.takeId && insertTake && scene) scene.selectedTakeId = command.takeId;
      for (const a of command.assets) {
        if (!insertTake || command.insert === false || (command.takeId && scene)) continue;
        const clip = assetClip(p, a.id, at + (a.offset || 0), command.trackId, command.role);
        if (command.takeId) {
          clip.instanceId = command.takeId;
          clip.linkId = command.takeId;
        }
        p.clips.push(clip);
      }
      if (command.zooms?.length) applyAutoZooms(p, copy(command.zooms.filter((z) => command.assets.some((a) => a.id === z.assetId))), uid);
      // The first video in an empty project sizes the canvas, whether it is placed now or later.
      if (project.assets.length === 0 && project.clips.length === 0 && (command.insert !== false || command.assets.some((a) => a.kind === "video"))) {
        // Size the canvas from the screen, never the camera, whatever order files arrive in.
        const videos = command.assets.filter((a) => a.kind === "video" && a.width && a.height);
        const screenId = command.capture?.sources.find((s) => s.role === "screen")?.assetId;
        const a = videos.find((a) => a.id === screenId) ||
          videos.find((a) => !a.name.toLowerCase().includes("camera")) || videos[0];
        if (a) p.canvas = { ...p.canvas, width: a.width!, height: a.height! };
        if (command.capture?.fps) p.canvas.fps = command.capture.fps;
      }
      break;
    }
    case "insert": {
      const clip = assetClip(p, command.assetId, command.start ?? duration(p), undefined, command.role);
      if (command.asOverlay) {
        const overlay = p.tracks.find(t => t.kind === "motion");
        assert(overlay && p.assets.find(a => a.id === command.assetId)?.kind !== "audio", "A visual overlay track is required");
        clip.trackId = overlay.id;
      }
      if (command.trackId !== undefined) {
        const lane = p.tracks.find(t => t.id === command.trackId), kind = p.assets.find(a => a.id === command.assetId)!.kind;
        assert(lane, "Lane not found");
        assert(kind === "audio" ? lane.kind === "audio" : lane.kind !== "audio", kind === "audio" ? "Sound goes on an audio lane" : "Pictures go on a video or overlay lane");
        clip.trackId = lane.id;
        clip.rect = fullRect();
        clip.fit = lane.id === "camera" ? "cover" : "contain";
      }
      const set = [clip];
      const asset = p.assets.find(a => a.id === command.assetId)!;
      const lead = asset.offset || 0;
      const ranged = command.in !== undefined || command.duration !== undefined;
      if (ranged) {
        const from = command.in === undefined ? 0 : command.in;
        assert(time(from) && (asset.kind === "image" ? from === 0 : from < asset.duration),
          "Choose a source in point inside the file (zero for stills)");
        const length = command.duration === undefined ? clip.duration - from : command.duration;
        assert(time(length) && length > 0 && time(clip.start + length), "Use a positive duration in microseconds");
        assert(asset.kind === "image" || length <= asset.duration - from, "Insert extends past the source");
        clip.in = from;
        clip.duration = length;
      }
      for (const id of command.with ?? []) {
        assert(id !== command.assetId && p.assets.some(a => a.id === id), "A file of the set is missing");
        const a = p.assets.find(x => x.id === id)!;
        // Recorded sets keep each file's start on the shared clock (asset offsets), like a Record take.
        const member = assetClip(p, id, clip.start, a.kind === "video" && clip.trackId !== "camera" ? "camera" : undefined);
        const shift = (a.offset || 0) - lead;
        if (ranged) {
          // Intersect the requested lead window with each recording on its shared clock.
          const first = Math.max(clip.in, shift);
          const end = Math.min(clip.in + clip.duration, shift + member.duration);
          assert(end > first, "A linked file does not overlap this source range");
          member.start += first - clip.in;
          member.in = first - shift;
          member.duration = end - first;
        } else if (shift >= 0) member.start += shift;
        else { member.in = Math.min(-shift, Math.max(0, member.duration - 1)); member.duration -= member.in; }
        set.push(member);
      }
      if (set.length > 1) {
        const group = uid();
        for (const c of set) { c.linkId = group; c.instanceId = group; }
      }
      if (command.free) {
        const length = Math.max(...set.map(c => c.start + c.duration)) - clip.start;
        let at = clip.start;
        for (let moved = true, guard = 0; moved && guard < 1000; guard++) {
          moved = false;
          for (const lane of new Set(set.map(c => c.trackId))) {
            const next = freeSpot(p.clips.filter(c => c.trackId === lane), at, length);
            if (next !== at) { at = next; moved = true; }
          }
        }
        const move = at - clip.start;
        for (const c of set) c.start += move;
      }
      p.clips.push(...set);
      const selected=p.assets.find(a=>a.id===command.assetId)?.recordingLayoutId;
      if (!command.asOverlay) placeRecordingLayout(p,selected,set,clip.start,Math.max(...set.map(c=>c.start+c.duration)));
      break;
    }
    case "forgetAssets": {
      assert(Array.isArray(command.assetIds) && command.assetIds.length > 0 && command.assetIds.length <= 2000, "Choose files to forget");
      const gone = new Set(command.assetIds);
      for (const id of gone) assert(p.assets.some(a => a.id === id), "File not found");
      const used = JSON.stringify({ ...p, assets: [], transcript: [] });
      for (const id of gone) assert(!used.includes(`"${id}"`), "That file is still used");
      p.assets = p.assets.filter(a => !gone.has(a.id));
      p.transcript = p.transcript.filter(w => !gone.has(w.assetId));
      break;
    }
    case "split": {
      const c = p.clips.find((c) => c.id === command.id);
      assert(c, "Clip not found");
      assert(
        command.at > c.start && command.at < c.start + c.duration,
        "Playhead must be inside the clip",
      );
      const clips = linkedClips(p, c),
        rightLink = c.linkId ? uid() : null;
      for (const v of clips) {
        const left = command.at - v.start;
        if (left <= 0) {
          v.linkId = rightLink;
          continue;
        }
        if (left >= v.duration) continue;
        const right = {
          ...v,
          id: uid(),
          linkId: rightLink,
          start: command.at,
          in: v.in + Math.round(left * (v.speed ?? 1)),
          duration: v.duration - left,
          // Both halves keep the same effects and masks (same ids: one edit changes both).
          ...(v.effects ? { effects: copy(v.effects) } : {}),
          ...(v.masks ? { masks: copy(v.masks) } : {}),
        };
        p.clips.push(right);
        captionLineage.set(v.id, [v.id, right.id]);
        v.duration = left;
      }
      break;
    }
    case "patch": {
      assert(command.value && typeof command.value==="object" && !Array.isArray(command.value), "Use patch with a clip id and a value object, for example {type: \"patch\", id, value: {duration: 1000000}}");
      const c = p.clips.find((c) => c.id === command.id);
      assert(c, "Clip not found");
      const allowed = [
        "start",
        "in",
        "duration",
        "rect",
        "fit",
        "crop",
        "volume",
        "muted",
        "name",
        "trackId",
        "freePlacement",
        "appearance",
        "transition",
        "fadeIn",
        "fadeOut",
        "punch",
        "bindings",
        "needsSync",
      ];
      for (const k of Object.keys(command.value))
        assert(allowed.includes(k), "Unsupported clip property");
      assert(command.value.needsSync == null, "needsSync can only be cleared (null)");
      // Mark as synced (needsSync: null), or any retime of the graphic itself, clears its needs-sync tag.
      if (command.value.needsSync === null || (c.motionId && ["start", "in", "duration"].some((k) => (command.value as any)[k] !== undefined)))
        delete c.needsSync;
      // Screen recordings zoom with zoom blocks (zoomAdd/zoomAuto); camera and other clips keep Punch in (slow push-ins on the speaker).
      assert(!command.value.punch || c.trackId !== "video", "Punch in was replaced by zooms: use zoomAdd or zoomAuto");
      const group = linkedClips(p, c),
        value = { ...command.value };
      // Trimming the main footage (or its linked audio) ripples like CapCut: later clips slide to close or open the
      // gap, graphics follow their words, and a shortened edge is a cut that Bring back can restore.
      const main = mainFootageTrack(p);
      const ripple = group.some((v) => v.trackId === main && v.assetId && !v.motionId);
      const moving =
        value.start !== undefined &&
        value.in === undefined &&
        value.duration === undefined;
      if (moving) {
        const delta = Math.max(
          value.start! - c.start,
          -Math.min(...group.map((v) => v.start)),
        );
        for (const v of group) v.start += delta;
        delete value.start;
      } else if (
        value.start !== undefined &&
        value.in !== undefined &&
        value.duration !== undefined
      ) {
        // A left-edge trim uses the common available source handle.
        const requested = value.start - c.start;
        const lower = Math.max(
          ...group.map((v) =>
            Math.max(ripple ? -Infinity : -v.start, -Math.floor(v.in / (v.speed ?? 1))),
          ),
        );
        const upper = Math.min(...group.map((v) => v.duration - 1));
        const delta = Math.max(lower, Math.min(upper, requested));
        if (ripple && delta) { rippleTrim(p, c, group, "start", delta); rippled = true; }
        else
          for (const v of group) {
            v.start += delta;
            v.in += Math.round(delta * (v.speed ?? 1));
            v.duration -= delta;
          }
        delete value.start;
        delete value.in;
        delete value.duration;
      } else if (
        value.duration !== undefined &&
        value.in === undefined &&
        value.start === undefined
      ) {
        const requested = value.duration - c.duration;
        const lower = Math.max(...group.map((v) => 1 - v.duration));
        const upper = Math.min(
          ...group.map((v) => {
            const a =
              p.assets.find((a) => a.id === v.assetId) ||
              p.motions.find((m) => m.id === v.motionId);
            return a && !("kind" in a && a.kind === "image")
              ? Math.floor((a.duration - v.in) / (v.speed ?? 1)) - v.duration
              : Infinity;
          }),
        );
        const delta = Math.max(lower, Math.min(upper, requested));
        if (ripple && delta) { rippleTrim(p, c, group, "end", delta); rippled = true; }
        else for (const v of group) v.duration += delta;
        delete value.duration;
      }
      delete value.needsSync;
      // A ripple trim rebuilds the clip list; apply the rest of the patch to the clip as it is now.
      Object.assign(p.clips.find((x) => x.id === c.id) ?? c, value);
      break;
    }
    case "remove":
      assert(
        p.clips.some((c) => c.id === command.id),
        "Clip not found",
      );
      {
        const c = p.clips.find((c) => c.id === command.id)!;
        const ids = new Set(linkedClips(p, c).map((c) => c.id));
        rememberClipRemoval(p,ids);
        p.clips = p.clips.filter((c) => !ids.has(c.id));
      }
      break;
    case "join": {
      const left = p.clips.find((c) => c.id === command.id);
      assert(left, "Clip not found");
      joinClips(p, left, captionLineage);
      break;
    }
    case "cutRange":
      cut(p, command.start, command.end, command.ripple);
      break;
    case "cutWords": {
      const ranges = wordCutRanges(p, command.ids);
      assert(ranges.length, "No selected words remain on the timeline");
      for (const r of ranges.reverse()) cut(p, r.start, r.end, true);
      break;
    }
    case "transcript": {
      if (command.analysis) {
        const asset = p.assets.find((a) => a.id === command.assetId);
        assert(asset, "Asset not found");
        asset.speech = copy(command.analysis);
      }
      p.transcript = [
        ...p.transcript.filter((w) => w.assetId !== command.assetId),
        ...command.words,
      ];
      // Generated cues follow repaired word timestamps; manual wording/timing is
      // never rebuilt implicitly by a timing check.
      const mappedWords = timelineTranscript(p);
      const generated = (p.captions || []).filter(c => c.assetId === command.assetId && c.wordIds);
      const currentIds = new Set(command.words.map(w => w.id));
      if (generated.some(c => c.wordIds!.some(id => !currentIds.has(id)))) {
        // A fresh transcription replaces word identities. Rebuild captions for
        // occurrences that already had generated captions in this transaction.
        const retained = (p.captions || []).filter(c => !generated.includes(c));
        const manual = retained.filter(c => !c.wordIds);
        const replacements: Caption[] = [];
        for (const clipId of new Set(generated.map(c => c.clipId))) {
          const previous = generated.filter(c => c.clipId === clipId);
          const size = Math.max(...previous.map(c => c.wordIds!.length));
          replacements.push(...generateCaptions(p,
            mappedWords.filter(w => w.clipId === clipId), size, manual));
        }
        p.captions = [...retained, ...replacements];
      }
      for (const cue of p.captions || []) {
        if (cue.assetId !== command.assetId || !cue.wordIds) continue;
        const words = mappedWords.filter(w => w.clipId === cue.clipId && cue.wordIds!.includes(w.id));
        if (words.length) {
          cue.start = Math.min(...words.map(w => w.start));
          cue.duration = Math.max(1, Math.max(...words.map(w => w.end)) - cue.start);
          cue.text = cue.wordIds.map(id => p.transcript.find(w => w.id === id)?.text || "").join(" ").trim();
        }
      }
      break;
    }
    case "graphicStyle":
      applyGraphicStyle(p, command, uid);
      break;
    case "motion": {
      const length = command.duration ?? command.motion.duration;
      assert(time(length) && length > 0, "Invalid graphic length");
      assert(length <= command.motion.duration || !command.motion.media?.length, "A graphic with its own video or sound cannot be held longer");
      p.motions.push({ ...copy(command.motion), duration: Math.max(length, command.motion.duration) });
      p.clips.push({
        id: uid(),
        trackId: command.trackId || freeOverlayLane(p, command.start, length),
        motionId: command.motion.id,
        name: command.motion.name,
        start: command.start,
        in: 0,
        duration: length,
        rect: fullRect(),
        fit: "contain",
        volume: command.motion.media?.some(m=>m.hasAudio && m.volume>0) ? 1 : 0,
        muted: !command.motion.media?.some(m=>m.hasAudio && m.volume>0),
      });
      break;
    }
    case "motionSourceUpdate": {
      const old=p.motions.find(m=>m.id===command.id);
      assert(old?.package,"File-backed composition not found");
      const sourceKey=motionSourceKey(old.package);
      const shared=p.motions.filter(m=>motionSourceKey(m.package)===sourceKey);
      assert(command.duration===undefined || (time(command.duration) && command.duration>0),"Invalid scene length");
      for(const motion of shared) {
        const held=heldAfter(motion)!==undefined;
        motion.source=command.source; motion.package=copy(command.package);
        if(command.mediaById)motion.media=copy(command.mediaById[motion.id] || []);
        if(command.duration!==undefined)motion.duration=Math.max(command.duration,...(held?p.clips.filter(c=>c.motionId===motion.id).map(c=>command.clipDurations?.[c.id]!==undefined?0:c.in+Math.round(c.duration*(c.speed??1))):[]));
        motion.revision++;
      }
      for(const c of p.clips) if(shared.some(m=>m.id===c.motionId)) delete c.needsSync;
      for(const [clipId,duration] of Object.entries(command.clipDurations || {})) {
        const clip=p.clips.find(c=>c.id===clipId && shared.some(m=>m.id===c.motionId));
        assert(clip && time(duration) && duration>0,"Scene clip length must belong to the updated scene");
        clip.duration=duration;
      }
      break;
    }
    case "motionUpdate": {
      if (command.source !== undefined)
        assert(!/^\[\d+ characters; use editor_motion_source\]$/.test(command.source.trim()),
          "Read the full composition with editor_motion_source before editing");
      let m = p.motions.find((m) => m.id === command.id);
      assert(m, "Composition not found");
      if (command.clipId) {
        const clip = p.clips.find(c => c.id === command.clipId && c.motionId === m!.id);
        assert(clip, "Motion instance not found");
        if (p.clips.some(c => c.id !== clip.id && c.motionId === m!.id)) {
          m = {...copy(m), id: uid()}; p.motions.push(m); clip.motionId = m.id;
        }
      }
      // A re-sync (new source, parameters or timing) clears the needs-sync tag on the instances it changes.
      for (const c of p.clips) if (c.motionId === m.id && (!command.clipId || c.id === command.clipId)) delete c.needsSync;
      if (command.package !== undefined) m.package = command.package;
      if (command.media !== undefined) m.media = command.media;
      if (command.source !== undefined) m.source = command.source;
      if (command.parameters)
        m.parameters = { ...m.parameters, ...command.parameters };
      if (command.duration !== undefined) {
        assert(!m.package, "Use Update source to change a file-backed scene's length");
        m.duration = command.duration;
      }
      m.revision++;
      break;
    }
    case "comment":
      p.comments.push({
        ...command.comment,
        id: uid(),
        revision: p.revision,
        resolved: false,
      });
      break;
    case "resolve": {
      const c = p.comments.find((c) => c.id === command.id);
      assert(c, "Comment not found");
      c.resolved = !c.resolved;
      break;
    }
    case "placePart": {
      // Composite lead placement for one Page part: single revision bump, single undo step, atomic validation.
      if (command.replace) {
        const r = command.replace;
        const clipIds = new Set(r.clipIds || []), zoomIds = new Set(r.zoomIds || []);
        const motionIds = new Set(r.motionIds || []), layoutIds = new Set(r.layoutIds || []);
        p.clips = p.clips.filter((c) => !clipIds.has(c.id) && !(c.motionId && motionIds.has(c.motionId)));
        p.motions = p.motions.filter((m) => !motionIds.has(m.id));
        if (p.zooms) p.zooms = p.zooms.filter((z) => !zoomIds.has(z.id));
        if (p.layouts) p.layouts = p.layouts.filter((l) => !layoutIds.has(l.id));
      }
      for (const a of command.assets || []) {
        if (!p.assets.some((x) => x.id === a.id)) p.assets.push(copy(a));
      }
      if (command.moveFilmToCamera) {
        for (const c of p.clips) {
          if (c.assetId === command.moveFilmToCamera && c.trackId === "video") c.trackId = "camera";
        }
      }
      for (const c of command.clips || []) {
        const a = p.assets.find((x) => x.id === c.assetId);
        assert(a, "Asset not found");
        if (c.speed !== undefined) {
          assert(Number.isFinite(c.speed) && c.speed >= 0.25 && c.speed <= 4, "Speed must be 0.25× to 4×");
        }
        const trackId = c.trackId || (a.kind === "audio" ? audioTrack(p, a, c.role) : "video");
        p.clips.push({
          id: c.id || uid(),
          linkId: null,
          instanceId: uid(),
          trackId,
          assetId: a.id,
          name: c.name || a.name,
          start: c.start,
          in: c.in,
          duration: c.duration,
          ...(c.speed !== undefined && c.speed !== 1 ? { speed: c.speed } : {}),
          rect: c.rect ? copy(c.rect) : fullRect(),
          fit: c.fit ?? "contain",
          ...(c.crop ? { crop: copy(c.crop) } : {}),
          ...(c.appearance ? { appearance: copy(c.appearance) } : {}),
          ...(c.transition ? { transition: copy(c.transition) } : {}),
          ...(c.fadeIn !== undefined ? { fadeIn: c.fadeIn } : {}),
          ...(c.fadeOut !== undefined ? { fadeOut: c.fadeOut } : {}),
          volume: c.volume ?? 1,
          muted: c.muted ?? false,
        });
      }
      for (const z of command.zooms || []) {
        const a = p.assets.find((x) => x.id === z.assetId);
        assert(a?.kind === "video", "Add zooms to a screen recording");
        const zoom: Zoom = {
          id: z.id || uid(),
          assetId: z.assetId,
          start: z.start,
          end: z.end,
          level: z.level,
          focus: copy(z.focus),
          animation: z.animation || "smooth",
          origin: "manual",
        };
        checkZoomChange(p, zoom);
        (p.zooms ||= []).push(zoom);
      }
      if (p.zooms?.length) p.zooms.sort((a, b) => a.start - b.start);
      for (const m of command.motions || []) {
        p.motions.push({ ...copy(m.motion), duration: Math.max(m.duration ?? 0, m.motion.duration) });
        const hasAudio = !!m.motion.media?.some((x) => x.hasAudio && x.volume > 0);
        p.clips.push({
          id: uid(),
          trackId: m.trackId || freeOverlayLane(p, m.start, m.duration ?? m.motion.duration),
          motionId: m.motion.id,
          name: m.motion.name,
          start: m.start,
          in: 0,
          duration: m.duration ?? m.motion.duration,
          rect: fullRect(),
          fit: "contain",
          volume: hasAudio ? 1 : 0,
          muted: !hasAudio,
        });
      }
      if (command.layouts?.length) {
        p.layouts ||= [];
        for (const raw of command.layouts) {
          const seg: LayoutSegment = { ...copy(raw), id: raw.id || uid() };
          const s = seg.start, e = seg.start + seg.duration;
          const kept: LayoutSegment[] = [];
          for (const existing of p.layouts) {
            const xs = existing.start, xe = existing.start + existing.duration;
            if (xe <= s || xs >= e) kept.push(existing);
            else {
              if (xs < s) kept.push({ ...copy(existing), duration: s - xs });
              if (xe > e) kept.push({ ...copy(existing), id: uid(), start: e, duration: xe - e });
            }
          }
          kept.push(seg);
          p.layouts = kept.sort((a, b) => a.start - b.start);
        }
      }
      if (command.screenLook) {
        const v = copy(command.screenLook.value);
        assert(
          v && typeof v === "object" && Object.keys(v).every((k) => ["layoutStyle", "gradient", "zoomStyle"].includes(k)),
          "Invalid screen look",
        );
        if (v.layoutStyle) {
          assert(typeof v.layoutStyle === "object", "Invalid layout style");
          if (v.layoutStyle.padding !== undefined) {
            assert(Number.isFinite(v.layoutStyle.padding) && v.layoutStyle.padding >= 0 && v.layoutStyle.padding <= 0.25, "Padding must be 0 to 0.25");
            v.layoutStyle.padded = v.layoutStyle.padding > 0;
          }
          p.layoutStyle = { ...p.layoutStyle, ...v.layoutStyle };
        }
        if (v.gradient) {
          validateGradient(v.gradient);
          p.canvas.gradient = v.gradient;
          p.canvas.wallpaperSet = null;
          p.canvas.wallpaperId = null;
          p.canvas.backgroundAssetId = null;
          p.canvas.background = v.gradient.stops[v.gradient.stops.length - 1].color.slice(0, 7);
        }
        if (v.zoomStyle) {
          for (const k of Object.keys(v.zoomStyle))
            assert(["follow", "shrinkCamera", "hideCameraUnderCursor", "autoNewRecordings", "defaultLevel"].includes(k), "Unsupported zoom setting");
          p.zoomStyle = { ...p.zoomStyle, ...v.zoomStyle };
        }
      }
      break;
    }
    default:
      throw new Error("Unknown command");
  }
  if (
    [
      "patch",
      "remove",
      "removeTrack",
      "speed",
      "speedRamp",
      "split",
      "moveTake",
      "duplicate",
    ].includes(command.type) && !rippled
  )
    remapSourceCaptions(p, beforeClips, captionLineage);
  if (beforePinned && !rippled) followFootage(beforePinned, p, captionLineage);
  if (["patch","speed","speedRamp","moveTake","split","remove","removeTrack"].includes(command.type) && !rippled)
    relocateDeletedJoins(p,beforeClips);
  remapReviews(project, p, captionLineage, command.type);
  p.revision++;
  p.updatedAt = new Date().toISOString();
  validate(p);
  return p;
}
/**
 * Where each lane sits in the picture, back (0) to front. Stored track order is back to front and never changes for
 * this; hidden lanes keep their place. The one stacking rule: the preview, agent frames and export all sort by it.
 */
export function visualOrder(p: Project): Map<string, number> {
  return new Map(p.tracks.map((t, i) => [t.id, i]));
}
/** Lanes as the timeline lists them: front first (stored order is back to front). */
export function lanesFrontToBack(p: Project) {
  const order = visualOrder(p);
  return [...p.tracks].sort((a, b) => order.get(b.id)! - order.get(a.id)!);
}
/**
 * Where lane `id` goes when moved `by` places among lanes of its kind (picture or sound; hidden lanes count): the
 * stored index of the lane it takes the place of, or -1 when it can't move that far.
 */
export function moveTarget(p: Project, id: string, by: number) {
  const track = p.tracks.find((t) => t.id === id);
  if (!track || !by) return -1;
  const sound = track.kind === "audio", kin = p.tracks.filter((t) => (t.kind === "audio") === sound);
  const other = kin[kin.indexOf(track) + by];
  return other ? p.tracks.indexOf(other) : -1;
}
/** Clips back to front: by lane (`visualOrder`), then by their place in the project (later is in front). */
export function stackOrder(p: Project): (a: Clip, b: Clip) => number {
  const lane = visualOrder(p), at = new Map(p.clips.map((c, i) => [c.id, i]));
  return (a, b) => (lane.get(a.trackId) ?? -1) - (lane.get(b.trackId) ?? -1) || (at.get(a.id) ?? 0) - (at.get(b.id) ?? 0);
}
export function activeClips(p: Project, t: number) {
  return p.clips.filter((c) => t >= c.start && t < c.start + c.duration).sort(stackOrder(p));
}
