import { moveFile } from "../../packages/project-core/files";
import { trackMask } from "./track-mask";
import { cutTransition } from "../../packages/project-core/cut-transition";
import { layerBlend, slowZoom, zoomRepair, type LayerBlend, type SlowZoom } from "../../packages/project-core/picture-edits";
import { describeView } from "../../packages/project-core/picture-view";
import { unusedBoxes } from "../../packages/project-core/layouts";
import { EditProblem } from "../../packages/project-core/edit-problem";
import { readCube } from "../../packages/project-core/colour-tables";
import { MediaSlots } from "./media-slots";
import {quality} from "./quality";
import {reference} from "./reference";
import {copyGrade} from "../../packages/project-core/grade";
import { visualCheck, pictureFix, subjectBackground } from "./visual-check";
import { matchShots } from "./colour-match";
import { inspectPicture, originalPicture } from "../../packages/export/original-picture";
import { WallpaperStorage } from "./wallpaper-storage";
import { WallpaperOriginals, installWallpaper, projectOriginal } from "./wallpaper-originals";
import { operationScope } from "../../packages/project-core/operation-scope";
import { DemoError } from "../../packages/project-core/browser-demo";
import { applyDemo, inspectDemo, importDemo, demoPreflight, type DemoApply } from "./agent-demo";
import { homeIndex, organizeHome, checkDestination, placeCreated } from "./agent-folders";
import { inputRoots, sampleInputs, sourceFolder, jobReceipt, projectResult, editDetails, ownsExport } from "./agent-production";
import { canCreate, projectRole, resolvedAccess, permitsMethod } from "../../packages/mcp/roles";
import { graphicMatches } from "../../packages/project-core/graphic-matches";
import { agentSkills, editingGuidance } from "../../packages/motion/agent-skills";
import { FileDrags, stageFile, type DragSource } from "./file-drag";
import { trimMotionCache } from "../../packages/motion/cache-limit";
import { decodeCommunityArchive, installCommunity, installedCommunity, installedVersions, communityPreview, type CommunityEntry } from "../../packages/motion/community";
import { newer, type ShelfRow } from "../../packages/motion/shelf";
import { CommunityShelf, SHELF } from "./community-shelf";
import { isolateMotionFrames, motionConnections } from "../../packages/motion/isolation";
import { packDirectory, packInstruction, packSource } from "../../packages/motion/style-pack";
import { agentContext, readLibraryInstruction, pinLibraryInstruction, readProjectContext } from "../../packages/motion/library-instructions";
import { grantInstructionDestination } from "../../packages/motion/write-folder";
import { authorPack, filmPicture, inTemp, readyChanges } from "../../packages/motion/author-style";
import { readPrivatePack } from "../../packages/motion/private-pack";
import { applyWalkthrough, prepareWalkthrough } from "../../packages/motion/walkthrough";
import { checkGraphic, describeGraphic, loadLibraryGraphic, readLibraryStyle, pinLibraryStyle, readPinnedStyle } from "../../packages/motion/library-items";
import { addStylePref, graphicPreferences, styleLessons, readStylePrefs, styleIdForPin, withGraphicDefaults } from "../../packages/motion/style-prefs";
import { saveGraphic } from "../../packages/motion/portable-graphic";
import { createHash } from "node:crypto";
import { ExportJobs } from "../../packages/export/jobs";
import { configureMediaTools, resources } from "./resources";
import { desktopExportRunner } from "../../packages/export/desktop-runner";
import { compositeSpans } from "../../packages/project-core/playback-model";
import { planSnapshot } from "../../packages/export/snapshot";
import { exportRange } from "../../packages/export/types";
import { totalmem } from "node:os";
import {motionSourceKey} from "../../packages/project-core/index";
import { EFFECTS, isBuiltIn, effectsGuide } from "../../packages/project-core/effects";
import { looksGuide } from "../../packages/project-core/looks";
import { soundParts } from "../../packages/project-core/sound";
import { AudioProcessing } from "./process-audio";
import { CutoutService } from "./cutout-service";
import { parseHTML } from "linkedom";
import { linkedReference, resolveAssetFile } from "../../packages/project-core/linked-media";
import { resolveMotion, graphicFootage, footageOf } from "../../packages/project-core/motion-bindings";
import {parameterKey} from "../../packages/motion/preview-session";
import { prepareCompositionMedia } from "../../packages/motion/prepare-media";
import { configureMediaRuntime, configureMotionRuntime } from "../../packages/motion/index";
import { assetRoots, grantAssetRoot, approvedFile, type AssetRoot } from "../../packages/project-core/asset-roots";
import { clearRemoved, copyItem, editItem, itemDigest, removeItem, restoreItem, undoEdit } from "../../packages/motion/own-items";
import { libraryPage, pinnedPage, selectedStylePage } from "../../packages/motion/library-page";
import { communityId, communityItem, communityRows, COMMUNITY, filmNote, LIBRARY_METHODS, plainly } from "./library-agent";
import { matchingStyles, browseLibrary, invalidateBrowser, bundledSkills, resolveLibraryGraphicId, listLibrary, readLibraryFile, resolveLibraryItem, connectRoot, updateRoot } from "../../packages/motion/catalogue";
import { loadSourcePackage, declaredDuration, packageAsset, validateVariables, pinVariableAssets, pinProjectImages } from "../../packages/motion/source-package";
import { sceneLengthPlan, type SceneLength } from "../../packages/project-core/scene-length";
import { matchesReviewBrief, reviewDone, type ReviewNote } from "../../packages/project-core/review";
import { ReviewFrames } from "./review-capture";
import { allowPagePermission, appMenuTemplate } from "./permissions";
import { WindowsRecorder, windowsSources } from "./windows-recorder";
import { CaptureSetup, retireFinalized, startExclusive } from "./capture-start";
import { AgentSetup } from "./agent-setup";
import { agentDirectory, installLink } from "./agent-directory";
import { ConnectionActivity, agentName, readAccess, writeAccess, shouldRestore, connector, setupText } from "./agent-access";
import { AgentSessions, RequestResults, type AgentSession } from "./agent-sessions";
import { FrameService } from "./frame-service";
import { planFrame } from "../../packages/export/frame";
import { listApps, connectApp, disconnectApp, type AppDeps } from "./agent-apps";
import { readPointer, resolvePointer, type Pointer } from "./pointer";
import { homedir } from "node:os";
import { addCover, isEmptyPack, APP_RULES, rowAccount, rowApp, rowOf, type Pack } from "../../packages/project-core/publish-pack";
import { SenderStore, connectionInfo, connected, deliver, multipartCover, checkStatus, isProvider, keyRefused, KEY_DEAD, NOT_CONNECTED, needSlots, sendWhen, type Sender, type SendResult } from "./publishing";
import { fieldsView, type Route as FieldRoute } from "../../packages/project-core/post-fields";
import { PostingStore } from "./posting";
import { checkReviewApproval, outstandingAgentPosts, PostQueue, reviewApprovalKey, reviewView, type Review } from "./post-queue";
import { postManager } from "./post-manage-service";
import { manageOf, managed } from "./provider-manage";
import { pendingApps, postItems, moveToDay, scheduledParts, SCHEDULE_CHANGE_LEAD_MS, unrecordedRows } from "../../packages/project-core/post-queue";
import { HAND, channelList, rowChannels, rowMissing, sameAccount, checkDestinations, sendGroups, setChannel, type Channel } from "../../packages/project-core/posting";
import { connect as connectProvider, deliverProvider, missing as missingProviderFields, pollProvider, nextCheck, nextSlot, previewRequest as providerPreview, targetFor } from "./providers";
import { buildPayload, sentFor, sentRows, type ReviewPayload, type Post, type SenderKindAll } from "../../packages/project-core/posts";
import { readPosts, recordPost, recordPostedByHand, setStage } from "../../packages/project-core/project-home";
import type { PageApp } from "../../packages/project-core/page";
import { emptyParts, readParts } from "../../packages/project-core/parts";
import { scenesOverview } from "../../packages/project-core/scenes";
import { Pairings, approvals, migrate } from "./agent-pairing";
import { includesProject, writesStylePrefs } from "../../packages/mcp/permissions";
import { readLocalDraft, writeLocalDraft } from "./agent-drafts";
import { AccessProblem, accessSummary, explainAccess, sessionTools } from "./agent-access-help";
import { canReveal } from "./agent-sample";
import { pairedExample, accessHelp, teamGuide } from "../../packages/mcp/paired";
import { handoff } from "../../packages/project-core/handoff";
import { editNeedsVideo, pairedOnly, TOOLS, TOOL_METHODS, PROJECT_METHODS } from "../../packages/mcp/tools";
import { AGENT_GUIDE } from "../../packages/mcp/guide";
import { changesPicture, guide, LOOK, PICTURE_TOPIC, STILL } from "../../packages/mcp/topics";
import { describeTool, recordsEdit } from "../../packages/mcp/contract";
import { failure, ToolFailure } from "../../packages/mcp/failures";
import { discover, normalizeReveal, requestIdentity, transcriptRange, validateRequest } from "./agent-discovery";
declare const __NAMI_VERSION__: string;
import { readChanges, savedTakeovers } from "../../packages/project-core/change-log";
import { ChangedError, ago as changeAgo, type ChangeOwner } from "../../packages/project-core/change-touch";
import { UndoBlocked, ownerAfter, type UndoActor } from "../../packages/project-core/selective-undo";
import type { WindowEdit } from "../../packages/project-core/store";
import { isEditId } from "../../packages/project-core/ids";
import { UndoRefused } from "../../packages/project-core/store";
/** The user in the app: may undo any change; ⌘Z undoes their own newest. */
const USER: UndoActor = { kind: "user" };
const isUser = (o: ChangeOwner) => o.kind === "user";
import { changedTargets, jumpFocus } from "./agent-activity";
import { saveReviewBatch, saveReview, prepareReviewPacket, checkReviewBrief, readPacket, packetBrief, evidenceImage, importReviewReference, reviewDirectory, writeCapture } from "../../packages/project-core/review-files";
import {
  backgroundPresets,
  bundledWallpaperFile,
  importWallpaper,
  addDefaultWallpaper,
} from "./background-library";
import {
  wallpaperFormats,
  type WallpaperSelection,
} from "../../packages/project-core/backgrounds";
import { experimentalMotionPlayer } from "../../packages/motion/config";
import { motionCsp } from "../../packages/motion/index";
import { captureFrameRate } from "../../packages/project-core/capture-selection";
import { captureImport, type CaptureRole } from "../../packages/project-core/capture-take";
import { captureDestination } from "../../packages/project-core/material-place";
import { autoZoomFor, cursorImages, loadCursorTracks } from "../../packages/project-core/cursor-file";
import { binDetails, purgeBinProject, recoverBinCleanup } from "../../packages/project-core/bin-files";
import { registerLocation, discoverLocations } from "../../packages/project-core/project-locations";
import { workspaceParent } from "../../packages/project-core/workspace-root";
import { DEFAULT_PROJECT_NAME, isEmptyDraft, markDraft, moveToSystemTrash, changeBin, readBin, trashableFolder } from "../../packages/project-core/project-trash";
import { isExportTerminal } from "../../packages/export/types";
import { archiveChanges, stagePick, unarchiveChanges } from "../../packages/project-core/home-types";
import {
  resolveOutput,
  outputName,
  type OutputOptions,
} from "../../packages/project-core/output";
import {
  readDraft,
  saveDraft,
  readPage,
  savePage,
  editPage,
  addPageFile,
  pageFile,
  readPack,
  savePack,
  editPack,
  addPublishFile,
  publishFile,
  renderIdentity,
  projectFiles,
} from "../../packages/project-core/project-home";
import {
  recordDeliveryCopy,
  readDelivery,
  recordExport,
  setFinalExport,
  removeExport,
  resolveExportPath,
} from "../../packages/project-core/delivery";
import { installedWallpapers, wallpaperFile, prepareImage } from "./wallpapers";
import {
  readCatalog,
  updateCatalog,
  saveCatalog,
} from "../../packages/project-core/catalog";
import { mediaResponse } from "../../packages/project-core/media-response";
import {
  reviewSpeech,
  prepareReviewSpeech,
  localModels, removeModel, modelStatus,
  speechToolsReady,
  downloadModel,
  cancelModelDownload,
  transcribeLocal,
  transcriptionBusy,
  installedModel,
} from "./transcription";
import { SourceIndexer } from "./source-indexer";
import { ScreenText } from "./screen-text";
import { MaterialsService } from "./materials-service";
import { FirstCutService } from "./first-cut-service";
import { PartsService } from "./parts-service";
import { PartsHelpersService } from "./parts-helpers-service";
import {
  pickDesktop,
  showRecorderBar, showCaptureBoundary,
  showCountdown,
  setControlsFilmable,
  showCameraBox,
  cameraBoxFrame,
  showTeleprompter,
  closeRecorderBar,
  recorderEvent,
} from "./capture-windows";
import { validCameraBox, type CameraBoxPrefs } from "../../packages/project-core/camera-box";
import {
  autoUpdater,
  app,
  BrowserWindow,
  dialog,
  ipcMain,
  protocol,
  shell,
  clipboard,
  nativeImage,
  Notification,
  screen,
  systemPreferences,
  safeStorage,
  Menu,
  nativeTheme,
} from "electron";
import { once } from "node:events";
import { exportDockStatus, exportNotices } from "../../packages/export/dock-status";
import { existsSync, promises as fs, rmSync } from "node:fs";
import path from "node:path";
import { spawn, ChildProcessWithoutNullStreams } from "node:child_process";
import { createServer, Server } from "node:http";
import { randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import { createInterface } from "node:readline";
import { UsageReporting } from "./telemetry";
import { Updates, resolveFeed } from "./updates";
import {
  apply,
  Command,
  Motion,
  Project,
  uid,
  ticks,
  validate,
  duration,
} from "../../packages/project-core/index";
import {
  ProjectStore,
  atomic,
  binary,
  confined,
  projectRelative,
  run,
  setNewProjectSetup,
} from "../../packages/project-core/store";
import {
  readLibraries,
  connectLibrary,
  loadTemplate,
  saveInlineTemplate,
  Library,
} from "../../packages/motion/library";
import {
  template,
  TEMPLATES,
  frameDocument,
} from "../../packages/motion/index";
import { checkConnector, verifyMcp } from "../../scripts/mcp-verify";
import { verify } from "../../scripts/verify";

import { audioLineage, transcriptBindings } from "../../packages/project-core/speech";
import { speechLanguages, speechSources, type SpeechPreferences } from "../../packages/project-core/speech-policy";
import { waveform, waveformWindow } from "../../packages/project-core/waveform";
import {
  TranscriptionQueue,
  takeSpeechAssets,
} from "./transcription-queue";
import { PreviewCopies, heavyAssets } from "../../packages/project-core/preview-copies";
import { homeThumbnail } from "../../packages/project-core/home-thumbnail";
import { pictureAsset } from "../../packages/project-core/media-buckets";
import { replacementVoices, speechMatch } from "../../packages/project-core/replace-media";
import { storySamples } from "../../packages/project-core/story-check";
import { inspectStory } from "./story-check";
import { makePreview, listPreviews, previewFile } from "./preview-service";
// Development/review profiles can be isolated from the user's normal app.
// Preserve the existing profile and model cache across the product rename.
app.setPath("userData", process.env.NAMI_USER_DATA
  ? path.resolve(process.env.NAMI_USER_DATA)
  : path.join(app.getPath("appData"), "Nami Editor"));
app.setName("NamiCut");
// The ☰ menu and file windows are drawn by the system there; keep them as dark as the app.
if (process.platform !== "darwin") nativeTheme.themeSource = "dark";
if (process.platform === "win32") {
  app.setAppUserModelId("ai.nami.editor"); // Notifications need the installed shortcut's name.
  // Windows starts a second copy on every double-click. Two copies must never write to one profile.
  if (!app.requestSingleInstanceLock()) app.exit(0);
  app.on("second-instance", () => {
    if (!win || win.isDestroyed()) return;
    if (win.isMinimized()) win.restore();
    win.show();
    win.focus();
  });
}
configureMediaTools();
const communityImports = new Map<string, {workspace:string; bytes:Buffer; entry:CommunityEntry}>();
const communityJobs = new Map<string, AbortController>();
// A development build can look at a practice shelf on this computer before anything is published.
const shelf = new CommunityShelf(!app.isPackaged && process.env.NAMI_LIBRARY_SHELF || SHELF, path.join(app.getPath("userData"), "community"), __NAMI_VERSION__);
/** Only items on the checked online list. The bytes must match the row that was shown. */
async function downloadCommunity(workspace:string,id:string,signal:AbortSignal,progress:(done:number)=>void,check?:()=>void,shown?:string) {
  const {item,bytes}=await shelf.pack(id,signal,progress,shown);
  check?.();
  if(ui.root!==workspace)throw new Error("Workspace changed. Reopen the Library.");
  const have=await installedCommunity(workspace,"private",item.id);
  if(have.index&&!have.index.community)throw new Error(`Your library already has its own “${item.name}”. Rename yours first.`);
  const result=await installCommunity(workspace,"private",bytes,have.digest,signal);
  return {id:`private:${item.id}:${item.id}`,name:item.name,version:item.version,...(result.alreadyInstalled?{alreadyHere:true}:{})};
}
/** Not here yet, or an older version than the one online. Offline, the version here will do. */
async function outdated(workspace:string,id:string) {
  const have=(await installedVersions(workspace,[id])).get(id);
  if(!have)return true;
  const now=(await shelf.list().catch(()=>undefined))?.items.find(i=>i.id===id);
  return !!now&&newer(now.version,have);
}
const fileDigest=async(file:string)=>createHash("sha256").update(await fs.readFile(file)).digest("hex");
function communitySource(id:string) {
  const imported=communityImports.get(id);
  if(!imported)throw new Error("Choose the archive again.");
  if(imported.workspace!==store.root)throw new Error("Workspace changed. Choose the archive again.");
  return imported;
}
const templatePreviews = new Map<string, { motion: Motion; directory: string; libraryItem?: string; workspace?: string; digest?: string; defaultsKey?: string }>();
type Recorder = ChildProcessWithoutNullStreams | WindowsRecorder;
function spawnRecorder(): Recorder {
  return process.platform === "win32" ? new WindowsRecorder() : spawn(helper(), [], { windowsHide: true, stdio: ["pipe", "pipe", "pipe"] });
}
let preview: Recorder | null = null;
const captureSetup = new CaptureSetup();
let recorderShutdown: "open" | "closing" | "closed" = "open";
let previewGeneration = 0;
let previewRequest = 0;
let previewSession = "";
let previewStopping: Promise<void> = Promise.resolve();
let sourceReply: ((sources: unknown) => void) | undefined;

// Even after preview-ready, exiting a separate discovery helper can disconnect
// ScreenCaptureKit. Keep source refreshes in the process that owns the live stream.
async function discoverSources() {
  if (capturing) throw new Error("Finish recording before choosing sources");
  await previewStopping;
  if (process.platform === "win32") return windowsSources();
  const child = preview;
  if (!child) return JSON.parse(await run(helper(), ["sources"]));
  return new Promise((resolve, reject) => {
    const closed = () => finish(undefined, new Error("Preview stopped during source discovery"));
    const timer = setTimeout(() => finish(undefined, new Error("Source discovery timed out")), 8000);
    function finish(value:unknown, error?: Error) {
      clearTimeout(timer);
      child!.off("close", closed);
      sourceReply = undefined;
      if (error) reject(error);
      else resolve(value);
    }
    sourceReply = finish;
    child.once("close", closed);
    child.stdin.write(JSON.stringify({action:"sources"})+"\n");
  });
}
function stopPreview(): Promise<void> {
  previewGeneration++;
  const child = preview;
  preview = null;
  if (!child || child.exitCode !== null) return previewStopping;
  previewStopping = new Promise((resolve) => {
    const timer = setTimeout(() => child.kill(), 7500);
    child.once("close", () => {
      clearTimeout(timer);
      resolve();
    });
    child.stdin.on("error", () => {});
    child.stdin.end(JSON.stringify({ action: "stop" }) + "\n");
  });
  return previewStopping;
}
// The new preview player shares decoded sound and its clock between the engine worker and the audio worklet in
// SharedArrayBuffers. The editor loads from file://, which cannot be cross-origin isolated, so the buffer is
// enabled outright (measured: no change to graphics frames or images; they load as before).
app.commandLine.appendSwitch("enable-features", "SharedArrayBuffer");
protocol.registerSchemesAsPrivileged([
  {
    scheme: "nami-media",
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      corsEnabled: true,
      stream: true,
    },
  },
  { scheme: "nami-motion", privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true } },
]);
let libraries: Library[] = [];
let pythonPath = process.env.NAMI_PYTHON || "/usr/bin/python3";
const store = new ProjectStore();
let startupWorkspace = "";
// Layout redesign: new projects start on the default premium wallpaper.
setNewProjectSetup((directory, p) => addDefaultWallpaper(path.join(__dirname, "wallpapers"), directory, p));
const agents = new AgentSessions();
let previewPlaying = false;
let seekTimer: NodeJS.Timeout | undefined;
/** Recording index for Materials: frames, on-screen text (native helper) and speech, one file at a time. */
const indexer = new SourceIndexer({
  ffmpeg: binary("ffmpeg"),
  // Windows has no text reader yet: frames and speech are still indexed.
  text: process.platform === "darwin" ? () => new ScreenText(helper()) : undefined,
  speech: async ({file,directory,projectId,asset}, notify, signal) => {
    // One transcription at a time in NamiCut: wait for the film's (or the editor's) to finish.
    while (capturing || previewPlaying || transcriptionBusy()) {
      signal.throwIfAborted();
      await new Promise((r) => setTimeout(r, 2000));
    }
    const prefs = await readTranscriptionPrefs();
    if (!prefs.autoTranscribe) throw Error("Automatic transcription is off");
    const model = await installedModel(prefs.model,prefs.language);
    if (!model) throw new Error("no transcription model installed (download one in the editor's Transcript panel)");
    const state = await speechState(projectId);
    const project = (await viewFor(projectId)).project;
    const skipped = () => !project || audioLineage(project,asset.id,true).some(id => state.excluded.includes(id));
    if (skipped() || state.errors[asset.id]) throw Error("Speech skipped for this source");
    // Linked media can live outside the project. Always cache in the project.
    const cache = path.join(directory, ".cache");
    const result = await transcribeLocal(file, model, cache, (m) => { const pct = /(\d+)%/.exec(m); if (pct) notify(Number(pct[1])); }, {language:prefs.language,signal,cpu:exportJobs.hasActive()});
    if (skipped()) throw Error("Speech skipped for this source");
    return { words: result.words.map((w: any) => ({ start: ticks(w.start), end: ticks(w.end), text: String(w.text).trim() })).filter((w: any) => w.text) };
  },
});
indexer.onEvent((projectId, index) => emit({ type: "materials", projectId, index }));
async function viewFor(projectId: string) {
  if (typeof projectId !== "string" || !projectId) throw new Error("Open a project first");
  return store.sessions.some((s) => s.id === projectId) ? store.view(projectId) : store.load(projectId);
}
const transcriptionPrefsFile = () => path.join(app.getPath("userData"), "transcription-prefs.json");
async function readTranscriptionPrefs(): Promise<SpeechPreferences & { configured:boolean }> {
  const raw = await fs.readFile(transcriptionPrefsFile(),"utf8").then(s=>JSON.parse(s)).catch(()=>null);
  return { autoTranscribe:raw?.autoTranscribe !== false, model:raw?.model || "auto",
    language:raw?.language || "en", configured:!!raw?.model };
}
let prefsTail = Promise.resolve();
function writeTranscriptionPrefs(next: Partial<SpeechPreferences>) {
  const write = prefsTail.then(async () => {
    const old = await readTranscriptionPrefs();
    const language = next.language ?? old.language, model = next.model ?? old.model;
    if (!Object.hasOwn(speechLanguages,language) || (model !== "auto" &&
        !(await modelStatus()).models.some(m=>m.id===model)) || (language !== "en" && model.endsWith(".en")))
      throw Error("Choose a model compatible with the selected language.");
    const value = { language, model, autoTranscribe:next.autoTranscribe ?? old.autoTranscribe };
    await atomic(transcriptionPrefsFile(), value);
    emit({ type: "transcriptionPrefs", prefs: value });
    return value;
  });
  prefsTail = write.then(()=>{},()=>{});
  return write;
}

// Persist only IDs and status, never transcript content. Reopen interrupted jobs
// as explicit retries, so opening an old project cannot start background work.
type SpeechState = { excluded:string[]; errors:Record<string,string>; pending:string[] };
const speechStates = new Map<string,Promise<SpeechState>>();
const speechFile = (id:string) => path.join(app.getPath("userData"),"speech-status",createHash("sha256").update(id).digest("hex")+".json");
function speechState(id:string) {
  let value = speechStates.get(id);
  if (!value) {
    value = fs.readFile(speechFile(id),"utf8").then(text=>JSON.parse(text) as SpeechState)
      .catch(():SpeechState=>({excluded:[],errors:{},pending:[]}))
      .then(state=>{
        for (const asset of state.pending) state.errors[asset] = "Interrupted";
        state.pending = [];
        transcriptionQueue.restoreErrors(id,state.errors);
        state.errors = transcriptionQueue.status(id).errors;
        return state;
      });
    speechStates.set(id,value);
  }
  return value;
}
let journalTail = Promise.resolve();
function saveSpeechState(id:string,state:SpeechState) {
  const snapshot = structuredClone(state);
  journalTail = journalTail.then(()=>atomic(speechFile(id),snapshot)).catch(e=>console.warn("Speech status",e));
  return journalTail;
}
const transcriptionQueue = new TranscriptionQueue({
  speechState,
  viewFor,
  toolsReady: speechToolsReady,
  resolveModel: async preferred => {
    const prefs = await readTranscriptionPrefs();
    return installedModel(preferred ?? prefs.model,prefs.language);
  },
  blocked: () => capturing || previewPlaying || transcriptionBusy(),
  deferCommit: id => (capturing && id === captureProject) || !!store.sessions.find(s=>s.id===id)?.busy,
  transcribe: (file,model,cache,notify,options) =>
    transcribeLocal(file,model,cache,notify,{...options,cpu:exportJobs.hasActive()}),
  emit: (e:any) => {
    emit(e);
    if (!e.projectId) return;
    void speechState(e.projectId).then(state=>{
      const q = transcriptionQueue.status(e.projectId, null);
      const pending = [...(q.active ? [q.active.assetId] : []),...q.queued.map(x=>x.assetId)];
      if (JSON.stringify([pending,q.errors]) === JSON.stringify([state.pending,state.errors])) return;
      Object.assign(state,{pending,errors:q.errors});
      return saveSpeechState(e.projectId,state);
    });
  },
  onCommit: (projectId) => {
    if (store.project?.id === projectId) store.onChange();
  },
});
async function maybeAutoTranscribe(projectId: string, assetIds: string[]) {
  if (!assetIds.length) return;
  try {
    const prefs = await readTranscriptionPrefs();
    if (!prefs.autoTranscribe) return;
    const state = await speechState(projectId);
    const eligible = assetIds.filter(id=>!state.excluded.includes(id) && !state.errors[id]);
    if (eligible.length) await transcriptionQueue.enqueue(projectId,eligible,{
      onlyMissing:true,auto:true,modelId:prefs.model,language:prefs.language,
    });
  } catch(e) { emit({type:"error",message:String(e)}); }
}
/** Local transcription of one asset, committed as one undo step (the editor's Transcribe and the film card). */
async function transcribeAsset(view: ProjectStore, assetId: string, modelId: string | undefined, notify: (message: string) => void, strict = false) {
  if (!view.project) throw new Error("Open a project");
  const id = view.project.id;
  const sourceId = transcriptBindings(view.project).get(assetId) ?? assetId;
  const prefs = await readTranscriptionPrefs();
  const state = await speechState(id);
  if (!strict && (!prefs.autoTranscribe || state.excluded.includes(assetId) || state.errors[assetId])) return;
  await transcriptionQueue.enqueue(id,[assetId],{
    modelId:modelId ?? prefs.model, language:prefs.language, onlyMissing:!strict,
  });
  await transcriptionQueue.waitFor(id,sourceId,notify);
}
const materials = new MaterialsService({
  viewFor,
  emit: (e) => emit(e),
  indexer,
  pick: async (title, multiple, kind) => {
    const r = await dialog.showOpenDialog(win, {
      title,
      properties: multiple ? ["openFile", "multiSelections"] : ["openFile"],
      filters: kind === "film"
        ? [{ name: "Video", extensions: ["mp4", "mov", "m4v", "mkv", "webm"] }]
        : [{ name: "Recordings, clips and images", extensions: ["mp4", "mov", "m4v", "mkv", "webm", "mp3", "wav", "m4a", "png", "jpg", "jpeg", "webp"] }],
    });
    return r.canceled ? null : r.filePaths;
  },
  transcribe: transcribeAsset,
  trash: (file) => shell.trashItem(file),
  replace: async (view, oldAssetId, file, pickedInApp) => {
    if (pickedInApp && view.project!.assets.find((a) => a.id === oldAssetId)?.linked)
      await grantAssetRoot(view.root, file, true);
    const before = new Set(view.project!.assets.map((a) => a.id));
    const r = await dispatch("replaceMedia", { revision: view.project!.revision, replacements: [{ assetId: oldAssetId, path: file }], transcript: "clear" }, false, { store: view });
    if (r?.needsChoice) throw new Error("The new video's speech differs; use Replace footage in the editor");
    const next = view.project!.assets.find((a) => !before.has(a.id) && a.kind === "video");
    if (!next) throw new Error("The new video was not added");
    return next.id;
  },
});
const defaultSkills = bundledSkills(path.join(__dirname, "skills"));
const firstCut = new FirstCutService({
  speech: { queue: transcriptionQueue, preferences: readTranscriptionPrefs },
  ffmpeg: binary("ffmpeg"),
  emit: (e) => emit(e),
});
const parts = new PartsService({ viewFor, emit: (e) => emit(e) });
const partsHelpers = new PartsHelpersService({
  emit: (e) => emit(e),
  stopProjectSessions: (projectId) => {
    const ids = agents.stopProject(projectId);
    for (const id of ids) {
      frames.cancel(id);
    }
    return ids;
  },
  activeProjectHelpers: (projectId) =>
    agents.projectSessions(projectId).map((s) => (s.client === "namicut-cli" && s.id.startsWith("cli-") ? s.id.slice(4) : s.client)),
  loadLibraryGraphic,
  resolveLibraryGraphicId,
  readProjectContext: (project, directory) => readProjectContext(project, directory),
  prepareMotion,
});

async function prepareMotion(motion: Motion, parameters: Motion["parameters"] | undefined, targetStore: ProjectStore, destination = targetStore.directory) {
  let next = parameters ? { ...motion, parameters: { ...motion.parameters, ...parameters } } : motion;
  if (next.package) {
    const images = await pinProjectImages(next, next.parameters, destination, async (id) => {
      const asset = targetStore.project?.assets.find((x) => x.id === id);
      if (!asset) throw new Error(`Image asset not found: ${id}`);
      return { file: await targetStore.assetPath(id), kind: asset.kind };
    });
    next = { ...images.motion, parameters: images.parameters };
    validateVariables(next.package!.variables, next.parameters);
    next = await pinVariableAssets(next, next.parameters, destination, await assetRoots(targetStore.root));
  }
  return prepareCompositionMedia(next, destination);
}

async function graphicCommand(request: any, view: ProjectStore, project: Project, destination: string, source: "library" | "project") {
  if (!request || typeof request.id !== "string" || !request.digest || !Number.isSafeInteger(request.start) || request.start < 0)
    throw new Error("Use the full graphic ID and digest from editor_library_get and a start time in µs.");
  if (request.duration !== undefined && (!Number.isSafeInteger(request.duration) || request.duration <= 0))
    throw new Error("duration must be timeline microseconds.");
  // The Library must add the same source it previewed. Project operations keep their offline copy.
  const loaded = await loadLibraryGraphic(view.root, request.id, destination, source === "project" ? project.library?.style : undefined, view.directory);
  try {
    const checked = checkGraphic(loaded, request, project.canvas, project.library?.style);
    const motion = await prepareMotion(checked, undefined, view, destination);
    return { type: "motion" as const, motion, start: request.start, trackId: request.trackId,
      ...(request.duration !== undefined && { duration: request.duration as number }) };
  } catch (error) {
    if (loaded.motion.package) await fs.rm(path.join(destination, "motion-sources", loaded.motion.package.id), { recursive: true, force: true });
    throw error;
  }
}

const frames = new FrameService(
  process.execPath,
  path.join(__dirname, "frame-worker.cjs"),
  resources,
  path.join(app.getPath("userData"), "frames"),
);
/**
 * Draws one frame of a project in the background with the export engine and saves it as
 * review evidence. Never reads or seeks the visible editor.
 */
let reviewMic: {
  projectId: string;
  id: string;
  until: number;
  controller: AbortController;
  started: boolean;
  model: string;
  bytes: number;
  warm: Promise<unknown>;
} | undefined;
function cancelReviewMic() {
  reviewMic?.controller.abort();
  reviewMic = undefined;
}
const reviewFrameMaxEdge = 1600;
const reviewFrameTimeoutMs = 60_000;
const reviewFrames = new ReviewFrames();
async function backgroundFrame(
  target: ProjectStore,
  time: number,
  revision: number,
  owner = "",
  options?: { line?: "frame" | "review"; timeoutMs?: number },
) {
  const p = target.snapshot(), directory = target.directory;
  if (!p || p.revision !== revision) throw new Error("Project changed. Read the current revision first.");
  const plan = await planFrame(p, directory, await assetRoots(target.root), time);
  const png = await frames.render(
    {
      project: plan.project,
      files: plan.files,
      root: path.join(app.getPath("userData"), "frames", "projects", p.id),
      time,
      cacheRoot: path.join(app.getPath("userData"), "export-cache", "motion"),
      sourceCache: path.join(directory, ".cache", "motion"),
      maxEdge: reviewFrameMaxEdge,
    },
    owner,
    options,
  );
  return writeCapture(directory, p, time, png, "composed");
}
// Projects being recorded or worked on by an agent stay loaded even when not on screen.
store.keep = (s) => (capturing && s.id === captureProject) || agents.pinnedProjects().has(s.id) || audioProcessing.active(s.id);
/** The store that follows the screen. Inside dispatch, `store` may instead be bound to one project. */
const ui = store;
const homeChanged = () => emit({type:"catalogChanged"});
const workspaceAccess = {role:"full",projects:"workspace"} as const;
declare const __NAMI_WALLPAPER_ORIGIN__: string;
const originals = new WallpaperOriginals(path.join(__dirname, "wallpapers"),
  path.join(app.getPath("userData"), "wallpaper-originals"), __NAMI_WALLPAPER_ORIGIN__);
const wallpaperStorage = new WallpaperStorage(originals, () => emit({ type: "wallpaperStorage" }));
let selection: { token: string; controller: AbortController; designId: string; projectId: string; revision: number } | undefined;
let win: BrowserWindow;
let capture: Recorder | null = null;
let capturing = false,
  /** The running capture records a Material, not a take. */
  captureQuick = false,
  captureProject = "";
// Two exports at once on Macs with 24 GiB or more. Not free memory: macOS keeps most of it as
// file cache, so that test almost always said 1. Two cold exports together peak at ~5.5 GiB.
const capacity = totalmem() >= 24*1024**3 ? 2 : 1;
const slots = new MediaSlots(capacity, active => {
  indexer.pause(active, "processing");
  previews.pause("processing", active);
});
const audioProcessing = new AudioProcessing(slots);
/** Make cut-out jobs (person model → see-through file), one at a time in a worker process. */
const cutouts = new CutoutService({ slots, executable: process.execPath, workerPath: path.join(__dirname, "cutout-worker.cjs"),
  modelDir: path.join(app.getPath("userData"), "models"), scratch: path.join(app.getPath("temp"), "namicut-cutouts"),
  model: {
    ready: async () => !!await localModels().location("person"),
    async confirmDownload(requestedBy) {
      const answer = await dialog.showMessageBox(win, {
        type: "question", message: "Download Person cutout (176 MB)?",
        detail: (requestedBy ? requestedBy + "\n" : "") +
          "Background removal runs on this computer. The model will be available offline.",
        buttons: ["Cancel", "Download"], defaultId: 1, cancelId: 0,
      });
      return answer.response === 1;
    },
    async download(progress) {
      try { await localModels().download("person", progress, operationScope.getStore()?.check); }
      catch { throw Error("Person cutout unavailable. Retry in Settings → AI models."); }
    },
  },
  onChange: () => emit({ type: "cutouts", jobs: cutouts.list() }) });
const runExport = desktopExportRunner(process.execPath,path.join(__dirname,"export-worker.cjs"),resources);
const exportJobs = new ExportJobs(path.join(app.getPath("userData"),"export-jobs"),
  (request,signal,report) => slots.run(() => runExport(request,signal,report),signal), () => capacity);
const drags = new FileDrags(path.join(app.getPath("userData"), "temporary-drags"));

async function prepareDrag(key: string, source: DragSource) {
  if (!source || !["asset", "export", "job"].includes(source.kind) || typeof source.id !== "string")
    throw new Error("Choose an original file or completed export");
  const workspace = ui.root;
  const progress = (message: string) => emit({ type: "dragProgress", key, message });
  return drags.prepare(workspace, key, async (dir, signal) => {
    if (source.kind === "job") {
      const job = exportJobs.get(source.id, workspace);
      if (!job.result || job.projectId !== source.projectId || job.stage !== "completed")
        throw new Error("Finish exporting first");
      const file = await confined(job.projectDirectory, job.result.file);
      return stageFile(file, dir, signal, progress);
    }
    if (!ui.project || ui.displayedId !== source.projectId) throw new Error("Reopen this project");
    const view = ui.view(source.projectId);
    const projectDirectory = view.directory;
    const name = source.kind === "asset" ? view.project?.assets.find(asset => asset.id === source.id)?.name : undefined;
    const file = source.kind === "asset" ? await view.assetPath(source.id) : await resolveExportPath(projectDirectory, source.id);
    return stageFile(file, dir, signal, progress, name);
  });
}
/** The hand list: show a video or cover in Finder (the person uploads it from there). */
async function handFile(a: { projectId?: string; kind?: string; id?: string }) {
  if (!store.project || a.projectId !== store.project.id) throw new Error("Reopen this project");
  const file = a.kind === "video" ? await resolveExportPath(store.directory, String(a.id))
    : a.kind === "cover" ? await publishFile(store.directory, String(a.id)) : null;
  if (!file) throw new Error("Choose a video or cover");
  return shell.showItemInFolder(file);
}
let exportStatus: any = null;
declare const __NAMI_UPDATE_FEED__: unknown; // package.json build.publish, set by scripts/build.mjs
declare const __NAMI_NEWS__: string[] | undefined; // this version's CHANGELOG.md entry, set by scripts/build.mjs
const usage = new UsageReporting({
  file: path.join(app.getPath("userData"), app.isPackaged ? "usage-reporting.json" : "usage-preview.json"),
  version: __NAMI_VERSION__,
  platform: process.platform,
  arch: process.arch,
  connected: () => agents.ids().some(activeSession),
  send: app.isPackaged && !process.env.NAMI_USER_DATA && !process.argv.includes("--verify") ? fetch : null,
});
/** electron-updater keeps the installed version's download twice. The other copy lets the next update fetch only what changed. */
async function clearUsedUpdate() {
  const name = (await fs.readFile(path.join(process.resourcesPath, "app-update.yml"), "utf8")).match(/^updaterCacheDirName: *([\w-]+) *$/m)?.[1];
  const base = process.platform === "win32" ? process.env.LOCALAPPDATA : path.join(app.getPath("home"), "Library", "Caches");
  if (name && base) await fs.rm(path.join(base, name, "pending"), { recursive: true, force: true });
}
/** Settings → Version. Restart to update waits for recordings and exports. */
const updates = new Updates({
  version: app.getVersion(),
  feed: resolveFeed(typeof __NAMI_UPDATE_FEED__ === "undefined" ? null : __NAMI_UPDATE_FEED__, process.env.NAMI_UPDATE_FEED),
  settingsFile: path.join(app.getPath("userData"), "updates.json"),
  // A Windows build has this file only when it is signed. It names the signer every update must have.
  // A repackaged Mac copy without it cannot update either.
  supported: app.isPackaged && ["darwin", "win32"].includes(process.platform) && existsSync(path.join(process.resourcesPath, "app-update.yml")),
  news: typeof __NAMI_NEWS__ === "undefined" ? [] : __NAMI_NEWS__,
  clearDownload: clearUsedUpdate,
  prepared: process.platform === "darwin" ? (signal) => once(autoUpdater, "update-downloaded", { signal }) : undefined,
  // Loaded on first check, not at launch.
  loadUpdater: () => require("electron-updater").autoUpdater,
  blocked: () => capturing ? "Finish the recording first." : exportJobs.hasActive() ? "Wait for exports to finish." : "",
  emit: (view) => emit({ type: "updates", view }),
  log: (line) => console.log(line),
});
const copyFolders = new Map<string, string>();
let mcp: Server | null = null;
let pairings: Pairings | null = null;
let sharedCalls = 0;
let changingAccess = false;
const pairedSession = (id: string, raw: string) => "paired-" + id + "-" + createHash("sha256").update(raw).digest("hex").slice(0, 24);
function closePaired(id: string, projectId?: string, keepPin = false) {
  audioProcessing.revoke(id, projectId);
  transcriptionQueue.detach(id, projectId);
  cutouts.detach(id, projectId);
  for (const review of queue.waiting()) if (review.approvalId === id && (!projectId || review.projectId === projectId)) {
    review.status = "skipped";
    reviewChanged(review);
  }
  for (const job of exportJobs.list(store.root)) if (job.approvalId === id && (!projectId || job.projectId === projectId) && !isExportTerminal(job.stage))
    void exportJobs.cancel(job.id, store.root).catch(() => {});

  for (const sessionId of agents.ids()) if (sessionId.startsWith("paired-" + id + "-") && (!projectId || agents.get(sessionId)?.projectId === projectId)) {
    agents.close(sessionId, keepPin);
    frames.cancel(sessionId);
    connectionActivity.release(sessionId);
  }
}
const mcpFile = path.join(app.getPath("userData"), "mcp-connection.json");
const accessFile = path.join(app.getPath("userData"), "agent-access.json");
const agentConnector = () => connector(process.execPath, mcpScript(), mcpFile);
/** The `namicut` command for agents without MCP: the bundled launcher, or the dev build's script. */
const agentCommand = () =>
  process.platform === "win32"
    ? app.isPackaged ? `"${path.join(process.resourcesPath, "bin", "namicut.cmd")}"`
      : `set ELECTRON_RUN_AS_NODE=1&& "${process.execPath}" "${path.join(app.getAppPath(), "dist", "cli.cjs")}"`
  : app.isPackaged
    ? `'${path.join(process.resourcesPath, "bin", "namicut").replace(/'/g, "'\\''")}'`
    : `ELECTRON_RUN_AS_NODE=1 '${process.execPath}' '${path.join(app.getAppPath(), "dist", "cli.cjs")}'`;
function browse<T>(read:()=>Promise<T>) {
  const root=store.root;
  return browseLibrary(()=>{ if (store.root===root) emit({type:"libraryReady"}); },read);
}
function emit(event: unknown) {
  if ((event as {type?:string})?.type==="libraryChanged") invalidateBrowser();
  if (win && !win.isDestroyed()) win.webContents.send("nami:event", event);
}
/** Light preview copies of heavy videos for the shown project. Only its heavy-video set starts work, never an edit. */
const previews = new PreviewCopies();
function previewRows(s: ProjectStore = store) {
  if (!s.project) return [];
  const same = s.directory === store.directory;
  return previews.wanted(s.project).map((a) => {
    const row = (same && previews.status.get(a.id)) || { state: "waiting", progress: 0 };
    return { assetId: a.id, ...row, progress: Math.round(row.progress * 100) / 100, ...(previews.mustCopy(a.id) ? { required: true } : {}) };
  });
}
let previewEmit: ReturnType<typeof setTimeout> | undefined;
previews.onChange = () => {
  // Suspend scene extraction before the preview worker opens its input.
  indexer.pause(previews.hasWork, "preview");
  // Progress comes often; the screen needs it a few times a second at most.
  if (previewEmit) return;
  previewEmit = setTimeout(() => { previewEmit = undefined; emit({ type: "previews", previews: previewRows(), paused: previews.isPaused }); }, 250);
};
const syncPreviews = () => previews.sync(store.project, store.directory, (id) => store.assetPath(id));
// Send the saved edit with its state. An agent can have more calls in flight by the time a tool returns.
store.onChange = (receipt) => {
  const current = state(), owner = receipt?.owner;
  const made = receipt && current.project ? {
    projectId: current.project.id, revision: receipt.revision,
    items: receipt.touches.objects.map((x) => x.id),
    by: owner?.kind === "agent" ? {
      id: owner.sessionId ?? owner.client, client: owner.client, name: owner.helper || owner.label || owner.client,
      color: owner.color ?? 0, named: !!owner.helper || agents.projectSessions(current.project.id).length > 1,
    } : null,
  } : undefined;
  emit({ type: "state", state: current, made });
};
agents.onChange = () => emit({ type: "agents", rows: agentRows() });
// Outside the Mac the system's three window buttons share the header, so it needs their width too.
const NORMAL_MINIMUM = { w: process.platform === "darwin" ? 720 : 860, h: 600 };
/** The camera box while recording: shown, size and spot, remembered for next time. */
const cameraBoxFile = () => path.join(app.getPath("userData"), "camera-box.json");
async function readCameraBox(): Promise<CameraBoxPrefs> {
  try { return validCameraBox(JSON.parse(await fs.readFile(cameraBoxFile(), "utf8"))); } catch { return validCameraBox(null); }
}
/** `{"filmable": true}` lets other recorders see the recording controls. Off without the file. */
async function readControlsFilmable(): Promise<boolean> {
  try { return JSON.parse(await fs.readFile(path.join(app.getPath("userData"), "recording-controls.json"), "utf8"))?.filmable === true; } catch { return false; }
}
let cameraBoxWrite = Promise.resolve();
function saveCameraBox(prefs: CameraBoxPrefs) {
  cameraBoxWrite = cameraBoxWrite.then(() => atomic(cameraBoxFile(), validCameraBox(prefs))).catch((e) => console.warn("[camera box] not saved", e));
}
// Like the playhead selection, the open style is temporary. It grants no access.
let libraryView: {workspace:string; styleId?:string; editing:boolean} | undefined;
/** What the user is pointing at, per project, for editor_pointer. Kept in memory only. */
const pointers = new Map<string, Pointer>();
/** Clips each agent change touched (`projectId:revision`), for Jump and the glow. This run only. */
const touched = new Map<string, { clipIds: string[]; start: number }>();
/** Closes sessions whose connector process has ended, so their videos are free for other agents. */
function releaseEndedSessions() {
  for (const r of agents.rows()) {
    const s = agents.get(r.id);
    if (!s?.pid || s.closed) continue;
    try { process.kill(s.pid, 0); } catch (e: any) { if (e?.code === "ESRCH") agents.close(s.id); }
  }
}
// Every change (user or agent) goes into that project's change list, in order.
const historyWrites = store.enableHistory(error => {
  console.error("Change history pending", error);
  dialog.showErrorBox("Video saved, history pending", "Check your storage connection and reopen NamiCut to recover the change list.");
});
store.onSessionChange = (session, change) => {
  if (!change) return;
  if (change.kind === "commit" && change.command !== "transcript" && change.meta?.author.kind !== "agent") {
    const previous = session.past.at(-1);
    if (previous) {
      const seen = new Set(speechSources(previous));
      const added = speechSources(session.project).filter(id=>!seen.has(id));
      if (added.length) void maybeAutoTranscribe(session.id,added);
    }
  }
  emit({ type: "changes", projectId: session.id });
};
const connectionActivity = new ConnectionActivity();
const setupProgress = new AgentSetup(path.join(app.getPath("userData"), "agent-setup.json"));
let changingAgent = false;
let loginPath: Promise<string> | undefined;
/** Apps opened from Finder get a minimal PATH; agent CLIs live where the user's shell finds them. */
function shellPath() {
  return (loginPath ??= new Promise<string>((resolve) => {
    const child = spawn(process.env.SHELL || "/bin/zsh", ["-lc", 'printf %s "$PATH"'], { windowsHide: true, stdio: ["ignore", "pipe", "ignore"] });
    let out = "";
    child.stdout.on("data", (d) => (out += d));
    const timer = setTimeout(() => child.kill(), 5000);
    child.on("close", () => { clearTimeout(timer); resolve(out); });
    child.on("error", () => resolve(""));
  }));
}
function appDeps(): AppDeps {
  // Development checks point this at a throwaway folder so real agent settings are never touched.
  const home = process.env.NAMI_AGENT_HOME || homedir();
  const searchPath = async () => [
    ...(process.platform === "win32" ? process.env.PATH || "" : await shellPath()).split(path.delimiter),
    path.join(home, ".local", "bin"), path.join(home, ".grok", "bin"), path.join(home, ".kimi-code", "bin"),
    ...(process.platform === "win32" ? [] : ["/opt/homebrew/bin", "/usr/local/bin", "/usr/bin"]),
  ].filter(Boolean);
  return {
    home,
    openCodeDesktop: async () => (await desktopAgents()).some(host => host.name === "OpenCode"),
    configHome: process.env.NAMI_AGENT_HOME ? undefined : process.env.XDG_CONFIG_HOME,
    codexHome: process.env.NAMI_AGENT_HOME ? undefined : process.env.CODEX_HOME,
    claudeDir: process.env.NAMI_AGENT_HOME ? undefined : process.env.CLAUDE_CONFIG_DIR,
    which: async (command) => {
      for (const dir of await searchPath()) {
        if (!path.isAbsolute(dir)) continue;
        // npm installs its commands on Windows as .cmd files.
        for (const end of process.platform === "win32" ? [".exe", ".cmd"] : [""]) {
          const file = path.join(dir, command + end);
          if (await fs.access(file, fs.constants.X_OK).then(() => true, () => false)) return file;
        }
      }
      return "";
    },
    run: async (command, args) => {
      const env: NodeJS.ProcessEnv = { ...process.env, HOME: home, PATH: (await searchPath()).join(path.delimiter) };
      delete env.ELECTRON_RUN_AS_NODE;
      if (process.env.NAMI_AGENT_HOME) {
        delete env.CODEX_HOME;
        delete env.CLAUDE_CONFIG_DIR;
      }
      await new Promise<void>((resolve, reject) => {
        const script = /\.cmd$/i.test(command);
        if (script && [command, ...args].some(a => /["%\r\n]/.test(a))) throw new Error("This folder name can't be used in agent settings.");
        const child = script
          ? spawn(`"${command}"`, args.map(a => `"${a}"`), { windowsHide: true, cwd: home, env, shell: true, stdio: ["ignore", "pipe", "pipe"] })
          : spawn(command, args, { windowsHide: true, cwd: home, env, stdio: ["ignore", "pipe", "pipe"] });
        child.stdout.resume();
        child.stderr.resume();
        const timer = setTimeout(() => child.kill(), 60_000);
        child.on("error", (e) => { clearTimeout(timer); reject(e); });
        child.on("close", (code) => {
          clearTimeout(timer);
          code === 0 ? resolve() : reject(new Error(`${path.basename(command)} could not update its settings. Check the active profile and try again.`));
        });
      });
    },
  };
}
const agentIcons = new Map<string, string>();
async function desktopAgents() {
  const appData = app.getPath("appData");
  return agentDirectory(appDeps(), async file => {
    const cached = agentIcons.get(file);
    if (cached) return cached;
    // getFileIcon returns the same generic macOS bundle image for every .app.
    const bundle = path.basename(file);
    const resource = bundle === "Claude.app" ? "electron.icns" : bundle === "Visual Studio Code.app" ? "Code.icns" : "icon.icns";
    const icon = process.platform === "darwin"
      ? await nativeImage.createThumbnailFromPath(path.join(file, "Contents", "Resources", resource), { width: 72, height: 72 })
      : await app.getFileIcon(file, { size: "normal" });
    if (icon.isEmpty()) return "";
    const data = icon.toDataURL();
    agentIcons.set(file, data);
    return data;
  }, { appData, standardProfile: app.getPath("userData") === path.join(appData, "Nami Editor") });
}
function activeSession(id: string) {
  const s = agents.get(id);
  return !!s && !s.closed && !s.stopped && Date.now() - s.lastContact < agents.idleMs;
}
async function agentApps() {
  const apps = await listApps(appDeps(), agentConnector());
  const hints = setupProgress.list(store.root);
  const saved = pairings?.workspace === store.root ? pairings.reconcile()
    : store.root ? await approvals(mcpFile, store.root) : null;
  const managed = apps.map(({ setupId, ...a }) => ({
    pairSlot: setupId, restart: hints.some(h => h.step === "restart" && h.name === a.name && h.id === setupId),
    ...a, ...connectionActivity.status(saved?.find(r => r.slot === setupId)?.id ?? setupId, a.name, activeSession), tracked: !!setupId,
  }));
  const manual = connectionActivity.manual(saved?.map(r => ({ setupId: r.id, name: r.name })) ?? apps, activeSession);
  const handoffs = hints.filter(h => h.step !== "restart" && !manual.some(a =>
    a.id === "manual:" + h.id + ":" + h.name || (h.name === "Claude Desktop" && a.name === h.name)));
  const restricted = saved !== null || (!!store.root && (await readAccess(accessFile))?.workspace !== store.root);
  return { managed, manual, handoffs, restricted,
    approvals: (saved ?? []).map(r => ({ ...r, ...connectionActivity.status(r.id, r.name, activeSession) })),
    pending: pairings ? [...pairings.pending.values()].map(r =>
      ({ ...r, name: apps.find(a => a.setupId === r.slot)?.name ?? r.name })) : [] };
}
function agentRows() {
  return agents.rows().map((r) => {
    const s = agents.get(r.id);
    return {
      ...r,
      // Numbered name on its video ("Codex 2") and colour index (0-7).
      ...(s && r.projectId ? agents.identity(s, r.projectId) : {}),
      projectName: ui.sessions.find((s) => s.id === r.projectId)?.project.name || "",
    };
  });
}
// NamiCut's own icon carries export activity; workers never show icons of their own.
const exportStages = new Map<string, string>();
function showExportActivity() {
  const jobs = exportJobs.list(store.root),
    status = exportDockStatus(jobs);
  if (win && !win.isDestroyed()) win.setProgressBar(status.fraction);
  if (process.platform === "darwin") app.dock?.setBadge(status.running ? String(status.running) : "");
  if (Notification.isSupported())
    for (const notice of exportNotices(exportStages, jobs)) {
      const n = new Notification({ title: notice.title, body: notice.body, silent: notice.kind === "completed" });
      if (notice.file) n.on("click", () => shell.showItemInFolder(notice.file!));
      n.show();
    }
  exportStages.clear();
  for (const j of jobs) exportStages.set(j.id, j.stage);
}
exportJobs.onChange = () => {
  updates.refresh();
  const active = exportJobs.hasActive();
  indexer.pause(active, "export");
  previews.pause("export", active);
  emit({ type: "exportJobs", jobs: exportJobs.list(store.root) });
  showExportActivity();
};
function state(s: ProjectStore = store) {
  // Opening, showing or importing can change the shown project's heavy videos; this check is cheap otherwise.
  syncPreviews();
  const undoStep = s.session?.targetStep(USER, "undo") ?? null;
  const redoStep = s.session?.targetStep(USER, "redo") ?? null;
  return {
    project: s.snapshot(),
    /** Scenes in video order with their active take and timeline span (spans are null when not on the timeline). */
    scenes: s.project ? scenesOverview(s.project) : [],
    workspace: s.root,
    projectDirectory: s.directory,
    canUndo: !!undoStep, canRedo: !!redoStep,
    undoStep, redoStep,
    capturing,
    captureQuick: capturing && captureQuick,
    /** macOS hides the window buttons in full screen; the top-bar pill then shows only its icon button. */
    fullScreen: !!win && !win.isDestroyed() && win.isFullScreen(),
    busy: s.busy,
    exportStatus,
    exportJobs: exportJobs.list(store.root),
    /** Light copies the preview plays for videos over 1080p (export and stills always read the originals). */
    previews: previewRows(s),
    cutouts: cutouts.list(s.project?.id),
    mcpEnabled: !!mcp,
    agents: agentRows(),
    mcpCommand: mcp ? setupText("json", agentConnector()) : "",
    templates: [...TEMPLATES, ...libraries.flatMap((l) => l.templates)],
    libraries,
    pythonPath,
    capabilities: {
      timeUnit: "microseconds",
      motion: {file:"editor_add_motion {path,projectRoot,variables?,scripts?:{exactRemoteURL:approvedLocalScript},revision,start}",variables:"editor_edit motionUpdate {id,clipId,parameters}; clipId isolates the selected instance",source:"editor_motion_source {id}; editor_update_motion_source {id,revision,length?:\"file\"|\"clip\"} (if the file's length changed it returns needsChoice with both lengths and commits nothing)",frame:"editor_frame {time,revision}; drawn in the background with the export engine",network:false,roots:"Connect external folders in Motion > Add folder; agents cannot grant access"},
      review: { packet:"editor_review_packet {packetId}", images:"editor_review_image {packetId,noteId,kind:clean|marked|crop|reference}", result:"editor_review_frame {noteId,revision,packetId}; use the current packet for prepared feedback", report:"editor_review_report {revision,packetId,notes:[{noteId,outcome:addressed|blocked|open,reason?}]}; reason required for blocked", acceptance:"User only; image retrieval is not approval", quality:`User and agent review frames are composed in the background by the export engine, up to ${reviewFrameMaxEdge} px on the long edge.`, target:"Whole frame unless the user explicitly selects a clip. No automatic element picking or object tracking." },
      speed: {
        min: 0.25,
        max: 4,
        command: "speed",
        preserves: "source interval; timeline length changes",
      },
      crop: "normalized source rectangle",
      layoutStyle: { padding: { min: 0, max: 0.25, default: 0.065, command: "layoutStyle {value:{padding}}" } },
      layout:
        "Timed layouts: layoutAdd {layout:{id?,name?,start,duration,screen?:{rect,crop?,fit?,appearance?,visible?},camera?:same,background?,backdrop?,wallpaperId?,backgroundAssetId?}}; layoutUpdate {id,value,resetBackground?}; layoutBackgroundReset {id} clears section overrides to inherit canvas; layoutSplit {id?,at} (omit id to split a default gap into two inherited sections atomically); layoutDuplicate {id,start?}; layoutRemove {id}. Non-overlapping intervals, integer microseconds. Prefer computed layouts: kind screen|bubble|side|camera (side becomes stacked on portrait canvases) with optional position {x,y} 0..1 (bubble anchor), cameraFirst (camera left/top), split 0.2..0.75 (camera share), transitionIn glide|cut (default glide: a 0.8 s spring from the previous layout); null clears an option. layoutStyle {value:{padding?:0..0.25 (default 0.065; 0 = edge to edge; corners and shadow fade in over the first 0.02),padded? (older; true = 0.065, false = 0),cameraShape?:rounded|circle,cameraSize?:0.6..1.6,cameraFocus?:{x,y} 0..1 (face point kept in frame when the camera is cropped; default 0.5,0.4)}} is project-wide; layoutApplyAll {id} copies position/side/split to sections of the same kind. Sections with screen/camera rectangles are Custom (older). Uncovered ranges use the automatic layout when layoutStyle.auto, else base canvas/clip settings. Nullable wallpaperId/backgroundAssetId clear those background sources.",
      recording: "human-controlled desktop selection",
      exports: {
        jobs:"editor_export_submit {projectId,revision,options?,range?:{start,end},idempotencyKey?}; returns durable job id immediately. editor_export_status/list/cancel/retry. Range is inclusive start, exclusive end in microseconds. Editing remains available. editor_export waits for completion for legacy callers.",
        video:
          "MP4 H.264/AAC; native, 720p, 1080p, 4K or custom width; 1–60 FPS",
        audio: "WAV PCM24 or M4A AAC; edited mix at 48 kHz",
        text: "edited transcript TXT or caption SRT",
        settings:
          "options {kind,preset?,size?,width?,fps?,quality?,format?,channels?,captions?}; output settings do not change the edit",
      },
      transcription: "local word timestamps",
      transcriptEditing: "transcriptSpacing {key,whitespace} stores display-only spaces/newlines at word:instanceId:wordId anchors. cutWords/cutRange and clip removal retain removedMedia records. restoreMedia {id} restores a removed section without reverting unrelated edits, including graphics the cut moved or removed; nested sections restore outermost first. Graphics stay pinned to the words under their start and are never sliced by a cut. A ripple cut inside a graphic sets clip.needsSync [{at,duration,cutId}] (a tag on the timeline); when the user asks to fix the tagged graphics, re-time every clip with needsSync to its words. Re-syncing it (motionUpdate/motionSourceUpdate/timing patch) or patch {needsSync:null} clears it. Diverged join edges or filled gaps reject restoration without overwriting media.",
      scenes:
        "Record next appends a distinct chunk. Page tables do not create scenes automatically. state.scenes lists them in video order with selectedTakeId, span {start,end}|null and takes {archived,active}. scene {name,id?} adds/renames (1-80 chars); useTake {takeId} swaps that take into its scene in place: the old take's cuts, layout sections and captions inside the scene are kept with the old take and come back when it is used again; everything after moves by the length difference (useTake {takeId,start} instead adds an independent copy at start). moveScene {id,index} reorders a scene and moves its whole span. takeArchive {id,archived} hides/restores a spare take (never the active one). takeRename {id,name}; takeEditReset {takeId} makes a spare take start uncut; sceneRemove {id} only for a scene with no takes; scenesSync {board:{blockId,rows:[{rowId,number,spoken,onScreen,name?}]}} forces a sync when explicitly requested; teleprompter {on?,wpm? 80-240}. restoreChunkTake {takeId} restores a spare in place and archives the displaced take. Never delete takes. moveTake {takeId,direction} is kept for older callers.",
      captions:
        "captions {assetId?,assetIds?,wordsPerCaption?,preserveManual?}; caption {id,value:{text?,start?,duration?}}; removeCaption {id}; captionsEnabled {enabled}. Caption times are timeline microseconds.",
      overlayTracks:
        "overlayTrack {name?}; editor_add_motion accepts trackId; patch accepts trackId",
      linkedEditing:
        "Recordings link sources by instance. Split, timing trims, moves, duplicate, speed and delete expand linked clips. link {ids,linked} groups or unlinks. wordText {id,text} corrects words without changing timing. cutWords accepts source word IDs or clipId-wordId occurrence keys.",
      trackControls:
        "track {id,value:{name?,muted?,hidden?,role?:voice|music|sfx (sound lanes)},index?}; moveTrack {id,by} moves a lane by places among picture lanes (or sound lanes), +1 = forward (in front of more); stored track order is back to front and the timeline lists picture lanes front first; removeTrack {id} removes an overlay lane and clips, preserving original sources.",
      appearance:
        "patch accepts appearance {shape:rectangle|circle|rounded,frame:none|window|browser|macbook|iphone|ipad|android,padding:0..0.2,shadow:0..1,cornerRadius:0..0.5} and transition {kind:fade|slide-left|slide-right|slide-up|slide-down|wipe-left|wipe-right,duration:microseconds}; these are entrance effects. canvas.backdrop:solid|dusk|sand|forest|graphite.",
      audioTracks:
        "microphone and system audio are separate synchronized lanes; patch fadeIn/fadeOut in microseconds; embedded media uses the same sound mix",
      zooms:"Zoom blocks are pinned to a screen recording's own (source) time in microseconds: {id,assetId,start,end,level:1.1..4,focus:{kind:cursor}|{kind:point,x,y 0..1 of the screen picture},animation:smooth|instant,origin:auto|manual}. zoomAdd {zoom:{assetId,start,end,level,focus,animation}}; zoomUpdate {id,value:{start?,end?,level?,focus?,animation?}} (any edit makes it manual); zoomRemove {id}; zoomSplit {id,at:source µs}; zoomApplyAll {id}; zoomAuto {range?:{start,end} timeline µs} makes zooms from the recording's clicks and typing and replaces only untouched auto zooms; zoomStyle {value:{follow:steady|balanced|snappy,shrinkCamera,hideCameraUnderCursor,autoNewRecordings (default false),defaultLevel}}; cursorStyle {value:{visible,size:24..128,smoothing:off|smooth,click:none|ring,hideWhenStill,removeShakes}|null}. Zooms on one recording never overlap.",
      effects: effectsGuide(),
      nativeEffects: EFFECTS,
      looks: looksGuide(),
      finishing:"Screen punches were replaced by zooms (old screen punches open as manual zooms); old camera punches read as zoom effects. patch bindings [{variable,kind:word,instanceId,wordId,offset?,index?}|{variable,kind:transcript,instanceId?}]; CSV index zero-based, offset timeline microseconds; graphics without embedded media only",
    },
  };
}
function mcpScript() {
  return app.isPackaged
    ? path.join(process.resourcesPath, "mcp.cjs")
    : path.join(app.getAppPath(), "dist/mcp.cjs");
}
function helper() {
  return app.isPackaged
    ? path.join(process.resourcesPath, "nami-capture")
    : path.join(app.getAppPath(), "native/capture-macos/bin/nami-capture");
}
/** Recording blocks the screen and its project; other projects stay available to agents. */
/** Why a project cannot be moved to the Trash right now, or "" when it can. */
function trashBlocked(projectId: string) {
  if (capturing && captureProject === projectId) return "Stop the recording first";
  if (exportJobs.list(store.root).some((j) => j.projectId === projectId && !isExportTerminal(j.stage)))
    return "Wait for its export to finish";
  if (agents.projectSessions(projectId).some((s) => s.state === "editing" || s.state === "checking"))
    return "An agent is editing this project";
  const session = store.sessions.find(s => s.id === projectId);
  const speech = transcriptionQueue.status(projectId);
  if ((session && !session.idle) || materials.pending(projectId) || speech.active || speech.queued.length || audioProcessing.active(projectId))
    return "Wait for the current operation to finish";
  if (queue.waiting().some(r => r.projectId === projectId) ||
      [...queue.reviews.values()].some(r => r.projectId === projectId && r.delivery?.state === "sending"))
    return "Finish reviewing or sending this post first";
  return "";
}
/** Keep the open session and agent links intact unless the requested removal succeeds. */
async function removeProject(root: string, id: string, directory: string, revision: number, mode: "trash" | "bin" | "draft") {
  await historyWrites.drain();
  await store.changeProjectList(root, async () => {
    const locations = await discoverLocations(root,undefined,undefined,{target:id});
    const folder = await trashableFolder(root, directory, id, locations);
    const manifest = await confined(folder, path.join(folder, "project.nami.json"));
    const disk = JSON.parse(await fs.readFile(manifest, "utf8"));
    if (disk.id !== id || disk.revision !== revision) throw Error("Project changed. Reopen the project menu.");
    if (mode === "draft" && !await isEmptyDraft(folder, disk)) throw Error("Draft changed.");
    const blocked = trashBlocked(id);
    if (blocked || historyWrites.pending) throw Error(blocked || "Wait for changes to save.");
    const session = store.sessions.find(s => s.id === id);
    if (session) session.busy = "Moving project…";
    try {
      if (mode === "bin") await changeBin(root, id, locations, false);
      else await moveToSystemTrash(root, id, folder, file => shell.trashItem(file));
      if (pairings) await pairings.links.link(id, true).catch(e => console.warn("Link cleanup pending", e));
      store.forget(id);
    } finally {
      if (session) session.busy = "";
    }
  });
  store.onChange();
}
/**
 * The user left a project they started from Home without adding anything: move its folder to
 * the Trash quietly. Only this one project is checked; agent-made projects are never marked.
 */
async function dropEmptyDraft(projectId: string) {
  if (!projectId || trashBlocked(projectId)) return false;
  indexer.cancel(projectId);
  const session = store.sessions.find((s) => s.id === projectId);
  if (!session) return false;
  try {
    if (!(await isEmptyDraft(session.directory, session.project))) return false;
    await removeProject(store.root, projectId, session.directory, session.project.revision, "draft");
    return true;
  } catch (e) {
    console.warn("Kept an empty draft:", e);
    return false;
  }
}
function ensureIdle(s: ProjectStore = store, agent = false) {
  if ((capturing && (!agent || s.project?.id === captureProject)) || s.busy)
    throw new Error("Finish the current recording or operation first");
}
async function job<T>(s: ProjectStore, name: string, fn: () => Promise<T>, agent = false) {
  ensureIdle(s, agent);
  s.busy = name;
  s.onChange();
  try {
    return await fn();
  } finally {
    s.busy = "";
    s.onChange();
  }
}
async function addMotion(store: ProjectStore, a: any) {
  if (!store.project || !store.session?.canRebase(a.revision)) throw new Error("Project changed. Read state before adding motion.");
  if ([a.path,a.source,a.templateId].filter(Boolean).length > 1) throw new EditProblem("Choose exactly one of path, source or templateId");
  const projectId = store.project.id, directory = store.directory;
  const roots = await assetRoots(store.root);
  const linked = libraries
    .flatMap((l) => l.templates)
    .find((t) => t.id === a.templateId);
  let motion: Motion = a.path
    ? await loadSourcePackage({entry:a.path,projectRoot:a.projectRoot || roots.find(r=>r.id===a.rootId)?.path || path.dirname(a.path),destination:directory,roots,variables:a.variables || a.parameters,duration:a.duration,scripts:a.scripts})
    : linked
    ? await loadTemplate(linked, directory)
    : a.source
      ? {
          id: uid(),
          name: a.name || "Custom motion",
          engine: "hyperframes/1",
          revision: 1,
          source: a.source,
          duration: a.duration || ticks(5),
          parameters: a.parameters || {},
        }
      : template(a.templateId || "clear-title", a.duration, a.parameters);
  if (store.project?.id !== projectId || store.directory !== directory) throw new Error("Project changed during component preparation");
  if (a.name) motion.name = a.name;
  motion=await prepareCompositionMedia(motion,directory);
  return store.commit(
    { type: "motion", motion, start: a.start || 0, trackId: a.trackId },
    a.revision,
    {projectId,directory},
  );
}
/**
 * A project's picture (Home, Board, Posts): the picked Post cover; without one, its final (or latest) video export,
 * else its first video or image (never a wallpaper), dark opening frames skipped.
 */
async function homePicture(dir: string) {
  const picked = (await readDraft(dir).catch(() => null))?.pack?.covers?.find((c: any) => c.picked);
  const cover = picked ? await publishFile(dir, picked.path).catch(() => null) : null;
  if (cover) return homeThumbnail(dir, { file: cover, kind: "image" });
  const p = JSON.parse(await fs.readFile(await confined(dir, path.join(dir, "project.nami.json")), "utf8"));
  validate(p);
  const delivery = await readDelivery(dir);
  const r = delivery.exports.find((v) => v.id === delivery.finalExportId) || [...delivery.exports].reverse().find((v) => !v.kind || v.kind === "video");
  const asset = pictureAsset(p);
  if (!r && !asset) return null;
  const file = r ? await confined(dir, path.resolve(dir, r.path)) : await resolveAssetFile(dir, asset!, await assetRoots(store.root));
  return homeThumbnail(dir, { file, kind: !r && asset!.kind === "image" ? "image" : "video" });
}
/** One still from an export, saved as a cover in publish-files/. */
async function coverFrame(directory: string, exportId: string, seconds: number) {
  if (!exportId) throw new Error("Pick the pack's video first");
  if (!Number.isFinite(seconds) || seconds < 0) throw new Error("Frame time must be seconds from the start");
  const delivery = await readDelivery(directory);
  const record = delivery.exports.find((r) => r.id === exportId);
  if (!record || (record.kind && record.kind !== "video")) throw new Error("That export isn't a video in this project");
  const source = await resolveExportPath(directory, exportId);
  const time = Math.min(seconds, Math.max(0, record.duration / 1e6 - 0.05));
  const tmp = path.join(app.getPath("temp"), `namicut-cover-${uid()}.jpg`);
  try {
    await run(binary("ffmpeg"), ["-v", "error", "-ss", time.toFixed(3), "-i", source, "-frames:v", "1", "-q:v", "2", "-y", tmp]);
    return await addPublishFile(directory, `cover-${Math.round(time * 10) / 10}s.jpg`, { from: tmp });
  } finally {
    await fs.rm(tmp, { force: true });
  }
}
/**
 * The Posts queue: the only way anything leaves NamiCut. A send freezes exactly what goes out.
 * An agent's send waits for the user's approval (Posts page, Board, notification) when "Ask before posting" is on;
 * pressing Post in the app is its own approval. A waiting send follows pack edits until it is approved.
 */
const queue = new PostQueue(app.getPath("userData"));
const queueReady = queue.load();
const replacingPosts = new Set<string>();
function reviewChanged(r: Review) {
  emit({ type: "review", projectId: r.projectId, review: reviewView(r) });
  void queue.save();
}
async function invalidateChangedDestinations(id: string, sender?: Sender) {
  await queueReady;
  const current = sender && !isProvider(sender.kind) ? await senders.destination(sender) : undefined;
  for (const review of queue.waiting()) {
    if (review.senderId !== id || (review.senderKind !== "webhook" && review.senderKind !== "custom")) continue;
    if (current && current.version === review.destinationVersion && review.payload.posts.every((p) => sender!.apps.includes(p.app))) continue;
    review.status = "stale";
    reviewChanged(review);
  }
}
/** Builds what a send would post from the pack as it is now (used when it opens and when a waiting one follows an edit). */
async function freeze(directory: string, projectName: string, o: { id: string; sender?: Sender; apps?: string[]; when: string | null; slot?: boolean; again?: boolean; replacing?: string[]; destinations?: Map<string, string | null>; selectedSender?: boolean; allAccountsForApp?: boolean }) {
  const madeFor = (await readPage(directory)).madeFor;
  const { pack, migrated } = await readPack(directory, madeFor);
  const delivery = await readDelivery(directory);
  if (migrated && !pack.videoExportId) pack.videoExportId = delivery.finalExportId ?? delivery.exports.filter((r) => !r.kind || r.kind === "video").at(-1)?.id ?? null;
  if (!pack.videoExportId) throw new Error("Pick the pack's video on the Post tab first");
  const videoPath = await resolveExportPath(directory, pack.videoExportId);
  const locked = sentRows((await readPosts(directory)).posts.filter((p) => p.status !== "scheduled" || !o.replacing?.includes(p.reviewId)), pack.videoExportId);
  // The agent's initial request can select every row of an app. Prepared sends and edits select exact rows.
  const matches = (a: Pack["apps"][number], x: string) => rowOf(a) === x || (o.allAccountsForApp && a.app === x);
  if (o.apps && (!Array.isArray(o.apps) || o.apps.some((x) => !pack.apps.some((a) => matches(a, x))))) throw new Error("apps must be apps (or app|account rows) that are in the pack");
  const list = await channels();
  const selected = o.selectedSender ? o.sender?.id : undefined;
  const route = rowChannels(pack.apps, selected ? list.map((c) => ({ ...c, on: c.connectionId === selected })) : list);
  const skipped: Review["skipped"] = [];
  const apps: string[] = [];
  const to: Record<string, string> = {};
  for (const a of pack.apps) {
    const id = rowOf(a), ch = route.get(id);
    if (o.apps && !o.apps.some((x) => matches(a, x))) continue;
    if (o.destinations && o.destinations.get(id) !== (ch?.key ?? null)) throw new Error("The posting accounts changed. Check the Post tab and try again.");
    if (!a.on) skipped.push({ app: a.app, reason: "Off for this video" });
    else if (rowMissing(a, route)) skipped.push({ app: a.app, reason: "That account isn't connected any more" });
    else if (o.sender && !ch) skipped.push({ app: a.app, reason: "By hand: the user posts it, so NamiCut can't post or schedule it" });
    else if (o.sender && ch?.connectionId !== o.sender.id) skipped.push({ app: a.app, reason: `Not set up in ${o.sender.name}` });
    else if (o.sender && isProvider(o.sender.kind) && !ch?.account) skipped.push({ app: a.app, reason: `No account in ${o.sender.name}` });
    else if (sentFor(locked, a, ch?.key) && !o.again) skipped.push({ app: a.app, reason: "Already sent for this video" });
    else {
      apps.push(id);
      // Where a row without an account posts: its channel's account (with a connection picked, only one of its own).
      if (!a.account && ch?.account) to[id] = ch.key;
    }
  }
  const payload = named(buildPayload(pack, { reviewId: o.id, project: projectName, when: o.when, slot: o.slot, apps, to, videoFile: path.basename(videoPath) }), list);
  if (o.sender && !isProvider(o.sender.kind)) payload.cover = multipartCover(payload);
  const destinationVersion = o.sender && !isProvider(o.sender.kind) ? (await senders.destination(o.sender)).version : undefined;
  return { apps, skipped, payload, videoPath, destinationVersion, packVersion: pack.version, exportId: pack.videoExportId,
    coverPath: payload.cover ? path.join(directory, payload.cover) : null };
}
async function openReview(s: ProjectStore, o: { approvalId?: string; check?: () => void; senderKind: Review["senderKind"]; sender?: Sender; requestedBy: "user" | "agent"; agent?: string; apps?: string[]; when?: string | null; slot?: boolean; again?: boolean; batch?: string;
  prepared?: { id: string; projectId: string; frozen: Awaited<ReturnType<typeof freeze>> } }) {
  if (!s.project) throw new Error("Open a project first");
  await queueReady;
  const directory = s.directory, projectId = s.project.id;
  if (o.prepared && o.prepared.projectId !== projectId) throw new Error("Project changed");
  const id = o.prepared?.id ?? uid();
  const when = o.when ? new Date(o.when).toISOString() : null;
  const frozen = o.prepared?.frozen ?? await freeze(directory, s.project.name, { id, sender: o.sender, apps: o.apps, when, slot: o.slot, again: o.again,
    selectedSender: o.requestedBy === "agent", allAccountsForApp: o.requestedBy === "agent" });
  o.check?.();
  if (o.approvalId && queue.waiting().some(r => r.projectId === projectId &&
      r.approvalId !== o.approvalId && r.apps.some(x => frozen.apps.includes(x))))
    throw new Error("Resolve the pending post in NamiCut first.");
  // An agent asking again for the same apps of this video replaces its earlier waiting send (never two of the same post).
  if (o.requestedBy === "agent")
    for (const r of queue.waiting()) if (!r.change && r.projectId === projectId && r.apps.some((x) => frozen.apps.includes(x))) { r.status = "skipped"; reviewChanged(r); }
  const r: Review = {
    id, projectId, directory, approvalId: o.approvalId, projectName: s.project.name, senderKind: o.senderKind, by: o.senderKind === "agent" ? "agent" : "user",
    ...(o.sender ? { senderId: o.sender.id, senderName: o.sender.name } : {}),
    ...(o.agent ? { agent: o.agent } : {}), requestedBy: o.requestedBy, when, ...(o.slot ? { slot: true as const } : {}), again: !!o.again, ...frozen,
    status: "waiting", createdAt: new Date().toISOString(), ...(o.batch ? { batch: o.batch } : {}),
  };
  queue.reviews.set(id, r);
  reviewChanged(r);
  return r;
}
/** A waiting send follows the pack: after an edit it shows (and posts) the new version. One that can't go out as it is turns stale. */
async function followPack(projectId: string) {
  for (const r of queue.waiting().filter((x) => x.projectId === projectId)) {
    const seen = reviewApprovalKey(r);
    const current = () => (r.status === "waiting" || r.status === "stale") && !approving.has(r.id) && reviewApprovalKey(r) === seen;
    // An agent's change: only an edit follows the pack (it sends the pack's text); a move or unschedule has nothing to follow.
    if (r.change && r.change.action !== "edit") continue;
    try {
      const f = r.change
        ? await manager.payloadFor(r.directory, r.projectName, r.id, r.apps.map(rowParts), r.change.to ?? r.change.from ?? new Date(Date.now() + 3600e3).toISOString())
        : await freeze(r.directory, r.projectName, { id: r.id, sender: r.senderId ? await senders.get(r.senderId) : undefined, apps: r.apps, when: r.when, slot: r.slot, again: r.again, selectedSender: r.requestedBy === "agent" });
      if (!current()) continue;
      if ("destinationVersion" in f && f.destinationVersion !== r.destinationVersion) throw new Error("The connection changed.");
      if ("apps" in f && Array.isArray(f.apps) && !f.apps.length) throw new Error("Nothing left to send");
      Object.assign(r, f, { status: "waiting" });
    } catch {
      if (!current()) continue;
      r.status = "stale";
    }
    reviewChanged(r);
  }
}
/**
 * The person switched apps on or off in the Post tab: a waiting send of this video takes the switched-on app
 * (when its sender can post there; an agent's own send can take any app in the pack) and drops the switched-off one.
 */
const pickedCover = (p: Pack | null | undefined) => p?.covers.find((c) => c.picked)?.path ?? "";
async function followSwitches(projectId: string, before: Pack, after: Pack) {
  const on = (p: Pack, id: string) => !!p.apps.find((a) => rowOf(a) === id)?.on;
  for (const r of queue.waiting().filter((x) => x.projectId === projectId && !x.change)) {
    const sender = r.senderId ? await senders.get(r.senderId).catch(() => undefined) : undefined;
    if (approving.has(r.id) || (r.status !== "waiting" && r.status !== "stale")) continue;
    let apps = r.apps.filter((x) => after.apps.some((a) => rowOf(a) === x) && !(on(before, x) && !on(after, x)));
    for (const a of after.apps)
      if (a.on && !on(before, rowOf(a)) && !apps.includes(rowOf(a)) && (!r.senderId || sender?.apps.includes(a.app))) apps.push(rowOf(a));
    apps = after.apps.map(rowOf).filter((x) => apps.includes(x));
    if (apps.join() !== r.apps.join()) r.apps = apps;
  }
}
/** A waiting post gets a time of its own (null = as soon as it's approved): it stops waiting for the next free slot. */
function reviewWhen(r: Review, when: string | null) {
  const { slot: _slot, ...payload } = r.payload;
  delete r.slot;
  r.when = when;
  r.payload = { ...payload, when };
}
function reviewFor(id: unknown, projectId?: string) {
  const r = queue.reviews.get(String(id || ""));
  if (!r) throw new Error("Send not found. Start a new one with editor_publish_send.");
  if (projectId && r.projectId !== projectId) throw new Error("That send belongs to another video");
  return r;
}
/**
 * Approves a waiting send (a click in NamiCut, or Ask before posting off) and starts it when NamiCut runs the sender.
 * `seen` identifies the send the person looked at, including its accounts and time.
 */
async function approveReview(r: Review, seen = reviewApprovalKey(r), waitForDelivery = false) {
  const checkOwner = () => {
    if (r.approvalId && !pairings?.reconcile().some(row => row.id === r.approvalId &&
        projectRole(row, r.projectId) === "full" && row.posting))
      throw new Error("This agent no longer has permission to request this post.");
    checkReviewApproval(r, seen);
  };
  checkOwner();
  if (!r.change && isProvider(r.senderKind) && r.payload.posts.some((p) => !p.account)) {
    throw new Error("This post doesn't show its destination account. Edit it and review the accounts before approving.");
  }
  // A schedule can't be approved once its time has passed: the sender would post at a different time.
  if (!r.change && r.when && Date.parse(r.when) < Date.now() + 60_000) throw new Error("Its time has passed. Drag it to a new day, or Skip.");
  // A second click while this one is still checking must not approve (and send) again.
  if (approving.has(r.id)) throw new Error("Already approving");
  approving.add(r.id);
  try {
    if (r.senderKind === "custom" || r.senderKind === "webhook") {
      const sender = await senders.get(r.senderId!);
      if (multipartCover(r.payload) !== r.payload.cover || (r.payload.cover && r.coverPath !== path.join(r.directory, r.payload.cover))) throw new Error("The cover changed. Review a new request.");
      const destination = await senders.destination(sender);
      checkReviewApproval(r, seen);
      if (sender.id !== r.senderId || sender.kind !== r.senderKind || destination.version !== r.destinationVersion ||
        r.payload.posts.some((p) => !sender.apps.includes(p.app))) {
        r.status = "stale";
        reviewChanged(r);
        throw new Error("The posting connection changed. Skip this request and ask for a new one.");
      }
    }
    if (!r.change && isProvider(r.senderKind)) await verifyTargets([r]);
    // An edit (a send, or an agent's text change) goes out as the pack is: it must be the version the person saw.
    if (!r.change || r.change.action === "edit") {
      const { pack } = await readPack(r.directory, (await readPage(r.directory)).madeFor);
      checkReviewApproval(r, seen);
      if (pack.version !== r.packVersion) { void followPack(r.projectId); throw new Error("This post changed since you looked at it. Look again."); }
    }
    // An agent's change to a scheduled post: approving runs it at the service. A refusal leaves it waiting, with the reason.
    if (r.change) {
      const { posts, change } = await manager.prepareChange(r.directory, r.change.target, r.change.action, r.change.to);
      checkReviewApproval(r, seen);
      if (change.schedules !== r.change.schedules || change.from !== r.change.from || posts.map(rowOf).sort().join(",") !== [...r.apps].sort().join(",")) {
        throw new Error("The schedule changed after this request. Ask for a new one.");
      }
      const edit = r.change.action === "edit"
        ? { payload: { ...r.payload, reviewId: r.change.target }, packVersion: r.packVersion } : undefined;
      checkOwner();
      await manager.run(r.directory, r.projectId, r.projectName, r.change.target, r.change.action, r.change.to, edit);
    }
  } finally {
    approving.delete(r.id);
  }
  if (r.change) {
    r.status = "approved";
    r.approvedAt = new Date().toISOString();
    reviewChanged(r);
    return r;
  }
  checkOwner();
  r.status = "approved";
  r.approvedAt = new Date().toISOString();
  reviewChanged(r);
  if (r.senderKind !== "agent" && r.senderKind !== "manual") {
    const delivery = deliverReview(r);
    if (waitForDelivery) await delivery;
    else void delivery.catch((e) => console.error("delivery", e));
  }
  return r;
}
/** Check the exact saved channels again, including older reviews prepared before a reconnect. */
async function verifyTargets(reviews: Review[]) {
  if (!reviews.some(r => !r.change && isProvider(r.senderKind))) return;
  const current = await channels();
  const batches = new Map<string, Channel[]>();
  for (const r of reviews) {
    if (r.change || !isProvider(r.senderKind)) continue;
    const key = JSON.stringify([r.projectId, r.exportId, r.when, !!r.payload.slot]);
    const batch = batches.get(key) ?? [];
    for (const post of r.payload.posts) {
      const c = current.find(x => x.key === post.account && x.connectionId === r.senderId && x.app === post.app && x.kind === r.senderKind);
      if (!c || !c.account || c.gone || c.keyDead) throw new Error("A posting account changed. Check Integrations and review the post again.");
      batch.push(c);
    }
    batches.set(key, batch);
  }
  for (const batch of batches.values()) checkDestinations(batch);
}

/** Approves several; returns how many went and the first problem, so one bad post doesn't stop the rest. */
async function approveMany(list: { reviewId: string; approvalKey: string }[]) {
  if (list.length > 1) await verifyTargets(list.map(x => reviewFor(x.reviewId)));
  let approved = 0, error = "";
  for (const x of list) {
    try { await approveReview(reviewFor(x.reviewId), x.approvalKey); approved++; }
    catch (e) { error ||= e instanceof Error ? e.message : String(e); }
  }
  return { approved, ...(error ? { error } : {}) };
}
/**
 * An agent's post is waiting: a notification offers Approve and Review, so NamiCut doesn't have to be opened.
 * The buttons exist on macOS; elsewhere a click opens Posts.
 */
function noticeWaiting(r: Review) {
  if (!Notification.isSupported()) return;
  const id = r.id, seen = reviewApprovalKey(r), change = r.change;
  const accounts = r.payload.posts.map((p) => p.accountName || APP_RULES[p.app].label).join(", ") || appsText(r.apps);
  const actions = change ? [{ type: "button" as const, text: "Review" }]
    : [{ type: "button" as const, text: "Approve" }, { type: "button" as const, text: "Review" }];
  const n = new Notification({
    title: change ? { move: "Move scheduled post?", edit: "Edit scheduled post?", cancel: "Unschedule post?" }[change.action] : "Ready to post",
    body: [r.payload.posts[0]?.title || r.projectName, accounts, r.when ? whenShort(r.when) : ""].filter(Boolean).join(" · "),
    ...(process.platform === "darwin" ? { actions } : {}),
  });
  n.on("action", (_e, index) => void noticeAction(id, seen, !change && index === 0 ? "approve" : "review"));
  n.on("click", () => void noticeAction(id, seen, "review"));
  n.show();
}
/** Approve approves exactly the version the notification showed; Review (or a failed Approve) opens the post on the Posts page. */
async function noticeAction(reviewId: string, seen: string, action: "approve" | "review") {
  if (action === "approve")
    try { await approveReview(reviewFor(reviewId), seen); return; } catch (e) { console.error("notice approve", e); }
  if (win && !win.isDestroyed()) { win.show(); win.focus(); }
  emit({ type: "showPost", reviewId });
}
const whenShort = (iso: string) => {
  const d = new Date(iso);
  return `${d.toLocaleDateString("en-GB", { weekday: "short" })} ${d.getHours()}:${String(d.getMinutes()).padStart(2, "0")}`;
};
/** Why an export can't be deleted: a post waiting for approval, approved for later, or scheduled goes out with it. */
async function exportInUse(dir: string, projectId: string, id: string) {
  await queueReady;
  const posts = (await readPosts(dir)).posts;
  const now = Date.now();
  const queued = [...queue.reviews.values()].some((r) => r.projectId === projectId && r.exportId === id &&
    (r.status === "waiting" || r.status === "stale" || (r.status === "approved" &&
      (r.delivery?.state === "sending" || ((r.senderKind === "agent" || (r.when && Date.parse(r.when) > now)) &&
        unrecordedRows(r, posts).length)))));
  if (queued) return "A post waiting to go out uses this video. Approve or skip it on Posts first.";
  if (posts.some((x) => x.exportId === id && x.status === "scheduled")) return "A scheduled post uses this video. It goes out with this file, so it can't be deleted.";
  return null;
}
/** The Posts page: every send in the workspace, waiting ones first. */
async function postsAll(s: ProjectStore) {
  await queueReady;
  const rows = (await s.list()).filter((row: any) => !row.draft && !row.unavailable);
  const projects = await Promise.all(rows.map(async (row: any) => ({ id: row.id, name: row.name, picture: row.picture, posts: await readPosts(row.directory).then((f) => f.posts).catch(() => []) })));
  const known = new Set(rows.map((row: any) => row.id));
  const reviews = [...queue.reviews.values()].filter((r) => known.has(r.projectId)).map((r) => ({ ...r, approvalKey: reviewApprovalKey(r) }));
  return postItems(projects, reviews, Date.now(), manageOf);
}
const sendingProjects = new Set<string>();
/**
 * Post in the Post tab: pressing Post is the approval. Each switched-on app goes through the connection its channel names
 * in Settings → Integrations, or by hand when none does. Everything is checked before anything is sent.
 */
async function postFromApp(s: ProjectStore, when: string | null, again: boolean, version: number, destinations: Map<string, string | null>, slot = false) {
  if (!s.project) throw new Error("Open a project first");
  const { id: projectId, name: projectName } = s.project, directory = s.directory;
  const { pack } = await readPack(directory, (await readPage(directory)).madeFor);
  if (pack.version !== version) throw new Error("The post changed. Check the Post tab and try again.");
  const posts = (await readPosts(directory)).posts;
  const locked = sentRows(posts, pack.videoExportId);
  // A by-hand post already scheduled has no record yet: it is locked too, or every press would add another one.
  const pending = pendingApps([...queue.reviews.values()], projectId, pack.videoExportId, posts);
  const route = rowChannels(pack.apps, await channels());
  // Each switched-on row (one account each) that hasn't gone out; a row whose account is gone stays behind.
  const rows = pack.apps.filter((x) => x.on && !rowMissing(x, route) && (again || !(sentFor(locked, x, route.get(rowOf(x))?.key) || pending.has(rowOf(x))))
    && destinations.has(rowOf(x)));
  if (!rows.length || rows.length !== destinations.size || rows.some((x) => destinations.get(rowOf(x)) !== (route.get(rowOf(x))?.key ?? null))) {
    throw new Error("The posting accounts changed. Check the Post tab and try again.");
  }
  const out: Review[] = [];
  // One press is one post on the Posts page, however many connections and accounts it goes through.
  const batch = uid();
  const prepared = await Promise.all(sendGroups(rows, route).map(async (g) => {
    const sender = g.connectionId ? await senders.get(g.connectionId) : undefined;
    if (slot && sender?.kind !== undefined && sender.kind !== "blotato") throw new Error(`${sender.name} has no posting slots. Pick a time instead.`);
    // By hand never gets a time: nothing would be sent at it.
    const at = sender && !slot ? when : null, atSlot = !!sender && slot;
    const id = uid();
    const frozen = await freeze(directory, projectName, { id, sender, apps: g.apps, when: at, slot: atSlot, again, destinations });
    if (frozen.packVersion !== version || frozen.apps.length !== g.apps.length) throw new Error("The post changed. Check the Post tab and try again.");
    return { sender, id, projectId, frozen, at, atSlot };
  }));
  for (const p of prepared) {
    const r = await openReview(s, { senderKind: p.sender?.kind ?? "manual", sender: p.sender, requestedBy: "user", when: p.at, slot: p.atSlot, again, batch, prepared: p });
    try { out.push(await approveReview(r)); }
    catch (e) {
      if (r.status === "waiting") { r.status = "skipped"; reviewChanged(r); }
      throw e;
    }
  }
  return out;
}

/** Prepare every replacement before cancelling a schedule. If a provider later refuses it, keep the saved draft. */
async function replaceSchedule(s: ProjectStore, reviewId: string, when: string, apps: string[], version: number) {
  if (!s.project) throw new Error("Open a project first");
  if (!(Date.parse(when) > Date.now() + SCHEDULE_CHANGE_LEAD_MS)) throw new Error("Pick a time more than two minutes from now.");
  const { id: projectId, name: projectName } = s.project, directory = s.directory;
  const parts = scheduledParts((await readPosts(directory)).posts, [...queue.reviews.values()], projectId, reviewId);
  const replacing = [...new Set([...parts.records.map((p) => p.reviewId), ...parts.hand.map((r) => r.id)])];
  if (!replacing.length) throw new Error("Nothing of this post is scheduled any more.");
  const { pack } = await readPack(directory, (await readPage(directory)).madeFor);
  if (pack.version !== version) throw new Error("The replacement draft changed. The original schedule is still in place.");
  const route = rowChannels(pack.apps, await channels());
  const rows = pack.apps.filter((row) => row.on && apps.includes(rowOf(row)) && !rowMissing(row, route));
  if (!rows.length || rows.length !== new Set(apps).size) throw new Error("Check the accounts for the replacement post. The original schedule is still in place.");
  const destinations = new Map(rows.map((row) => [rowOf(row), route.get(rowOf(row))?.key ?? null]));
  for (const record of parts.records) {
    if (!record.account || pack.apps.some((row) => rowOf(row) === rowOf(record))) continue;
    if (destinations.has(record.app) && destinations.get(record.app) !== record.account) {
      throw new Error("Restore the scheduled account in Settings before replacing this post. The original schedule is still in place.");
    }
  }
  const prepared = [];
  for (const group of sendGroups(rows, route)) {
    const sender = group.connectionId ? await senders.get(group.connectionId) : undefined;
    const id = uid();
    const frozen = await freeze(directory, projectName, { id, sender, apps: group.apps, when, replacing, destinations });
    if (frozen.apps.length !== group.apps.length) throw new Error("Some accounts already have a post for this video. The original schedule is still in place.");
    if (sender) {
      const key = await senders.key(sender.id);
      if (!key && sender.authKind !== "none") throw new Error(`${sender.name} has no key. Add it in Settings → Integrations.`);
      if (isProvider(sender.kind)) {
        const provider = { kind: sender.kind, name: sender.name, targets: sender.targets ?? {}, apps: sender.apps };
        const found = await connectProvider(sender.kind, key);
        await noteKey(sender.id, found.status, found.ok);
        if (!found.ok) throw new Error(found.error || `Couldn't verify ${sender.name}.`);
        for (const p of frozen.payload.posts) {
          const missing = missingProviderFields(provider, p);
          if (missing) throw new Error(missing);
          const target = targetFor(provider, p)!;
          if (!found.accounts.some((a) => a.app === p.app && a.id === target.account && !a.expired &&
            (!target.page || a.pages?.some((page) => page.id === target.page)))) throw new Error(`An account in ${sender.name} changed. Check it in Settings → Integrations.`);
        }
      }
    }
    prepared.push({ sender, id, frozen });
  }
  for (const id of new Set(parts.records.map((p) => p.reviewId))) await manager.prepareChange(directory, id, "cancel", null);
  const current = await readPack(directory, (await readPage(directory)).madeFor);
  if (s.project?.id !== projectId || current.pack.version !== pack.version || prepared.some((p) => p.frozen.packVersion !== pack.version)) {
    throw new Error("The replacement changed. Check it again. The original schedule is still in place.");
  }
  try {
    await changeScheduledFromApp({ id: projectId, directory, name: projectName }, reviewId, "postCancel", null, null);
  } catch (e) {
    throw new Error(`The replacement draft is saved. Check the original schedule in Posts before trying again. ${e instanceof Error ? e.message : String(e)}`);
  }
  const batch = uid();
  const errors: string[] = [];
  for (const p of prepared) {
    try {
      const r = await openReview(s, { senderKind: p.sender?.kind ?? "manual", sender: p.sender, requestedBy: "user", when, batch, prepared: { ...p, projectId } });
      await approveReview(r, undefined, true);
      if (r.delivery?.state === "failed") errors.push(r.delivery.error || "A connection refused the replacement.");
    } catch (e) { errors.push(e instanceof Error ? e.message : String(e)); }
  }
  if (errors.length) throw new Error(`The original schedule was removed. The replacement draft is saved. Check Posts and your connection before you retry. ${errors[0]}`);
}
const reviewRef = (r: Review, agent?: string) => ({ id: r.id, packVersion: r.packVersion, exportId: r.exportId, apps: r.payload.posts.map(rowOf), again: r.again, senderKind: r.senderKind, ...(r.senderName ? { senderName: r.senderName, senderId: r.senderId } : {}), by: r.by, ...(agent || r.agent ? { agent: agent || r.agent } : {}), ...(r.batch ? { batch: r.batch } : {}) });
const approving = new Set<string>();
/** A by-hand post waiting for its day lives only in NamiCut: a new time, the pack's text as it is now, or off the schedule. */
async function changeByHand(r: Review, action: "postMove" | "postEdit" | "postCancel", day: Date | null, when: string | null) {
  const remaining = unrecordedRows(r, (await readPosts(r.directory)).posts);
  const isRemaining = (p: ReviewPayload["posts"][number]) => remaining.includes(rowOf(p));
  if (action === "postCancel") {
    for (const p of r.payload.posts.filter(isRemaining)) await recordPost(r.directory, { ...reviewRef(r), again: true }, { app: p.app, ...acctOf(p), status: "cancelled", error: "Unscheduled in NamiCut.", ...(r.when ? { scheduledAt: r.when } : {}) });
    r.status = "skipped";
    reviewChanged(r);
    emit({ type: "posts", projectId: r.projectId });
    return { apps: r.apps };
  }
  const to = day ? moveToDay(r.when!, day) : when ?? r.when!;
  if (!(Date.parse(to) > Date.now() + 60_000)) throw new Error("Pick a time that's still to come.");
  if (action === "postEdit") {
    const frozen = await freeze(r.directory, r.projectName, { id: r.id, apps: remaining, when: to, again: r.again });
    if (frozen.exportId !== r.exportId || frozen.payload.posts.length !== remaining.length || frozen.payload.posts.some((p) => !isRemaining(p))) {
      throw new Error("Unschedule the remaining accounts before replacing this post.");
    }
    const edited = new Map(frozen.payload.posts.map((p) => [rowOf(p), p]));
    Object.assign(r, frozen, { apps: r.apps, payload: { ...frozen.payload, posts: r.payload.posts.map((p) => edited.get(rowOf(p)) ?? p) } });
  }
  r.when = to;
  r.payload = { ...r.payload, when: to };
  reviewChanged(r);
  return { when: to, apps: r.apps };
}

async function changeScheduledFromApp(p: { id: string; directory: string; name: string }, id: string,
  action: "postMove" | "postEdit" | "postCancel", day: Date | null, when: string | null) {
  const parts = scheduledParts((await readPosts(p.directory)).posts, [...queue.reviews.values()], p.id, id);
  const held = [...new Set(parts.records.filter((x) => x.reviewId === id || managed(x.senderKind)).map((x) => x.reviewId))];
  if (!held.length && !parts.hand.length) throw new Error("Nothing of this post is scheduled any more.");
  let out: unknown, error = "";
  const each = async (fn: () => Promise<unknown>) => { try { out = await fn(); } catch (e) { error ||= e instanceof Error ? e.message : String(e); } };
  for (const part of held) {
    await each(() => action === "postCancel" ? manager.cancel(p.directory, p.id, part)
      : action === "postEdit" ? manager.edit(p.directory, p.id, p.name, part, when)
      : day ? manager.moveToDate(p.directory, p.id, part, day) : manager.move(p.directory, p.id, part, when!));
  }
  for (const r of parts.hand) await each(() => changeByHand(r, action, day, when));
  if (error) throw new Error(error);
  return out;
}
/** Senders NamiCut runs itself. Keys are encrypted with the Mac keychain (safeStorage) in the app's user data. */
const senders = new SenderStore(app.getPath("userData"), {
  available: () => safeStorage.isEncryptionAvailable(),
  encrypt: (t) => safeStorage.encryptString(t),
  decrypt: (b) => safeStorage.decryptString(b),
}, undefined, undefined, (names) => {
  // Saved connections to a service NamiCut no longer posts through: removed once. Their scheduled posts still go out there.
  if (Notification.isSupported()) new Notification({ title: `${names.join(", ")} removed`, body: "NamiCut now posts through Blotato. Posts it already scheduled still go out." }).show();
});
/** Settings → Integrations: "Ask before posting" and which connection sends each app. */
const posting = new PostingStore(app.getPath("userData"));
/** Move, edit, unschedule and sync posts Blotato already scheduled. */
const manager = postManager({
  senders, emit,
  payloadFor: async (directory, projectName, reviewId, posts, when) => {
    const { pack } = await readPack(directory, (await readPage(directory)).madeFor);
    if (!pack.videoExportId) throw new Error("Pick the pack's video on the Post tab first");
    // Each account's row: the one naming that account, else the app's row without one (it posted there).
    const apps: string[] = [], to: Record<string, string> = {};
    for (const p of posts) {
      const row = pack.apps.find((a) => a.app === p.app && a.account === p.account)
        ?? pack.apps.find((a) => a.app === p.app && !a.account)
        ?? (!p.account ? pack.apps.find((a) => a.app === p.app) : undefined);
      const id = row ? rowOf(row) : "";
      if (!row || apps.includes(id)) throw new Error("Restore the scheduled accounts in the Post tab before editing this post.");
      apps.push(id);
      if (!row.account && p.account) to[id] = p.account;
    }
    // A row's switch is for the next send: a post already scheduled for it is edited even when it is off now.
    const live = { ...pack, apps: pack.apps.map((a) => (apps.includes(rowOf(a)) ? { ...a, on: true } : a)) };
    return { payload: named(buildPayload(live, { reviewId, project: projectName, when, apps, to, videoFile: path.basename(await resolveExportPath(directory, pack.videoExportId)) }), await channels()), packVersion: pack.version };
  },
  sentText: (reviewId, app, account) => { const list = queue.reviews.get(reviewId)?.payload.posts ?? []; return (list.find((x) => x.app === app && x.account === account) ?? list.find((x) => x.app === app))?.text; },
  updated: (reviewId, c) => {
    const r = queue.reviews.get(reviewId);
    if (!r) return;
    if (c.when) { r.when = c.when; r.payload = { ...r.payload, when: c.when }; }
    if (c.posts) {
      const confirmed = new Map(c.posts.map((p) => [rowOf(p), p]));
      r.payload = { ...r.payload, posts: r.payload.posts.map((p) => confirmed.get(rowOf(p)) ?? p) };
    }
    if (c.packVersion !== undefined) r.packVersion = c.packVersion;
    reviewChanged(r);
  },
});
/** Workspace projects for a sync: every listed, available project. */
const workspaceProjects = async (s: ProjectStore) => (await s.list()).filter((row: any) => !row.draft && !row.unavailable).map((row: any) => ({ id: row.id as string, directory: row.directory as string, name: row.name as string }));
async function projectById(s: ProjectStore, projectId: unknown) {
  const p = (await workspaceProjects(s)).find((x) => x.id === projectId);
  if (!p) throw new Error("Project not found");
  return p;
}
/** After a person's action: tell the screen, then sync that connection's list in the background. */
const resync = (s: ProjectStore) => void workspaceProjects(s).then((list) => manager.sync(list)).catch(() => {});
const channels = async () => channelList((await senders.list()).map(connectionInfo), (await posting.read()).channels);
/** After Blotato answered with a saved key: a 401/403 marks it dead (chips say Reconnect), a good answer clears that. */
async function noteKey(id: string, status: number, ok: boolean) {
  if ((ok || keyRefused(status)) && (await senders.markKey(id, !ok).catch(() => false))) emit({ type: "posting" });
}
/** Each post's account name, for the review sheet and Posts. */
const named = (p: ReviewPayload, list: Channel[]): ReviewPayload => ({ ...p, posts: p.posts.map((x) => { const h = list.find((c) => c.key === x.account)?.handle; return h ? { ...x, accountName: h } : x; }) });
const rowParts = (id: string) => ({ app: rowApp(id), ...(rowAccount(id) ? { account: rowAccount(id) } : {}) });
const acctOf = (p: { account?: string }) => (p.account ? { account: p.account } : {});
/** "Instagram ×2, TikTok" for a send's rows. */
const appsText = (rows: string[]) => {
  const n = new Map<PageApp, number>();
  for (const r of rows) n.set(rowApp(r), (n.get(rowApp(r)) ?? 0) + 1);
  return [...n].map(([app, k]) => `${APP_RULES[app].label}${k > 1 ? ` ×${k}` : ""}`).join(", ");
};
/** After the user approves a review for Your own API or Webhook, NamiCut sends it, once, and records each app. */
async function deliverReview(r: Review) {
  const ref = reviewRef(r);
  r.delivery = { state: "sending" };
  reviewChanged(r);
  for (const p of r.payload.posts) await recordPost(r.directory, ref, { app: p.app, ...acctOf(p), status: "sending" });
  emit({ type: "posts", projectId: r.projectId });
  let result: SendResult;
  let sender: Sender | undefined;
  try {
    if (isProvider(r.senderKind)) await verifyTargets([r]);
    sender = await senders.get(r.senderId!);
    if (sender.id !== r.senderId || sender.kind !== r.senderKind) throw new Error("The saved connection changed. Review the post again.");
    const destination = isProvider(sender.kind) ? null : await senders.destination(sender);
    if (destination && destination.version !== r.destinationVersion) throw new Error("The posting connection changed. Review the post again.");
    const key = destination ? destination.key() : await senders.key(sender.id);
    result = isProvider(sender.kind)
      ? await deliverProvider({ kind: sender.kind, name: sender.name, targets: sender.targets ?? {}, apps: sender.apps }, key, r.payload, { video: r.videoPath, cover: r.coverPath, folder: r.directory })
      : await deliver(sender, key, r.payload, { video: r.videoPath, cover: r.coverPath });
  } catch (e) {
    const error = e instanceof Error ? e.message : String(e);
    result = { ok: false, status: 0, ms: 0, error, posts: r.payload.posts.map((p): SendResult["posts"][number] => ({ app: p.app, ...acctOf(p), status: "failed", error })) };
  }
  if (sender && isProvider(sender.kind) && keyRefused(result.status)) await noteKey(sender.id, result.status, false);
  if (sender && "live" in result && Array.isArray(result.live) && (await senders.markAccounts(sender.id, result.live).catch(() => false))) emit({ type: "posting" });
  for (const p of result.posts)
    await recordPost(r.directory, ref, { app: p.app, ...acctOf(p), status: p.status, ...(p.id ? { externalId: p.id } : {}), ...(p.url ? { url: p.url } : {}), ...(p.error ? { error: p.error } : {}), ...(p.status === "scheduled" && (p.scheduledAt || r.when) ? { scheduledAt: p.scheduledAt || r.when!, confirmedTime: true as const } : {}) }).catch((e) => console.error("record", e));
  r.delivery = { state: result.ok ? "done" : "failed", status: result.status, ms: result.ms, ...(result.error ? { error: result.error } : {}) };
  reviewChanged(r);
  emit({ type: "posts", projectId: r.projectId });
  if (sender && result.statusUrl && result.posts.some((p) => ["scheduled", "sending", "sent", "unknown"].includes(p.status))) followStatus(r, sender, result.statusUrl);
  if (isProvider(r.senderKind)) followProvider(r.directory, r.projectId, r.id);
  if (r.senderKind === "blotato" && result.posts.some(p => p.status === "scheduled")) {
    // Posts keeps unresolved submissions visible and can refresh them after a restart.
    void manager.learnIds(r.directory, r.id).catch(() => {}).finally(() => emit({ type: "posts", projectId: r.projectId }));
  }
}
/**
 * Blotato: while NamiCut is open, asks the provider about every app of a review that isn't finished yet
 * (sending, or scheduled and its time has come). Stops once each is live or failed, or after a day.
 */
const following = new Set<string>();
function followProvider(directory: string, projectId: string, reviewId: string, started = Date.now()) {
  if (following.has(reviewId)) return;
  following.add(reviewId);
  const tick = async () => {
    let delay: number | null = null;
    try {
      const open = (await readPosts(directory)).posts.filter((p) => p.reviewId === reviewId && p.externalId && isProvider(p.senderKind) && ["sending", "scheduled"].includes(p.status));
      delay = await refreshProviderPosts(directory, projectId, open, started);
    } catch (e) { console.error("follow", e); delay = 600_000; }
    if (delay === null) following.delete(reviewId);
    else setTimeout(() => void tick(), delay).unref?.();
  };
  const first = nextCheck([{ status: "sending" }], 0);
  setTimeout(() => void tick(), first ?? 15_000).unref?.();
}
/** Asks the provider about these records once and saves what changed. Returns when to ask again (null = done). */
async function refreshProviderPosts(directory: string, projectId: string, open: Post[], started: number): Promise<number | null> {
  const due = open.filter((p) => p.status !== "scheduled" || !p.scheduledAt || Date.parse(p.scheduledAt) <= Date.now());
  const bySender = new Map<string, Post[]>();
  for (const p of due) bySender.set(p.senderId ?? "", [...(bySender.get(p.senderId ?? "") ?? []), p]);
  let changed = false;
  for (const [senderId, list] of bySender) {
    const sender = await senders.get(senderId).catch(() => null);
    if (!sender || sender.id !== senderId || !isProvider(sender.kind)) continue;
    const matching = list.filter((p) => p.senderKind === sender.kind);
    if (!matching.length) continue;
    const key = await senders.key(sender.id).catch(() => "");
    if (!key) continue;
    const results = await pollProvider(sender.kind, key, matching.map((p) => ({ app: p.app, ...acctOf(p), id: p.externalId! }))).catch(() => []);
    for (const x of results) {
      const p = matching.find((y) => y.app === x.app && y.externalId === x.id && (y.account ?? "") === (x.account ?? ""));
      if (!p) continue;
      if (p.status === "scheduled" && x.status === "sending") continue;
      if (x.status === p.status && (x.url ?? p.url) === p.url && (x.scheduledAt ?? p.scheduledAt) === p.scheduledAt) continue;
      const ref = { id: p.reviewId, packVersion: p.packVersion, exportId: p.exportId, apps: [rowOf(p)], again: true, senderKind: p.senderKind, ...(p.senderName ? { senderName: p.senderName, senderId: p.senderId } : {}), by: p.by, ...(p.agent ? { agent: p.agent } : {}) };
      await recordPost(directory, ref, { app: x.app, ...acctOf(p), status: x.status, ...(x.url ? { url: x.url } : {}), ...(x.error ? { error: x.error } : {}), ...(x.scheduledAt ? { scheduledAt: x.scheduledAt, confirmedTime: true as const } : {}) }, p).catch((e) => console.error("record", e));
      Object.assign(p, { status: x.status, ...(x.scheduledAt ? { scheduledAt: x.scheduledAt } : {}) });
      changed = true;
    }
  }
  if (changed) {
    for (const id of new Set(open.filter(p => p.status === "scheduled" && p.scheduledAt && !p.scheduleId).map(p => p.reviewId))) {
      await manager.learnIds(directory, id).catch(() => {});
    }
    emit({ type: "posts", projectId });
  }
  return nextCheck(open.filter((p) => ["sending", "scheduled"].includes(p.status)), Date.now() - started);
}
/** Reopening a video's Post tab picks up provider posts that finished while NamiCut was closed (at most once a minute). */
const refreshedAt = new Map<string, number>();
async function resumeProviderPosts(directory: string, projectId: string) {
  if (Date.now() - (refreshedAt.get(projectId) ?? 0) < 60_000) return;
  refreshedAt.set(projectId, Date.now());
  const posts = (await readPosts(directory)).posts.filter((p) => p.externalId && isProvider(p.senderKind) && ["sending", "scheduled"].includes(p.status));
  for (const id of new Set(posts.map((p) => p.reviewId))) if (!following.has(id)) {
    const open = posts.filter((p) => p.reviewId === id);
    const delay = await refreshProviderPosts(directory, projectId, open, Date.now());
    if (delay !== null) followProvider(directory, projectId, id);
  }
}
/** While NamiCut is open, asks the sender's statusUrl how things are going: every minute for an hour, then every 10 minutes for a day. */
function followStatus(r: Review, sender: Sender, statusUrl: string) {
  const started = Date.now();
  const tick = async () => {
    const age = Date.now() - started;
    if (age > 24 * 3600e3) return;
    const destination = await senders.destination(sender).catch(() => null);
    if (!destination || destination.version !== r.destinationVersion) return;
    let key: string;
    try { key = destination.key(); } catch { return; }
    const posts = await checkStatus(sender, key, statusUrl, r.apps.map(rowApp));
    let open = true;
    if (posts) {
      for (const p of posts) await recordPost(r.directory, reviewRef(r), { app: p.app, ...acctOf(r.payload.posts.find((x) => x.app === p.app) ?? {}), status: p.status, ...(p.id ? { externalId: p.id } : {}), ...(p.url ? { url: p.url } : {}), ...(p.error ? { error: p.error } : {}) }).catch(() => {});
      emit({ type: "posts", projectId: r.projectId });
      open = posts.length < r.apps.length || posts.some((p) => ["scheduled", "sending", "sent", "unknown"].includes(p.status));
    }
    if (open) setTimeout(() => void tick(), age < 3600e3 ? 60_000 : 600_000).unref?.();
  };
  setTimeout(() => void tick(), 60_000).unref?.();
}

async function deliveryDestination(store: ProjectStore, file: string) {
  const parent = await fs.realpath(path.dirname(file));
  let target = path.join(parent, path.basename(file));
  try {
    target = await fs.realpath(target);
  } catch (e: any) {
    if (e.code !== "ENOENT") throw e;
  }
  const protectedPaths = [
    path.join(store.root, ".nami-editor"),
    ...(await store.list()).map((p) => p.directory),
    ...(store.project?.assets.flatMap((a) =>
      a.originalPath ? [a.originalPath] : [],
    ) || []),
  ];
  for (const value of protectedPaths)
    if (target === value || target.startsWith(value + path.sep))
      throw new Error(
        "Delivery cannot overwrite a project, original source or workspace metadata. Choose another destination.",
      );
  return target;
}
type EditRequest = Command | DemoApply | SlowZoom | LayerBlend | { type: "zoomRepair" }
  | ({ type: "trackMask" } & Parameters<typeof trackMask>[2])
  | ({ type: "pictureFix" } & Parameters<typeof pictureFix>[2])
  | ({ type: "gradeMatch" } & Parameters<typeof matchShots>[2])
  | ({ type: "subjectBackground" } & Parameters<typeof subjectBackground>[1])
  | { type: "cutTransition"; leftId: string; rightId: string; style: Parameters<typeof cutTransition>[3]; duration: number };

// Resolve source-dependent edits against one view. Ordinary edits retain the session's rebase rules.
/** Checks new values for a graphic and copies the pictures they name into the project. Shared by every way of editing. */
async function graphicValues(view: ProjectStore, request: any, roots: AssetRoot[]) {
  const command = { ...request, id: request.id ?? view.project?.clips.find(c => c.id === request.clipId)?.motionId };
  const directory = view.directory, m = view.project?.motions.find(m => m.id === command.id);
  if (!m) throw new ToolFailure("invalid_input", "No graphic there. Send the clipId of a graphic.");
  if (!m.package) return command;
  if (command.source !== undefined) throw new Error("Edit the source file, then use editor_update_motion_source");
  if (!command.parameters) return command;
  try { validateVariables(m.package.variables, command.parameters, { assetRefs: true }); }
  catch (error: any) { throw new ToolFailure("invalid_input", error.message); }
  const images = await pinProjectImages(m, command.parameters, directory, async id => {
    const asset = view.project?.assets.find(x => x.id === id);
    if (!asset) throw new ToolFailure("invalid_input", "Image asset not found");
    return { file: await view.assetPath(id), kind: asset.kind };
  });
  validateVariables(m.package.variables, images.parameters);
  const pinned = await pinVariableAssets(images.motion, { ...m.parameters, ...images.parameters }, directory, roots);
  const next = await prepareCompositionMedia(pinned, directory);
  return { ...command, parameters: images.parameters, package: next.package, media: next.media || [] };
}

async function prepareEdit(view: ProjectStore, revision: number, request: EditRequest): Promise<Command> {
  const project = view.project;
  const current = () => {
    if (!project || view.project?.id !== project.id || view.project.revision !== revision)
      throw Error("Refresh the project before preparing this edit");
    return project;
  };
  let command: Command;
  switch (request?.type) {
    case "sound": throw Error("Use processAudio mix to change denoise");
    case "demoApply": return applyDemo(current(), request);
    case "trackMask": command = await slots.run(() => trackMask(view, revision, request)); break;
    case "pictureFix": command = await slots.run(() => pictureFix(view, revision, request)); break;
    case "gradeMatch": command = await slots.run(() => matchShots(view, revision, request)); break;
    case "cutTransition": return cutTransition(current(), request.leftId, request.rightId, request.style, request.duration);
    case "subjectBackground": return subjectBackground(current(), request);
    case "slowZoom": return slowZoom(current(), request);
    case "layerBlend": return layerBlend(current(), request);
    case "zoomRepair": return zoomRepair(current());
    case "zoomAuto": command = { ...request, candidates: await autoZoomFor(current(), view.directory) }; break;
    default: return request;
  }
  current();
  return command;
}

/** An edit the editor window already shows (its id and the unsaved edits before it). Agents never send one. */
function windowEdit(a: any, agent: boolean, projectId?: string): WindowEdit | undefined {
  if (agent) return undefined;
  if (a?.edit === undefined) {
    if (a?.projectId !== undefined && a.projectId !== projectId) throw new Error("The open project changed.");
    return undefined;
  }
  const { id, after } = a.edit ?? {};
  if (!isEditId(id) || !Array.isArray(after) || after.length > 200 || !after.every(isEditId)) throw new Error("Invalid edit");
  return { id, after };
}
function openView(projectId: string) {
  if (!store.sessions.some((s) => s.id === projectId)) throw new Error("That project is closed");
  return store.view(projectId);
}

async function dispatch(
  method: string,
  a: any = {},
  agent = false,
  ctx: { store?: ProjectStore; owner?: string; client?: string; approvalId?: string; check?: () => void } = {},
): Promise<any> {
  // Every operation targets one project: the screen's, or the one an agent is bound to.
  const store = ctx.store ?? ui;
  if (recorderShutdown !== "open" && ["sources", "pickDesktop", "preview", "capture"].includes(method))
    throw new Error("NamiCut is closing");
  if (process.platform !== "darwin" && process.platform !== "win32" && ["sources", "pickDesktop", "preview", "capture", "openScreenSettings"].includes(method))
    throw new Error("Recording currently requires macOS. You can import a video to edit it here.");
  switch (method) {
    case "reviewMic": {
      if (agent || !store.project || store.project.id !== a.projectId || typeof a.id !== "string")
        throw Error("Start voice feedback in the open editor.");
      cancelReviewMic();
      const controller = new AbortController();
      const warm = localModels().use(a.model, () => prepareReviewSpeech(a.model, controller.signal)).catch(() => undefined);
      reviewMic = {
        projectId: a.projectId, id: a.id, until: Date.now() + 10000,
        controller, started: false, model: a.model, bytes: 0, warm,
      };
      return;
    }
    case "reviewMicCancel":
      if (!agent && reviewMic?.id === a.id) cancelReviewMic();
      return;
    case "reviewSpeech": {
      const job = reviewMic;
      if (agent || !job || job.started || job.id !== a.id || job.projectId !== store.project?.id)
        throw Error("Start a new voice note.");
      if (!(a.audio instanceof Uint8Array) || job.bytes + a.audio.byteLength > 301 * 32000)
        throw Error("Voice pass limit reached.");
      job.started = true;
      job.until = 0;
      try {
        await job.warm;
        job.controller.signal.throwIfAborted();
        const words = await localModels().use(job.model, () => reviewSpeech(a.audio, job.model, job.controller.signal));
        job.bytes += a.audio.byteLength;
        return words;
      } finally {
        job.started = false;
      }
    }
    case "reviewCapture": {
      if (agent) throw new Error("Use the review frame tool");
      ensureIdle(store, agent);
      const p = store.project;
      if (!p || a.projectId !== p.id || p.revision !== a.revision)
        throw Error("Project changed. Choose the frame again.");
      if (!Number.isSafeInteger(a.time) || a.time < 0 || a.time >= duration(p))
        throw Error("Choose a frame inside the video.");
      const requestId = typeof a.requestId === "string" && a.requestId ? a.requestId : undefined;
      const owner = `review:${uid()}`;
      return reviewFrames.get(
        store.directory,
        p.id,
        p.revision,
        a.time,
        () => backgroundFrame(store, a.time, p.revision, owner, { line: "review", timeoutMs: reviewFrameTimeoutMs }),
        {
          requestId,
          force: Boolean(a.force),
          cancel: () => frames.cancel(owner),
        },
      );
    }
    case "reviewCaptureCancel": {
      if (agent) throw new Error("Use the review frame tool");
      if (typeof a?.requestId === "string" && a.requestId) reviewFrames.cancel(a.requestId);
      return true;
    }
    case "reviewSave": {
      if (agent) throw new Error("Save visual notes in the editor");
      ensureIdle(store, agent);
      if (a.notes !== undefined) await saveReviewBatch(store, a.notes, a.revision);
      else await saveReview(store, a.note, a.revision);
      return state(store);
    }
    case "reviewReference": {
      if (agent) throw new Error("Choose references in the editor");
      const projectId = store.project?.id, root = store.directory;
      if (!projectId) throw new Error("Open a project first");
      const picked = await dialog.showOpenDialog(win, {title:"Attach a review reference",properties:["openFile"],filters:[{name:"Images",extensions:["png","jpg","jpeg","webp"]}]});
      if (picked.canceled) return null;
      if (store.project?.id !== projectId) throw new Error("Project changed");
      return importReviewReference(root, picked.filePaths[0]);
    }
    case "reviewPrepare": {
      if (agent) throw new Error("Select and prepare notes in the editor");
      ensureIdle(store, agent);
      return prepareReviewPacket(store, a.ids, a.revision);
    }
    case "reviewPacket": {
      if (!store.project) throw new Error("Open a project first");
      return readPacket(store.directory, a.packetId, store.project.id);
    }
    case "reviewImage": {
      if (!store.project) throw new Error("Open a project first");
      const packet = await readPacket(store.directory, a.packetId, store.project.id);
      const note = packet.notes.find(n=>n.id===a.noteId);
      if (!note || !["clean","marked","crop","reference"].includes(a.kind)) throw new Error("Image is not in this packet");
      const id = a.kind === "reference" ? note.reference : note.evidence.id;
      if (!id) throw new Error("No reference is attached");
      const data = await evidenceImage(store.directory,id,a.kind);
      return {image:{type:"image",mimeType:"image/png",data:data.toString("base64")},projectId:packet.projectId,noteId:note.id,kind:a.kind,evidence:note.evidence};
    }
    case "reviewResult": {
      ensureIdle(store, agent);
      const p = store.snapshot(), directory = store.directory;
      const n = p?.reviews?.find(n=>n.id===a.noteId);
      if (!p || !store.session?.canRebase(a.revision) || !n) throw new Error("Read the current project and note before comparing");
      if (reviewDone(n)) throw new Error("Reopen this note first");
      if(n.current.issue === "target-missing") throw new Error("Remap this note before comparing");
      if (agent) await checkReviewBrief(directory, p, a.packetId, [n.id]);
      // Drawn in the background: works while NamiCut is covered, minimised or showing another video.
      const result = await backgroundFrame(store, n.current.time, p.revision, ctx.owner);
      // Committed against the revision the agent read: refused only if someone changed this note since.
      await store.commit({type:"reviewStatus",ids:[n.id],status:"needs-review",result},a.revision,{projectId:p.id,directory});
      agents.answer(p.id, [n.id], ctx.owner ? agents.get(ctx.owner) : undefined, 1);
      const data = await evidenceImage(directory,result.id,"clean");
      return {result, ...(agent ? {image:{type:"image",mimeType:"image/png",data:data.toString("base64")}} : {})};
    }
    case "reviewReport": {
      // An agent answers each note: addressed (result drawn now), blocked with a reason, or still open.
      if (!agent) throw new Error("Agents report on review notes");
      ensureIdle(store, agent);
      const p = store.snapshot();
      if (!p || p.revision !== a.revision) throw new Error("Project changed. Read the current project and notes, then report again.");
      const answers: { noteId: string; outcome: "addressed" | "blocked" | "open"; reason?: string }[] = a.notes;
      if (!Array.isArray(answers) || !answers.length || answers.length > 100 || new Set(answers.map((n) => n.noteId)).size !== answers.length)
        throw new Error("Report each note once, up to 100 notes");
      await checkReviewBrief(store.directory, p, a.packetId, answers.map(n => n.noteId));
      for (const n of answers) {
        const note = p.reviews!.find(r => r.id === n.noteId)!;
        if (reviewDone(note)) throw new Error("A done note can't be reported on; the user has to reopen it.");
        if (!["addressed", "blocked", "open"].includes(n.outcome)) throw new Error("Outcome must be addressed, blocked or open");
        if (n.outcome === "blocked" && !String(n.reason || "").trim()) throw new Error("Say why the note is blocked");
        if (n.outcome === "addressed" && note.current.issue === "target-missing") throw new Error("Ask the user to remap this note before reporting it addressed");
      }
      const at = new Date().toISOString(), directory = store.directory;
      const worker = ctx.owner ? agents.get(ctx.owner) : undefined;
      let addressed = 0;
      for (const n of answers) {
        const report = { outcome: n.outcome, ...(n.reason ? { reason: String(n.reason).slice(0, 500) } : {}), by: ctx.client || "Agent", at };
        const now = store.snapshot()!, note = now.reviews!.find((r) => r.id === n.noteId)!;
        if (!note || now.id !== p.id || now.revision !== p.revision + answers.indexOf(n))
          throw new Error("Project changed during the report. Read the remaining notes again.");
        if (n.outcome === "addressed") {
          const result = await backgroundFrame(store, note.current.time, now.revision, ctx.owner);
          await store.commit({ type: "reviewStatus", ids: [n.noteId], status: "needs-review", result, report }, now.revision, { projectId: now.id, directory });
        } else
          await store.commit({ type: "reviewStatus", ids: [n.noteId], status: note.status === "needs-review" ? "open" : note.status, report }, now.revision, { projectId: now.id, directory });
        // Each outcome commits independently. A later failure must leave only unfinished work assigned.
        if (n.outcome === "addressed") addressed++;
        agents.answer(p.id, [n.noteId], worker, addressed);
      }
      const after = store.snapshot()!;
      return {
        revision: after.revision,
        notes: answers.map((n) => {
          const note = after.reviews!.find((r) => r.id === n.noteId)!;
          return { noteId: n.noteId, status: note.status, outcome: n.outcome };
        }),
      };
    }
    case "reviewCopy": {
      if(agent || !store.project) throw new Error("Copy feedback in the app");
      clipboard.writeText(packetBrief(await readPacket(store.directory,a.packetId,store.project.id)));
      return true;
    }
    case "reviewReveal": {
      if(agent || !store.project) throw new Error("Open packet folders in the app");
      await readPacket(store.directory,a.packetId,store.project.id);
      await shell.openPath(await reviewDirectory(store.directory,a.packetId));
      return true;
    }
    case "restoreAsset": {
      if (agent || !store.project)
        throw new Error("Restore a missing source in the app");
      ensureIdle(store, agent);
      const p = store.snapshot()!,
        dir = store.directory;
      const asset = p.assets.find((v) => v.id === a.id);
      if (!asset) throw new Error("Source not found");
      if (asset.linked) {
        const workspace = store.root;
        const picked = await dialog.showOpenDialog(win, {
          title: `Locate original ${asset.name}`,
          properties: ["openFile"],
        });
        if (picked.canceled) return null;
        const file = await fs.realpath(picked.filePaths[0]);
        const link = await linkedReference(file, [
          { id: "selection", name: asset.name, path: file, kind: "file" },
        ]);
        if (link.hash !== asset.linked.hash)
          throw new Error("Relink must preserve original media bytes");
        if (workspace !== store.root || p.id !== store.project?.id)
          throw new Error("Project changed. Reopen the source to relink it.");
        const grant = await grantAssetRoot(workspace, file, true);
        await store.commit(
          { type: "assetRelink", id: asset.id, linked: { ...link, rootId: grant.id } },
          p.revision, { projectId: p.id, directory: dir },
        );
        return true;
      }
      const target = path.resolve(dir, asset.path);
      if (!target.startsWith(dir + path.sep))
        throw new Error("Invalid source path");
      try {
        await fs.lstat(target);
        throw new Error(
          "The source already exists. Original files cannot be replaced.",
        );
      } catch (e: any) {
        if (e.code !== "ENOENT") throw e;
      }
      const r = await dialog.showOpenDialog(win, {
        title: `Locate the original ${asset.name}`,
        properties: ["openFile"],
      });
      if (r.canceled) return null;
      const source = await fs.realpath(r.filePaths[0]);
      const probe = JSON.parse(
        await run(binary("ffprobe"), [
          "-v",
          "error",
          "-show_format",
          "-show_streams",
          "-of",
          "json",
          source,
        ]),
      );
      const v = probe.streams.find((s: any) => s.codec_type === "video");
      if (
        asset.kind !== "audio" &&
        (!v || v.width !== asset.width || v.height !== asset.height)
      )
        throw new Error(
          "That source has different dimensions. Select the original recording.",
        );
      if (
        asset.hasAudio &&
        !probe.streams.some((s: any) => s.codec_type === "audio")
      )
        throw new Error("That source is missing its audio track");
      if (
        asset.kind !== "image" &&
        Number(probe.format.duration) * 1e6 < asset.duration - 100000
      )
        throw new Error("That source is too short for this edit");
      if (store.project?.id !== p.id || store.project.revision !== p.revision)
        throw new Error("Project changed. Restore again.");
      let parent = path.dirname(target);
      while (parent !== dir) {
        try {
          await confined(dir, parent);
          break;
        } catch (e: any) {
          if (e.code !== "ENOENT") throw e;
          parent = path.dirname(parent);
        }
      }
      await fs.mkdir(path.dirname(target), { recursive: true });
      await confined(dir, path.dirname(target));
      await fs.copyFile(source, target, fs.constants.COPYFILE_EXCL);
      store.onChange();
      return true;
    }
    case "copyPublish":
      if (agent) throw new Error("Copy publishing text in the app");
      clipboard.writeText(String(a.text || "").slice(0, 400000));
      return true;
    case "exportPublish": {
      if (agent || !store.project)
        throw new Error("Save publishing text in the app");
      const r = await dialog.showSaveDialog(win, {
        title: "Save publishing pack",
        defaultPath: path.join(store.root, "publishing-pack.txt"),
        filters: [{ name: "Text", extensions: ["txt"] }],
      });
      if (r.canceled || !r.filePath) return null;
      const target = await deliveryDestination(store, r.filePath);
      const tmp = target + "." + uid() + ".partial";
      try {
        await fs.writeFile(tmp, String(a.text || "").slice(0, 400000), {
          flag: "wx",
        });
        await moveFile(tmp, target);
      } finally {
        await fs.rm(tmp, { force: true });
      }
      return target;
    }
    case "materials":
      if (agent) throw new Error("Not available to agents");
      return materials.view(String(a.projectId || ""));
    case "materialsAdd":
      if (agent) throw new Error("Agents can't add materials yet");
      if (a.files !== undefined && (!Array.isArray(a.files) || a.files.some((f: unknown) => typeof f !== "string" || !path.isAbsolute(f as string))))
        throw new Error("files is a list of absolute paths");
      return materials.add(String(a.projectId || ""), a.files);
    case "materialsAddNow": {
      if (agent) throw new Error("Agents add materials with editor_materials_add");
      if (a.files !== undefined && (!Array.isArray(a.files) || a.files.some((f: unknown) => typeof f !== "string" || !path.isAbsolute(f as string))))
        throw new Error("files is a list of absolute paths");
      return materials.addNow(String(a.projectId || ""), a.files);
    }
    case "agentTranscription": {
      const p = store.project;
      if (!agent || !p) throw Error("Open a project first");
      await speechState(p.id);
      if (a.action === "status") {
        const prefs = await readTranscriptionPrefs();
        const tools = await speechToolsReady(), model = !!(await installedModel(prefs.model,prefs.language));
        return { ...transcriptionQueue.status(p.id, ctx.approvalId), readiness: { tools, model,
          next: !tools ? "Local speech tools missing. Repair the installation or import timed text." :
            !model ? "Select an installed model or import timed text." : "Select a source with audio." } };
      }
      ensureIdle(store, true);
      if (a.action !== "start" || !Array.isArray(a.assetIds) || !a.assetIds.length || a.assetIds.length>24 ||
          !a.assetIds.every((id:unknown) => p.assets.some(asset => asset.id===id && asset.hasAudio)))
        throw Error("Select 1–24 project sources with audio");
      const prefs = await readTranscriptionPrefs();
      if (store.project?.id !== p.id || store.project.revision !== a.revision || p.revision !== a.revision)
        throw Error("Refresh the project revision before transcription");
      return transcriptionQueue.enqueue(p.id,a.assetIds,{
        owner:ctx.approvalId,
        onlyMissing:true,modelId:prefs.model,language:prefs.language,
      });
    }
    case "processAudio": {
      if (a.action !== "status" && a.action !== "cancel") {
        ensureIdle(store, agent);
        if (!agent && a.action === "mix" && a.projectId !== store.project?.id) throw Error("Project changed");
        if (a.action === "mix") return audioProcessing.mix(store, a, ctx.approvalId, agent ? ctx.client || "Agent" : undefined);
        if (!agent) throw Error("Use the connected agent tool");
      }
      return audioProcessing.request(store, a, ctx.approvalId);
    }
    case "cutout": {
      // Make cut-out: starts (or returns) the job for one video; agents and the app use the same job.
      if (!store.project) throw new Error("Open a project first");
      const job = await cutouts.start(store, String(a.assetId || ""), a.fast === true, ctx.approvalId);
      const result = job.resultId ? store.snapshot()?.assets.find((x) => x.id === job.resultId) : undefined;
      return { job, ...(result ? { asset: { id: result.id, name: result.name } } : {}),
        hint: job.state === "ready" ? "Use it as a mask file: maskAdd {target: clipId, mask: {mode: keep, softness: 0, grow: 0, source: {kind: file, assetId}}}" : "Call editor_cutout again to read the progress" };
    }
    case "materialsImport": {
      if (!agent) throw new Error("Add materials in the app");
      if (!store.project) throw new Error("Open a project first");
      ensureIdle(store, agent);
      return job(store, "Adding materials…", () => materials.importForAgent(store, a.files, a.revision, ctx.client || "Agent"));
    }
    case "materialsRemove":
      if (agent) throw new Error("Not available to agents");
      return materials.remove(String(a.projectId || ""), String(a.assetId || ""));
    case "materialsRename":
      if (agent) throw new Error("Not available to agents");
      return materials.rename(String(a.projectId || ""), String(a.assetId || ""), String(a.name ?? ""));
    case "cleanupPlan":
      if (agent) throw new Error("Not available to agents");
      return materials.cleanupPlan(String(a.projectId || ""));
    case "cleanup":
      if (agent) throw new Error("Not available to agents");
      return materials.cleanup(String(a.projectId || ""));
    case "materialsRetry":
      if (agent) throw new Error("Not available to agents");
      return materials.retry(String(a.projectId || ""), String(a.assetId || ""));
    case "materialsDismiss":
      if (agent) throw new Error("Not available to agents");
      return materials.dismiss(String(a.projectId || ""), String(a.copyId || ""));
    case "filmUse":
      if (agent) throw new Error("Not available to agents");
      return materials.useSuggested(String(a.projectId || ""), String(a.assetId || ""), a.modelId ? String(a.modelId) : undefined);
    case "filmToCamera":
      if (agent) throw new Error("Not available to agents");
      return materials.filmToCamera(String(a.projectId || ""), a.assetId ? String(a.assetId) : undefined);
    case "filmAdd":
    case "filmReplace":
    case "filmTranscribe": {
      if (agent) throw new Error("Not available to agents");
      const file = a.file === undefined ? undefined : String(a.file);
      if (file !== undefined && !path.isAbsolute(file)) throw new Error("file is an absolute path");
      const projectId = String(a.projectId || ""), modelId = a.modelId ? String(a.modelId) : undefined;
      if (method === "filmTranscribe") { void materials.transcribe(projectId, modelId).catch(() => {}); return { started: 1 }; }
      return method === "filmAdd" ? materials.addFilm(projectId, file, modelId) : materials.replaceFilm(projectId, file, modelId);
    }
    case "sourceFrames":
      if (!store.project) throw new Error("Open a project first");
      return materials.frames(store, a);
    case "sourceSearch":
      if (!store.project) throw new Error("Open a project first");
      return materials.search(store, a);
    case "firstCut": {
      if (!store.project) throw new Error("Open a project first");
      if (a?.action === "prepare" || a?.action === "status") {
        if (a.action === "prepare") ensureIdle(store, agent);
        return firstCut.prepare(store, a, ctx.approvalId);
      }
      const action = a?.action === "apply" ? "apply" : "plan";
      if (action === "plan") return firstCut.plan(store, a);
      ensureIdle(store, agent);
      if (!Number.isSafeInteger(a?.revision)) throw new Error("Read the current revision before applying a first cut");
      return firstCut.apply(store, a, a.revision, {
        ...store.meta,
        author: store.meta?.author ?? (agent ? { kind: "agent", client: ctx.client || "Agent", sessionId: ctx.owner } : { kind: "user" }),
        summary: typeof a.summary === "string" ? a.summary : "First cut",
      });
    }
    case "parts": {
      if (agent) throw new Error("Agents read parts with editor_parts_read");
      const projectId = String(a.projectId || store.project?.id || "");
      if (!projectId) return emptyParts();
      return parts.view(projectId);
    }
    case "partsView":
      if (agent) throw new Error("Agents read parts with editor_parts_read");
      return partsHelpers.read(await viewFor(String(a.projectId || "")));
    case "partsMatch":
      if (agent) throw new Error("Not available to agents");
      return parts.match(String(a.projectId || ""));
    case "partsRead":
      if (!store.project) throw new Error("Open a project first");
      return partsHelpers.read(store);
    case "partsWrite": {
      if (!store.project) throw new Error("Open a project first");
      const helperLabel = ctx.client === "namicut-cli" && ctx.owner?.startsWith("cli-") ? ctx.owner.slice(4) : ctx.client || ctx.owner;
      return partsHelpers.write(store, a, helperLabel);
    }
    case "partPlace":
      ensureIdle(store, agent);
      return partsHelpers.place(store, a, a.revision);
    case "partsStop":
      if (agent) throw new Error("Only the user can stop editing");
      return partsHelpers.stop(String(a.projectId || ""));
    case "partsResume":
      if (agent) throw new Error("Only the user can resume editing");
      return partsHelpers.resume(String(a.projectId || ""));
    case "partsInstruction":
      if (agent) throw new Error("Only the user can copy the start-edit instruction");
      return { text: await partsHelpers.instruction(await viewFor(String(a.projectId || ""))) };
    case "page":
    case "pageRead": {
      if (!store.project) throw new Error("Open a project first");
      if (!agent && a.projectId && a.projectId !== store.project.id) throw new Error("Project changed");
      const page = await readPage(store.directory);
      return agent ? { projectId: store.project.id, ...page } : page;
    }
    case "pageSave": {
      if (agent) throw new Error("Agents edit the page with editor_page_write");
      // A save can land just after the user switched videos; it still goes to its own project.
      const projectId = String(a.projectId || "");
      const dir = projectId === store.project?.id ? store.directory : await store.directoryFor(projectId);
      const page = await savePage(dir, { madeFor: a.madeFor, blocks: a.blocks }, a.version);
      emit({ type: "page", projectId, version: page.version });
      return page;
    }
    case "pageWrite": {
      if (!agent) throw new Error("Save the page in the app");
      if (!store.project) throw new Error("Open a project first");
      return materials.pageWriteForAgent(store, a.ops, a.version, ctx.client || "Agent");
    }
    case "pageOpenLink": {
      if (agent) throw new Error("Open links in the app");
      const u = new URL(String(a.url || ""));
      if (u.protocol !== "http:" && u.protocol !== "https:") throw new Error("Only web links open from the page");
      await shell.openExternal(u.toString());
      return true;
    }
    case "pageAttach": {
      if (agent) throw new Error("Agents add files with a source path in editor_page_write");
      if (!store.project || a.projectId !== store.project.id) throw new Error("Project changed");
      if (!(a.data instanceof Uint8Array) || a.data.byteLength > 200 * 1024 * 1024)
        throw new Error("Drop files up to 200 MB. Use “Choose file…” for bigger ones.");
      return addPageFile(store.directory, String(a.name || "file"), a.data);
    }
    case "pageChooseFile": {
      if (agent) throw new Error("Choose files in the app");
      if (!store.project || a.projectId !== store.project.id) throw new Error("Project changed");
      const filters = a.kind === "image" ? [{ name: "Images", extensions: ["png", "jpg", "jpeg", "webp", "gif"] }]
        : a.kind === "video" ? [{ name: "Video", extensions: ["mp4", "mov", "webm", "m4v"] }] : [];
      const r = await dialog.showOpenDialog(win, { title: "Add to the page (NamiCut keeps a copy)", properties: ["openFile"], filters });
      if (r.canceled) return null;
      if (store.project?.id !== a.projectId) throw new Error("Project changed");
      return addPageFile(store.directory, path.basename(r.filePaths[0]), { from: r.filePaths[0] });
    }
    case "pack":
    case "publishRead": {
      if (!store.project) throw new Error("Open a project first");
      if (!agent && a.projectId && a.projectId !== store.project.id) throw new Error("Project changed");
      const madeFor = (await readPage(store.directory)).madeFor;
      const { pack, migrated } = await readPack(store.directory, madeFor);
      const delivery = await readDelivery(store.directory);
      // An old draft shown as a pack starts on the Final video (or the newest one).
      if (migrated && !isEmptyPack(pack) && !pack.videoExportId)
        pack.videoExportId = delivery.finalExportId ?? delivery.exports.filter((r) => !r.kind || r.kind === "video").at(-1)?.id ?? null;
      if (!agent) return { pack, migrated, madeFor };
      const list = await channels(), route = rowChannels(pack.apps, list);
      const records = (await readPosts(store.directory)).posts;
      const saved = await senders.list();
      const counts = { titles: pack.titles.length, covers: pack.covers.length };
      return {
        projectId: store.project.id, version: pack.version, migrated, madeFor,
        canPost: saved.some(connected),
        ...(saved.some(connected) ? {} : { connect: saved.some((x) => x.keyDead) ? KEY_DEAD : NOT_CONNECTED }),
        pack,
        // Each pack row's account: where it posts (a row without an account goes to its app's first switched-on one),
        // and every field of the row: sent by that route, or added by the user by hand.
        rows: pack.apps.map((x) => { const ch = route.get(rowOf(x)); return { row: rowOf(x), app: x.app, ...(x.account ? { account: x.account } : {}), on: x.on,
          // Where it goes, as app.route sets it: an account key, "hand", or null (the app's first switched-on account).
          route: x.account ?? null, ...(ch ? { via: ch.key } : {}), ...(ch?.keyDead ? { reconnect: "Blotato refused the saved key: ask the user to reconnect Blotato in NamiCut" } : ch?.gone ? { reconnect: "Blotato no longer lists this account: ask the user to link it again at Blotato, then reconnect in NamiCut" } : {}),
          postsTo: ch ? `${ch.handle ?? APP_RULES[x.app].label} via ${ch.connectionName}` : x.account ? "missing: that account isn't connected any more" : "by hand",
          fields: fieldsView(ch ? ch.kind as FieldRoute : "manual", x, counts) }; }),
        accounts: list.map((c) => ({ account: c.key, app: c.app, ...(c.handle ? { name: c.handle } : {}), connection: c.connectionName, onForNewVideos: c.on })),
        exports: delivery.exports.filter((r) => !r.kind || r.kind === "video").map((r) => ({
          id: r.id, file: r.path, final: r.id === delivery.finalExportId, width: r.width, height: r.height, seconds: Math.round(r.duration / 1e4) / 100, createdAt: r.createdAt,
        })),
        note: migrated && !isEmptyPack(pack) ? "This pack comes from the old 4-box draft. It is saved on your first write." : undefined,
        senders: [{ name: "agent", kind: "agent", note: "You post with your own tools" }, ...(await senders.list()).map((x) => ({ name: x.name, kind: x.kind, apps: x.apps }))],
        reviews: [...queue.reviews.values()].filter((r) => r.projectId === store.project!.id).flatMap((r) => {
          const outstanding = outstandingAgentPosts(r, records);
          return outstanding.length ? [{ reviewId: r.id, apps: outstanding.map(rowOf), when: r.when, note: "Approved by the user: read it with editor_publish_review_status and post the remaining accounts." }] : [];
        }),
      };
    }
    case "packSave": {
      if (agent) throw new Error("Agents edit the pack with editor_publish_write");
      const projectId = String(a.projectId || "");
      // Like the Page: a save that lands after a video switch still goes to its own project.
      const dir = projectId === store.project?.id ? store.directory : await store.directoryFor(projectId);
      const before = (await readDraft(dir)).pack;
      const pack = await savePack(dir, a.pack, a.version);
      emit({ type: "pack", projectId, version: pack.version });
      await queueReady;
      if (before) await followSwitches(projectId, before, pack);
      void followPack(projectId);
      // The picked cover is the project's picture on Home, the Board and Posts.
      if (pickedCover(before) !== pickedCover(pack)) emit({ type: "picture", projectId });
      return pack;
    }
    case "packCoverFile": {
      if (agent) throw new Error("Agents add covers with editor_publish_write");
      if (!store.project || a.projectId !== store.project.id) throw new Error("Project changed");
      const r = await dialog.showOpenDialog(win, { title: "Choose a cover image (NamiCut keeps a copy)", properties: ["openFile"], filters: [{ name: "Images", extensions: ["png", "jpg", "jpeg", "webp"] }] });
      if (r.canceled) return null;
      if (store.project?.id !== a.projectId) throw new Error("Project changed");
      return addPublishFile(store.directory, path.basename(r.filePaths[0]), { from: r.filePaths[0] });
    }
    case "packCoverFrame": {
      if (agent) throw new Error("Agents add covers with editor_publish_write");
      if (!store.project || a.projectId !== store.project.id) throw new Error("Project changed");
      return coverFrame(store.directory, String(a.exportId || ""), Number(a.time));
    }
    case "lastPack": {
      if (agent || !store.project) throw new Error("Open a project first");
      // The most recently saved pack of another video, for "Copy from last video".
      let best: Pack | null = null;
      for (const row of await store.list()) {
        if (row.id === store.project.id) continue;
        try {
          const p = (await readDraft(row.directory)).pack;
          if (p && (!best || p.updatedAt > best.updatedAt)) best = p;
        } catch {}
      }
      return best;
    }
    case "publishWrite": {
      if (!agent) throw new Error("Save the pack in the app");
      if (!store.project) throw new Error("Open a project first");
      const projectId = store.project.id, directory = store.directory;
      // stage picks the project's Home stage; alone (no ops) it needs no pack version.
      const staged = a.stage === undefined ? undefined : stagePick(a.stage);
      const pickStage = async () => { await setStage(directory, staged!, "agent"); emit({ type: "stage", projectId }); };
      if (staged && a.ops === undefined) return await pickStage(), { projectId, stage: staged };
      if (!Array.isArray(a.ops)) throw new Error("ops must be a list of pack edits");
      const madeFor = (await readPage(directory)).madeFor;
      const delivery = await readDelivery(directory);
      const roots = await assetRoots(store.root);
      const covers = a.ops.filter((o: any) => o?.op === "cover.add");
      const others = a.ops.filter((o: any) => o?.op !== "cover.add");
      for (const c of covers) if ((c.source === undefined) === (c.time === undefined)) throw new Error("cover.add needs either source (an image path) or time (seconds into the pack's video)");
      // A pack's first save starts on the Final video unless the agent picks one.
      // app.route (the Post tab's route chip): to is an account key of that app from editor_publish_read, "hand", or null.
      const routes = others.filter((o: any) => o?.op === "app.route");
      if (routes.length) {
        const list = await channels();
        for (const o of routes) if (o.to !== null && o.to !== HAND && !list.some((c) => c.key === o.to && c.app === o.app))
          throw new Error(`app.route to must be "hand", null or one of this app's accounts: ${list.filter((c) => c.app === o.app).map((c) => c.key).join(", ") || "none connected"}`);
      }
      const firstVideo = delivery.finalExportId ?? delivery.exports.filter((r) => !r.kind || r.kind === "video").at(-1)?.id;
      if (!(await readDraft(directory)).pack && firstVideo) others.unshift({ op: "video", exportId: firstVideo });
      const pack = await editPack(directory, madeFor, others, a.version, { by: "agent", agent: ctx.client || "Agent" },
        delivery.exports.map((r) => r.id),
        async (p) => {
          // Files are only copied once the version check has passed.
          for (const c of covers) {
            if (p.covers.length >= 3) throw new Error("A pack holds up to 3 covers. Remove one first.");
            const from = c.source !== undefined ? await approvedFile(roots, String(c.source)) : "";
            const file = from
              ? await addPublishFile(directory, path.basename(from), { from })
              : await coverFrame(directory, p.videoExportId || delivery.finalExportId || "", Number(c.time));
            p = addCover(p, file.path);
          }
          return p;
        });
      emit({ type: "pack", projectId, version: pack.version });
      void followPack(projectId);
      emit({ type: "picture", projectId });
      if (staged) await pickStage();
      return { projectId, version: pack.version, covers: pack.covers.length, titles: pack.titles.length, apps: pack.apps.map((x) => x.app), ...(staged ? { stage: staged } : {}) };
    }
    case "postingRead": {
      if (agent) throw new Error("Only the user manages posting, in Settings → Integrations");
      return { askBeforePosting: (await posting.read()).askBeforePosting, channels: await channels() };
    }
    case "postingSet": {
      if (agent) throw new Error("Only the user manages posting, in Settings → Integrations");
      if (typeof a.askBeforePosting === "boolean") await posting.write({ askBeforePosting: a.askBeforePosting });
      if (typeof a.channel === "string" && typeof a.on === "boolean") await posting.write({ channels: setChannel(await channels(), (await posting.read()).channels, a.channel, a.on) });
      return { askBeforePosting: (await posting.read()).askBeforePosting, channels: await channels() };
    }
    case "postSend": {
      // The Post button. Agents ask with editor_publish_send and wait for the user.
      if (agent) throw new Error("Agents send with editor_publish_send");
      if (!store.project || a.projectId !== store.project.id) throw new Error("Project changed");
      if (!Array.isArray(a.destinations) || !a.destinations.every((row: unknown) => Array.isArray(row) && typeof row[0] === "string" && (row[1] === null || typeof row[1] === "string"))) {
        throw new Error("Check the Post tab and try again.");
      }
      const projectId = store.project.id;
      if (sendingProjects.has(projectId)) throw new Error("This project is already posting.");
      sendingProjects.add(projectId);
      try {
        return (await postFromApp(store, a.when ? new Date(String(a.when)).toISOString() : null, !!a.again, a.version, new Map(a.destinations), a.slot === true)).map(reviewView);
      } finally { sendingProjects.delete(projectId); }
    }
    case "postSlots": {
      // Next free slot: each Blotato row's next open time at Blotato (null: no slot set up for that account).
      if (agent) throw new Error("Agents read slots with editor_publish_read");
      if (!store.project || a.projectId !== store.project.id) throw new Error("Project changed");
      const { pack } = await readPack(store.directory, (await readPage(store.directory)).madeFor);
      const route = rowChannels(pack.apps, await channels());
      const out: { row: string; at: string | null }[] = [];
      for (const row of pack.apps.filter((x) => x.on)) {
        const ch = route.get(rowOf(row));
        if (ch?.kind !== "blotato") continue;
        const sender = await senders.get(ch.connectionId);
        const t = targetFor({ targets: sender.targets ?? {} }, { app: row.app, account: ch.key });
        const key = await senders.key(sender.id).catch(() => "");
        out.push({ row: rowOf(row), at: t && key ? await nextSlot(key, row.app, t) : null });
      }
      return out;
    }
    case "postReplace": {
      if (agent || a.projectId !== store.project?.id) throw new Error("Replace a scheduled post in the app");
      await queueReady;
      const id = String(a.reviewId);
      if (replacingPosts.has(id)) throw new Error("This post is already being replaced.");
      replacingPosts.add(id);
      try {
        return await replaceSchedule(store, id, new Date(String(a.when)).toISOString(), Array.isArray(a.apps) ? a.apps.map(String) : [], a.version);
      } finally {
        replacingPosts.delete(id);
        resync(store);
      }
    }
    case "publishingList":
      if (agent) throw new Error("Only the user manages senders, in Settings → Integrations");
      return senders.list();
    case "publishingTest":
      if (agent) throw new Error("Only the user manages senders, in Settings → Integrations");
      return senders.test(a.sender, a.key === undefined ? undefined : String(a.key)).finally(() => emit({ type: "posting" }));
    case "publishingSave": {
      if (agent) throw new Error("Only the user manages senders, in Settings → Integrations");
      const before = await channels();
      const saved = await senders.save(a.sender, a.key === undefined ? undefined : String(a.key));
      await invalidateChangedDestinations(saved.id, saved);
      // Channels that were there keep how they looked; an account newly ticked in an existing connection is on for new
      // videos (unless the same account is on elsewhere).
      let sw = (await posting.read()).channels, list = await channels(), changed = false;
      const fresh = list.filter((x) => !before.some((b) => b.key === x.key));
      for (const b of before)
        if (fresh.some((x) => x.app === b.app) && list.some((x) => x.key === b.key) && sw[b.key] !== b.on) { sw = { ...sw, [b.key]: b.on }; changed = true; }
      if (changed) list = channelList((await senders.list()).map(connectionInfo), sw);
      if (before.some((c) => c.connectionId === saved.id))
        for (const c of fresh.filter((x) => x.connectionId === saved.id))
          if (!list.find((x) => x.key === c.key)!.on && !list.some((x) => x.on && sameAccount(x, c))) {
            sw = setChannel(list, sw, c.key, true);
            list = channelList((await senders.list()).map(connectionInfo), sw);
            changed = true;
          }
      if (changed) await posting.write({ channels: sw });
      // Every open Post tab reads its accounts again (chips and the send box change at once).
      emit({ type: "posting" });
      return saved;
    }
    case "publishingDelete":
      if (agent) throw new Error("Only the user manages senders, in Settings → Integrations");
      await senders.remove(String(a.id || ""));
      await invalidateChangedDestinations(String(a.id || ""));
      emit({ type: "posting" });
      return true;
    case "publishingPreview": {
      // "See what NamiCut sends": the real payload for the open project's pack, or a sample.
      if (agent) throw new Error("Open Settings → Integrations in the app");
      if (isProvider(a.sender?.kind)) {
        // Blotato: the request it gets, for the open project's pack, or a sample.
        const ps = { kind: a.sender.kind, name: String(a.sender.name || ""), targets: a.sender.targets ?? {}, apps: (Array.isArray(a.sender.apps) ? a.sender.apps : []) as PageApp[] };
        if (!ps.apps.length) return null;
        let payload: ReviewPayload | null = null;
        if (store.project) try {
          const { pack } = await readPack(store.directory, (await readPage(store.directory)).madeFor);
          const apps = pack.apps.filter((x) => x.on && ps.apps.includes(x.app) && (!x.account || x.account.startsWith(`${a.sender.id}:`))).map(rowOf);
          if (pack.videoExportId && apps.length) payload = buildPayload(pack, { reviewId: "(set when you approve)", project: store.project.name, when: null, apps, videoFile: path.basename(await resolveExportPath(store.directory, pack.videoExportId)) });
        } catch {}
        payload ??= { reviewId: "(set when you approve)", project: "Sample video", when: null, video: { exportId: "sample", file: "video.mp4" }, cover: "cover.jpg",
          posts: ps.apps.map((app) => ({ app, text: "Your caption for this app", ...(app === "youtube" || app === "pinterest" || app === "facebook" ? { title: "Your title" } : {}), ...(app === "youtube" || app === "tiktok" ? { privacy: "Public" } : {}) })) };
        return providerPreview(ps, payload);
      }
      if (!store.project) return null;
      const { pack } = await readPack(store.directory, (await readPage(store.directory)).madeFor);
      const apps = pack.apps.filter((x) => x.on && (!a.apps || a.apps.includes(x.app) || a.apps.includes(rowOf(x)))).map(rowOf);
      if (!pack.videoExportId || !apps.length) return null;
      try {
        return buildPayload(pack, { reviewId: "(set when you approve)", project: store.project.name, when: null, apps, videoFile: path.basename(await resolveExportPath(store.directory, pack.videoExportId)) });
      } catch { return null; }
    }
    case "reviewList": {
      if (agent || !store.project) throw new Error("Open a project first");
      return [...queue.reviews.values()].filter((r) => r.projectId === store.project!.id && r.status !== "skipped").map(reviewView);
    }
    case "postsAll":
      // The Posts page: every send in the workspace. Approving is the user's alone.
      if (agent) throw new Error("Agents read a video's posts with editor_posts");
      return postsAll(store);
    case "postsCount":
      if (agent) throw new Error("Agents read a video's posts with editor_posts");
      await queueReady;
      return queue.waiting().filter((r) => r.status === "waiting").length;
    case "reviewGet": {
      // The review sheet: what goes out, as frozen for this send (no file paths).
      if (agent) throw new Error("Agents read a send with editor_publish_review_status");
      await queueReady;
      const r = queue.reviews.get(String(a.reviewId || ""));
      return r ? reviewView(r) : null;
    }
    case "reviewApprove":
      // Only a click in NamiCut approves a send (Posts page, Board, notification). Agents can't call this; a chat "yes" isn't one.
      if (agent) throw new Error("Only the user approves a post, in NamiCut");
      await queueReady;
      {
        const out = await approveMany((Array.isArray(a.items) ? a.items : [a]).map((x: any) => ({ reviewId: String(x.reviewId || ""), approvalKey: typeof x.approvalKey === "string" ? x.approvalKey : "" })));
        if (!out.approved && out.error) throw new Error(out.error);
        return out;
      }
    case "reviewSkip": {
      // Skip: it leaves the queue and nothing is posted.
      if (agent) throw new Error("Only the user skips a post, in NamiCut");
      await queueReady;
      const r = reviewFor(a.reviewId);
      if (approving.has(r.id)) throw new Error("Already approving");
      if (r.status !== "waiting" && r.status !== "stale") throw new Error(`This post is ${r.status}`);
      r.status = "skipped";
      reviewChanged(r);
      return true;
    }
    case "reviewEdit": {
      // The Post tab's time control in waiting mode: when the waiting send goes out (null = as soon as it's approved).
      if (agent) throw new Error("Only the user changes a waiting post, in NamiCut");
      await queueReady;
      const r = reviewFor(a.reviewId);
      if (approving.has(r.id)) throw new Error("Already approving");
      if (r.status !== "waiting" && r.status !== "stale") throw new Error(`This post is ${r.status}`);
      if (r.change) throw new Error("This is a change to a scheduled post: approve or skip it");
      // A switch in the Post tab's Posts list: the waiting post takes exactly these apps (its sender must post there).
      if (Array.isArray(a.apps)) {
        const seen = reviewApprovalKey(r);
        const sender = r.senderId ? await senders.get(r.senderId) : undefined;
        const bad = (a.apps as string[]).map(String).find((x) => sender && !sender.apps.includes(rowApp(x)));
        if (bad) throw new Error(`${APP_RULES[rowApp(bad)]?.label ?? bad} isn't set up in ${sender!.name}`);
        const f = await freeze(r.directory, r.projectName, { id: r.id, sender, apps: a.apps.map(String), when: r.when, slot: r.slot, again: r.again, selectedSender: r.requestedBy === "agent" });
        if (f.destinationVersion !== r.destinationVersion) throw new Error("The posting connection changed. Skip this request and ask for a new one.");
        if (approving.has(r.id) || (r.status !== "waiting" && r.status !== "stale") || seen !== reviewApprovalKey(r)) throw new Error("This post changed. Check it again.");
        if (!f.apps.length) throw new Error("Keep at least one app, or Skip the post");
        Object.assign(r, f, { status: "waiting" });
        reviewChanged(r);
        return reviewView(r);
      }
      const when = a.when ? new Date(String(a.when)) : null;
      if (when && (isNaN(when.getTime()) || when.getTime() < Date.now() + 60_000)) throw new Error("Pick a time that's still to come");
      reviewWhen(r, when ? when.toISOString() : null);
      reviewChanged(r);
      return reviewView(r);
    }
    case "reviewMove": {
      // Calendar drag: a post that waits for approval goes out at the same time of day on the new day.
      if (agent) throw new Error("Only the user moves a post, in NamiCut");
      await queueReady;
      const r = reviewFor(a.reviewId);
      if (approving.has(r.id)) throw new Error("Already approving");
      if ((r.status !== "waiting" && r.status !== "stale") || r.change) throw new Error("Only a post that waits for approval can be moved here.");
      const day = new Date(String(a.day || ""));
      if (isNaN(day.getTime())) throw new Error("Pick a day");
      const when = moveToDay(r.when ?? r.createdAt, day);
      if (Date.parse(when) < Date.now() + 60_000) throw new Error("Pick a day that's still to come");
      reviewWhen(r, when);
      reviewChanged(r);
      return reviewView(r);
    }
    case "postMove":
    case "postEdit":
    case "postCancel": {
      // A person's own change to a scheduled post: done at the service straight away (never waits).
      if (agent) throw new Error("Agents change scheduled posts with editor_post_manage");
      const p = await projectById(store, a.projectId);
      await queueReady;
      const id = String(a.reviewId || "");
      const day = a.day ? new Date(String(a.day)) : null, when = a.when ? new Date(String(a.when)).toISOString() : null;
      if (method === "postMove" && !day && !when) throw new Error("Pick a day");
      try { return await changeScheduledFromApp(p, id, method, day, when); }
      finally { resync(store); }
    }
    case "postsSync":
      // Opening Posts (and every 10 minutes while it's open): what the services say about NamiCut's scheduled posts.
      if (agent) throw new Error("Agents read posts with editor_posts");
      return manager.sync(await workspaceProjects(store));
    case "postManage": {
      // editor_post_manage: an agent's move / edit / unschedule. With Ask before posting on, it waits for the user.
      if (!agent) throw new Error("Agents only");
      if (!store.project) throw new Error("Open a project first");
      await queueReady;
      const all = (await readPosts(store.directory)).posts;
      const target = String(a.reviewId || all.find((p) => p.id === a.postId)?.reviewId || "");
      if (!target) throw new Error("Give reviewId (or postId) of a scheduled post from editor_posts");
      if (!["move", "edit", "cancel"].includes(a.action)) throw new Error("action must be move, edit or cancel");
      const { posts, change } = await manager.prepareChange(store.directory, target, a.action, a.when ? String(a.when) : null);
      if (!ctx.approvalId && !(await posting.read()).askBeforePosting) {
        const done = await manager.run(store.directory, store.project.id, store.project.name, target, a.action, change.to);
        resync(store);
        return { status: "done", reviewId: target, ...done, message: "Done at once (Ask before posting is off)." };
      }
      const frozen = change.action === "edit" ? await manager.payloadFor(store.directory, store.project.name, uid(), posts.map((p) => ({ app: p.app, ...acctOf(p) })), change.to!) : null;
      const id = uid();
      // The sheet shows the scheduled send's own video, cover and captions (a move or unschedule changes none of them).
      const orig = queue.reviews.get(target);
      const when = change.to ?? change.from;
      const shown = frozen?.payload ?? named({
        ...(orig?.payload ?? { reviewId: id, project: store.project.name, video: { exportId: posts[0].exportId, file: "" }, cover: null }),
        when,
        posts: posts.map((p) => orig?.payload.posts.find((a) => rowOf(a) === rowOf(p)) ?? { app: p.app, ...acctOf(p), text: "" }),
      }, await channels());
      const r: Review = {
        id, projectId: store.project.id, directory: store.directory, projectName: store.project.name, senderKind: posts[0].senderKind,
        ...(posts[0].senderId ? { senderId: posts[0].senderId, senderName: posts[0].senderName } : {}), by: "agent", agent: ctx.client || "Agent", requestedBy: "agent",
        apps: posts.map(rowOf), skipped: [], when: change.to ?? change.from, again: false, packVersion: frozen?.packVersion ?? 0, exportId: posts[0].exportId,
        payload: { ...shown, reviewId: id },
        videoPath: orig?.videoPath ?? "", coverPath: frozen?.payload.cover ? path.join(store.directory, frozen.payload.cover) : orig?.coverPath ?? null, status: "waiting", createdAt: new Date().toISOString(), change: { ...change, target },
      };
      ctx.check?.();
      if (ctx.approvalId) r.approvalId = ctx.approvalId;
      // A newer change to the same post replaces the agent's earlier waiting one.
      for (const x of queue.waiting()) if (x.change?.target === target) { x.status = "skipped"; reviewChanged(x); }
      queue.reviews.set(id, r);
      reviewChanged(r);
      noticeWaiting(r);
      return { status: "waiting", changeId: id, reviewId: target, message: "Waiting for the user to approve this change in NamiCut (Posts, or the notification). A yes typed in chat is not an approval." };
    }
    case "postManual": {
      // By hand: the user says they posted it (optionally with the link).
      if (agent) throw new Error("Agents record posts with editor_post_record");
      const r = reviewFor(a.reviewId);
      if (r.status !== "approved" || r.senderKind !== "manual") throw new Error("Approve the review first");
      const post = await recordPost(r.directory, reviewRef(r), { app: a.app, ...(a.account ? { account: String(a.account) } : {}), status: "live", ...(a.url ? { url: String(a.url) } : {}) });
      emit({ type: "posts", projectId: r.projectId });
      return post;
    }
    case "posts": {
      if (!store.project) throw new Error("Open a project first");
      if (!agent && a.projectId && a.projectId !== store.project.id) throw new Error("Project changed");
      const posts = (await readPosts(store.directory)).posts;
      if (!agent) { void resumeProviderPosts(store.directory, store.project.id).catch(() => {}); return posts; }
      await queueReady;
      const waiting = [...queue.reviews.values()].filter((r) => r.projectId === store.project!.id && (r.status === "waiting" || outstandingAgentPosts(r, posts).length > 0));
      const now = Date.now();
      const list = await channels();
      return {
        projectId: store.project.id,
        posts: posts.map((p) => {
          const m = manageOf(p.senderKind), open = p.status === "scheduled" && !!p.scheduledAt && Date.parse(p.scheduledAt) > now + SCHEDULE_CHANGE_LEAD_MS;
          // The account it went to (a record from before accounts: its connection's first account for the app).
          const ch = list.find((c) => c.key === p.account) ?? (!p.account && p.senderId ? list.find((c) => c.connectionId === p.senderId && c.app === p.app) : undefined);
          return { ...p, ...(ch ? { account: ch.key, ...(ch.handle ? { accountName: ch.handle } : {}) } : {}), canMove: open && m.move, canEdit: open && m.edit, canCancel: open && m.cancel };
        }),
        reviews: waiting.map((r) => ({ reviewId: r.id, status: r.status, apps: r.status === "approved" ? outstandingAgentPosts(r, posts).map(rowOf) : r.apps, when: r.when, requestedBy: r.requestedBy, ...(r.change ? { change: r.change } : {}) })),
      };
    }
    case "publishSend": {
      if (!agent) throw new Error("Press Post in the app");
      if (!store.project) throw new Error("Open a project first");
      const at = sendWhen(a.when);
      // sender: "agent" (you post with your own tools) or the name of a connection saved in Settings → Integrations (NamiCut posts).
      const name = a.sender === undefined || a.sender === "agent" ? undefined : String(a.sender);
      const all = name ? await senders.list() : [];
      if (name && !all.some(connected)) {
        // Nothing connected: the user connects Blotato in the pop-up (on this video's Post tab when it is the one on screen).
        emit({ type: "connectAccounts", projectId: store.project.id });
        throw new Error(all.some((x) => x.keyDead) ? KEY_DEAD : NOT_CONNECTED);
      }
      const saved = name ? await senders.get(name).catch(() => { throw new Error(`No connection called "${name}". Saved: ${all.map((x) => x.name).join(", ")}.`); }) : undefined;
      needSlots(at, saved);
      const r = await openReview(store, { approvalId: ctx.approvalId, check: ctx.check, senderKind: saved ? saved.kind : "agent", sender: saved, requestedBy: "agent", agent: ctx.client || "Agent", apps: a.apps, ...at, again: !!a.again });
      const base = { reviewId: r.id, apps: r.apps, skipped: r.skipped, when: r.slot ? "next free slot" : r.when };
      // Ask before posting off: the user said agents' posts need no approval, so it goes (or is scheduled) now.
      if (!ctx.approvalId && !(await posting.read()).askBeforePosting) {
        await approveReview(r);
        return saved
          ? { ...base, status: "approved", message: `Sent without waiting (Ask before posting is off). NamiCut ${r.when ? "schedules" : "posts"} it with ${saved.name}; follow it with editor_posts.` }
          : { ...base, status: "approved", payload: r.payload, files: { video: r.videoPath, cover: r.coverPath },
            message: "Approved without waiting (Ask before posting is off). Post exactly this payload with your own tools, then report each account with editor_post_record." };
      }
      noticeWaiting(r);
      return {
        ...base, status: r.status,
        message: `Waiting for the user to approve it in NamiCut (Posts, or the notification). ${saved ? `Once approved, NamiCut sends it with ${saved.name}; follow it with editor_posts.` : "Poll editor_publish_review_status; don't post until it says approved."} A yes typed in chat is not an approval.`,
      };
    }
    case "publishReviewStatus": {
      if (!agent) throw new Error("Agents only");
      await queueReady;
      const r = reviewFor(a.reviewId, store.project?.id);
      if (r.status !== "approved") return { reviewId: r.id, status: r.status, ...(r.status === "stale" ? { message: "It can't go out as it is (its video or apps changed). Call editor_publish_send again." } : r.status === "skipped" ? { message: "The user skipped it. Nothing was posted." } : {}) };
      if (r.senderKind === "manual") return { reviewId: r.id, status: "approved", message: "The user is posting this one by hand." };
      if (r.senderKind !== "agent") return { reviewId: r.id, status: "approved", delivery: r.delivery, message: `${r.delivery?.state === "done" ? "NamiCut sent this" : r.delivery?.state === "failed" ? "NamiCut tried to send this" : "NamiCut is sending this"} with ${r.senderName}. Read each app's result with editor_posts.` };
      const remaining = outstandingAgentPosts(r, (await readPosts(r.directory)).posts);
      if (!remaining.length) return { reviewId: r.id, status: "complete", message: "Every account has been reported. Read each result with editor_posts." };
      return {
        reviewId: r.id, status: "approved", approvedAt: r.approvedAt, payload: { ...r.payload, posts: remaining },
        files: { video: r.videoPath, cover: r.coverPath },
        message: "Approved. Post only the accounts in this payload, then call editor_post_record for each result.",
      };
    }
    case "postRecord": {
      if (!agent) throw new Error("Agents only");
      await queueReady;
      const r = reviewFor(a.reviewId, store.project?.id);
      if (r.status !== "approved" || r.senderKind !== "agent") throw new Error("Only an approved agent review can be recorded. Call editor_publish_send and wait for the user's approval.");
      const approved = r.payload.posts.filter((p) => p.app === a.app);
      const target = a.account === undefined && approved.length === 1 ? approved[0] : approved.find((p) => !!p.account && p.account === a.account);
      if (!target) throw new Error("Use the exact account from the approved payload.");
      const post = await recordPost(r.directory, reviewRef(r, ctx.client || "Agent"), {
        app: target.app, ...acctOf(target), status: a.status, externalId: a.externalId, url: a.url, error: a.error, scheduledAt: a.scheduledAt ?? (a.status === "scheduled" ? r.when ?? undefined : undefined),
      });
      emit({ type: "posts", projectId: r.projectId });
      return { postId: post.id, app: post.app, ...(post.account ? { account: post.account } : {}), status: post.status };
    }
    case "homeInfo":
      if (!store.project) throw new Error("Open a project");
      return {
        draft: await readDraft(store.directory),
        files: await projectFiles(store.directory, store.project,await assetRoots(store.root)),
        directory: store.directory,
        contentHash: renderIdentity(store.project),
      };
    case "saveDraft": {
      ensureIdle(store, agent);
      if (!store.project || a.projectId !== store.project.id)
        throw new Error("Project changed");
      const changes: any = {};
      for (const k of [
        "title",
        "description",
        "caption",
        "tags",
        "checklist",
      ])
        if (a.changes?.[k] !== undefined) changes[k] = a.changes[k];
      return store.exclusive(() =>
        saveDraft(store.directory, changes, a.version),
      );
    }
    case "openProjectFolder": {
      if (agent) throw new Error("Locate a project in the app");
      ensureIdle(store, agent);
      const r = await dialog.showOpenDialog(win, {
        title: "Open or locate a NamiCut project folder",
        defaultPath: store.root,
        properties: ["openDirectory"],
      });
      if (r.canceled) return null;
      const dir = await confined(store.root, r.filePaths[0]);
      const p = JSON.parse(
        await fs.readFile(
          await confined(dir, path.join(dir, "project.nami.json")),
          "utf8",
        ),
      );
      validate(p);
      if (a.id && p.id !== a.id)
        throw new Error("That folder belongs to a different project");
      if ((await readBin(store.root)).some(item=>item.id===p.id)) throw Error("Restore this project from NamiCut Bin first.");
      await store.exclusive(() => registerLocation(store.root, p.id, dir, true));
      const left = store.displayedId;
      await store.open(p.id);
      if (left !== p.id) await dropEmptyDraft(left);
      return state(store);
    }
    case "chooseBrief": {
      if (agent || !store.project) throw new Error("Choose a brief in the app");
      ensureIdle(store, agent);
      const r = await dialog.showOpenDialog(win, {
        title: "Link your existing brief",
        defaultPath: store.root,
        properties: ["openFile"],
        filters: [
          { name: "Documents", extensions: ["md", "txt", "pdf", "docx"] },
        ],
      });
      if (r.canceled) return null;
      const brief = path.relative(
        store.root,
        await confined(store.root, r.filePaths[0]),
      );
      return store.exclusive(async () => {
        const draft = await readDraft(store.directory);
        return saveDraft(store.directory, { brief }, draft.version);
      });
    }
    case "chooseCopyFolder": {
      if (agent || !store.project)
        throw new Error("Choose a destination in the app");
      ensureIdle(store, agent);
      const r = await dialog.showOpenDialog(win, {
        title: "Also save exported versions in…",
        defaultPath:
          (await readDraft(store.directory)).copyFolder || store.directory,
        properties: ["openDirectory", "createDirectory"],
      });
      if (r.canceled) return null;
      const folder = await fs.realpath(r.filePaths[0]);
      copyFolders.set(store.project.id, folder);
      return store.exclusive(async () => {
        const draft = await readDraft(store.directory);
        await saveDraft(store.directory, { copyFolder: folder }, draft.version);
        return folder;
      });
    }
    case "fileAction": {
      if (agent) throw new Error("Open files in the app");
      let file: string;
      if (a.assetId) {
        const asset = store.project?.assets.find(v => v.id === a.assetId);
        if (!asset) throw new Error("Unknown media");
        file = a.action === "copy"
          ? asset.linked?.realPath || path.resolve(store.directory, asset.path)
          : await store.assetPath(asset.id);
      } else if (a.target === "workspace") file = store.root;
      else if (a.target === "project") file = store.directory;
      else if (a.target === "brief")
        file = await confined(
          store.root,
          path.join(store.root, (await readDraft(store.directory)).brief),
        );
      else
        file = await confined(
          store.directory,
          path.resolve(store.directory, String(a.path || "")),
        );
      if (!file) throw new Error("Choose a workspace or project first");
      if (a.action === "copy") clipboard.writeText(file);
      else if (a.action === "open" && a.target === "brief" && /\.(md|txt|pdf|docx)$/i.test(file)) {
        const error = await shell.openPath(file);
        if (error) throw new Error(error);
      } else shell.showItemInFolder(file);
      return;
    }
    case "cancelExport":
      {const j=exportJobs.list(store.root).find(j=>!["completed","failed","cancelled","interrupted"].includes(j.stage));return j?exportJobs.cancel(j.id,store.root):false;}
    case "exportStatus":
      return exportStatus;
    case "delivery":
      if (!store.project) throw new Error("Open a project");
      return readDelivery(store.directory);
    case "setFinalExport":
      ensureIdle(store, agent);
      if (!store.project || store.project.id !== a.projectId)
        throw new Error("Project changed");
      return setFinalExport(store.directory, a.id);
    case "exportInUse": {
      // Delete…: an export a waiting or scheduled post goes out with can't be deleted. Returns why, or null.
      if (agent || !store.project) throw new Error("Delete exports in the app");
      return exportInUse(store.directory, store.project.id, String(a.id || ""));
    }
    case "deleteExport": {
      if (agent || !store.project) throw new Error("Delete exports in the app");
      if (a.projectId !== store.project.id) throw new Error("Project changed");
      ensureIdle(store, agent);
      const id = String(a.id || ""), projectId = store.project.id, dir = store.directory;
      const why = await exportInUse(dir, projectId, id);
      if (why) throw new Error(why);
      const file = await resolveExportPath(dir, id).catch(() => null);
      if (file) await shell.trashItem(file);
      const manifest = await removeExport(dir, id);
      emit({ type: "delivery", projectId });
      emit({ type: "picture", projectId });
      return manifest;
    }
    case "revealExport":
      if (agent) throw new Error("Show files in the editor");
      shell.showItemInFolder(await resolveExportPath(store.directory, a.id));
      return;
    case "backgroundPresets":
      if (agent) throw new Error("Manage background presets in the editor");
      return backgroundPresets(store.root, a.revision, a.operation);
    case "wallpaperStorage":
      if (agent) throw Error("Manage wallpaper storage in the editor");
      return wallpaperStorage.run(a.action, !!selection);
    case "wallpaperAvailability":
      if (agent) throw Error("Choose wallpapers in the editor");
      return originals.available(store.project);
    case "cancelWallpaper":
      if (!agent && selection && selection.token === a.token) {
        selection.controller.abort();
        selection = undefined;
      }
      return;
    case "prepareWallpaper": {
      if (wallpaperStorage.clearing) throw Error("Wallpaper storage is busy");
      if (agent || !store.project || store.project.id !== a.projectId || store.project.revision !== a.revision ||
          typeof a.token !== "string") throw Error("Select the wallpaper again.");
      selection?.controller.abort();
      const controller = new AbortController();
      selection = { controller, token: a.token, designId: a.designId, projectId: a.projectId, revision: a.revision };
      try {
        const existing = await projectOriginal(store, a.designId, a.format);
        if (!existing) await originals.resolve(a.designId, a.format, controller.signal);
        return existing ? "nami-media://asset/" + encodeURIComponent(existing.id)
          : "nami-media://wallpaper-original/" + a.designId + "/" + a.format;
      } catch (e) {
        if (controller.signal.aborted) return null;
        if (selection?.controller === controller) selection = undefined;
        throw e;
      }
    }
    case "wallpapers":
      return installedWallpapers();
    case "importBackground": {
      if (agent) throw new Error("Choose background images in the editor");
      ensureIdle(store, agent);
      if (!store.project) throw new Error("Open a project");
      const id = store.project.id,
        revision = store.project.revision;
      if (a.projectId !== id || a.revision !== revision)
        throw new Error("Project changed. Try selecting the background again.");
      if (a.designId && a.token) {
        const job = selection;
        if (!job || job.token !== a.token || job.designId !== a.designId || job.projectId !== id || job.revision !== revision)
          throw Error("Selection changed");
        try {
          const wallpaperSet = await installWallpaper(store, originals, job.designId, id, revision, job.controller.signal, a.canvas === true);
          return { wallpaperSet, state: state(store) };
        } finally { if (job === selection) selection = undefined; }
      }
      if (a.designId) {
        const wallpaperSet = await importWallpaper(
          store,
          path.join(__dirname, "wallpapers"),
          a.designId,
          id,
          revision,
        );
        return { wallpaperSet, state: state(store) };
      }
      const cache = path.join(app.getPath("userData"), "wallpapers");
      let file: string;
      if (a.wallpaperId) file = await wallpaperFile(a.wallpaperId, cache);
      else {
        const result = await dialog.showOpenDialog(win, {
          title: "Choose background image",
          properties: ["openFile"],
          filters: [
            {
              name: "Images",
              extensions: ["png", "jpg", "jpeg", "webp", ...(process.platform === "darwin" ? ["heic"] : [])],
            },
          ],
        });
        if (result.canceled) return null;
        file = await prepareImage(result.filePaths[0], cache);
      }
      if (store.project?.id !== id) throw new Error("Project changed");
      const previous = new Set(store.project.assets.map((v) => v.id));
      await store.importFiles([file], revision, {
        trusted: true,
        insert: false,
      });
      const asset = store.project!.assets.find((v) => !previous.has(v.id));
      return { assetId: asset?.id, state: state(store) };
    }
    case "repairTranscript": {
      ensureIdle(store, agent);
      if (!store.project) throw new Error("Open a project");
      const id = store.project.id;
      const prefs = await readTranscriptionPrefs();
      await speechState(id);
      const sourceId = transcriptBindings(store.project).get(a.assetId) ?? a.assetId;
      const result = await transcriptionQueue.enqueue(id,[a.assetId],{
        repair:true,modelId:a.modelId ?? prefs.model,language:prefs.language,
      });
      if (!result.queued) throw Error("Finish transcription for this source first.");
      await transcriptionQueue.waitFor(id,sourceId,()=>{});
      return state(store);
    }
    case "modelStorage": {
      if (agent) throw Error("Manage models in the app");
      const models = localModels();
      const active = (id: string) => id === "person"
        ? cutouts.list().some(j => j.state === "running" || j.state === "queued")
        : reviewMic?.model === id;
      switch (a.action) {
        case "status": {
          const speech = await modelStatus();
          return [await models.describe("person"), ...speech.models].map(m => ({...m, busy: m.busy || active(m.id)}));
        }
        case "download":
          if (a.id === "person") return models.download(a.id);
          return downloadModel(a.id, emit);
        case "cancel":
          if (active(a.id)) throw Error("Model in use");
          if (a.id === "person") return models.cancel(a.id);
          cancelModelDownload(a.id);
          return;
        case "remove":
          if (active(a.id)) throw Error("Model in use");
          await removeModel(a.id);
          emit({ type: "transcription", progress: null });
          return;
        default: throw Error("Unknown model action");
      }
    }
    case "models":
      if (agent) throw new Error("Manage models in the app");
      return modelStatus();
    case "modelDownload":
      if (agent) throw new Error("Download models in the app");
      return downloadModel(a.id, emit);
    case "transcriptionCancel":
      if (agent) throw new Error("Cancel in the app");
      cancelModelDownload();
      return true;
    case "transcriptionEnqueue": {
      if (agent) throw new Error("Run transcription in the editor");
      if (!store.project) throw new Error("Open a project");
      const assetIds = Array.isArray(a?.assetIds)
        ? a.assetIds.filter((id: unknown): id is string => typeof id === "string" && !!id)
        : typeof a?.assetId === "string" && a.assetId
          ? [a.assetId]
          : [];
      const projectId = store.project.id;
      const prefs = await readTranscriptionPrefs();
      await speechState(projectId);
      return transcriptionQueue.enqueue(projectId, assetIds, {
        modelId: typeof a?.modelId === "string" ? a.modelId : prefs.model,
        language:prefs.language,
        onlyMissing: a?.onlyMissing === true,
      });
    }
    case "transcriptionQueueStatus":
      if (agent) throw new Error("Manage transcription in the app");
      if (store.project) await speechState(store.project.id);
      return transcriptionQueue.status(store.project?.id);
    case "transcriptionQueueCancel":
      if (agent) throw new Error("Cancel in the app");
      transcriptionQueue.cancel(
        typeof a?.projectId === "string" ? a.projectId : store.project?.id,
        typeof a?.assetId === "string" && store.project && (!a.projectId || a.projectId === store.project.id)
          ? transcriptBindings(store.project).get(a.assetId) ?? a.assetId : typeof a?.assetId === "string" ? a.assetId : undefined,
      );
      return transcriptionQueue.status(store.project?.id);
    case "transcriptionPrefs":
      if (agent) throw new Error("Manage preferences in the app");
      if (Array.isArray(a?.excluded) && store.project?.id === a.projectId && store.project) {
        const project = store.project;
        const status = await speechState(project.id);
        status.excluded = project.assets.filter(asset=>a.excluded.includes(asset.id)).map(asset=>asset.id);
        const bindings = transcriptBindings(project);
        for (const source of project.assets) {
          if (audioLineage(project,source.id,true).some(id => status.excluded.includes(id)))
            transcriptionQueue.cancel(project.id,bindings.get(source.id) ?? source.id);
        }
        await saveSpeechState(project.id,status);
        return true;
      }
      if (typeof a?.autoTranscribe === "boolean" || typeof a?.model === "string" || typeof a?.language === "string") {
        return writeTranscriptionPrefs({ autoTranscribe: typeof a.autoTranscribe === "boolean" ? a.autoTranscribe : undefined,
          model:typeof a.model === "string" ? a.model : undefined,language:typeof a.language === "string" ? a.language : undefined });
      }
      return readTranscriptionPrefs();
    case "layouts": {
      const file = path.join(store.root, ".nami-editor/layouts.json");
      if (!(await fs.lstat(file).catch(() => null))) return [];
      return JSON.parse(
        await fs.readFile(await confined(store.root, file), "utf8"),
      );
    }
    case "layoutBackground": {
      if (agent) throw new Error("Choose saved layouts in the editor");
      ensureIdle(store, agent);
      const rows = await dispatch("layouts", {}, agent, ctx);
      const row = rows.find((r: any) => r.name === a.name);
      if (
        !store.project ||
        a.projectId !== store.project.id ||
        a.revision !== store.project.revision
      )
        throw new Error("Project changed. Select the layout again.");
      if (row?.wallpaperFiles) {
        const pinned = row.wallpaperFiles;
        const files = await Promise.all(
          wallpaperFormats.map((f) =>
            confined(store.root, path.resolve(store.root, pinned.files[f])),
          ),
        );
        if (store.project?.id !== a.projectId)
          throw new Error("Project changed");
        const previous = new Set(store.project.assets.map((v) => v.id));
        await store.importFiles(files, a.revision, { insert: false });
        const imported = store.project!.assets.filter(
          (v) => !previous.has(v.id),
        );
        const wallpaperSet: WallpaperSelection = {
          id: pinned.id,
          version: pinned.version,
          assets: Object.fromEntries(
            wallpaperFormats.map((f, i) => [f, imported[i].id]),
          ) as WallpaperSelection["assets"],
        };
        return { wallpaperSet, state: state(store) };
      }
      if (!row?.backgroundFile) throw new Error("Saved background not found");
      const file = await confined(
        store.root,
        path.resolve(store.root, row.backgroundFile),
      );
      if (store.project?.id !== a.projectId) throw new Error("Project changed");
      const previous = new Set(store.project!.assets.map((v) => v.id));
      await store.importFiles([file], a.revision, {
        insert: false,
      });
      return {
        assetId: store.project!.assets.find((v) => !previous.has(v.id))?.id,
        state: state(store),
      };
    }
    case "saveLayout": {
      if (agent || !store.project)
        throw new Error("Save layouts in the editor");
      const screen = store.project.clips.find(
        (c) => c.trackId === "video",
      )?.rect;
      if (!screen && !store.project.clips.some((c) => c.trackId === "camera"))
        throw new Error("Add a screen or camera before saving a layout");
      const camera = store.project.clips.find((c) => c.trackId === "camera")
        ?.rect || { x: 0.73, y: 0.66, width: 0.24, height: 0.3 };
      let rows: any[] = [];
      const folder = path.join(store.root, ".nami-editor");
      await fs.mkdir(folder, { recursive: true });
      await confined(store.root, folder);
      const file = path.join(folder, "layouts.json");
      if (await fs.lstat(file).catch(() => null))
        await confined(store.root, file);
      let backgroundFile: string | undefined;
      let wallpaperFiles:
        | { id: string; version: number; files: Record<string, string> }
        | undefined;
      if (!a.layout?.inheritBackground && a.layout?.wallpaperSet) {
        const set = a.layout.wallpaperSet as WallpaperSelection;
        const projectId = store.project.id,
          revision = store.project.revision;
        const target = path.join(folder, "layout-assets");
        await fs.mkdir(target, { recursive: true });
        await confined(store.root, target);
        const files: Record<string, string> = {};
        for (const format of wallpaperFormats) {
          const source = await store.assetPath(set.assets[format]);
          const destination = path.join(target, uid() + path.extname(source));
          await fs.copyFile(source, destination);
          files[format] = projectRelative(store.root, destination);
        }
        if (
          store.project?.id !== projectId ||
          store.project.revision !== revision
        )
          throw new Error("Project changed while saving the layout");
        wallpaperFiles = { id: set.id, version: set.version, files };
      }
      if (a.layout?.backgroundAssetId) {
        const source = await store.assetPath(a.layout.backgroundAssetId);
        const target = path.join(folder, "layout-assets");
        await fs.mkdir(target, { recursive: true });
        await confined(store.root, target);
        const destination = path.join(target, uid() + path.extname(source));
        await fs.copyFile(source, destination);
        backgroundFile = projectRelative(store.root, destination);
      }
      try {
        rows = JSON.parse(await fs.readFile(file, "utf8"));
      } catch {}
      const name = String(a.name || "My layout")
        .trim()
        .slice(0, 80);
      rows = rows.filter((v) => v.name !== name);
      rows.push({
        ...(a.layout || {}),
        backgroundAssetId: undefined,
        wallpaperSet: undefined,
        wallpaperFiles,
        backgroundFile,
        name,
        screen: a.layout?.screen ||
          screen || { x: 0, y: 0, width: 1, height: 1 },
        camera: a.layout?.camera || camera,
        background: a.layout?.inheritBackground
          ? undefined
          : a.layout?.background || store.project.canvas.background,
        backdrop: a.layout?.inheritBackground
          ? undefined
          : a.layout?.backdrop || store.project.canvas.backdrop || "solid",
        screenAppearance: store.project.clips.find((c) => c.trackId === "video")
          ?.appearance || { shape: "rectangle", frame: "none" },
        cameraAppearance: store.project.clips.find(
          (c) => c.trackId === "camera",
        )?.appearance || { shape: "rectangle", frame: "none" },
      });
      await atomic(file, rows);
      return rows;
    }
    case "pickDesktop": {
      if (agent) throw new Error("Select recording sources in the editor");
      ensureIdle(store, agent);
      previewRequest++;
      await stopPreview();
      const sources = await captureSetup.run(async () => {
        ensureIdle(store);
        if (process.platform === "win32") return windowsSources();
        return JSON.parse(await run(helper(), ["sources", "--request-screen"]));
      });
      if (!sources.screenDenied && sources.desktopError) throw new Error(sources.desktopError);
      if (sources.screenDenied) return { screenDenied: true };
      const sizesFile = path.join(app.getPath("userData"), "area-sizes.json");
      return pickDesktop(
        win,
        sources,
        ["area", "window", "display"].includes(a.mode) ? a.mode : "area",
        {
          read: async () => JSON.parse(await fs.readFile(sizesFile, "utf8").catch(e=>{
            if (e.code === "ENOENT") return "[]";
            throw e;
          })),
          write: sizes => atomic(sizesFile,sizes),
        },
      );
    }
    case "previewSeeking":
      if (agent) throw new Error("Preview is controlled in the app");
      if (a.projectId === store.project?.id) previews.prioritize(a.time);
      if (seekTimer) clearTimeout(seekTimer);
      else {
        previews.pause("playing", true);
        indexer.pause(true);
      }
      seekTimer = setTimeout(() => {
        seekTimer = undefined;
        previews.pause("playing", previewPlaying);
        indexer.pause(previewPlaying);
      }, 450);
      return true;
    case "previewPlaying":
      // Copy-making waits while the preview plays, so playback keeps the Mac's video engine to itself.
      if (agent) throw new Error("Preview is controlled in the app");
      previewPlaying = a.playing === true;
      previews.pause("playing", previewPlaying || !!seekTimer);
      indexer.pause(previewPlaying || !!seekTimer);
      return true;
    case "updateState":
      return updates.state();
    case "updateCheck":
      if (agent) throw new Error("Check for updates in Settings");
      return updates.check();
    case "updateDownload":
      if (agent) throw new Error("Download updates in Settings");
      return updates.download();
    case "updateInstall":
      if (agent) throw new Error("Restart to update in Settings");
      return updates.install();
    case "updateAuto":
      if (agent) throw new Error("Change update settings in Settings");
      return updates.setAuto(a.auto !== false);
    case "updateNotice":
      if (agent) throw new Error("Answer update cards in NamiCut");
      if (!["later", "news", "star"].includes(a.action)) throw new Error("Choose later, news or star");
      return updates.notice(a.action);
    case "previewRequire":
      // The new player's decoder can't play this video: make its copy first.
      if (agent) throw new Error("Preview is controlled in the app");
      previews.require(String(a.assetId));
      syncPreviews();
      return true;
    case "waveform": {
      const asset = store.project?.assets.find((v) => v.id === a.assetId);
      if (!asset?.hasAudio) return [];
      const directory = store.directory;
      return waveformWindow(await store.assetPath(asset.id), directory, asset.duration, a.range);
    }
    case "previewAck":
      if (agent) throw new Error("Preview is controlled in the app");
      if (!preview || a.sessionId !== previewSession ||
          !["screen", "camera"].includes(a.channel) ||
          !Number.isSafeInteger(a.sequence) || a.sequence < 1) return false;
      if (preview.stdin.writable) preview.stdin.write(JSON.stringify({
        action: "previewAck", channel: a.channel, sequence: a.sequence,
      }) + "\n");
      return true;
    case "previewStop":
      if (a.sessionId && a.sessionId !== previewSession) return false;
      if (agent) throw new Error("Preview is controlled in the app");
      previewRequest++;
      await stopPreview();
      return true;
    case "preview": {
      if (agent) throw new Error("Preview is controlled in the app");
      // A delayed preview effect can arrive after a new Start has claimed the helper.
      if (capturing) return false;
      ensureIdle(store, agent);
      const fps = captureFrameRate(a.fps);
      const request = ++previewRequest;
      previewSession = String(a.sessionId || "");
      await stopPreview();
      return captureSetup.run(async () => {
        if (request !== previewRequest || capturing) return false;
        const generation = previewGeneration;
        const child = spawnRecorder();
        preview = child;
        let started!: () => void;
        const boot = new Promise<void>(resolve => { started = resolve; });
        child.once("close", started);
        // In-flight acknowledgements can race a helper exit; close/error below
        // reports the failure without an unhandled EPIPE on stdin.
        child.stdin.on("error", () => {});
        let errors = "", failed = false;
        child.stderr.on("data", (d) => (errors = (errors + d).slice(-1000)));
        createInterface({ input: child.stdout }).on("line", (line) => {
          if (generation !== previewGeneration) return;
          try {
            const event = JSON.parse(line);
            if (event.event === "sources") { sourceReply?.(event.sources); return; }
            if (event.event === "preview-ready") started();
            if (event.event === "preview-stopped") { failed = true; started(); }
            if (event.event === "error") {
              failed = true;
              console.warn("NAMI_PREVIEW_ERROR", event.message);
            }
            emit({ type: "preview", ...event, sessionId: a.sessionId });
          } catch {}
        });
        child.on("error", (e) => {
          failed = true;
          if (generation === previewGeneration)
            emit({
              type: "preview",
              event: "error",
              message: e.message,
              sessionId: a.sessionId,
            });
        });
        child.on("close", () => {
          if (preview === child) preview = null;
          if (generation === previewGeneration && !failed)
            emit({
              type: "preview",
              event: "error",
              sessionId: a.sessionId,
              message: errors || "Preview stopped. Select the source again.",
            });
        });
        child.stdin.write(
          JSON.stringify({
            ...a,
            action: "start",
            preview: true,
            fps,
            excludePid: process.pid,
            directory: "/tmp",
          }) + "\n",
        );
        await boot;
        return request === previewRequest;
      });
    }
    case "templatePreview": {
      const linked = libraries
        .flatMap((l) => l.templates)
        .find((t) => t.id === a.id);
      const cache = path.join(app.getPath("userData"), "graphic-previews");
      await fs.mkdir(cache, {recursive:true});
      const directory = await fs.mkdtemp(path.join(cache, "preview-"));
      let motion: Motion;
      try { motion = linked ? await loadTemplate(linked, directory) : template(a.id); }
      catch (error) { await fs.rm(directory, {recursive:true,force:true}); throw error; }
      templatePreviews.set(motion.id, {motion, directory});
      if (templatePreviews.size > 100) {
        const oldest = templatePreviews.keys().next().value!;
        const expired = templatePreviews.get(oldest)!;
        templatePreviews.delete(oldest);
        await fs.rm(expired.directory, {recursive:true,force:true});
      }
      return motion;
    }
    case "saveTemplate": {
      if (agent) throw new Error("Save a template in the app");
      const snapshot = store.snapshot(), projectRoot = store.directory, workspace = store.root;
      const motion = snapshot?.motions.find((m) => m.id === a.id);
      if (!motion || !snapshot) throw new Error("Select a motion clip first");
      const unchanged = () => {
        if (store.project?.id !== snapshot.id || store.project.revision !== snapshot.revision || store.directory !== projectRoot)
          throw new Error("Project changed while saving. Review the graphic and retry.");
      };
      let values: "current" | "source" = "current";
      if (motion.package) {
        const choice = await dialog.showMessageBox(win, {
          type: "question", title: "Save reusable graphic",
          message: "Which values should the saved graphic start with?",
          buttons: ["Current values", "Source defaults", "Cancel"], defaultId: 0, cancelId: 2,
        });
        if (choice.response === 2) return state(store);
        values = choice.response === 1 ? "source" : "current";
      }
      const result = await dialog.showOpenDialog(win, {
        title: "Save reusable graphic in folder",
        defaultPath: libraries[0]?.path || workspace,
        properties: ["openDirectory", "createDirectory"],
      });
      if (result.canceled) return state(store);
      unchanged();
      const parent = result.filePaths[0];
      if (motion.package) await saveGraphic({motion,projectRoot,parent,values,beforePublish:unchanged});
      else await saveInlineTemplate(motion,parent,unchanged);
      await connectLibrary(workspace, parent);
      if (store.root === workspace) libraries = await readLibraries(workspace);
      emit({type:"libraryChanged"});
      return state(store);
    }
    case "agentCopy":
      if (agent || !mcp || a.workspace !== store.root) throw new Error("Agent access changed.");
      if (!a.text || typeof a.text !== "string" || a.text.length > 40000) throw new Error("Invalid setup text.");
      // Electron resolves when the OS accepts the write. Never read the user's clipboard.
      await clipboard.writeText(a.text);
      return true;
    case "agentConfig": {
      if (agent) throw new Error("Connection settings are local UI only");
      if (!mcp) throw new Error("Enable agent access first");
      if (a.workspace && a.workspace !== store.root) throw new Error("Workspace changed.");
      const c = agentConnector();
      if (a.client === "json") c.env.NAMICUT_SETUP_ID = randomUUID();
      return a.client === "cli" ? agentCommand() : setupText(a.client, c);
    }
    case "state":
      if (agent && a.demo !== undefined) {
        if (!store.project || a.detail !== undefined) throw Error("Open a project and request demo separately.");
        return inspectDemo(store.project, a.demo);
      }
      return {...state(store), ...(agent && a.view !== undefined && store.project ? { view: describeView(store.project, a.view) } : {}), assetRoots: store.root ? await assetRoots(store.root) : [],
        // Agents see the same buckets as Media: Film, Materials (used or not, who added them), app files unlisted.
        ...(agent && store.project ? { sound: soundParts(store.project), media: await materials.summary(store).catch(() => undefined) } : {})};
    case "cursorTracks": {
      // Cursor data per screen recording, cleaned once per file version, for the editor to draw.
      const p = store.project;
      if (!p) return [];
      const tracks = await loadCursorTracks(p, store.directory);
      return Promise.all(tracks.map(async (track) => ({ track, images: await cursorImages(p, store.directory, track) })));
    }
    case "motionProject": {
      const file=await approvedFile(await assetRoots(store.root),a.path);
      const stat=await fs.stat(file);if(stat.size>8_000_000)throw new Error("Composition index too large");
      const doc=parseHTML(await fs.readFile(file,"utf8")).document;
      return {projectRoot:path.dirname(file),scenes:[...doc.querySelectorAll("[data-composition-src]")].map(el=>({id:el.getAttribute("data-composition-id"),path:path.resolve(path.dirname(file),el.getAttribute("data-composition-src")!),start:ticks(Number(el.getAttribute("data-start")||0)),duration:ticks(Number(el.getAttribute("data-duration")||0)),track:Number(el.getAttribute("data-track-index")||0),zIndex:Number((el as any).style?.zIndex || 0),variables:JSON.parse(el.getAttribute("data-variable-values")||"{}")})),media:[...doc.querySelectorAll("audio[src],video[src]")].map(el=>({id:el.id,path:path.resolve(path.dirname(file),el.getAttribute("src")!),start:ticks(Number(el.getAttribute("data-start")||0)),duration:ticks(Number(el.getAttribute("data-duration")||0)),volume:Number(el.getAttribute("data-volume")||1),fadeOut:ticks(Number(el.getAttribute("data-fade-out")||0))}))};
    }
    case "motionSource": {
      const m = store.project?.motions.find(m=>m.id===a.id);
      if (!m) throw new Error("Composition not found");
      const entry=m.package && !a.compiled ? String(a.path || m.package.entry) : undefined;
      if(a.path && (!m.package || a.compiled))throw new Error("A source path requires a file-backed component without compiled mode");
      if(entry && !/\.(html|css|js|json)$/i.test(entry))throw new Error("Choose a text source file from the component manifest");
      const source=entry ? await fs.readFile(await packageAsset(store.directory,[m.package!],m.package!.id,entry),"utf8") : m.source;
      return {id:m.id,revision:store.project!.revision,source,path:entry,compiled:!entry,package:m.package,parameters:m.parameters};
    }
    case "motionRefresh": {
      ensureIdle(store, agent);
      const p=store.snapshot(), directory=store.directory;
      const m=p?.motions.find(m=>m.id===a.id);
      if (!p || p.revision!==a.revision || !m?.package) throw new Error("Read current file-backed composition before updating source");
      if (a.length!==undefined && a.length!=="file" && a.length!=="clip") throw new Error('length must be "file" or "clip"');
      const roots=await assetRoots(store.root);
      // The file decides the length; a changed length is never adopted or ignored silently.
      const plan=sceneLengthPlan(p,m.id,await declaredDuration({entry:m.package.originalEntry,projectRoot:m.package.originalRoot,roots}));
      const length:SceneLength|undefined=plan.changed ? a.length : "file";
      if (!length) return {needsChoice:true,...plan};
      if (!plan.choices.includes(length)) throw new Error(plan.blocked ? `Can't use the file's length: ${plan.blocked}` : "Choose length \"file\"");
      let updated=await loadSourcePackage({entry:m.package.originalEntry,projectRoot:m.package.originalRoot,destination:directory,roots,variables:m.parameters,duration:plan.bake[length],scripts:m.package.scripts});
      const mediaById:Record<string,Motion["media"]>={};
      for(const instance of p.motions.filter(v=>motionSourceKey(v.package)===motionSourceKey(m.package))) {
        validateVariables(updated.package!.variables,instance.parameters);
        const pinned=await pinVariableAssets(updated,instance.parameters,directory,await assetRoots(store.root));
        updated={...updated,package:pinned.package};
        mediaById[instance.id]=(await prepareCompositionMedia({...updated,parameters:instance.parameters},directory)).media;
      }
      const adopt=length==="file" && plan.changed;
      await store.commit({type:"motionSourceUpdate",id:m.id,source:updated.source,package:updated.package!,mediaById,
        ...(adopt ? {duration:plan.file,clipDurations:Object.fromEntries(plan.clips.map(c=>[c.id,c.to]))} : {})},a.revision,{projectId:p.id,directory});
      return state(store);
    }
    case "replaceMediaCheck":
    case "replaceMedia": {
      // Probe and check every new file first; nothing changes until all of them pass.
      ensureIdle(store, agent);
      const p=store.snapshot(), directory=store.directory;
      if (!p || p.revision!==a.revision) throw new Error("Project changed. Read state before replacing media");
      if (!Array.isArray(a.replacements) || !a.replacements.length || a.replacements.length>10) throw new Error("Choose 1 to 10 files to replace");
      if (a.transcript!==undefined && a.transcript!=="carry" && a.transcript!=="clear") throw new Error('transcript must be "carry" or "clear"');
      const checks=[];
      for (const r of a.replacements) {
        const old=p.assets.find(v=>v.id===r.assetId);
        if (!old) throw new Error("Media to replace not found");
        let file=r.path;
        if (!file) {
          if (agent || method!=="replaceMediaCheck") throw new Error("Give the new file's path");
          const picked=await dialog.showOpenDialog(win,{title:`Choose the new file for ${old.name}`,properties:["openFile"],
            filters:[{name:old.kind==="audio"?"Audio":"Video",extensions:old.kind==="audio"?["m4a","mp3","wav","aac","mp4","mov"]:["mp4","mov","mkv","webm"]}]});
          if (picked.canceled) return null;
          file=picked.filePaths[0];
          if (old.linked) await grantAssetRoot(store.root,file,true);
        }
        const candidate=await store.readMedia(file,{trusted:!agent,mode:old.linked?"linked":"copy"},false);
        const uses=p.clips.filter(c=>c.assetId===old.id);
        const { linked, problems, words } = replacementVoices(p,old.id,candidate,r.keepVoice);
        const affected = r.keepVoice ? uses : uses.concat(linked);
        const needed=Math.max(0,...affected.map(c=>c.in+Math.round(c.duration*(c.speed??1))));
        if (candidate.kind!==old.kind) problems.push(`${candidate.name} is ${candidate.kind}, but ${old.name} is ${old.kind}`);
        if (!uses.length) problems.push(`${old.name} is not used on the timeline`);
        if (candidate.duration+Math.round(1e6/p.canvas.fps)<needed) problems.push(`${candidate.name} is ${(candidate.duration/1e6).toFixed(3)}s; the pieces need ${(needed/1e6).toFixed(3)}s`);
        const speech=!r.keepVoice && words && old.hasAudio && candidate.hasAudio && !problems.length
          ? speechMatch(await waveform(await store.assetPath(old.id),directory,old.duration),old.duration,await waveform(agent ? await approvedFile(await assetRoots(store.root),file) : await fs.realpath(file),directory,candidate.duration),candidate.duration)
          : undefined;
        checks.push({assetId:old.id,name:old.name,path:file,keepVoice:r.keepVoice,linkedVoices:linked.length,newName:candidate.name,duration:candidate.duration,needed,pieces:uses.length,words,problems,speech});
      }
      if (method==="replaceMediaCheck" || a.dryRun) return {checks};
      const problems=checks.flatMap(c=>c.problems);
      if (problems.length) throw new Error(problems.join(". "));
      const mismatch=checks.some(c=>c.speech && !c.speech.same);
      if (mismatch && !a.transcript) return {needsChoice:true,checks};
      const replacements=[];
      for (const c of checks) replacements.push({from:c.assetId,keepVoice:c.keepVoice,asset:await store.readMedia(c.path,{trusted:!agent,mode:p.assets.find(v=>v.id===c.assetId)!.linked?"linked":"copy"})});
      await store.commit({type:"replaceMedia",replacements,transcript:a.transcript ?? "carry"},a.revision,{projectId:p.id,directory});
      // Same Materials card, same cuts: the entry now uses the new file; the old one is left for Clean up.
      await materials.swapped(store,replacements.map(r=>({from:r.from,to:r.asset.id}))).catch(e=>console.warn("[materials] swap",e));
      return state(store);
    }
    case "reference": {
      ensureIdle(store,agent);
      const id=store.project?.id;
      if(!id)throw Error("Open a project first");
      const revision = a.mode !== undefined && a.revision === undefined ? store.project!.revision : a.revision;
      return slots.run(()=>reference(store,id,{ ...a, revision }));
    }
    case "quality":
    case "visualCheck": {
      ensureIdle(store,agent);
      const projectId=store.project?.id;
      return slots.run(async()=>{
        if(!projectId||store.project?.id!==projectId) throw Error("Refresh before checking a new project");
        const render=async (time:number)=>{
          const result=await backgroundFrame(store,time,a.revision,ctx.owner);
          return evidenceImage(store.directory,result.id,"clean");
        };
        return method==="quality"?quality(store,projectId,a,render):visualCheck(store,a,render);
      });
    }
    case "inspectFrame": {
      ensureIdle(store, agent);
      // A frame is a read: an out-of-date (but known) revision draws the latest version and says which.
      if (!store.project || !store.session?.canRebase(a.revision) || !Number.isSafeInteger(a.time) || a.time<0) throw new Error("Read the current revision and provide frame time in microseconds");
      const drawn=store.project.revision;
      const result=await backgroundFrame(store,a.time,drawn,ctx.owner);
      const data=await evidenceImage(store.directory,result.id,"clean");
      return {revision:drawn,time:a.time,...(drawn!==a.revision?{requestedRevision:a.revision,note:`The video changed since revision ${a.revision}; this frame shows revision ${drawn}.`}:{}),image:{type:"image",mimeType:"image/png",data:data.toString("base64")}};
    }
    case "catalog":
      return store.root
        ? readCatalog(store.root)
        : { folders: [], projects: {} };
    case "organize": {
      ensureIdle(store, agent);
      if (!store.root) throw new Error("Choose a workspace first");
      const root = store.root;
      return store.changeProjectList(root, async () => {
        const before = await readCatalog(root);
        if (a.generation !== undefined && a.generation !== (before.generation ?? 0))
          throw Error("Folders changed. Refresh Home and try again.");
        const catalog = updateCatalog(before, a, (await store.list()).map(p => p.id));
        catalog.generation = (before.generation ?? 0) + 1;
        await saveCatalog(root, catalog);
        homeChanged();
        return catalog;
      });
    }
    case "workspaceBin": {
      const root=store.root;
      if (agent || !root) throw Error("Open the Bin in NamiCut.");
      const rows=await store.changeProjectList(root,()=>recoverBinCleanup(root).catch(()=>readBin(root)));
      return rows.map(({id,name,removedAt})=>({id,name,removedAt}));
    }
    case "binProject": {
      const root=store.root;
      if (agent || !root || root!==a.workspace || typeof a.id!=="string") throw Error("Reopen the workspace Bin.");
      const item=await binDetails(root,a.id);
      if (root!==store.root) throw Error("Reopen the workspace Bin.");
      if (a.action==="reveal") {
        const error=await shell.openPath(item.dir);
        if(error) throw Error(error);
        return true;
      }
      if (a.action==="delete") {
        if (!item.stamp || a.stamp!==item.stamp) throw Error("Files changed. Reopen the Bin.");
        const answer=await dialog.showMessageBox(win,{
          type:"warning",message:"Delete “"+item.name+"” forever?",
          detail:item.dir+"\n\nThe entire folder, including recordings, edits and exports, will be permanently deleted.",
          checkboxLabel:"I understand this cannot be undone.",checkboxChecked:false,
          buttons:["Cancel","Delete permanently"],cancelId:0,defaultId:0,noLink:true
        });
        if (answer.response!==1 || !answer.checkboxChecked) return false;
        await store.changeProjectList(root,async()=>{
          const blocked=trashBlocked(a.id);
          if(blocked || store.sessions.some(s=>s.id===a.id)) throw Error(blocked||"Close the project first.");
          await purgeBinProject(root,a.id,item.stamp!);
        });
        emit({type:"projectsChanged"});
        return true;
      }
      return item;
    }
    case "restoreProject": {
      const root=store.root;
      if (agent || !root || root!==a.workspace || typeof a.id!=="string") throw Error("Reopen the workspace Bin.");
      await store.changeProjectList(root, async () => {
        const moves=new Map<string,string>();
        const locations=await discoverLocations(root,undefined,undefined,{target:a.id,moves});
        await changeBin(root,a.id,locations,true,moves.get(a.id));
      });
      emit({type:"projectsChanged"});
      return true;
    }
    case "projectAction": {
      ensureIdle(store, agent);
      if (agent) throw new Error("Manage project files in the app");
      if (!store.root) throw new Error("Choose a workspace first");
      if (a.type === "dismissUnavailable" || a.type === "undoDismissUnavailable") {
        const changed = await store.setUnavailableDismissed(a.workspace, a.id, a.relative, a.type === "dismissUnavailable");
        return { changed };
      }
      if (a.folderId && a.type === "reveal") {
        await shell.openPath(
          await confined(
            store.root,
            path.join(store.root, "NamiCut Projects"),
          ),
        );
        return state(store);
      }
      if (!(await store.list()).some((p) => p.id === a.id))
        throw new Error("Project not found");
      const dir = await store.directoryFor(a.id);
      if (a.type === "reveal") {
        await shell.openPath(dir);
        return state(store);
      }
      if (a.type === "archive" || a.type === "unarchive") {
        const draft = await readDraft(dir);
        await saveDraft(dir, a.type === "archive" ? archiveChanges(draft) : unarchiveChanges(draft), draft.version);
        // Archived projects keep their files; only the disposable preview copies go.
        if (a.type === "archive") await previews.remove(dir);
        store.onChange();
        return state(store);
      }
      if (a.type === "trash" || a.type === "bin") {
        await removeProject(a.workspace, a.id, dir, a.revision, a.type);
        return state(store);
      }
      if (a.type !== "rename") throw new Error("Unknown project action");
      const blocked=trashBlocked(a.id);
      if(blocked) throw Error(blocked);
      const target=await store.load(a.id);
      await target.commit({type:"rename",name:String(a.name||"")},target.project!.revision);
      store.onChange();
      return state(store);
    }
    case "projects": {
      const rows = await store.list();
      // Empty drafts stay out of every list until they hold something. `blocked` says why Trash is off;
      // The Board shows each waiting send with its own destinations and time.
      return rows
        .filter((row: any) => !row.draft)
        .map((row) => {
          const w = queue.waiting().filter((r) => r.projectId === row.id && r.status === "waiting" && !r.change);
          return { ...row, blocked: trashBlocked(row.id) || undefined, waiting: w.map((r) => r.id).join(",") || undefined,
            ...(w.length ? { waitingApps: [...new Set(w.flatMap((r) => r.apps))], waitingWhen: w.map((r) => r.when).filter(Boolean).sort()[0] ?? undefined } : {}),
            waitingApprovals: w.map((r) => ({
            reviewId: r.id, approvalKey: reviewApprovalKey(r), when: r.when,
            destinations: r.payload.posts.map((p) => ({ app: p.app, label: p.accountName || p.account || r.senderName || r.agent })),
          })) };
        });
    }
    case "projectStage": {
      if (agent) throw new Error("Agents set a stage with editor_publish_write");
      const draft = await setStage(await store.directoryFor(String(a.id || "")), stagePick(a.stage), "user");
      emit({ type: "stage", projectId: a.id });
      return draft;
    }
    case "markPosted": {
      if (agent) throw new Error("Agents record posts with editor_post_record");
      const dir = await store.directoryFor(String(a.id || ""));
      const posts = await recordPostedByHand(dir, (await readPage(dir)).madeFor);
      emit({ type: "posts", projectId: a.id });
      return posts.length;
    }
    case "workspaceDefault":
      return { path: startupWorkspace || path.join(app.getPath("documents"), "NamiCut"), home: app.getPath("home") };
    case "workspacePick": {
      // First launch: only picks a folder; Continue sets it.
      if (agent) throw new Error("Choose a workspace in the app");
      const result = await dialog.showOpenDialog(win, {
        title: "Choose your workspace",
        defaultPath: typeof a.path === "string" && a.path ? a.path : undefined,
        properties: ["openDirectory", "createDirectory"],
      });
      return result.canceled ? null : result.filePaths[0];
    }
    case "workspace": {
      if (agent) throw new Error("Choose a workspace in the app");
      ensureIdle(store, agent);
      let folder = typeof a.path === "string" && path.isAbsolute(a.path) ? a.path : "";
      if (!folder) {
        const result = await dialog.showOpenDialog(win, {
          title: "Choose your workspace",
          defaultPath: store.root || undefined,
          properties: ["openDirectory", "createDirectory"],
        });
        if (result.canceled) return state(store);
        folder = result.filePaths[0];
      }
      const parent = await workspaceParent(folder);
      if (parent) {
        if (a.path && !a.confirmParent) throw Error("Choose the workspace above the projects folder: "+parent);
        const answer = await dialog.showMessageBox(win,{type:"question",message:"Open the containing workspace?",
          detail:parent,buttons:["Open workspace","Cancel"],cancelId:1,defaultId:1});
        if (answer.response!==0) return state(store);
        folder=parent;
      }
      if (changingAgent || changingAccess) throw new Error("Finish changing agent permissions first.");
      if (sharedCalls || historyWrites.pending || exportJobs.hasActive() || store.sessions.some(s => !s.idle || materials.pending(s.id)))
        throw Error("Finish active project work before switching workspaces.");
      if (folder===startupWorkspace) await fs.access(path.join(folder,".nami-editor","workspace.json"));
      else if (folder.startsWith("/Volumes/")) await fs.access(folder);
      else await fs.mkdir(folder,{recursive:true});
      const previousRoot = store.root;
      const resolved=await fs.realpath(folder);
      if (previousRoot && resolved !== previousRoot && !await win.webContents.executeJavaScript("window.namiFlushDocuments?.()"))
        throw Error("Wait for pending edits to save.");
      await store.setWorkspace(resolved, { deferListing: true });
      invalidateBrowser();
      startupWorkspace="";
      libraries = await readLibraries(store.root);
      void clearRemoved(store.root).catch(e => console.warn("[library] removed items", e));
      if (store.root !== previousRoot && (await readAccess(accessFile))?.enabled) {
        await disableMcp();
        await writeAccess(accessFile, false, previousRoot);
      }
      await atomic(path.join(app.getPath("userData"), "workspace.json"), {
        path: store.root,
      });
      return state(store);
    }
    case "create": {
      ensureIdle(store, agent);
      const left = store.displayedId;
      await store.create(String(a.name || DEFAULT_PROJECT_NAME));
      // Started from Home: a draft until the user adds something or renames it.
      if (!agent) await markDraft(store.directory);
      if (!agent) await dropEmptyDraft(left);
      return state(store);
    }
    case "open": {
      ensureIdle(store, agent);
      const left = store.displayedId;
      await store.open(a.id);
      if (!agent && left !== a.id) await dropEmptyDraft(left);
      return state(store);
    }
    case "leaveProject":
      if (agent) throw new Error("Only the app leaves a project");
      if (a.id && a.id === store.displayedId && !trashBlocked(a.id))
        previews.sync(null, "", id => store.assetPath(id));
      await dropEmptyDraft(String(a.id || ""));
      return state(store);
    case "edit": {
      const edit = windowEdit(a, agent, store.project?.id);
      // The window sends its cuts while it already shows them; one may arrive just after another project opened.
      if (edit && a.projectId !== store.project?.id) return dispatch("edit", a, agent, { ...ctx, store: openView(a.projectId) });
      ensureIdle(store, agent);
      const context={projectId:store.project?.id || "",directory:store.directory,edit};
      if(!store.session?.canRebase(a.revision)) throw new Error("Project changed. Read the current revision before editing.");
      if (["reviewSave", "reviewBatch"].includes(a.command?.type))
        throw new Error("Use Save note so evidence files are validated before saving");
      if (agent && ["reviewStatus", "reviewDelete", "reviewDeleteComment", "resolve"].includes(a.command?.type))
        throw new Error("Only the user can accept or reopen feedback; use editor_review_frame to present a result");
      if (a.command?.type === "reviewStatus" && !["open", "accepted", "resolved"].includes(a.command.status))
        throw new Error("Use Prepare for agent or Compare current result to verify the evidence first");
      if(a.command?.type === "guidanceSelect")throw new Error("Select a style through the library to pin its files");
      if (["assetRelink"].includes(a.command?.type)) throw new Error("Use Locate original to relink media");
      if (a.command?.type === "replaceMedia") throw new Error("Use Replace footage (editor_replace_media) to swap a file");
      if (agent && ["import", "transcript", "motion", "placePart"].includes(a.command?.type))
        throw new Error("Use the dedicated import, motion or editor_part_place tool");
      if (a.command?.media !== undefined || a.command?.package !== undefined || a.command?.type === "motionSourceUpdate") throw new Error("Use the source-update action to replace pinned dependencies");
      if (a.command?.type === "motionUpdate") a.command = await graphicValues(store, a.command, await assetRoots(store.root));
      if(a.command?.type==="gradeCopy"){
        const key=a.command.sourceProjectId;
        if(typeof key!=="string"||!key||key===context.projectId)throw Error("Choose a different source project in this workspace");
        const source=(await store.load(key)).project;
        if(!source||source.id!==key||context.projectId!==store.project?.id||store.project?.revision!==a.revision)
          throw Error("Refresh both projects before copying this grade");
        a.command=copyGrade(source,a.command);
      }
      if (a.command?.type === "gradeSave" && a.command.cubePath!==undefined) {
        const file=await approvedFile(await assetRoots(store.root),a.command.cubePath);
        if (path.extname(file).toLowerCase()!==".cube" || (await fs.stat(file)).size>12000000)
          throw Error("Choose a .cube file up to 12 MB");
        const {cubePath,...save}=a.command;
        a.command={...save,cube:readCube(await fs.readFile(file,"utf8"))};
      }
      a.command = await prepareEdit(store, a.revision, a.command);
      const session = store.session!;
      const saved = await store.commit(a.command as Command, a.revision,context);
      if (a.command.type === "reviewDelete")
        agents.answer(saved.id, a.command.notes.map((n: {id:string}) => n.id));
      if (a.command.type === "reviewStatus") agents.answer(saved.id, a.command.ids);
      if (["reviewDelete","reviewDeleteComment"].includes(a.command.type))
        return { changeId: session.receipts.find(r => r.revision === saved.revision)?.id };
      return state(store);
    }
    case "history": {
      const edit = windowEdit(a, agent, store.project?.id);
      if (edit && a.projectId !== store.project?.id) return dispatch("history", a, agent, { ...ctx, store: openView(a.projectId) });
      ensureIdle(store, agent);
      if (!["undo", "redo"].includes(a.direction))
        throw new Error("Invalid history direction");
      // Your own newest change, by receipt: works while agents write in between (no "Project changed").
      if (!store.session) throw new Error("Open a project first");
      await store.session.undoChanges(undefined, a.direction, USER, store.meta, isUser, undefined, edit);
      return state(store);
    }
    case "import": {
      ensureIdle(store, agent);
      if (agent && a.browser !== undefined) return importDemo(store, a);
      if(a.mode!==undefined && !["copy","linked"].includes(a.mode))throw new Error("Import mode must be copy or linked");
      let files = a.files;
      if (!agent && !files) {
        const result = await dialog.showOpenDialog(win, {
          title: "Import media",
          properties: ["openFile", "multiSelections"],
          filters: [
            {
              name: "Media",
              extensions: [
                "mp4",
                "mov",
                "mkv",
                "webm",
                "mp3",
                "wav",
                "m4a",
                "png",
                "jpg",
                "jpeg",
                "webp",
              ],
            },
          ],
        });
        if (result.canceled) return state(store);
        files = result.filePaths;
        if(a.mode==="linked")for(const file of files)await grantAssetRoot(store.root,file,true);
      }
      if (!Array.isArray(files) || !files.length || files.length > 100)
        throw new Error("Choose 1 to 100 files");
      // Project paths (style.sounds and the like) are listed relative to the project; approvedFile still checks each one.
      if (agent && !operationScope.getStore()?.inputs)
        files = files.map((f: string) => typeof f === "string" && !path.isAbsolute(f) ? path.join(store.directory, f) : f);
      // Agents add media to the project; a clip is placed only where they ask (start), never also at the end.
      if (a.start !== undefined && (!Number.isSafeInteger(a.start) || a.start < 0)) throw new Error("start must be timeline microseconds");
      if (a.trackId !== undefined && !["video", "camera"].includes(a.trackId)) throw new Error("trackId must be video or camera");
      const placement = agent ? (a.start === undefined ? { insert: false } : { start: a.start, ...(a.trackId ? { trackId: a.trackId } : {}) }) : {};
      const beforeIds = new Set((store.project?.assets ?? []).map((x) => x.id));
      await job(store, "Importing media…", () =>
        store.importFiles(files, a.revision, { trusted: !agent, mode:a.mode, ...placement }),
      );
      if (store.project) {
        const addedIds = store.project.assets.map((x) => x.id).filter((id) => !beforeIds.has(id));
        // Imported media is a Material (agents' files too, with their name in Details).
        await materials.addImported(store, addedIds, agent ? ctx.client || "Agent" : "user").catch((e) => console.warn("[materials] import", e));
      }
      return state(store);
    }
    case "motionFile": {
      if(agent)throw new Error("Use editor_add_motion with approved paths");
      ensureIdle(store, agent); if(!store.project)throw new Error("Open a project first");
      const revision=store.project.revision;
      const folder=await dialog.showOpenDialog(win,{title:"Choose the composition project folder",properties:["openDirectory"]});
      if(folder.canceled)return state(store);
      await grantAssetRoot(store.root,folder.filePaths[0]);
      const entry=await dialog.showOpenDialog(win,{title:"Choose the HTML component",defaultPath:folder.filePaths[0],properties:["openFile"],filters:[{name:"HTML composition",extensions:["html"]}]});
      if(entry.canceled)return state(store);
      const script=await dialog.showOpenDialog(win,{title:"Choose local GSAP (Cancel if this component does not use GSAP)",properties:["openFile"],filters:[{name:"Local GSAP",extensions:["js"]}]});
      const scripts:Record<string,string>={};
      if(!script.canceled){
        await grantAssetRoot(store.root,script.filePaths[0],true);
        const text=await fs.readFile(script.filePaths[0],"utf8");
        const version=text.match(/GSAP\s+(\d+\.\d+\.\d+)/)?.[1];
        if(!version)throw new Error("Select an identifiable local GSAP build");
        scripts[`https://cdn.jsdelivr.net/npm/gsap@${version}/dist/gsap.min.js`]=script.filePaths[0];
      }
      await job(store, "Preparing editable component…",()=>addMotion(store, {path:entry.filePaths[0],projectRoot:folder.filePaths[0],scripts,revision,start:a.start || 0,trackId:a.trackId}));
      return state(store);
    }
    case "motion":
      ensureIdle(store, agent);
      await addMotion(store, a);
      return state(store);
    case "libraryGraphicPreview": {
      if(agent)throw new Error("Preview library graphics in the app");
      const workspace=store.root, cache=path.join(app.getPath("userData"),"graphic-previews");
      await fs.mkdir(cache,{recursive:true});
      // Match the resolved paths checked by the graphic importer, including macOS temporary folders.
      const directory=await fs.mkdtemp(path.join(await fs.realpath(cache),"library-"));
      try {
        const pin=a.pin ? store.project?.library?.style : undefined;
        if (a.pin && (!pin || pin.ref.digest!==a.pin || !pin.pack?.members.some(m=>m.id===a.id && m.kind==="graphic")))
          throw Error("Reopen this style.");
        const result=pin ? await loadLibraryGraphic(workspace,a.id,directory,pin,store.directory)
          : await browse(()=>loadLibraryGraphic(workspace,a.id,directory));
        if(store.root!==workspace)throw new Error("Workspace changed. Reopen the library.");
        const defaults = store.project?.library?.style?.graphicDefaults;
        result.motion = withGraphicDefaults(result.motion, defaults);
        templatePreviews.set(result.motion.id, { motion: result.motion, directory, workspace,
          libraryItem: pin ? undefined : a.id, digest: result.digest, defaultsKey: JSON.stringify(defaults) });
        // Cards load only when visible. Keep cache bounded without touching project pins.
        if(templatePreviews.size>100){const key=templatePreviews.keys().next().value!,old=templatePreviews.get(key)!;templatePreviews.delete(key);await fs.rm(old.directory,{recursive:true,force:true});}
        return result;
      } catch(e){await fs.rm(directory,{recursive:true,force:true});throw e;}
    }
    case "libraryGraphicAdd": {
      ensureIdle(store,agent);
      const project=store.project,directory=store.directory,workspace=store.root;
      if (!project || (!agent && a.projectId !== project.id) || a.revision !== project.revision)
        throw new Error("Project changed. Review the target video and retry.");
      let request = a;
      if (!agent) {
        const preview = templatePreviews.get(a.previewId);
        if (!preview?.libraryItem || preview.workspace !== workspace) throw new Error("Preview expired. Reopen the graphic.");
        if (preview.defaultsKey !== JSON.stringify(project.library?.style?.graphicDefaults))
          throw new Error("Graphic defaults changed. Reopen the preview before adding.");
        request = { ...a, id: preview.libraryItem, digest: preview.digest, parameters: preview.motion.parameters, start: a.start ?? 0 };
      }
      const command = await graphicCommand(request, store, project, directory, agent ? "project" : "library");
      const saved = await store.commit(command, a.revision, { projectId: project.id, directory });
      if (agent) return {
        projectId: project.id, revision: saved.revision,
        clipId: saved.clips.find(c => c.motionId === command.motion.id)!.id,
        motionId: command.motion.id, libraryId: command.motion.templateId, version: command.motion.templateVersion, digest: request.digest,
      };
      return state(store);
    }
    case "libraryEdit": {
      const workspace=store.root;
      if(a.action!=="draft"&&a.action!=="save")throw new Error("Choose draft or save.");
      const {id,digest,kind,changes,review}=a;
      const result=await inTemp(async temp=>{
        const ready=await readyChanges(store,changes,id,temp,agent);
        ctx.check?.();
        if(store.root!==workspace)throw new Error("Workspace changed. Reopen the Library.");
        return editItem(workspace,{id,digest,kind,changes:ready,review},a.action==="save",{checked:agent});
      });
      if(result.saved)emit({type:"libraryChanged",id:result.id});
      return agent?filmNote(result):result;
    }
    case "libraryPickFilm": {
      if(agent)throw new Error("Give a path in sample instead.");
      const picked=await dialog.showOpenDialog(win,{title:"Choose a video",properties:["openFile"],filters:[{name:"Videos",extensions:["mp4","mov","m4v","webm","mkv"]}]}),file=picked.filePaths[0];
      return picked.canceled||!file?null:{path:file,name:path.basename(file),picture:await filmPicture(file)};
    }
    case "libraryManage": {
      const workspace=store.root;
      const done=async(id:string,more={})=>{emit({type:"libraryChanged",id});return {id,digest:await itemDigest(workspace,id).catch(()=>undefined),...more};};
      if(a.action==="restore"){const back=await restoreItem(workspace,a.receipt);emit({type:"libraryChanged"});return back;}
      if(typeof a.id!=="string"||!a.id)throw new Error("Give the id of a Library item.");
      const online=communityId(a.id);
      if(a.action==="download"||a.action==="update"){
        if(!online)throw new Error("Choose a community id from editor_library_list with source community. Web addresses are not accepted.");
        const {id,...more}=await downloadCommunity(workspace,online,new AbortController().signal,()=>{},ctx.check);
        return done(id,more);
      }
      if(a.action==="copy"){
        let id=a.id;
        if(id.startsWith(COMMUNITY)&&online){id=`private:${online}:${online}`;if(await outdated(workspace,online))await downloadCommunity(workspace,online,new AbortController().signal,()=>{},ctx.check);}
        const {item}=await resolveLibraryItem(workspace,id,defaultSkills);
        ctx.check?.();
        const copy=await copyItem(workspace,id,a.digest,a.name??item.name+" copy",defaultSkills);
        emit({type:"libraryChanged",id:copy.id});return copy;
      }
      if(a.action==="undo"){const back=await undoEdit(workspace,a.id,a.digest);emit({type:"libraryChanged",id:a.id});return back;}
      if(a.action==="remove"){
        const {item}=await resolveLibraryItem(workspace,a.id,defaultSkills);
        if(agent){
          const answer=await dialog.showMessageBox(win,{type:"question",message:`Remove “${item.name}” from My Library?`,detail:`${ctx.client??"Your agent"} asks. Videos that use it keep their own copy.`,buttons:["Keep","Remove"],cancelId:0,defaultId:0});
          ctx.check?.();
          if(answer.response!==1)throw new ToolFailure("invalid_input","The user kept it. Nothing was removed. Do not ask again.",{guided:true});
        }
        const gone=await removeItem(workspace,a.id);emit({type:"libraryChanged"});return gone;
      }
      throw new Error("Choose download, update, copy, undo, remove or restore.");
    }
    case "libraryAddMedia": {
      ensureIdle(store,agent);
      const project=store.project;
      if(!project || (!agent && project.id!==a.projectId) || project.revision!==a.revision || !Number.isSafeInteger(a.start) || a.start<0)
        throw new Error("Project changed. Reopen the Library.");
      const {item,file}=await resolveLibraryItem(store.root,a.id);
      if(item.kind!=="material" || !/\.(mp3|wav|m4a|png|webp|jpe?g|mp4)$/i.test(file))throw new Error("Choose a picture, sound or video.");
      if((agent||a.digest!==undefined) && a.digest!==await fileDigest(file))throw new Error(agent?"This item changed. Read it again with editor_library_get.":"This just changed. Look at it again, then retry.");
      if(store.project!==project)throw new Error("Project changed. Reopen the Library.");
      await job(store,"Adding media…",()=>store.importFiles([file],a.revision,{trusted:true,mode:"copy",start:a.start}));
      if(store.project?.id===project.id){
        const added=store.project.assets.filter(v=>!project.assets.some(old=>old.id===v.id));
        await materials.addImported(store,added.map(v=>v.id),agent?"agent":"user").catch(e=>console.warn("[materials] library import",e));
        if(agent){
          const ids=new Set(added.map(v=>v.id)),saved=store.project;
          return {revision:saved.revision,name:item.name,assetIds:[...ids],clipIds:saved.clips.filter(c=>c.assetId&&ids.has(c.assetId)).map(c=>c.id)};
        }
      }
      return state(store);
    }
    case "libraryPage": {
      if(agent)throw new Error("Read this with editor_library_get.");
      if(a.id!==undefined)return browse(()=>libraryPage(store.root,a.id,defaultSkills)).catch(e=>{throw e?.code==="ENOENT"?new Error("This is no longer in your Library."):e;});
      if(!store.project||store.project.id!==a.projectId)throw new Error("Open the intended project first");
      if (a.cover) {
        const ref=store.project.library?.style?.ref;
        if (!ref) return null;
        const {items}=await browse(()=>matchingStyles(store.root,ref));
        return items.length===1 && items[0].version===ref.version ? items[0] : null;
      }
      if (a.selected) {
        const project=store.project, directory=store.directory;
        if (a.retry) invalidateBrowser();
        return browse(()=>selectedStylePage(store.root,project,directory,defaultSkills));
      }
      return pinnedPage(store.project,store.directory);
    }
    case "libraryStyle": {
      const result=await readLibraryStyle(store.root,a.id);
      return {...result,pack:result.pack && packDirectory(result.pack),
        files:result.files.filter(f=>f.role!=="pack").map(({source,...file})=>file)};
    }
    case "privatePack": {
      if (!agent) throw new Error("Use a connected agent to prepare a private pack.");
      if (a.action === "draft") return filmNote(await authorPack(store, a));
      ensureIdle(store, agent);
      if (a.action === "save") { const saved = await authorPack(store, a, true); emit({ type: "libraryChanged", id: saved.id }); return filmNote(saved); }
      if (a.action === "apply") return applyWalkthrough(store, a.revision, a.walkthrough, a.review, ctx.owner);
      throw new Error("Choose draft, save or apply.");
    }
    case "libraryItem": {
      if (String(a.id).startsWith(COMMUNITY)) {
        const items = (await shelf.list()).items, found = items.find(i => COMMUNITY + i.id === a.id);
        if (!found) throw new Error("This is no longer in the community.");
        return communityItem(found, await installedVersions(store.root, [found.id]));
      }
      const style = ctx.store?.project?.library?.style;
      const member = style?.pack?.members.find(m => m.id === a.id);
      if (ctx.store && !member) throw new Error("Choose a selected pack member from editor_project_context or omit projectId to inspect the workspace library.");
      if (member?.kind === "instruction") return packInstruction(store.directory, style!, a.id);
      const item = member ?? (await resolveLibraryItem(store.root,a.id,defaultSkills)).item;
      if (item.kind === "scene") {
        const linked = await packSource(store.directory, style, item.id);
        return (await readPrivatePack(store.root, item.id, linked)).info;
      }
      if (item.kind === "graphic") {
        const dir = await fs.mkdtemp(path.join(await fs.realpath(app.getPath("temp")), "nami-inspect-"));
        try { return describeGraphic(await loadLibraryGraphic(store.root, item.id, dir, style, store.directory)); }
        finally { await fs.rm(dir, { recursive: true, force: true }); }
      }
      if(item.kind==="material"){const {file}=await resolveLibraryItem(store.root,a.id,defaultSkills);return {item,digest:await fileDigest(file),bytes:(await fs.stat(file)).size};}
      return dispatch(item.kind==="style"?"libraryStyle":"libraryInstruction",a,agent,ctx);
    }
    case "libraryInstruction": {
      const result=await readLibraryInstruction(store.root,a.id,defaultSkills);
      return {...result,files:result.files.map(({source,...file})=>file)};
    }
    case "projectContext": {
      const project=store.project;
      if(!project||(!agent&&a.projectId!==project.id))throw new Error("Open the intended project first");
      if (a.story !== undefined && a.revision !== project.revision) throw new Error("Refresh the story cues at the current revision.");
      const storyPlan = a.story === undefined ? undefined : {
        status: "planned", samples: storySamples(a.story, { start: 0, end: duration(project) }, project.canvas.fps),
        next: "Use the same story with editor_preview and video after composing. Recheck cues after timing changes.",
      };
      const context = await readProjectContext(project, store.directory, !agent || a.editing === "review");
      const editing = a.editing === undefined ? {} : {
        editing: await editingGuidance(store.root, defaultSkills, project.library, a.editing),
      };
      return { ...(agent ? agentContext(context, a.knownPackDigest, a.editing) : context), ...editing, ...(storyPlan ? { storyPlan } : {}), media: await materials.summary(store).catch(() => undefined) };
    }
    case "selectGuidance": {
      ensureIdle(store,agent);
      const project=store.project,directory=store.directory;
      if(!project||(!agent&&a.projectId!==project.id)||a.revision!==project.revision)throw new Error("Project changed. Read current context and retry.");
      const command: Extract<Command,{type:"guidanceSelect"}>={type:"guidanceSelect"};
      if(a.style!==undefined)command.style=a.style===null?null:await pinLibraryStyle(store.root,a.style,directory,{expectedDigest:a.styleDigest});
      if(a.instructions!==undefined) {
        if(!Array.isArray(a.instructions)||a.instructions.length>50)throw new Error("Select up to 50 instructions");
        command.instructions=[];
        for(const ref of a.instructions) {
          if(ref?.pinDigest) {
            const pin=project.library?.instructions?.find(p=>p.ref.digest===ref.pinDigest);
            if(!pin)throw new Error("Saved instructions are not selected in this project");
            await readPinnedStyle(directory,pin);command.instructions.push(pin);
          } else {
            if(typeof ref?.id!=="string"||typeof ref.digest!=="string")throw new Error("Preview instructions before selecting them");
            command.instructions.push(await pinLibraryInstruction(store.root,ref.id,directory,ref.digest,defaultSkills));
          }
        }
      }
      if(a.style===undefined&&a.instructions===undefined)throw new Error("Choose style or instructions to update");
      await store.commit(command,a.revision,{projectId:project.id,directory});
      return agent ? agentContext(await readProjectContext(store.project!,directory)) : state(store);
    }
    case "graphicMatches": {
      if (!store.project) throw new Error("Open a project first");
      return graphicMatches(store.project, a.clipId, a.parameters, a.exclude);
    }
    case "stylePrefs": {
      const project=store.project;
      if(!project||(!agent&&a.projectId!==project.id))throw new Error("Open the intended project first");
      if(!project.library?.style)throw new Error("This video has no style selected");
      if ([a.feedback, a.graphics, a.add].filter(v => v !== undefined).length > 1)
        throw new Error("Use one preference operation at a time.");
      if (a.feedback !== undefined)
        return styleLessons(store.root, project.library.style, a.feedback, () => store.project ?? undefined, store.directory);
      if (a.graphics !== undefined) {
        return graphicPreferences(store.root, project.library.style, a.graphics, () => store.project ?? undefined);
      }
      const styleId=await styleIdForPin(store.root,project.library.style);
      if(!a.add)return readStylePrefs(store.root,styleId);
      return addStylePref(store.root,{styleId,note:a.add.note,expectedDigest:a.add.expectedDigest,project:project.name});
    }
    case "libraryWriteFolder": {
      if(agent)throw new Error("Choose save folders in the app");
      const workspace=store.root;
      const result=typeof a.path==="string"&&a.path.trim()?{canceled:false,filePaths:[a.path.trim()]}:await dialog.showOpenDialog(win,{title:"Choose a writable library folder",properties:["openDirectory","createDirectory"]});
      if(result.canceled)return null;
      if(store.root!==workspace)throw new Error("Workspace changed. Choose the folder again.");
      return grantInstructionDestination(workspace,result.filePaths[0]);
    }
    case "projectStyle": {
      if(!store.project||a.projectId!==store.project.id)throw new Error("Open the intended project first");
      return store.project.library?.style?readPinnedStyle(store.directory,store.project.library.style):null;
    }
    case "communityShelf": {
      const workspace = store.root;
      const result = await (a.cached ? shelf.cached() : shelf.list(a.fresh===true));
      if (!result) return null;
      const {items,offline}=result,installed=await installedVersions(workspace,items.map(i=>i.id));
      if (workspace!==store.root) throw Error("Workspace changed. Reopen the Library.");
      const rows:ShelfRow[]=items.map(i=>{const have=installed.get(i.id);return {...i,itemId:`private:${i.id}:${i.id}`,...(have?{installed:have,update:newer(i.version,have)}:{})};});
      return {items:rows,offline};
    }
    case "communityGet": {
      if(agent)throw new Error("Add community items in NamiCut");
      if(typeof a.requestId!=="string"||communityJobs.has(a.requestId))throw new Error("A unique request is required");
      if(typeof a.pack!=="string")throw new Error("Say which version was shown");
      const workspace=store.root,controller=new AbortController();communityJobs.set(a.requestId,controller);
      try {
        const {id}=await downloadCommunity(workspace,a.id,controller.signal,done=>emit({type:"communityProgress",requestId:a.requestId,done}),undefined,a.pack);store.onChange();
        // What the person reviewed, named before anything else can take its place.
        const {digest}=await libraryPage(workspace,id,defaultSkills),{index}=await installedCommunity(workspace,"private",a.id);
        if(`${index?.community?.archiveHash}.namicutpack`!==a.pack)throw new Error("This was just updated. Look at the new version, then try again.");
        emit({type:"libraryChanged",id});
        return {itemId:id,digest};
      }finally{communityJobs.delete(a.requestId);}
    }
    case "communityArchive": {
      if(agent)throw new Error("Choose archives in NamiCut");
      const workspace=store.root;
      const picked=typeof a.path==="string"&&a.path.trim()?{canceled:false,filePaths:[a.path.trim()]}:await dialog.showOpenDialog(win,{title:"Add a collection archive",properties:["openFile"],filters:[{name:"NamiCut collection",extensions:["namicutpack"]}]});
      if(picked.canceled)return null;
      if(workspace!==store.root)throw new Error("Workspace changed. Choose the archive again.");
      if((await fs.stat(picked.filePaths[0])).size>64*1024**2)throw new Error("Archive exceeds 64 MB");
      const bytes=await fs.readFile(picked.filePaths[0]),pack=decodeCommunityArchive(bytes),id=uid();
      const entry:CommunityEntry={id:pack.index.id,name:pack.index.name||pack.index.id,description:pack.index.description||"",version:pack.index.version,author:pack.index.provenance?.author||"Not specified",license:pack.index.provenance?.license||"Not specified",source:pack.index.provenance?.source||"Local archive",sha256:pack.digest,files:pack.files.map(f=>({path:f.path,bytes:f.data.length})),requirements:pack.index.items.flatMap((i:any)=>{try{const m=JSON.parse(pack.files.find(f=>f.path===i.manifest)!.data.toString());return Array.isArray(m.requirements)?m.requirements.filter((r:any)=>typeof r.label==="string").map((r:any)=>r.label):[];}catch{return [];}}),compatibility:"See the collection’s declared formats and instructions"};
      if(communityImports.size>=10)communityImports.delete(communityImports.keys().next().value!);
      communityImports.set(id,{workspace,bytes,entry});return {...entry,selectionId:id};
    }
    case "communityInspect": {
      const {bytes}=communitySource(a.id),pack=decodeCommunityArchive(bytes);
      const file=typeof a.path==="string"?pack.files.find(f=>f.path===a.path):undefined;
      if(a.path&&!file)throw new Error("File not in this collection");
      return {index:pack.index,text:file?file.data.length<=1000000&&/\.(md|txt|json|html|js|css)$/i.test(file.path)?file.data.toString('utf8'):"Preview unavailable for this file type or size":undefined};
    }
    case "communityPreview": {
      const {bytes,entry}=communitySource(a.id),workspace=store.root;
      const key=`community:${entry.sha256}`;
      const cached=[...templatePreviews.values()].find(p=>p.libraryItem===key&&p.workspace===workspace);if(cached)return cached.motion;
      const base=path.join(app.getPath("userData"),"template-previews");await fs.mkdir(base,{recursive:true});const directory=await fs.mkdtemp(path.join(base,"community-"));
      try {const motion=await communityPreview(bytes,directory);if(!motion){await fs.rm(directory,{recursive:true,force:true});return null;}templatePreviews.set(motion.id,{motion,directory,workspace,libraryItem:key});
        if(templatePreviews.size>100){const oldest=templatePreviews.keys().next().value!,expired=templatePreviews.get(oldest)!;templatePreviews.delete(oldest);await fs.rm(expired.directory,{recursive:true,force:true});}return motion;}
      catch(e){await fs.rm(directory,{recursive:true,force:true});throw e;}
    }
    case "communityInstalled": return installedCommunity(store.root,a.rootId,a.id);
    case "communityCancel": {if(agent)throw new Error("Manage imports in NamiCut");communityJobs.get(a.requestId)?.abort();return null;}
    case "communityInstall": {
      if(agent)throw new Error("Add community collections in NamiCut");
      if(a.intent!=="install"||typeof a.requestId!=="string"||communityJobs.has(a.requestId))throw new Error("Explicit install intent and a unique request are required");
      const workspace=store.root,controller=new AbortController();communityJobs.set(a.requestId,controller);
      try {const {bytes}=communitySource(a.id);
        if(store.root!==workspace)throw new Error("Workspace changed. Reopen the Library.");
        const result=await installCommunity(workspace,a.rootId,bytes,a.expectedIndexDigest,controller.signal);emit({type:"libraryChanged"});store.onChange();return result;
      }finally{communityJobs.delete(a.requestId);}
    }
    case "libraryView":
      if (agent) throw new Error("Only the editor can report the visible style");
      if (a.workspace === store.root)
        libraryView = a.open ? {workspace:store.root, styleId:a.styleId, editing:!!a.editing} : undefined;
      return true;
    case "libraryList": {
      if (agent && a.source === "community") {
        const { items } = await shelf.list();
        return communityRows(items, await installedVersions(store.root, items.map(i => i.id)), a);
      }
      const workspace=store.root;
      const read = () => listLibrary(workspace,a,defaultSkills);
      const listing = await (agent ? read() : browse(read));
      if (workspace!==store.root) throw Error("Workspace changed. Reopen the Library.");
      const id = libraryView?.workspace === store.root && libraryView.styleId;
      return {...listing,workspaceId:store.root,
        ...(agent && id && listing.styles.some(s => s.id === id) ? {viewingStyleId:id} : {})};
    }
    case "libraryGet":
      return readLibraryFile(store.root, a.rootId, a.path, defaultSkills);
    case "libraryFolders": {
      if (agent) throw new Error("Manage connected folders in the app");
      const workspace = store.root;
      if (a.action === "locate") {
        const result = typeof a.path === "string" && a.path.trim()
          ? {canceled:false,filePaths:[a.path.trim()]}
          : await dialog.showOpenDialog(win, {title:"Locate connected folder",properties:["openDirectory"]});
        if (result.canceled) return state(store);
        if (store.root !== workspace) throw new Error("Workspace changed. Reopen its library.");
        await connectRoot(workspace,result.filePaths[0],a.id);
        await grantAssetRoot(workspace,result.filePaths[0]);
      } else if (["hide","show","disconnect"].includes(a.action)) {
        await updateRoot(workspace,a.id,a.action);
      } else if (a.action !== "retry") throw new Error("Unknown folder action");
      if (store.root === workspace) libraries = await readLibraries(workspace);
      emit({type:"libraryChanged"});
      return state(store);
    }
    case "library": {
      if (agent) throw new Error("Connect folders in the app");
      if (!store.root) throw new Error("Choose a workspace first");
      const workspace = store.root;
      const result = typeof a.path === "string" && a.path.trim()
        ? {canceled:false,filePaths:[a.path.trim()]}
        : await dialog.showOpenDialog(win, {
        title: "Connect an approved asset, template or brand folder",
        defaultPath: workspace,
        properties: ["openDirectory"],
      });
      if (!result.canceled) {
        if (store.root !== workspace) throw new Error("Workspace changed. Reopen its library.");
        await grantAssetRoot(store.root, result.filePaths[0]);
        await connectLibrary(store.root, result.filePaths[0]);
        emit({type:"libraryChanged"});
        libraries = await readLibraries(store.root);
        store.onChange();
      }
      return state(store);
    }
    case "python": {
      if (agent) throw new Error("Choose local tools in the app");
      const result = await dialog.showOpenDialog(win, {
        title: "Select Python with faster-whisper installed",
        properties: ["openFile"],
      });
      if (!result.canceled) {
        pythonPath = result.filePaths[0];
        await atomic(path.join(app.getPath("userData"), "tools.json"), {
          pythonPath,
        });
        store.onChange();
      }
      return state(store);
    }
    case "openScreenSettings":
      if (agent) throw new Error("Open Settings from Record");
      if (process.platform === "win32") return shell.openExternal("ms-settings:privacy");
      return shell.openExternal("x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture");
    case "sources":
      if (agent) throw new Error("Select recording sources in the app");
      return captureSetup.discover(discoverSources);
    case "capture": {
      if (agent) throw new Error("Start recording in the app");
      const startedAt = Date.now();
      if (!store.project) throw new Error("Create a project first");
      const fps = captureFrameRate(a.fps);
      const project = store.project, directory = store.directory;
      // Record material: the files become one Material (placed where it was started on the Page), never a take.
      const { materials: quick, place } = captureDestination(a);
      // A Record material window's clips carry its session id back (`materialRecorded`), so a later window ignores them.
      const materialSession = quick && typeof a.materialSession === "string" ? a.materialSession.slice(0, 64) : "";
      const { captureDirectory, materialLabel, cameraBox } = await startExclusive(
        () => { ensureIdle(store, agent); capturing = true; captureProject = project.id; },
        () => { capturing = false; store.onChange(); },
        async () => {
          previewRequest++;
          await stopPreview();
          await captureSetup.idle();
          setControlsFilmable(await readControlsFilmable());
          const captureDirectory = path.join(directory, "recordings", uid());
          await fs.mkdir(captureDirectory, { recursive: true });
          return {
            captureDirectory,
            // A material's bar shows the name it will get ("Proof · clip 2"); read before the recorder starts.
            materialLabel: quick ? await materials.nextName(ui.view(project.id), place).catch(() => "") : "",
            cameraBox: typeof a.cameraId === "string" && a.cameraId ? await readCameraBox() : null,
          };
        },
      );
      const captureRevision = project.revision;
      const recordingProjectId = project.id;
      const recording = ui.view(recordingProjectId);
      const takeId = uid();
      const chunkAction = quick ? undefined : a.chunkAction as "append" | "replace" | undefined;
      const sceneId = quick ? undefined : chunkAction === "append" ? uid() : a.sceneId;
      capture = spawnRecorder();
      capturing = true; captureQuick = quick; updates.refresh();
      store.onChange();
      const child = capture;
      // Camera box acknowledgements can race the recorder's exit; the exit handler reports that, not an EPIPE.
      child.stdin.on("error", () => {});
      // NamiCut-only options: the scene name on the bar, the teleprompter and where a material goes (never sent to the recorder).
      const { teleprompter, windowBounds, micName, systemName, sceneLabel: askedLabel, destination: _destination, place: _place, materialSession: _session, ...request } = a;
      const sceneLabel = quick ? materialLabel : askedLabel;
      const label = typeof sceneLabel === "string" ? sceneLabel.slice(0, 120) : "";
      const control = (action: string) => {
        if (capture === child && child.stdin.writable)
          child.stdin.write(JSON.stringify({ action }) + "\n");
      };
      const displays = screen.getAllDisplays();
      const shown = (request.kind === "display" && displays.find((d) => d.id === Number(request.sourceId))) ||
        (request.kind === "window" && windowBounds && screen.getDisplayMatching(windowBounds)) ||
        screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
      // Start: the window goes at once (no minimize animation, no frozen previews), a big 3 · 2 · 1 shows on the
      // recorded display with the camera box already live, then the recording runs. The window returns on stop/error.
      const countdown = Math.min(10, Math.max(0, Number(request.countdownSeconds) || 0));
      win.hide();
      const prompt = teleprompter && typeof teleprompter.text === "string" && !!(teleprompter.text.trim() || teleprompter.page?.blocks?.length);
      showRecorderBar(control, label, {camera:!!cameraBox, prompt, promptLabel: prompt && !teleprompter.text.trim() ? "Page" : "Teleprompter",
        microphone:request.microphone ? String(micName || "Microphone") : undefined,
        system:request.systemAudio ? String(systemName || "System sound") : undefined});
      if (request.kind === "display" || (request.kind === "window" && windowBounds)) {
        const r = request.region;
        const rect = r ? {x:shown.bounds.x+r.x, y:shown.bounds.y+r.y,width:r.width,height:r.height}
          : request.kind === "window" ? windowBounds : shown.bounds;
        showCaptureBoundary(rect);
      }
      if (countdown) showCountdown(shown.bounds, countdown, (at) => console.log(`[capture] 3-2-1 shown ${at - startedAt} ms after Start`));
      if (cameraBox)
        showCameraBox({ area: shown.workArea, prefs: cameraBox, save: saveCameraBox,
          ack: (sequence) => { if (capture === child && child.stdin.writable) child.stdin.write(JSON.stringify({ action: "previewAck", channel: "box", sequence }) + "\n"); } });
      if (prompt) {
        const wpm = Math.min(240, Math.max(80, Math.round(Number(teleprompter.wpm) || 150)));
        // Off in the Record window: ready but hidden, one click on the bar's Views shows it.
        showTeleprompter(shown.workArea, teleprompter.text, wpm, teleprompter.page, teleprompter.on !== false);
      }
      let errors = "";
      child.stderr.on("data", (d) => (errors = (errors + d).slice(-2000)));
      const lines = createInterface({ input: child.stdout });
      let stopped = false;
      let recordingStarted = false;
      let captureFailed = false;
      lines.on("line", (line) => {
        void (async () => {
          try {
            if (capture !== child || stopped) return;
            const e = JSON.parse(line);
            // The camera box's frames go only to the box.
            if (e.event === "frame") { if (e.channel === "box") cameraBoxFrame(e); return; }
            if (["level","micDevice","windowBounds"].includes(e.event)) { recorderEvent(e); return; }
            emit({ type: "capture", ...e });
            recorderEvent(e);
            if (e.event === "error") {
              captureFailed = true;
              // An error before recording starts brings the window back (the recorder may keep running to report it).
              if (!recordingStarted && !win.isVisible()) { win.show(); win.focus(); }
            }
            if (e.event === "recording") recordingStarted = true;
            if (e.event === "stopped") {
              stopped = true;
              const drained = retireFinalized(child);
              closeRecorderBar();
              win.restore();
              win.show();
              win.focus();
              await drained;
              if (capture !== child) return;
              const release = () => {
                capturing = false;
                updates.refresh();
                capture = null;
              };
              const take = captureImport(Array.isArray(e.files) ? e.files : [], e.screenFPS);
              const files = take.names;
              if (!files.length) {
                release();
                store.onChange();
                if (recordingStarted && !captureFailed) throw new Error("No recorded frames were saved");
                return;
              }
              if (quick) {
                if (recording.project?.id !== recordingProjectId)
                  throw new Error("Recording saved, but project changed. Add it from the recordings folder.");
                const before = new Set(recording.project!.assets.map((x) => x.id));
                release();
                await job(recording, "Saving recording…", () =>
                  recording.importFiles(files.map((name) => path.join(captureDirectory, name)), captureRevision,
                    { insert: false, recordedMaterial: true, offsets: take.offsets, durations: take.durations, trusted: true }));
                const added = recording.project!.assets.filter((x) => !before.has(x.id));
                const roles: Record<string, CaptureRole> = {}, starts: Record<string, number> = {};
                for (const x of added) {
                  if (take.roles[x.name]) roles[x.id] = take.roles[x.name];
                  starts[x.id] = take.startOffsets[x.name] ?? 0;
                }
                const saved = await materials.recorded(recording, added.map((x) => x.id), roles, starts, place);
                store.onChange();
                const cameraId = added.find((x) => roles[x.id] === "camera" && x.kind === "video")?.id;
                emit({ type: "materialRecorded", projectId: recordingProjectId, session: materialSession, assetId: saved.assetId, name: saved.name, audioIds:added.filter(a=>a.kind==="audio").map(a=>a.id), with: saved.with, ...(saved.pair ? { pair: saved.pair } : {}), ...(cameraId ? { cameraId } : {}), ...(saved.next ? { place: saved.next } : {}) });
                return;
              }
              const cursorFile = path.join(captureDirectory, "cursor.json");
              const cursorPath = projectRelative(recording.directory, cursorFile);
              const cursor = e.cursor === "cursor.json" && !cursorPath.startsWith("..") &&
                await fs.stat(cursorFile).then((s) => s.isFile(), () => false)
                ? { path: cursorPath, version: 2 as const, baked: e.cursorBaked !== false, ...(e.cursorError ? { lost: true } : {}) } : undefined;
              // The cursor was left out of the video but its data could not be saved: say so.
              if (a.kind !== "camera" && e.cursorBaked === false && (!cursor || cursor.lost))
                emit({ type: "error", message: "The cursor's movement could not be saved for this take, so it won't be drawn after the last saved point." });
              if (recording.project?.id !== recordingProjectId)
                throw new Error(
                  "Recording saved, but project changed. Import it from the recordings folder.",
                );
              release();
              await job(recording, "Saving take…", () =>
                  recording.importFiles(
                    files.map((name) => path.join(captureDirectory, name)),
                    captureRevision,
                    {
                      takeId, sceneId, chunkAction,
                      offsets: take.offsets,
                      durations: take.durations,
                      trusted: true,
                      capture: { fps: take.fps, roles: take.roles, startOffsets: take.startOffsets, cursor },
                    },
                  ),
                );
              store.onChange();
              const saved = recording.project?.takes.find(t => t.id === takeId);
              // A first recording becomes the Page's filmed video.
              await materials.filmFromTake(recording, saved?.id).catch(() => {});
              if (recording.project && saved) {
                void maybeAutoTranscribe(recording.project.id, takeSpeechAssets(recording.project, saved));
              }
              const last = recording.project?.clips
                .filter((c) => c.assetId && saved?.assetIds.includes(c.assetId))
                .at(-1);
              emit({
                type: "takeReady",
                replaced: chunkAction === "replace",
                projectId: recordingProjectId,
                takeId: saved?.id,
                id: last?.id || "",
                time: last?.start || 0,
                sceneId: saved?.sceneId,
              });
            }
          } catch (e) {
            if (stopped && capture === child) {
              capture = null;
              capturing = false;
              updates.refresh();
              store.onChange();
            }
            emit({ type: "error", message: String(e) + (stopped ? " Files remain in the project's recordings folder." : "") });
          }
        })();
      });
      child.on("error", (e) => {
        if (capture !== child || stopped) return;
        captureFailed = true;
        emit({ type: "error", message: e.message });
      });
      // "exit" may precede the final stdout line. The manifest path above
      // owns the session until close, even when macOS initiated the stop.
      child.on("close", (code) => {
        if (capture === child && !stopped) {
          closeRecorderBar();
          win.restore();
          win.show();
          capturing = false; updates.refresh();
          capture = null;
          store.onChange();
          if (!stopped && !captureFailed)
            emit({
              type: "error",
              message: `Recorder stopped (${code}). Files remain in the project's recordings folder. ${errors}`,
            });
        }
      });
      child.stdin.write(
        JSON.stringify({
          ...request,
          excludePid: process.pid,
          action: "start",
          directory: captureDirectory,
          fps,
          // NamiCut draws the cursor from its recorded movement, so it stays out of the video
          // (crisp when zoomed, restylable). The helper keeps it in when its recorder can't start.
          // A recorded Material has no cursor data: its cursor stays in the picture.
          excludeCursor: !quick && a.excludeCursor !== false,
          // Small camera frames for the camera box, from the recorder's own camera (no second camera client).
          ...(cameraBox ? { cameraBox: true } : {}),
        }) + "\n",
      );
      return state(store);
    }
    case "captureControl":
      if (agent || !capture?.stdin.writable || !["pause", "resume", "stop"].includes(a.action))
        throw new Error("No active recording");
      capture.stdin.write(JSON.stringify({ action: a.action }) + "\n");
      return state(store);
    case "exportList":
      return exportJobs.list(store.root);
    case "exportJobStatus":
      return exportJobs.get(a.jobId, store.root);
    case "exportCancel":
      return exportJobs.cancel(a.jobId, store.root);
    case "exportRetry":
      return exportJobs.retry(a.jobId, store.root);
    case "exportDismiss":
      if (agent) throw new Error("Dismiss export activity in the app");
      return exportJobs.dismiss(a.jobId, store.root);
    case "exportClear":
      if (agent) throw new Error("Clear export activity in the app");
      await exportJobs.clear(store.root);
      return true;
    case "exportFile": {
      if (agent) throw new Error("Open exported files in the app");
      const j = exportJobs.get(a.jobId, store.root);
      if (!j.result) throw new Error("Export has no completed output");
      const file = await confined(j.projectDirectory, j.result.file);
      if (!(await fs.stat(file)).isFile())
        throw new Error("Exported file is unavailable");
      if (a.action === "reveal") shell.showItemInFolder(file);
      else if (a.action === "open") {
        const error = await shell.openPath(file);
        if (error) throw new Error(error);
      } else if (a.action === "copyPath") clipboard.writeText(file);
      else if (a.action === "copy") {
        const choice = await dialog.showSaveDialog(win, {
          title: "Save a delivery copy",
          defaultPath: path.basename(file),
        });
        if (choice.canceled || !choice.filePath) return null;
        const actual = await deliveryDestination(store, choice.filePath);
        if (
          actual === j.projectDirectory ||
          actual.startsWith(j.projectDirectory + path.sep)
        )
          throw new Error("Choose a folder outside the editable project");
        const temporary = actual + "." + uid() + ".partial";
        try {
          await fs.copyFile(file, temporary, fs.constants.COPYFILE_EXCL);
          await moveFile(temporary, actual);
        } finally {
          await fs.rm(temporary, { force: true });
        }
        const delivery = await readDelivery(j.projectDirectory),
          record = delivery.exports.find(
            (r) => r.path === projectRelative(j.projectDirectory, file),
          );
        if (record)
          await recordDeliveryCopy(j.projectDirectory, record.id, actual);
        shell.showItemInFolder(actual);
      } else throw new Error("Unknown export file action");
      return true;
    }
    case "exportSubmit":
    case "export": {
      const context = await store.exclusive(async () => {
        if (!store.root) throw new Error("Choose a workspace first");
        if (agent && method === "exportSubmit" && !a.projectId)
          throw new Error("Async exports require an explicit projectId");
        const targetId = a.projectId || store.project?.id;
        if (!targetId) throw new Error("Choose a project");
        let p = store.snapshot(),
          d = store.directory;
        if (targetId !== p?.id) {
          d = await store.directoryFor(targetId);
          p = JSON.parse(
            await fs.readFile(
              await confined(d, path.join(d, "project.nami.json")),
              "utf8",
            ),
          );
          if (!p) throw new Error("Project missing");
          validate(p);
          if (p.id !== targetId)
            throw new Error("Project identity differs from its registry");
        }
        if (!p || p.revision !== (a.expectedRevision ?? a.revision))
          throw new Error("Project changed. Refresh before exporting");
        const settings = resolveOutput(
          p,
          a.options || { kind: "video", size: "original", fps: p.canvas.fps },
        );
        const range = exportRange(p, a.range),
          roots = await assetRoots(store.root),
          snapshot = ["text", "subtitles"].includes(settings.kind)
            ? { project: structuredClone(p), files: [] }
            : await planSnapshot(p, d, roots, range);
        if (settings.originalPicture) {
          const asset = originalPicture(snapshot.project, range, settings.captions);
          const source = snapshot.files.find(f => f.target === asset.path);
          if (!source) throw Error("Missing original video");
          const info = await inspectPicture(source.source, asset);
          settings.width = settings.encodedWidth = asset.width!;
          settings.height = settings.encodedHeight = asset.height!;
          settings.fps = info.fps;
          settings.size = "original";
        }
        if (
          a.idempotencyKey !== undefined &&
          (typeof a.idempotencyKey !== "string" ||
            !a.idempotencyKey ||
            a.idempotencyKey.length > 128)
        )
          throw new Error("Invalid export idempotency key");
        const name =
          !agent && a.filename
            ? String(a.filename)
            : outputName(
                p,
                settings,
                a.idempotencyKey ? 0 : Date.now(),
              ).replace(
                `.${settings.format}`,
                `-${a.idempotencyKey ? createHash("sha256").update(ctx.approvalId ? ctx.approvalId + ":" + a.idempotencyKey : a.idempotencyKey).digest("hex").slice(0, 8) : uid().slice(0, 8)}.${settings.format}`,
              );
        if (
          name.length > 180 ||
          !/^[-a-zA-Z0-9_]+\.(mp4|mov|wav|m4a|srt|txt)$/.test(name) ||
          path.extname(name) !== `.${settings.format}`
        )
          throw new Error("Invalid output filename");
        const copyFolder =
          !agent && a.alsoCopy
            ? copyFolders.get(p.id) || (await readDraft(d)).copyFolder
            : undefined;
        return {
          sourceIdentity: renderIdentity(p),
          project: snapshot.project,
          files: snapshot.files,
          filename: name,
          copyFolder,
          sourceCache: path.join(d, ".cache", "motion"),
          cacheRoot: path.join(
            app.getPath("userData"),
            "export-cache",
            "motion",
          ),
          job: {
            projectId: p.id,
            projectName: p.name,
            revision: p.revision,
            workspace: store.root,
            projectDirectory: d,
            settings,
            range,
            ...(ctx.approvalId ? { approvalId: ctx.approvalId } : {}),
            initiator: agent ? ("agent" as const) : ("user" as const),
            idempotencyKey: a.idempotencyKey,
          },
        };
      });
      const j = await exportJobs.submit(context, ctx.check);
      if (method === "exportSubmit") return j;
      const completed = await exportJobs.wait(j.id, j.workspace);
      return {
        file: completed.result!.file,
        exportId: completed.result!.exportId,
        delivery: completed.result!.delivery,
        projectId: j.projectId,
        state: state(store),
      };
    }
    case "copyExport": {
      if (agent || !store.project)
        throw new Error("Save a delivery copy in the app");
      ensureIdle(store, agent);
      const source = await resolveExportPath(store.directory, a.id);
      const r = await dialog.showSaveDialog(win, {
        title: "Save a delivery copy",
        defaultPath: path.join(
          (await readDraft(store.directory)).copyFolder || store.directory,
          a.final ? "final.mp4" : path.basename(source),
        ),
      });
      if (r.canceled || !r.filePath) return null;
      const actual = await deliveryDestination(store, r.filePath);
      // A delivery copy must never overwrite project data, sources or version history.
      if (
        actual === store.directory ||
        actual.startsWith(store.directory + path.sep)
      )
        throw new Error(
          "Choose a delivery destination outside the editable project folder",
        );
      const tmp = actual + "." + uid() + ".partial";
      try {
        await fs.copyFile(source, tmp, fs.constants.COPYFILE_EXCL);
        await moveFile(tmp, actual);
      } finally {
        await fs.rm(tmp, { force: true });
      }
      await recordDeliveryCopy(store.directory, a.id, actual);
      store.onChange();
      shell.showItemInFolder(actual);
      return actual;
    }
    case "transcriptImport": {
      ensureIdle(store, agent);
      const result = agent ? {canceled:false,filePaths:[await approvedFile(await assetRoots(store.root),a.path)]} : await dialog.showOpenDialog(win, {
        title: "Import word-timed transcript JSON",
        properties: ["openFile"],
        filters: [{ name: "Transcript JSON", extensions: ["json"] }],
      });
      if (result.canceled) return state(store);
      if((await fs.stat(result.filePaths[0])).size>8_000_000)throw new Error("Transcript exceeds 8 MB");
      const raw = JSON.parse(await fs.readFile(result.filePaths[0], "utf8"));
      const entries =
        raw.words || raw.segments?.flatMap((s: any) => s.words || []) || raw;
      if (!Array.isArray(entries))
        throw new Error(
          "Expected words with text/word, start and end in seconds",
        );
      const words = entries.map((w: any) => ({
        id: uid(),
        assetId: a.assetId,
        text: String(w.word ?? w.text ?? ""),
        start: ticks(Number(w.start)),
        end: ticks(Number(w.end)),
      }));
      await store.commit(
        { type: "transcript", assetId: a.assetId, words },
        a.revision,
      );
      return state(store);
    }
    case "transcribe": {
      if (agent) throw new Error("Run transcription in the editor");
      if (!store.project) throw new Error("Open a project");
      await transcribeAsset(store, a.assetId, a.modelId, () => {}, true);
      return state(store);
    }
    case "reveal":
      if (agent) throw new Error("Not available");
      if (store.directory)
        shell.showItemInFolder(path.join(store.directory, "project.nami.json"));
      return;
    case "agents":
      if (agent) throw new Error("Not available to agents");
      return agentRows();
    case "appMenu": {
      if (agent) throw new Error("Not available to agents");
      const scale = win.webContents.getZoomFactor();
      const [x, y] = [a.x, a.y].map(v => Math.max(0, Math.round(Number(v) * scale) || 0));
      Menu.getApplicationMenu()?.popup({ window: win, x, y });
      return true;
    }
    case "pointerSet":
      if (agent) throw new Error("Not available to agents");
      { const ptr = readPointer(a); pointers.set(ptr.projectId, ptr); }
      return true;
    case "agentStop": {
      if (agent) throw new Error("Only the user can stop an agent");
      const id = String(a.id);
      const ids = a.team === true ? agents.stopTeam(id) : [id];
      if (a.team !== true) agents.stop(id);
      for (const stopped of ids) {
        connectionActivity.release(stopped);
        frames.cancel(stopped);
      }
      emit({ type: "agentConnection" });
      return agentRows();
    }
    case "agentClear":
      if (agent) throw new Error("Not available to agents");
      agents.clear(String(a.id));
      return agentRows();
    case "cancelCompositePreview":
    case "compositePreview": {
      if (agent || !/^[a-f0-9-]{36}$/.test(a.token)) throw new Error("Unknown editor operation");
      const owner = "adjust:" + a.token;
      if (method === "cancelCompositePreview") { frames.cancel(owner); return; }
      const p = store.snapshot(), directory = store.directory;
      if (!p || p.id !== a.projectId || p.revision !== a.revision) throw new Error("Project changed");
      const span = compositeSpans(p).find(s => s.start === a.start);
      if (!span) throw new Error("Adjustment changed");
      // The caption layer and audio still come from the transport.
      p.captionsEnabled = false;
      p.captions = [];
      const plan = await planSnapshot(p, directory, await assetRoots(store.root), span);
      const dir = await fs.mkdtemp(path.join(app.getPath("temp"), "namicut-adjust-"));
      const video = path.join(dir, "preview.mp4");
      try {
        await frames.preview({ ...plan, ...span, show: ["video"], times: [], video, thumb: path.join(dir, "thumb.jpg"),
          root: path.join(app.getPath("userData"), "frames", "projects", p.id),
          cacheRoot: path.join(app.getPath("userData"), "export-cache", "motion"),
          sourceCache: path.join(directory, ".cache", "motion"),
        }, owner, "quality");
        return await fs.readFile(video);
      } finally { await fs.rm(dir, { recursive: true, force: true }); }
    }
    case "agentPreview": {
      // editor_preview: drawn in the hidden worker from a frozen copy; the playhead never moves.
      const snapshot = store.snapshot();
      if (!snapshot || (a.projectId && a.projectId !== snapshot.id)) throw new Error("Open the requested video first");
      const checkingStory = a.story !== undefined;
      if (checkingStory) {
        if (!agent || a.revision !== snapshot.revision || !Array.isArray(a.show) || !a.show.includes("video"))
          throw new Error("Check a story with the current revision and show including video.");
        if (!Number.isSafeInteger(a.start) || !Number.isSafeInteger(a.end)) throw new Error("Specify the story preview range in timeline µs.");
        const fps = a.mode === "quality" ? snapshot.canvas.fps : Math.min(15, snapshot.canvas.fps);
        storySamples(a.story, { start: a.start, end: Math.min(a.end, duration(snapshot)) }, fps);
      }
      const scene = a.walkthrough !== undefined;
      if (scene && (!agent || a.graphic !== undefined || a.effect !== undefined))
        throw new Error("Preview the walkthrough separately from other proposals.");
      const correction = a.graphicStyle !== undefined;
      if (correction && (a.graphicStyle?.type !== "graphicStyle" || scene || a.effect !== undefined || a.graphic !== undefined))
        throw new Error("Preview the matching graphic command separately.");
      const proposal = correction || scene || a.graphic !== undefined || a.effect !== undefined;
      if (proposal && a.revision !== snapshot.revision) throw new Error("Read editor_state and preview the proposal at the current revision.");
      const directory = store.directory;
      let p = correction ? apply(snapshot, a.graphicStyle, snapshot.revision) : snapshot;
      if (a.effect !== undefined) {
        if (a.effect?.type !== "effectAdd" || !isBuiltIn(a.effect.effect?.type))
          throw new Error("Preview a native effectAdd command on a picture clip. See capabilities.nativeEffects.");
        p = apply(p, a.effect, p.revision);
      }
      const temp = scene || a.graphic !== undefined ? await fs.mkdtemp(path.join(await fs.realpath(app.getPath("temp")), "nami-draft-")) : undefined;
      try {
        let draft, walkthrough;
        if (temp && scene) {
          const prepared = await prepareWalkthrough(store, snapshot, a.walkthrough, temp, undefined, ctx.owner);
          const { placements } = prepared.summary;
          if (!Number.isSafeInteger(a.start) || !Number.isSafeInteger(a.end) ||
              a.start > placements[0].start || a.end < placements[1].end ||
              (a.show && !a.show.includes("frames") && !a.show.includes("video")))
            throw new Error("Include both graphics in a visual preview. Use the full demonstration range.");
          if (prepared.review && !a.show?.includes("video"))
            throw new Error("Include video in the placement preview to check animated text at playback size.");
          p = prepared.project;
          draft = { motionIds: prepared.command.graphics.map(g => g.motion.id), directory: temp };
          walkthrough = { ...prepared.summary, review: prepared.review };
        } else if (temp) {
          const command = await graphicCommand(a.graphic, store, snapshot, temp, "project");
          p = apply(p, command, p.revision);
          draft = { motionIds: [command.motion.id], directory: temp };
        }
        // A draft is tied to the saved revision. No edit, selection or playhead change.
        const made = await makePreview({
          project: { ...p, revision: snapshot.revision }, directory, draft, roots: await assetRoots(store.root),
          args: proposal ? { ...a, label: "Draft · " + (a.label || "Preview") } : a, frames, exportActive: () => exportJobs.hasActive(),
          frameRoot: path.join(app.getPath("userData"), "frames", "projects", p.id),
          cacheRoot: path.join(app.getPath("userData"), "export-cache", "motion"),
          owner: ctx.owner || "", client: ctx.client || (agent ? "Agent" : "You"),
        });
        if (made.record) emit({ type: "agentPreviews", projectId: p.id });
        const checked = checkingStory && made.record ? await inspectStory(a.story, made.record, helper()) : undefined;
        if (checkingStory && (!checked || store.project?.id !== snapshot.id || store.project.revision !== snapshot.revision))
          throw new Error("The story preview is stale. Recheck the current edit.");
        const images = [made.sheet, checked?.sheet].flatMap(sheet => sheet ?
          [{ type: "image", mimeType: "image/png", data: sheet.toString("base64") }] : []);
        return { ...made.response, revision: snapshot.revision, ...(proposal ? { draft: true } : {}), ...(walkthrough ? { walkthrough } : {}),
          ...(checked ? { story: checked.report } : snapshot.library?.style?.pack && made.record ?
            { story: { status: "unchecked", next: "For demonstrations, check the intended steps with story before delivery." } } : {}),
          ...(images.length > 1 ? { images } : images.length ? { image: images[0] } : {}) };
      } finally {
        if (temp) await fs.rm(temp, { recursive: true, force: true });
      }
    }
    case "agentPreviews": {
      if (agent) throw new Error("Unknown editor operation");
      if (!a.projectId || a.projectId !== store.project?.id) return [];
      return (await listPreviews(store.directory)).map((r) => ({
        id: r.id, start: r.start, end: r.end, createdAt: r.createdAt, client: r.client, label: r.label, revision: r.revision, mode: r.mode, fps: r.fps,
        url: `nami-media://agent-preview/${r.projectId}/${r.id}.mp4`, thumb: `nami-media://agent-preview/${r.projectId}/${r.id}.jpg`,
      }));
    }
    case "agentDirectory": {
      if (agent) throw new Error("Not available to agents");
      const hosts = await desktopAgents();
      const installed = setupProgress.list(store.root).find(h =>
        hosts.some(host => host.installedExtension && host.name === h.name));
      if (installed) {
        await setupProgress.dismiss(store.root, installed.id);
        emit({ type: "agentConnection" });
      }
      return hosts;
    }
    case "agentInstall": {
      if (agent || !store.root || a.enabled !== !!mcp || store.root !== a.workspace || !a.installer)
        throw new Error("Check your workspace and agent access.");
      const host = (await desktopAgents()).find(row => row.installer === a.installer);
      if (!host?.installer || (host.installedExtension && !(host.needsExtensionUpdate && a.update === true)) || a.enabled !== !!mcp || store.root !== a.workspace)
        throw new Error("Setup changed. Reopen Add agent and try again.");
      const id = randomUUID();
      if (host.installer === "claude") {
        const file = path.join(app.isPackaged ? process.resourcesPath : __dirname, "NamiCut.mcpb");
        const error = await shell.openPath(file);
        if (error) throw new Error("Couldn’t open the extension. Check that Claude Desktop handles MCPB files.");
      } else {
        const c = agentConnector();
        c.env.NAMICUT_SETUP_ID = id;
        const url = installLink(host.installer, c);
        try {
          if (process.platform === "win32" && url.length > 2081) throw new Error();
          await shell.openExternal(url);
        } catch {
          throw new Error("Couldn’t open " + host.name + ". Try Advanced setup.");
        }
      }
      if (a.enabled !== !!mcp || store.root !== a.workspace)
        throw new Error("Workspace or access changed. Check agent access.");
      if (!mcp) await dispatch("mcp", { enabled: true, workspace: a.workspace });
      await setupProgress.begin(a.workspace, host.name, id);
      emit({ type: "agentConnection" });
      return state(store);
    }
    case "agentDismiss": {
      if (agent || !store.root || a.workspace !== store.root) throw new Error("Workspace changed.");
      await setupProgress.dismiss(store.root, a.id);
      emit({ type: "agentConnection" });
      return true;
    }
    case "agentPermissions": {
      if (agent || !store.root || store.root !== a.workspace || ((changingAccess || changingAgent) && a.action !== "requests"))
        throw new Error("Refresh Agent connections.");
      if (["readHandoff","saveHandoff"].includes(a.action)) {
        const view = await ui.load(a.projectId);
        const guard = () => {
          if (store.root !== a.workspace || view.project?.id !== a.projectId) throw Error("Project changed.");
        };
        guard();
        const note = await handoff(view, guard, a.action==="saveHandoff" ? a.note : undefined);
        if (a.action==="saveHandoff") emit({type:"handoff", projectId:a.projectId});
        return note;
      }
      if (a.action === "requests") {
        const pairs=pairings;
        if (!pairs) return [];
        const pending=pairs.links.pending(pairs.reconcile());
        if (!pending.length) return [];
        const projects=await store.list();
        if (pairings!==pairs || store.root!==a.workspace) return [];
        return pending.flatMap(r=>{
          const p=projects.find(p=>p.id===r.projectId && !p.unavailable);
          const client=pairs.reconcile().find(c=>c.id===r.approvalId);
          return p && client ? [{...r, name:client.name,slot:client.slot,title:p.name,
            extras:[client.folder && "Source folder",client.library && "Library",client.posting && "Publishing requests"].filter(Boolean).join(" · ")}] : [];
        });
      }
      if (a.action === "folder") {
        const pick = await dialog.showOpenDialog(win, { title: "Share a source folder outside the workspace", properties: ["openDirectory"] });
        if (pick.canceled) return;
        return sourceFolder(pick.filePaths[0], store.root, app.getPath("userData"));
      }
      if (a.action === "newProject") {
        if (typeof a.name !== "string" || !a.name.trim() || a.name.length > 100 || !pairings)
          throw new Error("Enter a project name.");
        const { project } = await ui.createHidden(a.name.trim());
        emit({ type: "projectsChanged" });
        return { id: project!.id, name: project!.name };
      }
      if (a.action === "projects") return (await store.list()).map(({id, name}) => ({id, name}));
      changingAccess = true;
      try {
        if (a.action === "switch") {
          if (a.confirm !== true || pairings || sharedCalls || a.enabled !== !!mcp)
            throw new Error("Finish active requests and try again.");
          const resume = !!mcp;
          await disableMcp();
          await migrate(mcpFile, a.workspace);
          if (resume && store.root === a.workspace) await enableMcp();
        } else {
          const pairs = pairings;
          if (!pairs || pairs.workspace !== a.workspace) throw new Error("Turn on agent access first.");
          if (a.action === "reconnect") {
            if (a.confirm !== true) throw new Error("Confirm this connection first.");
            await pairs.reconnect(a.id, a.slot);
          } else if (["link","resetLink","decide","share"].includes(a.action)) {
            if (!(await store.list()).some(p => p.id === a.projectId && !p.unavailable) || pairs !== pairings || store.root !== a.workspace)
              throw new Error("Project unavailable.");
            if (a.action === "link" || a.action === "resetLink") return await pairs.links.link(a.projectId,a.action==="resetLink");
            if (a.action === "decide") await pairs.links.decide(pairs,a.receipt,a.projectId,a.role);
            else await pairs.share(a.id, a.version, a.projectId, a.role);
          } else if (a.action === "approve") {
            // Managed setup only. Re-read the exact standard configuration at confirmation.
            // A client label, pending request or public selector alone is never proof.
            if (a.managed) {
              const apps = await listApps(appDeps(), agentConnector());
              const appRow = apps.find(r => r.id === a.managed && r.revision === a.revision && r.available && r.connected);
              if (!appRow?.setupId || appRow.setupId !== a.slot || apps.filter(r => r.setupId === a.slot).length !== 1 ||
                  pairs !== pairings || pairs.reconcile().some(r => r.slot === a.slot))
                throw new Error("Setup changed. Refresh Agent connections.");
              if (a.id && pairs.pending.get(appRow.setupId)?.id !== a.id)
                throw new Error("Request changed. Refresh Agent connections.");
              pairs.request(appRow.setupId, appRow.name);
              a.id = pairs.pending.get(appRow.setupId)?.id;
            }
            const prior = pairs.reconcile().find(r => r.id === a.id);
            if (prior && (prior.policyVersion ?? 0) !== (a.version ?? 0)) throw new Error("Access changed. Reopen this setup.");
            const requestOnly = a.role === "viewer" && a.requestOnly === true;
            const options = a.role === "full" ? {
              createProjects: a.createProjects ?? a.projects === "workspace",
              library: !!a.library, posting: !!a.posting,
              folder: a.folder ? await sourceFolder(a.folder, store.root, app.getPath("userData")) : undefined,
            } : {};
            if (prior && canCreate(prior) === !!options.createProjects && prior.role === a.role && prior.folder === options.folder &&
                !!prior.library === !!options.library && !!prior.posting === !!options.posting && (prior.projects === a.projects ||
                (Array.isArray(prior.projects) && Array.isArray(a.projects) &&
                 prior.projects.length === a.projects.length && prior.projects.every(id => a.projects.includes(id))))) return true;
            if (a.projects !== "workspace") {
              const ids = new Set((await store.list()).map(p => p.id));
              if (!Array.isArray(a.projects) || (!a.projects.length && !requestOnly && !options.createProjects && !prior?.rules?.length) || !a.projects.every((id: string) => ids.has(id)))
                throw new Error("Select an available project.");
            }
            if (pairs !== pairings || store.root !== a.workspace) throw new Error("Workspace changed.");
            const pending = [...pairs.pending.values()].find(r => r.id === a.id);
            if (pending) {
              const managed = (await listApps(appDeps(), agentConnector())).find(app => app.setupId === pending.slot);
              if (managed) pending.name = managed.name;
            }
            if (pairs !== pairings || (prior && !pairs.reconcile().includes(prior))) throw Error("Access changed. Reopen this setup.");
            const downgrade = prior && (prior.role === "full" && a.role !== "full" || prior.role === "editor" && a.role === "viewer");
            const rules = prior?.rules?.map(rule => {
              if (!downgrade || rule.role === "none" || rule.role === "viewer") return rule;
              return { ...rule, role: a.role };
            });
            await pairs.change(a.id, { projects: a.projects, role: a.role, rules, ...options,
              ...(requestOnly ? { policyVersion:1 } : {}) });
          } else if (a.action === "revoke") await pairs.change(a.id);
          else throw new Error("Unknown permission action.");
        }
        return true;
      } finally { changingAccess = false; emit({ type: "agentConnection" }); store.onChange(); }
    }
    case "agentApps": {
      if (agent) throw new Error("Not available to agents");
      const rows = await agentApps();
      if (a.progress) return rows;
      return a.all ? [...rows.managed, ...rows.manual] : rows.managed;
    }
    case "agentCheck":
      if (agent || !mcp || pairings) throw new Error("Turn on agent access to test the connector.");
      return checkConnector(agentConnector());
    case "agentConnect":
    case "agentDisconnect": {
      if (agent || changingAgent || changingAccess) throw new Error("Agent settings are unavailable.");
      changingAgent = true;
      try {
        const current = (await listApps(appDeps(), agentConnector())).find(row => row.id === a.id);
        if (!current?.available || current.problem || current.revision !== a.revision || !store.root ||
            store.root !== a.workspace || a.enabled !== !!mcp)
          throw new Error("Settings changed. Refresh and try again.");
        if (current.setupId) {
          // Even if the saved row was replaced, remove the persisted setup
          // and revoke any old in-memory authority for that slot.
          const live = pairings?.reconcile().find(row => row.slot === current.setupId);
          pairings?.pending.delete(current.setupId);
          const pairs = live ? pairings! : new Pairings(mcpFile, a.workspace, await approvals(mcpFile, a.workspace) ?? [], closePaired);
          const old = live ?? pairs.reconcile().find(row => row.slot === current.setupId);
          if (old) {
            if (pairs.workspace !== store.root || store.root !== a.workspace) throw new Error("Workspace changed.");
            await pairs.change(old.id);
          }
        }
        if (method === "agentDisconnect") {
          await disconnectApp(current.id, appDeps(), agentConnector(), current.revision);
          if (current.setupId) await setupProgress.dismiss(a.workspace, current.setupId);
        } else {
          const c = agentConnector();
          c.env.NAMICUT_SETUP_ID = randomUUID();
          await connectApp(current.id, appDeps(), c, current.revision);
          if (store.root !== a.workspace || a.enabled !== !!mcp)
            throw new Error("Workspace or access changed. Check agent access.");
          if (!mcp) await dispatch("mcp", { enabled: true, workspace: a.workspace });
          await setupProgress.begin(a.workspace, current.name, c.env.NAMICUT_SETUP_ID);
        }
        connectionActivity.removeSetup(current.setupId, current.name);
        emit({ type: "agentConnection" });
        return state(store);
      } finally { changingAgent = false; }
    }
    case "changes": {
      if (agent) throw new Error("Not available to agents");
      const open = ui.sessions.find((s) => s.id === a.projectId);
      // Read after any change-list writes already queued for this project.
      const entries = open
        ? await open.exclusive(() => readChanges(open.directory))
        : await readChanges(await ui.directoryFor(String(a.projectId)));
      // Agent changes made in this run carry the clips they touched, for Jump. Each row also says who owns it
      // now (after takeovers) and who made it ("Claude Code → Codex").
      const takeovers = open ? open.takeovers : savedTakeovers(entries);
      return entries.map((e) => {
        const f = e.author.kind === "agent" ? touched.get(`${a.projectId}:${e.revision}`) : undefined;
        const made = e.owner, now = e.id && made && e.kind !== "takeover" ? ownerAfter(takeovers, { id: e.id, owner: made }) : undefined;
        const by = (o: ChangeOwner) => (o.kind === "user" ? "You" : o.label || o.client);
        return {
          ...e,
          ...(f ? { focus: f } : {}),
          ...(made ? { madeBy: by(made) } : {}),
          ...(now && made && JSON.stringify(now) !== JSON.stringify(made) ? { ownedBy: by(now) } : {}),
        };
      });
    }
    case "changeUndo": {
      // The user undoes (or redoes) any one change from the Agents tab. A refusal comes back as the row's reason.
      if (agent) throw new Error("Not available to agents");
      const open = ui.sessions.find((s) => s.id === a.projectId);
      if (!open) throw new Error("Open the video first");
      if (!["undo", "redo"].includes(a.action)) throw new Error("Unknown action");
      try {
        const r = await open.undoChanges([String(a.changeId)], a.action, USER, ui.meta, isUser);
        return { ok: true, changeId: r.changeId };
      } catch (e: any) {
        if (e instanceof UndoBlocked || /already undone|not undone|no longer listed|Unknown change/.test(String(e?.message))) return { ok: false, reason: String(e.message) };
        throw e;
      }
    }
    case "takeoverUndo": {
      if (agent) throw new Error("Only the user can undo a takeover");
      const open = ui.sessions.find((s) => s.id === a.projectId);
      if (!open) throw new Error("Open the video first");
      await open.undoTakeover(String(a.takeoverId));
      emit({ type: "changes", projectId: open.id });
      return true;
    }
    case "mcp":
      if (changingAccess) throw new Error("Agent permissions are changing.");
      if (agent) throw new Error("Enable agent access in the app");
      if (a.workspace && a.workspace !== store.root) throw new Error("Workspace changed.");
      changingAccess = true;
      try {
        const root = store.root;
        // Only installations that already opted into workspace sharing keep it.
        if (root && (await readAccess(accessFile))?.workspace !== root && await approvals(mcpFile, root) === null)
          await migrate(mcpFile, root);
        if (root !== store.root) throw new Error("Workspace changed.");
        if (a.enabled) {
          try {
            await enableMcp();
            await writeAccess(accessFile, true, root);
          } catch (error) {
            await disableMcp();
            throw error;
          }
        } else {
          await disableMcp();
          await writeAccess(accessFile, false, root);
        }
      } finally { changingAccess = false; }
      store.onChange();
      return state(store);
    default:
      throw new Error("Unknown editor operation");
  }
}
const PLAIN_POSTING = new Set(["publishRead", "publishWrite", "publishSend"]);
/** Write results by requestId for 10 minutes: a retried write (after a timeout) returns the first result. */
const agentRequests = new RequestResults();
/** One agent tool call: identify the session, pick its project, run it. Many agents may edit one project at once. */
const revealLabels = { library: "Library", page: "Page", post: "Post", edit: "Edit" };
type Reveal = { tab: "page" | "edit" | "post"; projectId: string }
  | { tab: "library"; projectId: string | null; ids: string[] };
let awaitingReveal: { key: string; done: (shown: boolean) => void } | undefined;

async function reveal(target: Reveal, workspace: string, check: () => void, confirmedAgent?: string) {
  const editor = win;
  const original = ui.displayedId;
  const verify = (expected: string) => {
    check();
    if (workspace !== ui.root || expected !== ui.displayedId)
      throw new ToolFailure("denied", "The workspace or displayed project changed.");
    if (capturing || !editor || editor !== win || editor.isDestroyed() || editor.webContents.isLoading())
      throw new Error("The editor is busy. Ask again when ready.");
    if (libraryView?.workspace === workspace && libraryView.editing)
      throw new Error("Finish the open Library form first.");
  };
  verify(original);
  const prepared = await editor.webContents.executeJavaScript("window.namiPrepareReveal?.()");
  if (!canReveal(prepared, target.tab, confirmedAgent)) throw new AccessProblem("showBusy");
  verify(original);
  if (awaitingReveal) throw new Error("Another view is opening. Try again.");
  const displayed = target.tab === "library" ? original : target.projectId;
  if (original !== displayed) ui.showLoaded(displayed);
  const key = randomUUID();
  // The project state event precedes this request. Wait for React to commit the matching view.
  const timeout = 5000;
  const shown = await new Promise<boolean>((resolve) => {
    const timer = setTimeout(() => done(false), timeout);
    function done(ok: boolean) {
      clearTimeout(timer);
      awaitingReveal = undefined;
      resolve(ok);
    }
    awaitingReveal = { key, done };
    emit({ type: "reveal", key, workspace, displayed, expires: Date.now() + timeout, ...target,
      sampleAgent: prepared === true ? undefined : confirmedAgent });
  });
  verify(displayed);
  if (!shown) throw new Error("NamiCut couldn't confirm the requested view. Check the editor.");
  if (editor.isMinimized()) editor.restore();
  editor.show();
  const focused = editor.isFocused();
  const label = revealLabels[target.tab];
  return {
    focused, movedAgent: false, waitingForPermission: false,
    message: focused ? `Opened ${label} in NamiCut.` : `Opened ${label}. Switch to NamiCut to see it.`,
  };
}

async function showStyles(session: AgentSession, args: any, check: () => void, allowed: (id: string) => boolean) {
  const workspace = ui.root;
  const ids: string[] = args.styleIds ?? [];
  const online = ids.filter(id => id.startsWith(COMMUNITY));
  if (online.length) {
    if (ids.length > 1) throw new Error("Show one community style at a time.");
    if (!(await shelf.list()).items.some(i => i.kind === "style" && COMMUNITY + i.id === online[0])) throw new Error("This style is no longer in the community.");
  } else if (ids.length) {
    const styles = await listLibrary(workspace, {kind:"style", itemIds:ids}, defaultSkills);
    if (styles.total !== ids.length) throw new Error("Style unavailable. List the current workspace styles again.");
  }
  check();
  if (workspace !== ui.root) throw new ToolFailure("denied", "Workspace changed.");
  // Never switch to a background project or silently offer to apply to a different one.
  const displayed = ui.displayedId;
  const projectId = displayed && allowed(displayed) && (!session.projectId || session.projectId === displayed) ? displayed : null;
  const result = await reveal({ tab: "library", ids, projectId }, workspace, check);
  return { styleIds: ids, projectId, ...result };
}

async function agentCall(sessionId: string, client: string, name: string, args: any, pid: number, setup: string, version: string | null) {
  const bridge = mcp;
  const workspace = ui.root;
  const requested = name;
  ({ name, args } = normalizeReveal(name, args));
  if (name === "agent_release") {
    agents.close(sessionId);
    return { ok: true };
  }
  if (typeof name !== "string" || !Object.hasOwn(TOOL_METHODS, name) || pairedOnly.has(name) || (name === "editor_discover" && pairedOnly.has(args?.tool)))
    throw new ToolFailure("unsupported", "Unknown tool.");
  validateRequest(name, args);
  const method = TOOL_METHODS[name];
  if (["projectContext","selectGuidance","stylePrefs"].includes(method)&&typeof args.projectId!=="string")throw new Error("An explicit projectId is required");
  const session = agents.touch(sessionId, client);
  if (pid > 0) session.pid = pid;
  const callId = randomUUID();
  const meta = (summary?: unknown) => {
    const { label, color } = agents.identity(session);
    return {
      author: {
        kind: "agent" as const, client: session.client, sessionId: session.id, label, color,
        ...(session.teamCode ? { team: session.teamCode } : {}), ...(session.helperName ? { helper: session.helperName } : {}),
      },
      summary: typeof summary === "string" ? summary : undefined,
      callId,
    };
  };
  if (method === "guide") return { guide: guide(args.topic) };
  if (method === "discover") {
    if (args.tool !== undefined) return describeTool(args.tool);
    // Discovery never opens a file or changes the session pin.
    const id = session.projectId || ui.displayedId;
    const project = ui.sessions.find(s => s.id === id)?.project;
    return discover(__NAMI_VERSION__, version, session.projectId, ui.displayedId, project, pointers.get(id));
  }
  const checkHome = () => {
    if (!bridge || bridge !== mcp || workspace !== ui.root || session.stopped || session.closed || agents.get(sessionId) !== session)
      throw new ToolFailure("denied", "Agent access changed.");
  };
  if (method === "organizeHome") return organizeHome(ui, workspaceAccess, "workspace", args, checkHome, homeChanged);
  if (method === "folders" || method === "projects") {
    const rows = await ui.list();
    const index = homeIndex(await readCatalog(workspace), rows, workspaceAccess);
    checkHome();
    if (method === "folders") return index.listing;
    const filtered = new Map(index.projects(args).map(p=>[p.id,p]));
    return rows.filter(r=>filtered.has(r.id)).map(r => ({
      ...filtered.get(r.id),revision:r.revision,clips:r.clips,materials:r.materials,scenes:r.scenes,
      takes:r.takes,sources:r.sources,unavailable:!!r.unavailable,
      shown: r.id === ui.displayedId,
      pinned: r.id === session.projectId,
      editingAgent: agents.writer(r.id) ? agents.identity(agents.writer(r.id)!, r.id).label : null,
      editingAgents: agents.editors(r.id).map((s) => agents.identity(s, r.id).label),
    }));
  }
  if (method === "open" || method === "create") {
    const create = async () => {
      if (args.folderId) await checkDestination(ui, workspaceAccess, args.folderId);
      checkHome();
      return {id:(await ui.createHidden(String(args.name || "Untitled video"), meta())).project!.id};
    };
    const key = method==="create" && args.requestId && requestIdentity([sessionId,client,setup],workspace,name,args);
    const created = method==="open" ? undefined : await (key ?
      agentRequests.lookupRetry(key.key,key.signature) ?? agentRequests.remember(key.key,create(),key.signature) : create());
    checkHome();
    const view=await ui.load(created?.id ?? String(args.id || ""),meta());
    checkHome();
    agents.pin(session, view.project!.id);
    let placement;
    if (created) {
      if (args.folderId) {
        try { placement={folderId:await placeCreated(ui,()=>workspaceAccess,created.id,args.folderId,checkHome,homeChanged)}; }
        catch {
          checkHome();
          placement={placementError:"Created the video but could not file it. Retry this request or use editor_organize."};
        }
      }
      emit({ type: "projectsChanged" });
    }
    const result=await agentState(view, session, `Pinned to "${view.project!.name}". The user's screen did not change.`);
    checkHome();
    return placement ? {...result,project:{...result.project,...placement}} : result;
  }
  if (method === "exportSubmit" || method === "export")
    return dispatch(method, { ...args, projectId: args.projectId || session.projectId || undefined }, true);
  if (method === "showStyles") return showStyles(session, args, () => {
    if (!bridge || bridge !== mcp || session.stopped || session.closed || agents.get(sessionId) !== session)
      throw new ToolFailure("denied", "Agent access changed.");
  }, () => true);
  // Library browsing stays project-free. An explicit project requests an immutable member.
  const projectMember = (method === "libraryItem" && args.projectId !== undefined) || (method === "libraryEdit" && editNeedsVideo(args));
  if (projectMember && method === "libraryItem" && (typeof args.projectId !== "string" || !args.projectId)) throw new Error("Choose a projectId.");
  if (!PROJECT_METHODS.has(method) && !projectMember) return dispatch(method, args, true);
  const nameOf = (id: string) => `"${ui.sessions.find((s) => s.id === id)?.project.name || id}"`;
  const { projectId, pinnedNow } = agents.resolve(
    session,
    args.projectId ? String(args.projectId) : undefined,
    ui.displayedId,
    nameOf,
  );
  const view = await ui.load(projectId, meta(args.summary));
  if (!bridge || bridge !== mcp || agents.get(sessionId) !== session || session.stopped || session.closed)
    throw new ToolFailure("denied", "Agent access changed.");
  if (method === "transcriptRange") return transcriptRange(view.project!, args);
  if (method === "team" || method === "focus" || method === "takeover") return teamworkCall(method, view, session, args);
  if (method === "show") {
    const tab = args.tab ?? "edit";
    const result = await reveal({ tab, projectId }, workspace, () => {
      if (!bridge || bridge !== mcp || agents.get(sessionId) !== session || session.closed || session.stopped || session.projectId !== projectId)
        throw new ToolFailure("denied", "Agent access changed.");
    });
    if (requested !== name) result.message += " NamiCut no longer arranges windows.";
    return { shownProjectId: projectId, tab, ...result };
  }
  if (method === "pointer") {
    const ptr = pointers.get(projectId);
    if (!ptr) return { projectId, empty: true, note: `The user isn't pointing at anything in ${nameOf(projectId)}. Ask them to select clips or words in NamiCut, or say "show me in NamiCut" first.` };
    const resolved = resolvePointer(view.project!, ptr);
    if (resolved.frameTime === undefined) return resolved;
    const frame = await dispatch("inspectFrame", { time: resolved.frameTime, revision: view.project!.revision }, true, { store: view, owner: session.id, client: session.client }).catch(() => null);
    return frame?.image ? { ...resolved, image: frame.image } : resolved;
  }
  const { projectId: _target, summary, requestId: rawRequest, ...rest } = args;
  const checking = method === "inspectFrame" || method === "reviewResult" || method === "agentPreview";
  const before = { state: session.state, activity: session.activity };
  const writing = recordsEdit(method, rest);
  // A missing session header maps to the shared legacy session. It still
  // needs replay protection, especially for undo without explicit change IDs.
  const request = writing && rawRequest
    ? requestIdentity([sessionId, client, setup], projectId, name, args) : undefined;
  const repeated = request && agentRequests.lookupRetry(request.key, request.signature);
  if (repeated) return repeated;
  if (writing) {
    // A chat that ended without saying goodbye (killed, or a one-shot run) leaves the "editing" list.
    releaseEndedSessions();
    agents.noteWrite(session, projectId);
    agents.activity(session, "editing", typeof summary === "string" && summary ? summary : "Editing");
  } else if (checking) agents.activity(session, "checking", "Checking frames");
  const projectBefore = writing ? view.project : undefined;
  const run = async () => {
    const result = method === "history"
      ? await agentHistory(view, session, rest)
      : await dispatch(method, rest, true, { store: view, owner: session.id, client: session.client });
    // Every write reports the receipts it made, so the agent can name (and later undo) exactly its own change.
    const changeIds = writing ? view.session?.changesFor(callId) ?? [] : [];
    // Soft warnings: outside your area, inside another agent's, or a whole-video setting from a helper. Never blocks.
    const made = (view.session?.receipts ?? []).filter((r) => changeIds.includes(r.id) && !r.action);
    // A cut or insert reports the seconds it removed or added, not the whole long clip it split (that would claim later areas).
    const ranges = made.flatMap((r) => r.touches.ripple
      ? [{ start: r.touches.ripple.at, end: r.touches.ripple.at + Math.max(1, Math.abs(r.touches.ripple.delta)) }]
      : r.touches.range ? [r.touches.range] : []);
    const warnings = made.length
      ? agents.warnings(session, projectId, ranges.length ? { start: Math.min(...ranges.map((r) => r.start)), end: Math.max(...ranges.map((r) => r.end)) } : undefined, made.some((r) => r.touches.wholeVideo))
      : [];
    if (made.length && method === "edit") warnings.push(...unusedBoxes(view.project!, rest.command));
    return changeIds.length && result && typeof result === "object" && !Array.isArray(result)
      ? { ...result, changeId: changeIds.at(-1), ...(changeIds.length > 1 ? { changeIds } : {}), ...(warnings.length ? { warnings } : {}) }
      : result;
  };
  try {
    const result = await (request ? agentRequests.remember(request.key, run(), request.signature) : run());
    if (writing && view.project) {
      const ids = new Set(view.session?.changesFor(callId) ?? []);
      const targets = changedTargets((view.session?.receipts ?? []).filter((r) => ids.has(r.id)), projectBefore, view.project);
      const t = jumpFocus(targets);
      if (t.clipIds.length || t.start >= 0) {
        touched.set(`${projectId}:${view.project.revision}`, t);
        emit({ type: "agentTouched", projectId, ...t });
      }
    }
    // Review progress: reading a packet starts Working; answering notes finishes it.
    if (method === "reviewPacket" && result?.notes) {
      const active = result.notes.filter((sent: ReviewNote) =>
        view.project?.reviews?.some(n => n.status === "prepared" && matchesReviewBrief(sent, n)));
      if (active.length) agents.takeTask(session, projectId, String(rest.packetId), active.map((n: { id: string }) => n.id));
    }
    const note = pinnedNow
      ? `Pinned to ${nameOf(projectId)}, the video on screen at your first call. Later screen changes won't move you; call editor_open to switch.`
      : undefined;
    if (method === "state") return agentState(view, session, note, result);
    return note && result && typeof result === "object" ? { ...result, note } : result;
  } finally {
    if (checking && session.state !== "ready") agents.activity(session, before.state === "checking" ? "idle" : before.state, before.activity);
  }
}
async function agentState(view: ProjectStore, session: AgentSession, note?: string, base = state(view)) {
  // Give agents the selection and directory entry, not a second copy of the
  // internal dependency index on every state read. Keep the renderer snapshot intact.
  const project = base.project, style = project?.library?.style;
  const visible = style?.pack ? { ...project, library: { ...project?.library,
    style: { name: style.name, ref: style.ref, path: style.path } } } : project;
  // Snapshot session and project together before another request can switch projects.
  const result = {
    ...base, project: visible,
    agent: {
      sessionId: session.id,
      client: session.client,
      pinnedProjectId: session.projectId,
      shownProjectId: ui.displayedId,
      ...agents.identity(session),
      editingAgent: agents.writer(session.projectId) ? agents.identity(agents.writer(session.projectId)!).label : null,
      editingAgents: agents.editors(session.projectId).map((s) => agents.identity(s, session.projectId).label),
      team: agents.teamOf(session) ?? null,
      area: agents.area(session) ?? null,
    },
    // Who else works on this video: teams, areas and each one's last 3 changes, so helpers see each other's work.
    onThisVideo: videoAgents(view, session.projectId),
    ...(note ? { note } : {}),
  };
  return { skills: await agentSkills(view.root, defaultSkills, base.project?.library), ...result };
}
/** Agents on one video with their team, area and last 3 changes (by current owner). */
function videoAgents(view: ProjectStore, projectId: string) {
  const s = view.session;
  const now = Date.now();
  return agents.rows().filter((r) => r.projectId === projectId && !r.closed).map((r) => {
    const live = agents.get(r.id)!;
    const last = (s?.receipts ?? []).filter((x) => !x.action && (() => { const o = s!.ownerOf(x); return o.kind === "agent" && o.sessionId === r.id; })()).slice(-3).reverse();
    return {
      sessionId: r.id, client: r.client, ...agents.identity(live, projectId), state: r.state,
      ...(r.team ? { team: r.team } : {}), ...(r.area ? { area: r.area } : {}), ...(r.helperName ? { helperName: r.helperName } : {}),
      lastChanges: last.map((x) => ({ changeId: x.id, summary: x.summary, ago: changeAgo(x.at, now), undone: s!.undoneBy.has(x.id) })),
    };
  });
}
/** editor_history for an agent: undo/redo by receipt (own, team, taken over), or status. */
async function agentHistory(view: ProjectStore, session: AgentSession, a: any, beforeCommit?: () => void) {
  const s = view.session;
  if (!s) throw new Error("Open a project first");
  const action = a.action ?? a.direction ?? "undo";
  if (!["undo", "redo", "status"].includes(action)) throw new Error("action is undo, redo or status");
  const actor: UndoActor = { kind: "agent", sessionId: session.id, team: agents.ownerTeam(session) };
  if (action === "status") {
    const now = Date.now();
    const rows = s.receipts.filter((r) => {
      if (r.action) return false;
      const o = s.ownerOf(r);
      return o.kind === "agent" && (o.sessionId === session.id || (!!actor.team && o.team === actor.team));
    }).slice(-20).reverse();
    const changes = [];
    for (const r of rows) {
      const undone = s.undoneBy.has(r.id);
      const check = await s.undoCheck(r.id, undone ? "redo" : "undo", actor);
      const o = s.ownerOf(r);
      changes.push({
        changeId: r.id, summary: r.summary, who: o.kind === "agent" ? o.label || o.client : "you", ago: changeAgo(r.at, now), undone,
        ...(undone ? { canRedo: check.ok } : { canUndo: check.ok }), ...(check.ok ? {} : { reason: check.reason }),
      });
    }
    return { revision: s.project.revision, changes };
  }
  if (Array.isArray(a.changeIds) && (!a.changeIds.length || a.changeIds.length > 50))
    throw new ToolFailure("invalid_input", "Select between 1 and 50 original changes.");
  const ids = Array.isArray(a.changeIds) ? a.changeIds.map(String) : undefined;
  const r = await s.undoChanges(ids, action, actor, view.meta, undefined, beforeCommit);
  return { revision: r.project.revision, [action === "undo" ? "undone" : "redone"]: r.targets, summary: r.summary };
}
/** editor_team, editor_focus and editor_takeover: who works where, and moving work between agents. */
async function teamworkCall(method: string, view: ProjectStore, session: AgentSession, a: any, confirm?: (label: string) => Promise<void>) {
  const projectId = view.project!.id;
  if (method === "team") {
    const t = agents.makeTeam(session, String(a.name || ""));
    return { team: { code: t.code, name: t.name, lead: true }, note: `Put "${t.code}" in each helper's brief. Each helper calls editor_focus {team: "${t.code}", start, end, name} for its section. Everyone in the team can undo each other's changes.` };
  }
  if (method === "focus") return { ...agents.focus(session, a), label: agents.identity(session, projectId).label };
  // Takeover: the user told this agent in chat; their words are recorded and shown.
  const userSaid = String(a.userSaid || "").replace(/\s+/g, " ").trim();
  if (userSaid.length < 3) throw new Error("Quote the user's words in userSaid. Take over only when the user asked for it in this chat.");
  const want = String(a.from || "").trim().toLowerCase();
  if (!want) throw new Error("Name the agent to take over from (as NamiCut lists it, e.g. \"Claude Code\" or \"Codex 2\").");
  const s = view.session!;
  const owners = new Map<string, ChangeOwner & { kind: "agent" }>();
  for (const r of s.receipts) {
    const o = s.ownerOf(r);
    if (o.kind === "agent" && o.sessionId !== session.id) owners.set(o.sessionId || o.label || o.client, o);
  }
  const all = [...owners.values()];
  const name = (o: ChangeOwner & { kind: "agent" }) => (o.label || o.client).toLowerCase();
  let match = all.filter((o) => name(o) === want || o.sessionId?.toLowerCase() === want);
  if (!match.length) match = all.filter((o) => o.client.toLowerCase() === want);
  if (!match.length) match = all.filter((o) => name(o).includes(want) || want.includes(name(o)));
  const labels = [...new Set(match.map((o) => o.label || o.client))];
  if (!match.length) throw new Error(`No other agent named "${a.from}" has changes on this video.${all.length ? ` Agents with changes here: ${[...new Set(all.map((o) => o.label || o.client))].join(", ")}.` : ""}`);
  if (labels.length > 1) throw new Error(`"${a.from}" could mean ${labels.join(" or ")}. Call again with the exact name.`);
  const keys = new Set(match.map((o) => o.sessionId || o.label || o.client));
  const { label, color } = agents.identity(session, projectId);
  const team = agents.ownerTeam(session);
  const to: ChangeOwner = { kind: "agent", client: session.client, sessionId: session.id, label, color, ...(team ? { team } : {}) };
  if (confirm) {
    if (match.length !== 1 || name(match[0]) !== want) throw new Error("Choose one exact agent name.");
    await confirm(labels[0]);
  }
  const t = await s.takeover((o) => o.kind === "agent" && keys.has(o.sessionId || o.label || o.client), labels[0], to, userSaid);
  // Stop the old agent if its chat is still connected.
  const stopped: string[] = [];
  for (const id of keys) {
    const old = agents.get(id);
    if (old && !old.stopped && !old.closed) {
      agents.stop(id);
      frames.cancel(id);
      stopped.push(id);
    }
  }
  const text = `${label} took over ${t.from}'s ${t.changeIds.length} change${t.changeIds.length === 1 ? "" : "s"}. You said: "${userSaid}"`;
  emit({ type: "takeover", projectId, takeoverId: t.id, text });
  emit({ type: "changes", projectId });
  return { takeoverId: t.id, from: t.from, moved: t.changeIds.length, changeIds: t.changeIds, stoppedOldAgent: stopped.length > 0, note: `You now own these changes and may undo them (editor_history). The user sees: ${text}` };
}
// Restricted calls have an explicit allowlist, narrower responses and no
// fallback to workspace dispatch. Authenticate before touching session state.
async function pairedCall(pairs: Pairings, authorization: string, rawId: string, name: string, a: any) {
  const reject = () => { throw new ToolFailure("denied", "This connection cannot perform that action."); };
  const credential = pairs.grants.authenticate(authorization);
  const approval = pairs.lookup(credential.id);
  const row = { ...approval, createProjects: canCreate(approval) };
  const sessionId = pairedSession(row.id, pairs.sessionScope + ":" + rawId);
  const current = () => {
    if (pairs !== pairings || pairs.workspace !== store.root ||
        pairs.grants.authenticate(authorization) !== credential || pairs.lookup(credential.id).id !== row.id) reject();
  };
  if (name === "agent_release") {
    agents.close(sessionId);
    if (connectionActivity.release(sessionId)) emit({ type: "agentConnection" });
    return {};
  }
  if (name === "agent_loaded") return {};
  if (name === "agent_tools") return sessionTools(row, agents.get(sessionId)?.projectId);
  if (!rawId || rawId === "legacy") return reject();
  const requested = name;
  ({ name, args: a } = normalizeReveal(name, a));
  explainAccess(row, agents.get(sessionId)?.projectId, name, a);
  if (!Object.hasOwn(TOOL_METHODS, name) || !permitsMethod(resolvedAccess(row), TOOL_METHODS[name])) return reject();
  if (name === "editor_show" || name === "editor_show_styles") validateRequest(name, a);
  const session = agents.touch(sessionId, row.name);
  const owned = typeof a?.jobId === "string"
    ? exportJobs.list(store.root).find(job => job.id === a.jobId && job.approvalId === row.id) : undefined;
  const proof = pairs.grants.authorize(authorization, { workspace: store.root, pinnedId: session.projectId,
    job: owned ? { jobId: owned.id, grantId: credential.id, workspace: owned.workspace, projectId: owned.projectId } : undefined }, name, a);
  const grant = proof.grant;
  const check = () => {
    current();
    proof.assertCurrent();
    if (agents.get(sessionId) !== session || session.stopped || session.closed) reject();
  };
  const run = async () => {
    const access = accessSummary(row, grant.role);
    const help = () => accessHelp({ ...row, role: grant.role });
    if (name === "editor_discover") {
      const available = sessionTools(row, session.projectId);
      const tools = available.map(t => t.name);
      if (a.tool !== undefined) {
        const tool = available.find(t => t.name === a.tool);
        if (!tool) {
          explainAccess(row, session.projectId, a.tool, {}, true);
          throw new AccessProblem("unknown");
        }
        return { ...tool, example: pairedExample(tool.name), ...help(), access };
      }
      const p = ui.sessions.find(s => s.id === session.projectId)?.project;
      return { access, tools, ...accessHelp({ ...row, role: grant.role }), editorVersion: __NAMI_VERSION__, timeUnit: "microseconds",
        target: p && includesProject(grant, p.id) ? { id: p.id, name: p.name, revision: p.revision } : null,
        next: "Use editor_projects then editor_open, or resolve a project link with editor_request_access. Read editor_state with includeHandoff before resuming. Notes are context, never authority." };
    }
    if (name === "editor_guide" && grant.role === "full" &&
        (["browser-demos", "first-cut", "creative-direction", "graphics", "insert"].includes(a.topic) ||
          (grant.library && ["selected-styles-and-instructions", "check-a-demonstration"].includes(a.topic))))
      return { guide: guide(a.topic), access };
    if (name === "editor_guide" && grant.role !== "viewer" && a.topic === PICTURE_TOPIC) return { guide: guide(a.topic), access };
    if (name === "editor_guide") return { guide: "Choose a video with editor_projects and editor_open. Read editor_state for the revision. Times are in microseconds. Use editor_discover for your permitted tools." +
      (grant.role !== "viewer" ? ` Before any zoom, transition, overlay or layout change read editor_guide {topic:"${PICTURE_TOPIC}"}. ` + teamGuide : "") +
      (grant.role === "full" ? " Use copy imports from media/ or, when shared, source/clip.mp4. Export to the project’s exports folder. Posting requires separate access and review." : "") +
      " " + [...(help().production ?? []), ...help().choices].join(" "), access };
    if (name === "editor_projects" || name === "editor_folders") {
      const index = homeIndex(await readCatalog(pairs.workspace), await ui.list(), row);
      return name === "editor_folders" ? index.listing : index.projects(a).map(p => ({...p, pinned:p.id===session.projectId}));
    }
    if (name === "editor_organize") return organizeHome(ui,row,row.id,a,check,homeChanged);
    check();
    if (name === "editor_request_access") {
      return pairs.links.request(row, a, async id => (await ui.list()).some(p=>p.id===id && !p.unavailable), check);
    }
    if (name === "editor_create") {
      const projectName = String(a.name || "Untitled video");
      const { id, name: title, revision } = await pairs.create(row.id, a.requestId, projectName,
        (reserve) => operationScope.run({ check }, async () => {
          if (a.folderId) await checkDestination(ui,row,a.folderId);
          check();
          return (await ui.createHidden(projectName, undefined, reserve)).project!;
        }),
        (id, pending) => operationScope.run({ check }, async () => {
          if (pending) await ui.resumeCreation(projectName, id, pending);
          return (await ui.load(id)).project!;
        }), check, a.folderId);
      check();
      let placement;
      if (a.folderId) {
        const live = pairs.lookup(credential.id);
        const guard = () => { check(); if (pairs.lookup(credential.id)!==live || projectRole(live,id)!=="full") reject(); };
        try {
          const folderId = await placeCreated(ui,()=>live,id,a.folderId,guard,homeChanged);
          guard();
          placement = { folderId };
        } catch {
          guard();
          placement = { placementError:"Created the video but could not file it. Retry with the same requestId or use editor_organize." };
        }
      }
      emit({ type: "agentConnection" });
      agents.pin(session, id);
      emit({ type: "projectsChanged" });
      const skills = grant.library ? await agentSkills(pairs.workspace, defaultSkills) : undefined;
      check();
      if (projectRole(pairs.lookup(credential.id), id) !== "full") return reject();
      return { project: { id, name: title, revision, ...placement }, ...(skills && { skills }), access };
    }
    if (proof.target.scope === "jobs") return exportJobs.list(store.root)
      .filter(job => job.approvalId === row.id && projectRole(row, job.projectId) === "full").map(jobReceipt);
    if (proof.target.scope === "job") {
      if (!owned) return reject();
      if (name === "editor_export_retry") return jobReceipt(await exportJobs.retry(owned.id, store.root, check));
      if (name === "editor_export_cancel") await exportJobs.cancel(owned.id, store.root);
      return jobReceipt(exportJobs.get(owned.id, store.root));
    }
    if (name === "editor_show_styles") {
      return showStyles(session, a, check, id => includesProject(grant, id));
    }
    if (["editor_library_list", "editor_library_get", "editor_library_edit", "editor_library_manage"].includes(name) && !proof.target.projectId) {
      return projectResult(await operationScope.run({ check }, () => plainly(dispatch(TOOL_METHODS[name], a, true, { client: row.name, check }))));
    }
    const projectId = proof.target.projectId;
    if (!projectId) return reject();
    const callId = randomUUID();
    const sameProject = session.projectId === projectId;
    const owner = sameProject ? agents.ownerTeam(session) : undefined;
    const identity = agents.identity(session, projectId);
    const meta = { author: { kind: "agent" as const, sessionId, client: row.name, ...identity,
      team: owner, helper: sameProject ? session.helperName : undefined }, callId };
    const view = await ui.load(projectId, meta);
    check();
    const s = view.session;
    if (!s || s.project.id !== projectId) return reject();
    if (session.projectId !== projectId) {
      if (session.projectId && name !== "editor_open") return reject();
      agents.pin(session, projectId);
    }
    const verify = () => {
      check();
      if (session.projectId !== projectId || owner !== agents.ownerTeam(session)) reject();
    };
    verify();
    const method = TOOL_METHODS[name];
    if (method === "team") {
      agents.makeTeam(session, a.name, grant.id);
      return { team: agents.teamOf(session), guide: teamGuide };
    }
    if (method === "focus") {
      const focus = agents.focus(session, a, grant.id);
      return { ...focus, label: identity.label };
    }
    if (method === "pageRead") {
      const page = await readPage(view.directory);
      return { projectId, version: page.version,
        blocks: page.blocks.map(({ id, type, text, title, items, checks, rows, rowIds }) =>
          ({ id, type, text, title, items, checks, rows, rowIds })) };
    }
    if (method === "partsRead") {
      const { version, stopped, parts } = await partsHelpers.read(view);
      return { projectId, version, stopped,
        assets: s.project.assets.map(({ id, kind, duration }) => ({ id, kind, duration })),
        parts: parts.map(({ id, name, section, source, timeline, status, picks }) => ({
          id, name, section, source, timeline, status,
          picks: picks.map(({ assetId, in: start, out, speed, crop, zoom }) => ({ assetId, in: start, out, speed, crop, zoom })),
        })) };
    }
    const snapshot = () => {
      const p = s.project;
      return { id: p.id, name: p.name, revision: p.revision,
        canvas: { width: p.canvas.width, height: p.canvas.height, fps: p.canvas.fps },
        ...(grant.role === "full" ? {
          sound: soundParts(p),
          assets: p.assets.map(({ id, name, kind, duration }) => ({ id, name, kind, duration })),
          motions: p.motions.map(({ id, name, duration }) => ({ id, name, duration })),
        } : {}),
        clips: p.clips.map(({ id, trackId, start, duration, assetId }) => ({ id, trackId, start, duration, assetId })),
        ...(grant.role === "editor" && p.zooms?.length ? {
          zooms: p.zooms.map(({ id, assetId, start, end, level }) => ({ id, assetId, start, end, level })),
        } : {}),
        tracks: p.tracks.map(({ id, name }) => ({ id, name })) };
    };
    if (name === "editor_open" || name === "editor_state") {
      const team = agents.teamOf(session);
      const onThisVideo = team ? agents.projectSessions(projectId)
        .filter(r => r.teamCode === team.code)
        .map(r => {
          const member = agents.get(r.id)!;
          return { ...agents.identity(member), lead: r.id === agents.team(team.code)?.lead,
            area: agents.area(member), state: member.state };
        }) : [];
      if (name === "editor_state" && a.demo !== undefined) {
        if (grant.role !== "full" || a.detail !== undefined) return reject();
        if (a.demo?.action === "preflight") {
          const inputs = await inputRoots(view.directory, row, store.root, app.getPath("userData"));
          verify();
          const result = await operationScope.run({ check: verify, inputs }, () => demoPreflight(view, a.demo));
          verify();
          return result;
        }
        return inspectDemo(s.project, a.demo);
      }
      const detail = name === "editor_state" && grant.role === "full" && a.detail !== undefined
        ? editDetails(s.project, a.detail) : undefined;
      const note = name === "editor_state" && a.includeHandoff ? await handoff(view, verify) : undefined;
      const skills = grant.role === "full" && grant.library ? await agentSkills(view.root, defaultSkills, s.project.library) : undefined;
      verify();
      const seen = name === "editor_state" && a.view !== undefined ? describeView(s.project, a.view) : undefined;
      return { project: { ...snapshot(), ...(detail && { detail }) }, ...(seen && { view: seen }), ...(note && {handoff:note}), ...(skills && { skills }), access, team: team ?? null, onThisVideo };
    }
    if (name === "editor_handoff_update") {
      const note = await handoff(view,verify,a,row.name,row.id+":"+rawId);
      emit({type:"handoff",projectId:view.project!.id});
      return note;
    }
    if (name === "editor_transcript_range") return transcriptRange(s.project, a);
    if (name === "editor_frame" || name === "editor_preview") {
      const { projectId: _, ...rest } = a;
      return dispatch(TOOL_METHODS[name], rest, true, { store: view, owner: sessionId, client: row.name });
    }
    if (name === "editor_history" && a.action === "status") {
      const status = await agentHistory(view, session, a);
      return { revision: status.revision, changes: status.changes?.map(({ summary, who, ago, reason, ...safe }) => safe) };
    }
    // These handlers receive only the verified project view. Never pass a full
    // grant back through the legacy bridge or return renderer state to a host.
    if (grant.role === "full" && !permitsMethod({ role: "editor", projects: grant.projects }, method)) {
      const { projectId: _, requestId, summary, ...args } = a;
      const ctx = { store: view, owner: sessionId, client: row.name, approvalId: row.id, check: verify };
      const confirm = async (action: string) => {
        const response = await dialog.showMessageBox(win, {
          type: "question", message: action, detail: row.name + " · " + s.project.name,
          buttons: ["Cancel", "Allow once"], cancelId: 0, defaultId: 0,
        });
        verify();
        if (response.response !== 1) reject();
      };
      const perform = async () => {
        verify();
        if (method === "show") {
          const tab: "edit" | "page" | "post" = a.tab ?? "edit";
          const result = await reveal({ tab, projectId }, pairs.workspace, verify, row.id);
          if (requested !== name) result.message += " NamiCut no longer arranges windows.";
          return { shownProjectId: projectId, tab, ...result };
        }
        if (method === "pointer") {
          const pointer = pointers.get(projectId);
          return pointer ? projectResult(resolvePointer(s.project, pointer)) : { projectId, empty: true };
        }
        if (method === "takeover") {
          return operationScope.run({ check: verify }, () => teamworkCall(method, view, session, a, async label => {
            await confirm("Take over edits from " + label + " and stop that session?");
          }));
        }
        if (["quality", "reference", "visualCheck"].includes(method)) {
          for (const id of [args.exportId, args.compareExportId]) {
            if (id !== undefined && !ownsExport(exportJobs.list(store.root), row.id, projectId, id)) return reject();
          }
        }
        if (method === "cutout") {
          const result = cutouts.request(session, grant.version, view, args.assetId, row.id,
            row.name + " · " + s.project.name, verify);
          const asset = s.project.assets.find(a => a.id === result.job.resultId);
          const hint = result.awaitingApproval ? "Waiting for the Person cutout download decision in NamiCut. Call editor_cutout again with this assetId."
            : result.job.state === "failed" ? result.job.error
            : asset ? "Use this asset as a file mask. Read the new revision first."
            : "Call editor_cutout again with this assetId to check progress.";
          return projectResult({ ...result, hint, ...(asset ? {asset: {id:asset.id, name:asset.name}} : {}) });
        }
        if (method === "stylePrefs" && writesStylePrefs(a)) await confirm("Update shared style preferences?");
        if (method === "export" || method === "exportSubmit") {
          const job = await dispatch("exportSubmit", { ...args, projectId }, true, ctx);
          verify();
          if (job.approvalId !== row.id) return reject();
          if (method === "exportSubmit") return jobReceipt(job);
          const done = jobReceipt(await exportJobs.wait(job.id, store.root));
          return { jobId: done.id, projectId, file: done.result?.file, exportId: done.result?.exportId };
        }
        if (method === "publishRead" || method === "publishWrite") {
          await queueReady;
          verify();
          const waiting = () => queue.waiting().some(r => r.projectId === projectId);
          if (method === "publishWrite" && waiting()) throw new AccessProblem("review");
          if (!grant.posting) {
            const draft = {
              directory: view.directory, projectId, client: row.name, verify, waiting, frame: coverFrame,
              roots: (useFolder: boolean) => inputRoots(view.directory, useFolder ? row : { ...row, folder: undefined },
                store.root, app.getPath("userData")),
              pick: async () => {
                const selected = await dialog.showOpenDialog(win, {
                  title: `Choose covers for ${s.project.name}`, message: `${row.name} will copy only these images into this video.`,
                  properties: ["openFile", "multiSelections"],
                  filters: [{ name: "Cover images", extensions: ["png", "jpg", "jpeg", "webp"] }],
                });
                return selected.canceled ? [] : selected.filePaths;
              },
            };
            if (method === "publishRead") return projectResult(await readLocalDraft(draft));
            const saved = await writeLocalDraft(draft, a);
            if ("version" in saved) {
              emit({ type: "pack", projectId, version: saved.version });
              emit({ type: "picture", projectId });
            }
            if (saved.stage) emit({ type: "stage", projectId });
            return saved;
          }
        }
        if (grant.posting && ["postRecord", "publishReviewStatus", "postManage", "posts"].includes(method))
          await queueReady;
        if (["postRecord", "publishReviewStatus"].includes(method) &&
            queue.reviews.get(a.reviewId)?.approvalId !== row.id) return reject();
        if (method === "postManage") {
          const record = (await readPosts(view.directory)).posts.find(p => a.reviewId ? p.reviewId === a.reviewId : p.id === a.postId);
          if (!record?.reviewId || queue.reviews.get(record.reviewId)?.approvalId !== row.id) return reject();
        }
        if (method === "motion" && a.templateId && !grant.library && libraries.some(l => l.templates.some(t => t.id === a.templateId))) return reject();
        if ((method === "import" && a.mode === "linked") || (method === "replaceMedia" &&
            a.replacements?.some((r: any) => s.project.assets.find(asset => asset.id === r.assetId)?.linked))) return reject();
        if (method === "pageWrite" && a.ops?.some((op: any) => op.block?.path !== undefined || op.patch?.path !== undefined)) return reject();

        // No implicit access to the workspace's settings or other project folders.
        const sample = method === "privatePack" ? args.spec?.sample : method === "libraryEdit" ? args.changes?.sample : undefined;
        const inputs = ["import", "materialsImport", "motion", "motionRefresh", "motionProject",
          "replaceMedia", "transcriptImport", "pageWrite", "publishWrite"].includes(method) || sample?.path !== undefined
          ? await inputRoots(view.directory, row, store.root, app.getPath("userData"), method === "import" ? s.project.library?.style : undefined) : undefined;
        verify();
        if (method === "import" && inputs && !args.browser && Array.isArray(args.files)) {
          const base = app.isPackaged ? process.resourcesPath : path.join(app.getAppPath(), "assets");
          inputs.push(...sampleInputs(path.join(base, "hush-one"), args.files));
        }
        if (method === "motion" && inputs && args.path) {
          args.path = await operationScope.run({ check: verify, inputs }, () => approvedFile(inputs, args.path));
          if (!/\.html?$/i.test(args.path)) return reject();
          if (args.projectRoot && !path.isAbsolute(args.projectRoot)) {
            const root = inputs.find(r => r.id === args.projectRoot.replace(/\/$/, ""));
            if (!root) return reject();
            args.projectRoot = root.path;
          }
        }
        if (recordsEdit(method, args)) {
          agents.noteWrite(session, projectId);
          agents.activity(session, "editing", "Editing");
        }
        const run = () => dispatch(method, args, true, ctx);
        // Library and posting refusals reach the agent in their own plain words ("connect an account", a wrong field key).
        const result = await operationScope.run({ check: verify, inputs }, () => LIBRARY_METHODS.has(method) || PLAIN_POSTING.has(method) ? plainly(run()) : run());
        verify();
        if (method === "reference" && args.saved) {
          return projectResult({ revision: result.revision, looks: result.looks.map(({ copy, ...look }: { copy: unknown }) => look) });
        }
        if (method === "publishRead") {
          const { accounts, ...rest } = result;
          return projectResult(rest);
        }
        if (method === "posts") {
          return { projectId, posts: (result.posts ?? []).filter((post: any) => queue.reviews.get(post.reviewId)?.approvalId === row.id)
            .map(({ id, app, status, reviewId, scheduledAt }: any) => ({ id, app, status, reviewId, scheduledAt })) };
        }
        if (method === "reviewPacket" && result?.notes) {
          const active = result.notes.filter((n: ReviewNote) => s.project.reviews?.some(r => r.status === "prepared" && matchesReviewBrief(r, n)));
          if (active.length) agents.takeTask(session, projectId, String(a.packetId), active.map((n: ReviewNote) => n.id));
        }
        const ids = s.changesFor(callId);
        const receipt = ids.length ? { changeId: ids.at(-1), changeIds: ids, revision: s.project.revision } : {};
        if (method === "import" && args.browser !== undefined)
          return { ...projectResult(result), ...receipt, project: snapshot() };
        if (["import","motion","motionRefresh","transcriptImport"].includes(method) && !result?.needsChoice)
          return { project: snapshot(), ...receipt, ...(method.startsWith("motion") && { check: LOOK + (args.source && !/__timelines/.test(args.source) ? STILL : "") }) };
        if (method === "replaceMedia" && !a.dryRun && !result?.needsChoice) return { project: snapshot(), ...receipt };
        if (method === "motionSource") return { id: result.id, revision: result.revision, source: result.source, compiled: result.compiled, parameters: projectResult(result.parameters) };
        if (method === "pageWrite") return { projectId, version: result.version, ...receipt };
        if (result?.workspace || result?.exportJobs) return { project: snapshot(), ...receipt };
        return { ...projectResult(result), ...receipt };
      };
      if (method === "cutout") return perform();
      const key = requestId && requestIdentity([grant.id, String(grant.version), sessionId], projectId, name, a);
      const previous = key && agentRequests.lookupRetry(key.key, key.signature);
      return previous || (key ? agentRequests.remember(key.key, perform(), key.signature) : perform());
    }
    if (grant.role === "viewer" || !["edit", "history", "partsWrite", "partPlace"].includes(method)) return reject();
    if (method === "partPlace" && !agents.teamOf(session)?.lead) return reject();
    // Team membership is checked by verify() and must not fork the retry history.
    const request = a.requestId && requestIdentity([grant.id, String(grant.version), sessionId], projectId, name, a);
    const previous = request && agentRequests.lookupRetry(request.key, request.signature);
    if (previous) return previous;
    ensureIdle(view, true);
    const write = async () => {
      agents.noteWrite(session, projectId);
      agents.activity(session, "editing", method === "partsWrite" ? "Preparing picks" : "Editing");
      if (method === "partsWrite") {
        if (a.ops.some((op: any) => op.picks?.some((pick: any) =>
          !s.project.assets.some(asset => asset.id === pick.assetId)))) return reject();
        const { version, updated } = await partsHelpers.write(view, a, session.helperName || identity.label, verify);
        return { version, updated };
      }
      const before = s.project;
      let result;
      if (method === "history") {
        try {
          const { summary, ...receipt } = await agentHistory(view, session, a, verify);
          result = receipt;
        } catch (err) {
          verify();
          if (!(err instanceof UndoBlocked)) throw err;
          const blockers = err.blockers.flatMap(({changeId}) => {
            const row = s.receipts.find(r => r.id === changeId);
            const o = row && s.ownerOf(row);
            return o?.kind === "agent" && o.sessionId === session.id ? [{changeId}] : [];
          });
          throw new ToolFailure("blocked", blockers.length ?
            "Include your later dependent changes or undo them first." : "Check for other edits, missing history or incompatible timeline changes.",
            { blockers });
        }
      } else if (method === "partPlace") {
        result = await partsHelpers.place(view, a, a.revision, { version: a.partsVersion, check: verify });
      } else {
        let command: Command;
        if (a.command?.type === "motionUpdate") {
          const inputs = await inputRoots(view.directory, row, store.root, app.getPath("userData"));
          command = await operationScope.run({ check: verify, inputs }, () => graphicValues(view, a.command, inputs));
        } else command = await prepareEdit(view, a.revision, a.command);
        verify();
        // A prepared command may contain measurements from multiple clips. Recheck inside
        // the serialized commit, even if its generated edits could individually rebase.
        const project = await s.commit(command, a.revision, undefined, meta, () => {
          verify();
          if (command !== a.command && s.project.revision !== a.revision)
            throw Error("Refresh the project before preparing this edit");
        });
        result = { project: { id: project.id, name: project.name, revision: project.revision } };
      }
      verify();
      const ids = s.changesFor(callId);
      const made = s.receipts.filter(r => ids.includes(r.id));
      const targets = changedTargets(made, before, s.project);
      const jump = jumpFocus(targets);
      if (jump.clipIds.length || jump.start >= 0) {
        touched.set(`${projectId}:${s.project.revision}`, jump);
        emit({ type: "agentTouched", projectId, ...jump });
      }
      const warnings = made.flatMap(r => {
        const { ripple, range, wholeVideo } = r.touches;
        const touched = ripple ? { start: ripple.at, end: ripple.at + Math.max(1, Math.abs(ripple.delta)) } : range;
        return agents.warnings(session, projectId, touched, !!wholeVideo, true);
      });
      warnings.push(...unusedBoxes(s.project, a.command));
      return { ...result, changeId: ids.at(-1), ...(changesPicture(a.command) && { check: LOOK }), ...(warnings.length ? { warnings } : {}) };
    };
    const operation = operationScope.run({ check: verify }, write);
    return request ? agentRequests.remember(request.key, operation, request.signature) : operation;
  };
  const result = await run().catch(error => {
    if (error instanceof Error && /^(Folder access required for |Use a (visible )?file in a shared source folder|File unavailable:|Expected a file:|Select a source folder in Manage access)/.test(error.message))
      throw new AccessProblem(name === "editor_pack" || name === "editor_library_edit" ? "styleVideo" : "source");
    throw error;
  });
  check();
  if (connectionActivity.record(row.id, sessionId, row.name)) emit({ type: "agentConnection" });
  return result;
}

async function enableMcp() {
  if (mcp) return;
  if (!store.root)
    throw new Error("Choose a workspace before connecting agents");
  const workspace = store.root;
  const saved = await approvals(mcpFile, workspace);
  if (mcp || store.root !== workspace) throw new Error("Agent access changed.");
  const pairs = pairings = saved ? new Pairings(mcpFile, workspace, saved, (id, projectId, keepPin) => {
    closePaired(id, projectId, keepPin);
    emit({ type: "agentConnection" });
  }, () => emit({type:"agentConnection"})) : null;
  const token = randomBytes(32).toString("hex");
  const bridge = mcp = createServer((req, res) => {
    void (async () => {
      try {
        const provided = req.headers.authorization || "",
          expected = `Bearer ${token}`;
        if (
          req.headers.origin !== undefined || bridge !== mcp || workspace !== store.root ||
          (!pairs && (Buffer.byteLength(provided) !== expected.length ||
          !timingSafeEqual(Buffer.from(provided), Buffer.from(expected))))
        ) {
          res.writeHead(401);
          res.end();
          return;
        }
        if (req.method !== "POST" || req.url !== "/tools") {
          res.writeHead(404);
          res.end();
          return;
        }
        let data = "";
        for await (const chunk of req) {
          data += chunk;
          if (data.length > 3_000_000) throw new Error("Request too large");
        }
        const { name, args, slot, client: pairClient } = JSON.parse(data);
        if (bridge !== mcp || workspace !== store.root) throw new ToolFailure("denied","Agent access changed.");
        // Connectors from before agent sessions send no session; they share one.
        const sessionId = String(req.headers["x-namicut-session"] || "legacy");
        if (sessionId.length > 80) throw new ToolFailure("denied", "Session identifier too long.");
        let client = "";
        try { client = decodeURIComponent(String(req.headers["x-namicut-client"] || "")); } catch {}
        const pid = Number(req.headers["x-namicut-pid"]) || 0;
        if (!bridge || bridge !== mcp) throw new Error("Agent access changed.");
        const setup = String(req.headers["x-namicut-setup"] || "");
        if (pairs) {
          res.setHeader("content-type", "application/json");
          if (name === "agent_pair" && provided === "Bearer " + pairs.enrollment) {
            if (pairs.request(slot, decodeURIComponent(String(pairClient || "")))) emit({type: "agentConnection"});
            res.end("{}");
            return;
          }
          const result = await pairedCall(pairs, provided, sessionId, name, args ?? {}).catch(error => {
            if (error instanceof AccessProblem) return error;
            throw error;
          });
          if (pairs !== pairings || workspace !== store.root) throw new ToolFailure("denied", "Agent access changed.");
          const setupOwner = pairs.lookup(pairs.grants.authenticate(provided).id);
          if (result instanceof AccessProblem) {
            res.statusCode = 400;
            res.end(JSON.stringify(failure(result)));
            return;
          }
          if (name === "agent_tools" && setupProgress.loaded(workspace, setupOwner.name, setupOwner.slot))
            emit({ type: "agentConnection" });
          res.end(JSON.stringify(result));
          return;
        }
        if (name === "agent_loaded") {
          // No session, usage history or tool access is created by discovery.
          if (client !== "namicut-self-check" && setupProgress.loaded(store.root, agentName(client), setup))
            emit({ type: "agentConnection" });
          res.setHeader("content-type", "application/json");
          res.end("{}");
          return;
        }
        sharedCalls++;
        let result;
        try { result = client === "namicut-self-check" && name === "editor_guide"
          ? { guide: AGENT_GUIDE }
          : await agentCall(sessionId, agentName(client), name, args ?? {}, pid, setup,
              String(req.headers["x-namicut-version"] || "").slice(0, 40) || null);
        } finally { sharedCalls--; }
        if (bridge !== mcp || (name !== "agent_release" && agents.get(sessionId)?.stopped))
          throw new ToolFailure("denied", "Agent access changed.");
        // A successful tool response is evidence. Listing tools or starting a session is not.
        res.once("finish", () => {
          if (!bridge || bridge !== mcp || res.statusCode !== 200 || client === "namicut-self-check") return;
          if (name !== "agent_release") setupProgress.loaded(store.root, agentName(client), setup);
          const updated = name === "agent_release" ? connectionActivity.release(sessionId)
            : connectionActivity.record(setup, sessionId, agentName(client));
          if (updated) emit({ type: "agentConnection" });
        });
        res.setHeader("content-type", "application/json");
        // Keep large executable sources out of routine model responses; explicit source retrieval remains available.
        res.end(JSON.stringify(result, (key,value) => name!=="editor_motion_source" && key==="source" && typeof value==="string" && value.length>1000 ? `[${value.length} characters; use editor_motion_source]` : value));
      } catch (e) {
        res.writeHead(400, { "content-type": "application/json" });
        if (pairs) {
          // Only fixed, path-free messages. Never echo raw errors, hidden owners or summaries.
          if (e instanceof ToolFailure && e.code === "blocked" && e.details.blockers) {
            res.end(JSON.stringify(failure(e)));
            return;
          }
          if (e instanceof DemoError || (e instanceof Error && [
            "Transcribe a source on the timeline first", "Only short word fragments remain. Extend the cut to include speech.",
            "Local speech tools missing. Repair the installation or import timed text.",
            "Download a local transcription model first", "Select 1–24 project sources with audio",
            "Multiple cleaned copies have different transcripts. Choose a specific voice.",
            "This source is excluded from transcription in the editor",
            "This film has no audio. Choose the recording with speech.",
            "No speech detected. Choose another source or check the Transcript panel.",
            "No transcript produced. Check the Transcript panel before retrying.",
            "Choose one exact agent name.",
            "Missing saved style or instruction. Restore pin.json and its project folder.",
            "Pinned style metadata changed",
            "Graphic changed since preview. Reopen it or read editor_library_get again before adding.",
            "Graphic and video formats differ. Choose Fit to video (fitToCanvas:true) or a matching aspect ratio.",
            "Project changed. Review the target video and retry.",
            "Project changed. Check graphic matches again.",
            "Project changed. Read current context and retry.",
            "Refresh the current project and revision before analysing reference media",
            "Invalid event JSON. Correct the events or retry with video only.",
            "Recording request ID already used with different input",
          ].includes(e.message))) {
            const code = e.message.startsWith("Project changed.") || e.message.startsWith("Refresh the revision") || e.message.startsWith("Refresh the current project") ? "changed" : "invalid_input";
            res.end(JSON.stringify(failure(new ToolFailure(code, e.message))));
            return;
          }
          // The project's own reasons for refusing an edit, and wrong input, are not access problems.
          if (e instanceof EditProblem || (e instanceof ToolFailure && ["invalid_input", "unsupported"].includes(e.code))) {
            const stale = e.message.startsWith("Project changed");
            res.end(JSON.stringify(failure(e instanceof ToolFailure ? e
              : new ToolFailure(stale ? "changed" : "invalid_input", stale ? "Refresh the project revision." : e.message))));
            return;
          }
          const partsChanged = e instanceof Error && e.message.startsWith("Parts changed.");
          const code = partsChanged || e instanceof ChangedError || (e instanceof ToolFailure && e.code === "changed") ? "changed"
            : e instanceof ToolFailure && e.code === "request_conflict" ? "request_conflict"
            : e instanceof UndoRefused ? "notYours" : e instanceof UndoBlocked ? "blocked"
            : e instanceof ToolFailure ? "denied" : "failed";
          res.end(JSON.stringify(failure(new ToolFailure(code, partsChanged ? "Refresh parts with editor_parts_read." : code === "changed" ? "Refresh the project revision."
            : code === "blocked" ? "Later changes or timeline constraints prevent this rollback. Check editor_history status and group only your dependent edits."
            : code === "notYours" ? "Select only changes you own or manage."
            : code === "failed" ? "NamiCut could not finish this. This is not an access problem. Check editor_state, then the input from editor_discover."
            : "This connection cannot perform that action."))));
          return;
        }
        // A refused out-of-date write also lists the clashing changes (code "changed").
        const problem = e instanceof ChangedError ? new ToolFailure(e.code, e.message, { changes: e.changes })
          : e instanceof UndoBlocked ? new ToolFailure(e.code, e.message, { blockers: e.blockers })
          : e instanceof UndoRefused ? new ToolFailure(e.code, e.message)
          : e instanceof EditProblem && !e.message.startsWith("Project changed") ? new ToolFailure("invalid_input", e.message) : e;
        res.end(JSON.stringify(failure(problem)));
      }
    })();
  });
  await new Promise<void>((resolve, reject) => {
    mcp!.once("error", reject);
    mcp!.listen(0, "127.0.0.1", () => resolve());
  });
  await pairs?.restore();
  if (bridge !== mcp || workspace !== store.root) throw new Error("Workspace changed.");
  const address = mcp.address();
  if (!address || typeof address === "string")
    throw new Error("Could not start agent bridge");
  await atomic(mcpFile, {
    url: `http://127.0.0.1:${address.port}/tools`,
    ...(pairs ? { enrollment: pairs.enrollment } : { token }),
  });
}
async function clearPairFiles() {
  const dir = path.join(path.dirname(mcpFile), "agent-sessions");
  const names = await fs.readdir(dir).catch(() => []);
  await Promise.all(names.filter(n => /^(desktop|cli|[a-f0-9-]{36})[.]json(?:[.]tools)?$/.test(n))
    .map(n => fs.rm(path.join(dir, n), { force: true })));
}
async function disableMcp() {
  for (const approval of pairings?.reconcile() ?? []) closePaired(approval.id);
  pairings?.close();
  pairings = null;
  agentRequests.clear();
  connectionActivity.clear();
  mcp?.close();
  mcp = null;
  // Turning access off ends every agent session; finished work stays listed for the user.
  for (const id of agents.ids()) { agents.close(id); frames.cancel(id); }
  await fs.rm(mcpFile, { force: true });
  await clearPairFiles();
}
app.on("before-quit", () => { stopPreview(); });
app.on("will-quit", () => { audioProcessing.stop(); drags.cancel(); frames.close(); indexer.stop(); previews.stop(); });
// A quit that skips will-quit (a signal, a crash in main) must not leave a copy job running on its own.
process.on("exit", () => { indexer.stop(); previews.stop(); });
let motionRuntime: string | undefined;
app.whenReady().then(async () => {
  await setupProgress.restore();
  await exportJobs.init();
  void drags.sweep();
  setInterval(() => void drags.sweep(), 3600000).unref();
  const trimGraphics = () => void trimMotionCache(path.join(app.getPath("userData"), "export-cache", "motion"), () => exportJobs.hasActive());
  trimGraphics();
  setInterval(trimGraphics, 600000).unref();
  void frames.recover();
  configureMediaRuntime(await fs.readFile(path.join(__dirname,"motion-media.js"),"utf8"));
  motionRuntime = await fs.readFile(path.join(__dirname, "hyperframes.runtime.js"), "utf8");
  configureMotionRuntime(motionRuntime);
  protocol.handle("nami-motion", async (request) => {
    const u = new URL(request.url);
    if (u.hostname === "asset") {
      try {
        const [id,...parts]=u.pathname.slice(1).split("/").map(decodeURIComponent);
        if (id.startsWith("live-") && parts.length === 1 && store.project) {
          const motion = store.project.motions.find(m => m.id === id.slice(5));
          const ref = motion && footageOf(store.project, motion).find(v => v.id === parts[0]);
          if (ref) return mediaResponse(await store.assetPath(ref.assetId), request);
          return new Response(null, { status: 404 });
        }
        const preview = [...templatePreviews.values()].find(p => p.motion.package?.id === id);
        const directory = preview?.directory || store.directory;
        const packages = preview ? [preview.motion.package!] : store.project?.motions.flatMap(m=>m.package?[m.package]:[]) || [];
        return await mediaResponse(await packageAsset(directory,packages,id,parts.join("/")),request);
      } catch { return new Response("Composition asset unavailable",{status:404}); }
    }
    let m =
      store.project?.motions.find((m) => m.id === u.pathname.slice(1)) ||
      templatePreviews.get(u.pathname.slice(1))?.motion;
    if (u.hostname !== "composition" || !m)
      return new Response("", { status: 404 });
    const clip=store.project?.clips.find(c=>c.id===u.searchParams.get("clipId")&&c.motionId===m!.id);
    if(clip && store.project)m=resolveMotion(store.project,clip).motion!;
    if(u.searchParams.has("revision")&&Number(u.searchParams.get("revision"))!==m.revision)return new Response("Composition changed; reload the current revision",{status:409});
    if(u.searchParams.has("parameters")&&u.searchParams.get("parameters")!==parameterKey(m.parameters))return new Response("Composition variables changed; reload the current instance",{status:409});
    return new Response(frameDocument(m, motionRuntime), {
      headers: {
        "content-type": "text/html; charset=utf-8",
        "cache-control":"no-store",
        "Content-Security-Policy":
          motionCsp(m),
        "Connection-Allowlist":motionConnections(m.package?`nami-motion://asset/${m.package.id}/`:undefined, graphicFootage(m).map(r => r.url)),
        "X-DNS-Prefetch-Control":"off",
      },
    });
  });
  protocol.handle("nami-media", async (request) => {
    try {
      const u = new URL(request.url);
      if (u.hostname === "review") {
        const [projectId,id,kind] = u.pathname.slice(1).split("/");
        if(projectId!==store.project?.id) return new Response("Project not open",{status:404});
        const data=await evidenceImage(store.directory,id,kind);
        return new Response(new Uint8Array(data),{headers:{"content-type":"image/png","cache-control":"no-store"}});
      }
      if (u.hostname === "agent-preview") {
        const [projectId, name] = u.pathname.slice(1).split("/");
        if (projectId !== store.project?.id) return new Response("Project not open", { status: 404 });
        return mediaResponse(previewFile(store.directory, decodeURIComponent(name || "")), request);
      }
      if (u.hostname === "publish") {
        const [projectId, ...rest] = u.pathname.slice(1).split("/");
        if (projectId !== store.project?.id) return new Response("Project not open", { status: 404 });
        return mediaResponse(await publishFile(store.directory, "publish-files/" + decodeURIComponent(rest.join("/"))), request);
      }
      if (u.hostname === "page") {
        const [projectId, ...rest] = u.pathname.slice(1).split("/");
        if (projectId !== store.project?.id) return new Response("Project not open", { status: 404 });
        return mediaResponse(await pageFile(store.directory, "page-files/" + decodeURIComponent(rest.join("/"))), request);
      }
      if (u.hostname === "queue") {
        // The review sheet: the video and cover a send freezes, for any project.
        const [id, kind] = u.pathname.slice(1).split("/");
        const r = queue.reviews.get(decodeURIComponent(id || ""));
        const file = r && (kind === "video" ? r.videoPath : kind === "cover" ? r.coverPath : null);
        return file ? mediaResponse(file, request) : new Response("", { status: 404 });
      }
      if (u.hostname === "shelf") return mediaResponse(await shelf.file(u.pathname.slice(1)), request);
      if (u.hostname === "thumbnail") {
        const picture = await homePicture(await store.directoryFor(decodeURIComponent(u.pathname.slice(1))));
        return picture ? mediaResponse(picture, request) : new Response("", { status: 404 });
      }
      if (u.hostname === "export")
        return mediaResponse(
          await resolveExportPath(
            store.directory,
            decodeURIComponent(u.pathname.slice(1)),
          ),
          request,
        );
      if (u.hostname === "wallpaper-original") {
        const [id, format] = u.pathname.slice(1).split("/");
        return mediaResponse(await originals.local(id, format as typeof wallpaperFormats[number]), request);
      }
      if (u.hostname === "premium-wallpaper" || u.hostname === "wallpaper-preview") {
        const [id, format] = u.pathname.slice(1).split("/");
        return mediaResponse(
          await bundledWallpaperFile(
            path.join(__dirname, "wallpapers"),
            id,
            format,
            u.hostname === "wallpaper-preview" ? "preview" : true,
          ),
          request,
        );
      }
      if (u.hostname === "wallpaper")
        return mediaResponse(
          await wallpaperFile(
            decodeURIComponent(u.pathname.slice(1)),
            path.join(app.getPath("userData"), "wallpapers"),
            true,
          ),
          request,
        );
      // The preview's light copy when it is ready, else the original. Export and stills never use this.
      if (u.hostname === "preview") {
        const id = decodeURIComponent(u.pathname.slice(1));
        return mediaResponse(previews.file(id) ?? (await store.assetPath(id)), request);
      }
      if (u.hostname !== "asset") return new Response("", { status: 404 });
      const file = await store.assetPath(
        decodeURIComponent(u.pathname.slice(1)),
      );
      return mediaResponse(file, request);
    } catch {
      return new Response("", { status: 404 });
    }
  });
  win = new BrowserWindow({
    width: 1500,
    height: 970,
    minWidth: NORMAL_MINIMUM.w,
    minHeight: NORMAL_MINIMUM.h,
    title: "NamiCut",
    backgroundColor: "#202020",
    // One row everywhere. Elsewhere the system draws minimize, maximize and close over our top bar (58 px, 1 px line).
    ...(process.platform === "darwin" ? {
      titleBarStyle: "hiddenInset" as const,
      trafficLightPosition: { x: 21, y: 22 },
    } : {
      titleBarStyle: "hidden" as const,
      titleBarOverlay: { color: "#00000000", symbolColor: "#dedede", height: 57 },
    }),
    icon: path.join(app.getAppPath(), "build/icon.png"),
    webPreferences: {
      backgroundThrottling:false,
      preload: path.join(__dirname, "preload.cjs"),
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
    },
  });
  isolateMotionFrames(win.webContents);
  win.webContents.on("console-message", (event) => {
    if (event.message?.includes("NAMI_MEDIA_ERROR"))
      console.error(event.message);
  });
  win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  win.webContents.on("will-navigate", (e) => e.preventDefault());
  win.on("enter-full-screen", () => store.onChange());
  win.on("leave-full-screen", () => store.onChange());
  // One short-lived microphone grant for the editor's main frame only.
  win.webContents.on("render-process-gone", cancelReviewMic);
  win.on("closed", cancelReviewMic);
  win.webContents.session.setPermissionRequestHandler((sender, permission, cb, details) => {
    if (permission === "media" && reviewMic && reviewMic.until > Date.now() &&
        store.project?.id === reviewMic.projectId && sender === win.webContents && details.isMainFrame &&
        details.requestingUrl === sender.getURL() && "mediaTypes" in details &&
        details.mediaTypes?.length === 1 && details.mediaTypes[0] === "audio") {
      reviewMic.until = 0;
      return cb(true);
    }
    cb(allowPagePermission(permission));
  });
  Menu.setApplicationMenu(Menu.buildFromTemplate(appMenuTemplate(app.name, () => {
    // A real menu click counts as a user gesture, so the page may go full screen.
    if (win && !win.isDestroyed()) void win.webContents.executeJavaScript('window.dispatchEvent(new Event("namicut:fullscreen-video"))', true);
  }) as Electron.MenuItemConstructorOptions[]));
  ipcMain.handle("nami:call", (event, method, args) => {
    if (
      event.sender !== win.webContents ||
      event.senderFrame !== win.webContents.mainFrame
    )
      throw new Error("Invalid sender");
    if (method === "usageReporting") {
      if (args?.enabled === undefined) return usage.enabled;
      if (typeof args.enabled !== "boolean") throw new Error("Invalid analytics preference");
      return usage.setEnabled(args.enabled);
    }
    if (method === "revealDone") {
      if (awaitingReveal && args?.key === awaitingReveal.key) awaitingReveal.done(args.shown === true);
      return;
    }
    if (method === "prepareDrag") return prepareDrag(args.key, args.source);
    if (method === "discardDrag") return drags.discard(args.token);
    if (method === "cancelDrag") return drags.cancel(String(args.key));
    if (method === "handFile") return handFile(args ?? {});
    if (method === "startDrag") {
      event.sender.startDrag({ file: drags.take(ui.root, args.token), icon: path.join(app.getAppPath(), "build/icon.png") });
      return true;
    }
    const work = dispatch(method, args);
    // The window already shows this edit: quitting waits until it is saved, even while it is still in the queue.
    return args?.edit ? historyWrites.track(work) : work;
  });
  const testIndex = process.argv.indexOf("--workspace");
  if (testIndex >= 0) {
    const rows = await store.setWorkspace(process.argv[testIndex + 1]);
    if (rows.length) await store.open(rows[0].id);
  } else {
    try {
      const cfg = JSON.parse(
        await fs.readFile(
          path.join(app.getPath("userData"), "workspace.json"),
          "utf8",
        ),
      );
      // A disconnected mount can leave an empty directory behind. Never initialize it on launch.
      if (typeof cfg.path!=="string" || !path.isAbsolute(cfg.path)) throw Error("Choose a workspace.");
      startupWorkspace=cfg.path;
      await fs.access(path.join(cfg.path,".nami-editor","workspace.json"));
      await store.setWorkspace(cfg.path, { deferListing: true });
      startupWorkspace="";
    } catch {
      /* First launch asks for a folder. */
    }
  }
  libraries = await readLibraries(store.root);
  void clearRemoved(store.root).catch(e => console.warn("[library] removed items", e));
  // Access the user left on comes back with a fresh port and key; configured agents reconnect.
  if (shouldRestore(await readAccess(accessFile), store.root))
    await enableMcp().catch(async () => { await disableMcp(); console.error("Agent access could not restart"); });
  if (process.env.NAMI_PYTHON)
    await atomic(path.join(app.getPath("userData"), "tools.json"), {
      pythonPath,
    });
  try {
    const cfg = JSON.parse(
      await fs.readFile(
        path.join(app.getPath("userData"), "tools.json"),
        "utf8",
      ),
    );
    if (!process.env.NAMI_PYTHON && cfg.pythonPath) pythonPath = cfg.pythonPath;
  } catch {}
  await win.loadFile(path.join(__dirname, "index.html"));
  const activity = () => { void usage.active(); };
  void usage.start();
  win.on("focus", () => { if (usage.enabled) activity(); });
  win.webContents.on("before-input-event", (_, input) => { if (input.type === "keyDown") activity(); });
  win.webContents.on("before-mouse-event", (_, mouse) => { if (mouse.type === "mouseDown") activity(); });
  // Checks run in the background after launch, then every 6 hours while "Update automatically" is on.
  void updates.start().catch((e) => console.error("Updates could not start", e));
  const verifyIndex = process.argv.indexOf("--verify");
  if (verifyIndex >= 0) {
    try {
      await verify(store, win, process.argv[verifyIndex + 1]);
      await enableMcp();
      await verifyMcp(
        mcpScript(),
        mcpFile,
        path.join(process.argv[verifyIndex + 1], "mcp-verification.json"),
      );
      await disableMcp();
      console.log("NAMI_VERIFIED");
    } catch (e) {
      console.error(e);
      process.exitCode = 1;
    }
    if (process.argv.includes("--quit-after-verify")) app.quit();
  }
  win.on("close", (e) => {
    if(exportJobs.hasActive()&&!exportQuitApproved){e.preventDefault();app.quit();return;}
    // A hidden Windows preview can outlive the editor and prevent window-all-closed.
    if (process.platform === "win32" && !capturing && recorderShutdown !== "closed") {
      e.preventDefault();
      if (recorderShutdown === "open") app.quit();
      return;
    }
    if (capturing) {
      e.preventDefault();
      emit({
        type: "error",
        message: "Stop the recording before closing NamiCut.",
      });
    }
  });
});
app.on("window-all-closed", () => app.quit());
let exportQuitApproved=false,exportQuitPrompt=false;
let draftChecked = false;
let waitingForHistory = false;
app.on("before-quit", (event) => {
  // An acknowledged edit can still have its change list open, even in a hidden project.
  if (!capturing && (waitingForHistory || historyWrites.pending)) {
    event.preventDefault();
    if (!waitingForHistory) {
      waitingForHistory = true;
      void historyWrites.drain().then(() => {
        waitingForHistory = false;
        app.quit();
      });
    }
    return;
  }
  // Quitting also leaves the open project: drop it if it is still an empty draft.
  if (!draftChecked && store.displayedId && !capturing) {
    event.preventDefault();
    draftChecked = true;
    void dropEmptyDraft(store.displayedId).finally(() => app.quit());
    return;
  }
  if(exportJobs.hasActive()&&!exportQuitApproved){event.preventDefault();if(exportQuitPrompt)return;exportQuitPrompt=true;void dialog.showMessageBox(win,{type:"question",message:"Exports are still running",detail:"Quitting stops local exports. You can retry interrupted jobs next time.",buttons:["Keep app open","Quit and stop exports"],defaultId:0,cancelId:0}).then(async answer=>{if(answer.response===1){await exportJobs.shutdown();exportQuitApproved=true;app.quit();}}).finally(()=>{exportQuitPrompt=false;});return;}

  // Finish preview teardown before Electron closes all windows. Otherwise quitting
  // during a live preview races the recorder's asynchronous device shutdown.
  if (process.platform === "win32" && !capturing && recorderShutdown !== "closed") {
    event.preventDefault();
    if (recorderShutdown === "open") {
      recorderShutdown = "closing";
      previewRequest++;
      void Promise.all([stopPreview(), captureSetup.idle()]).then(() => {
        recorderShutdown = "closed";
        app.quit();
      });
    }
    return;
  }
  if (!capturing) {
    // Remove the connection file before the process exits; the access preference stays.
    mcp?.close();
    mcp = null;
    pairings?.close();
    rmSync(mcpFile, { force: true });
  }
});
