import {
  readDelivery,
  recordExport,
  setFinalExport,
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
  modelStatus,
  downloadModel,
  cancelTranscription,
  transcribeLocal,
  repairTranscriptTiming,
} from "./transcription";
import {
  pickDesktop,
  showRecorderBar,
  closeRecorderBar,
  recorderEvent,
} from "./capture-windows";
import {
  app,
  BrowserWindow,
  dialog,
  ipcMain,
  protocol,
  shell,
  clipboard,
} from "electron";
import { promises as fs } from "node:fs";
import path from "node:path";
import { spawn, ChildProcessWithoutNullStreams } from "node:child_process";
import { createServer, Server } from "node:http";
import { randomBytes, timingSafeEqual } from "node:crypto";
import { createInterface } from "node:readline";
import {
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
  run,
} from "../../packages/project-core/store";
import {
  readLibraries,
  connectLibrary,
  loadTemplate,
  Library,
} from "../../packages/motion/library";
import {
  template,
  TEMPLATES,
  frameDocument,
} from "../../packages/motion/index";
import { verifyMcp } from "../../scripts/mcp-verify";
import { verify } from "../../scripts/verify";
import { exportProject } from "../../packages/motion/export";

import { waveform } from "../../packages/project-core/waveform";
app.setName("Nami Editor");
const templatePreviews = new Map<string, Motion>();
let preview: ChildProcessWithoutNullStreams | null = null;
let previewGeneration = 0;
let previewRequest = 0;
let previewStopping: Promise<void> = Promise.resolve();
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
protocol.registerSchemesAsPrivileged([
  {
    scheme: "nami-media",
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      stream: true,
    },
  },
  { scheme: "nami-motion", privileges: { standard: true, secure: true } },
]);
let libraries: Library[] = [];
let pythonPath = process.env.NAMI_PYTHON || "/usr/bin/python3";
const store = new ProjectStore();
let win: BrowserWindow;
let capture: ChildProcessWithoutNullStreams | null = null;
let capturing = false,
  captureDirectory = "",
  captureProject = "",
  captureRevision = 0;
let busy = "";
let mcp: Server | null = null;
let mcpFile = "";
function emit(event: unknown) {
  if (win && !win.isDestroyed()) win.webContents.send("nami:event", event);
}
store.onChange = () => emit({ type: "state", state: state() });
function state() {
  return {
    project: store.snapshot(),
    workspace: store.root,
    projectDirectory: store.directory,
    canUndo: store.past.length > 0,
    canRedo: store.future.length > 0,
    capturing,
    busy,
    mcpEnabled: !!mcp,
    mcpCommand: mcp ? `node "${mcpScript()}" --connection "${mcpFile}"` : "",
    templates: [...TEMPLATES, ...libraries.flatMap((l) => l.templates)],
    libraries,
    pythonPath,
    capabilities: {
      timeUnit: "microseconds",
      speed: {
        min: 0.25,
        max: 4,
        command: "speed",
        preserves: "source interval; timeline length changes",
      },
      crop: "normalized source rectangle",
      layout:
        "Timed layouts: layoutAdd {layout:{id?,name?,start,duration,screen?:{rect,crop?,fit?,appearance?,visible?},camera?:same,background?,backdrop?,wallpaperId?,backgroundAssetId?}}; layoutUpdate {id,value,resetBackground?}; layoutBackgroundReset {id} clears section overrides to inherit canvas; layoutSplit {id,at}; layoutDuplicate {id,start?}; layoutRemove {id}. Non-overlapping intervals, integer microseconds. Uncovered ranges use base canvas/clip settings. Nullable wallpaperId/backgroundAssetId clear those background sources.",
      recording: "human-controlled desktop selection",
      transcription: "local word timestamps",
      scenes:
        "scene {name,id?}; useTake {takeId,start?} adds another independent linked take without replacing existing clips; moveTake {takeId,direction:earlier|later} reorders adjacent non-overlapping takes",
      captions:
        "captions {assetId?,assetIds?,wordsPerCaption?}; caption {id,value:{text?,start?,duration?}}; removeCaption {id}; captionsEnabled {enabled}. Caption times are timeline microseconds.",
      overlayTracks:
        "overlayTrack {name?}; editor_add_motion accepts trackId; patch accepts trackId",
      linkedEditing:
        "Recordings link sources by instance. Split, timing trims, moves, duplicate, speed and delete expand linked clips. link {ids,linked} groups or unlinks. wordText {id,text} corrects words without changing timing. cutWords accepts source word IDs or clipId-wordId occurrence keys.",
      trackControls:
        "track {id,value:{name?,muted?,hidden?},index?}; removeTrack {id} removes an overlay lane and clips, preserving original sources.",
      appearance:
        "patch accepts appearance {shape:rectangle|circle|rounded,frame:none|window|browser|macbook|iphone|ipad|android,padding:0..0.2,shadow:0..1,cornerRadius:0..0.5} and transition {kind:fade|slide-left|slide-right|slide-up|slide-down|wipe-left|wipe-right,duration:microseconds}; these are entrance effects. canvas.backdrop:solid|dusk|sand|forest|graphite.",
      audioTracks:
        "microphone and system audio are separate synchronized lanes",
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
function ensureIdle() {
  if (capturing || busy)
    throw new Error("Finish the current recording or export first");
}
async function job<T>(name: string, fn: () => Promise<T>) {
  ensureIdle();
  busy = name;
  store.onChange();
  try {
    return await fn();
  } finally {
    busy = "";
    store.onChange();
  }
}
async function addMotion(a: any) {
  const linked = libraries
    .flatMap((l) => l.templates)
    .find((t) => t.id === a.templateId);
  const motion: Motion = linked
    ? await loadTemplate(linked)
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
      : template(a.templateId || "clear-title");
  return store.commit(
    { type: "motion", motion, start: a.start || 0, trackId: a.trackId },
    a.revision,
  );
}
async function dispatch(
  method: string,
  a: any = {},
  agent = false,
): Promise<any> {
  switch (method) {
    case "delivery":
      if (!store.project) throw new Error("Open a project");
      return readDelivery(store.directory);
    case "setFinalExport":
      ensureIdle();
      if (!store.project || store.project.id !== a.projectId)
        throw new Error("Project changed");
      return setFinalExport(store.directory, a.id);
    case "revealExport":
      if (agent) throw new Error("Show files in the editor");
      shell.showItemInFolder(await resolveExportPath(store.directory, a.id));
      return;
    case "wallpapers":
      return installedWallpapers();
    case "importBackground": {
      if (agent) throw new Error("Choose background images in the editor");
      ensureIdle();
      if (!store.project) throw new Error("Open a project");
      const id = store.project.id,
        revision = store.project.revision;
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
              extensions: ["png", "jpg", "jpeg", "webp", "heic"],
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
      return { assetId: asset?.id, state: state() };
    }
    case "repairTranscript": {
      ensureIdle();
      if (!store.project) throw new Error("Open a project");
      const id = store.project.id,
        revision = store.project.revision;
      const words = store.project.transcript.filter(
        (w) => w.assetId === a.assetId,
      );
      const file = await store.assetPath(a.assetId);
      await job("Checking speech timing…", async () => {
        const result = await repairTranscriptTiming(
          file,
          words,
          path.join(store.directory, ".cache"),
          (message) => {
            busy = message;
            store.onChange();
          },
        );
        if (store.project?.id !== id) throw new Error("Project changed");
        await store.commit(
          {
            type: "transcript",
            assetId: a.assetId,
            words: result.words,
            analysis: result.analysis,
          },
          revision,
        );
      });
      return state();
    }
    case "models":
      if (agent) throw new Error("Manage models in the app");
      return modelStatus();
    case "modelDownload":
      if (agent) throw new Error("Download models in the app");
      return downloadModel(a.id, emit);
    case "transcriptionCancel":
      if (agent) throw new Error("Cancel in the app");
      cancelTranscription();
      return true;
    case "layouts": {
      const file = path.join(store.root, ".nami-editor/layouts.json");
      if (!(await fs.lstat(file).catch(() => null))) return [];
      return JSON.parse(
        await fs.readFile(await confined(store.root, file), "utf8"),
      );
    }
    case "layoutBackground": {
      if (agent) throw new Error("Choose saved layouts in the editor");
      ensureIdle();
      const rows = await dispatch("layouts");
      const row = rows.find((r: any) => r.name === a.name);
      if (!row?.backgroundFile) throw new Error("Saved background not found");
      const file = await confined(
        store.root,
        path.resolve(store.root, row.backgroundFile),
      );
      const previous = new Set(store.project!.assets.map((v) => v.id));
      await store.importFiles([file], store.project!.revision, {
        insert: false,
      });
      return {
        assetId: store.project!.assets.find((v) => !previous.has(v.id))?.id,
        state: state(),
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
      if (a.layout?.backgroundAssetId) {
        const source = await store.assetPath(a.layout.backgroundAssetId);
        const target = path.join(folder, "layout-assets");
        await fs.mkdir(target, { recursive: true });
        await confined(store.root, target);
        const destination = path.join(target, uid() + path.extname(source));
        await fs.copyFile(source, destination);
        backgroundFile = path.relative(store.root, destination);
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
        backgroundFile,
        name,
        screen: a.layout?.screen || screen || { x: 0, y: 0, width: 1, height: 1 },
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
      ensureIdle();
      previewRequest++;
      await stopPreview();
      const sources = JSON.parse(await run(helper(), ["sources"]));
      return pickDesktop(
        win,
        sources,
        ["area", "window", "display"].includes(a.mode) ? a.mode : "area",
      );
    }
    case "waveform": {
      const asset = store.project?.assets.find((v) => v.id === a.assetId);
      if (!asset?.hasAudio) return [];
      const directory = store.directory;
      return waveform(
        await store.assetPath(asset.id),
        directory,
        asset.duration,
      );
    }
    case "previewStop":
      if (agent) throw new Error("Preview is controlled in the app");
      previewRequest++;
      await stopPreview();
      return true;
    case "preview": {
      if (agent) throw new Error("Preview is controlled in the app");
      ensureIdle();
      const request = ++previewRequest;
      await stopPreview();
      if (request !== previewRequest) return false;
      const generation = previewGeneration;
      const child = spawn(helper(), [], { stdio: ["pipe", "pipe", "pipe"] });
      preview = child;
      let errors = "";
      child.stderr.on("data", (d) => (errors = (errors + d).slice(-1000)));
      createInterface({ input: child.stdout }).on("line", (line) => {
        if (generation !== previewGeneration) return;
        try {
          const event = JSON.parse(line);
          emit({ type: "preview", ...event });
        } catch {}
      });
      child.on("error", (e) => {
        if (generation === previewGeneration)
          emit({ type: "preview", event: "error", message: e.message });
      });
      child.on("close", (code) => {
        if (generation === previewGeneration && code)
          emit({
            type: "preview",
            event: "error",
            message: errors || "Preview stopped. Select the source again.",
          });
      });
      child.stdin.write(
        JSON.stringify({
          ...a,
          action: "start",
          preview: true,
          excludePid: process.pid,
          directory: "/tmp",
        }) + "\n",
      );
      return true;
    }
    case "templatePreview": {
      const linked = libraries
        .flatMap((l) => l.templates)
        .find((t) => t.id === a.id);
      const motion = linked ? await loadTemplate(linked) : template(a.id);
      templatePreviews.set(motion.id, motion);
      if (templatePreviews.size > 100)
        templatePreviews.delete(templatePreviews.keys().next().value!);
      return motion;
    }
    case "saveTemplate": {
      if (agent) throw new Error("Save a template in the app");
      const motion = store.project?.motions.find((m) => m.id === a.id);
      if (!motion) throw new Error("Select a motion clip first");
      const result = await dialog.showOpenDialog(win, {
        title: "Save reusable template in folder",
        properties: ["openDirectory", "createDirectory"],
      });
      if (result.canceled) return state();
      const parent = result.filePaths[0];
      const folder = path.join(
        parent,
        `${motion.name.replace(/[^a-z0-9-]/gi, "-")}-${uid().slice(0, 8)}`,
      );
      await fs.mkdir(folder, { recursive: true });
      await fs.writeFile(path.join(folder, "index.html"), motion.source);
      await atomic(path.join(folder, "template.json"), {
        name: motion.name,
        engine: motion.engine,
        version: "1.0.0",
        entry: "index.html",
        parameters: motion.parameters,
        durationSeconds: motion.duration / 1e6,
      });
      await connectLibrary(store.root, parent);
      libraries = await readLibraries(store.root);
      return state();
    }
    case "agentConfig": {
      if (agent) throw new Error("Connection settings are local UI only");
      if (!mcp) throw new Error("Enable agent access first");
      const args = [mcpScript(), "--connection", mcpFile];
      const quote = (s: string) => "'" + s.replace(/'/g, "'\\''") + "'";
      const value =
        a.client === "claude"
          ? `claude mcp add --scope user --transport stdio nami-editor -- node ${args.map(quote).join(" ")}`
          : a.client === "codex"
            ? `codex mcp add nami-editor -- node ${args.map(quote).join(" ")}`
            : JSON.stringify(
                { mcpServers: { "nami-editor": { command: "node", args } } },
                null,
                2,
              );
      if (a.copy) clipboard.writeText(value);
      return value;
    }
    case "state":
      return state();
    case "catalog":
      return store.root
        ? readCatalog(store.root)
        : { folders: [], projects: {} };
    case "organize": {
      ensureIdle();
      if (!store.root) throw new Error("Choose a workspace first");
      return store.exclusive(async () => {
        const catalog = updateCatalog(
          await readCatalog(store.root),
          a,
          (await store.list()).map((p) => p.id),
        );
        await saveCatalog(store.root, catalog);
        return catalog;
      });
    }
    case "projectAction": {
      ensureIdle();
      if (agent) throw new Error("Manage project files in the app");
      if (!store.root) throw new Error("Choose a workspace first");
      if (a.folderId && a.type === "reveal") {
        await shell.openPath(
          await confined(
            store.root,
            path.join(store.root, "Nami Editor Projects"),
          ),
        );
        return state();
      }
      if (!(await store.list()).some((p) => p.id === a.id))
        throw new Error("Project not found");
      const dir = await confined(
        store.root,
        path.join(store.root, "Nami Editor Projects", a.id),
      );
      if (a.type === "reveal") {
        await shell.openPath(dir);
        return state();
      }
      if (a.type !== "rename") throw new Error("Unknown project action");
      if (store.project?.id === a.id)
        await store.commit(
          { type: "rename", name: String(a.name || "") },
          store.project!.revision,
        );
      else
        await store.exclusive(async () => {
          const file = await confined(
            store.root,
            path.join(dir, "project.nami.json"),
          );
          const project = JSON.parse(await fs.readFile(file, "utf8"));
          const { apply } = await import("../../packages/project-core/index");
          await atomic(
            file,
            apply(
              project,
              { type: "rename", name: String(a.name || "") },
              project.revision,
            ),
          );
        });
      store.onChange();
      return state();
    }
    case "projects":
      return store.list();
    case "workspace": {
      if (agent) throw new Error("Choose a workspace in the app");
      ensureIdle();
      const result = await dialog.showOpenDialog(win, {
        title: "Choose your content workspace",
        properties: ["openDirectory", "createDirectory"],
      });
      if (result.canceled) return state();
      await store.setWorkspace(result.filePaths[0]);
      libraries = await readLibraries(store.root);
      await atomic(path.join(app.getPath("userData"), "workspace.json"), {
        path: store.root,
      });
      return state();
    }
    case "create":
      ensureIdle();
      await store.create(String(a.name || "Untitled video"));
      return state();
    case "open":
      ensureIdle();
      await store.open(a.id);
      return state();
    case "edit":
      ensureIdle();
      if (agent && ["import", "transcript", "motion"].includes(a.command?.type))
        throw new Error("Use the dedicated import or motion tool");
      await store.commit(a.command as Command, a.revision);
      return state();
    case "history":
      ensureIdle();
      if (!["undo", "redo"].includes(a.direction))
        throw new Error("Invalid history direction");
      await store.history(a.direction, a.revision);
      return state();
    case "import": {
      ensureIdle();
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
        if (result.canceled) return state();
        files = result.filePaths;
      }
      if (!Array.isArray(files) || !files.length || files.length > 100)
        throw new Error("Choose 1 to 100 files");
      await job("Importing media…", () =>
        store.importFiles(files, a.revision, { trusted: !agent }),
      );
      return state();
    }
    case "motion":
      ensureIdle();
      await addMotion(a);
      return state();
    case "library": {
      if (agent) throw new Error("Connect folders in the app");
      if (!store.root) throw new Error("Choose a workspace first");
      const result = await dialog.showOpenDialog(win, {
        title: "Connect a template or brand folder",
        properties: ["openDirectory"],
      });
      if (!result.canceled) {
        await connectLibrary(store.root, result.filePaths[0]);
        libraries = await readLibraries(store.root);
        store.onChange();
      }
      return state();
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
      return state();
    }
    case "sources":
      if (agent) throw new Error("Select recording sources in the app");
      return JSON.parse((await run(helper(), ["sources"])).trim());
    case "capture": {
      if (agent) throw new Error("Start recording in the app");
      ensureIdle();
      if (!store.project) throw new Error("Create a project first");
      previewRequest++;
      await stopPreview();
      captureDirectory = path.join(store.directory, "recordings", uid());
      await fs.mkdir(captureDirectory, { recursive: true });
      captureProject = store.project.id;
      captureRevision = store.project.revision;
      capture = spawn(helper(), [], { stdio: ["pipe", "pipe", "pipe"] });
      capturing = true;
      store.onChange();
      const child = capture;
      showRecorderBar((action) => {
        if (capture === child)
          child.stdin.write(JSON.stringify({ action }) + "\n");
      });
      let errors = "";
      child.stderr.on("data", (d) => (errors = (errors + d).slice(-2000)));
      const lines = createInterface({ input: child.stdout });
      let stopped = false;
      lines.on("line", (line) => {
        void (async () => {
          try {
            const e = JSON.parse(line);
            emit({ type: "capture", ...e });
            recorderEvent(e);
            if (e.event === "recording") win.minimize();
            if (e.event === "stopped") {
              stopped = true;
              closeRecorderBar();
              win.restore();
              win.show();
              win.focus();
              capturing = false;
              capture = null;
              const files = e.files.filter((f: any) => f.frames > 0);
              const offsets = Object.fromEntries(
                files.map((f: any) => [f.name, Math.max(0, f.offset)]),
              );
              if (store.project?.id !== captureProject)
                throw new Error(
                  "Recording saved, but project changed. Import it from the recordings folder.",
                );
              if (files.length)
                await job("Saving take…", () =>
                  store.importFiles(
                    files.map((f: any) => path.join(captureDirectory, f.name)),
                    captureRevision,
                    {
                      takeId: uid(),
                      sceneId: a.sceneId,
                      offsets,
                      durations: Object.fromEntries(
                        files
                          .filter(
                            (f: any) => f.audioRate > 0 && f.audioSamples > 0,
                          )
                          .map((f: any) => [
                            f.name,
                            ticks(f.audioSamples / f.audioRate),
                          ]),
                      ),
                      trusted: true,
                    },
                  ),
                );
              store.onChange();
              const take = store.project?.takes.at(-1);
              const last = store.project?.clips
                .filter((c) => files.some((f: any) => c.name === f.name))
                .at(-1);
              emit({
                type: "takeReady",
                id: last?.id || "",
                time: last?.start || 0,
                sceneId: take?.sceneId,
              });
            }
          } catch (e) {
            emit({ type: "error", message: String(e) });
          }
        })();
      });
      child.on("error", (e) => {
        closeRecorderBar();
        win.restore();
        win.show();
        capturing = false;
        capture = null;
        store.onChange();
        emit({ type: "error", message: e.message });
      });
      child.on("exit", (code) => {
        if (capture === child) {
          closeRecorderBar();
          win.restore();
          win.show();
          capturing = false;
          capture = null;
          store.onChange();
          if (!stopped)
            emit({
              type: "error",
              message: `Recorder stopped (${code}). Files remain in the project's recordings folder. ${errors}`,
            });
        }
      });
      child.stdin.write(
        JSON.stringify({
          ...a,
          excludePid: process.pid,
          action: "start",
          directory: captureDirectory,
        }) + "\n",
      );
      return state();
    }
    case "captureControl":
      if (agent || !capture || !["pause", "resume", "stop"].includes(a.action))
        throw new Error("No active recording");
      capture.stdin.write(JSON.stringify({ action: a.action }) + "\n");
      return state();
    case "export": {
      if (!store.project || store.project.revision !== a.revision)
        throw new Error("Project changed. Refresh before exporting");
      const p = store.snapshot()!,
        d = store.directory;
      const result = await job("Preparing export…", async () => {
        const file = await exportProject(p, d, (text) => {
          busy = text;
          store.onChange();
        });
        const delivery = await recordExport(d, {
          path: file,
          revision: p.revision,
          duration: duration(p),
          width: p.canvas.width + (p.canvas.width % 2),
          height: p.canvas.height + (p.canvas.height % 2),
          fps: p.canvas.fps,
        });
        return { file, delivery, projectId: p.id };
      });
      if (!agent) shell.showItemInFolder(result.file);
      return { ...result, state: state() };
    }
    case "transcriptImport": {
      if (agent) throw new Error("Use the editor transcript importer");
      ensureIdle();
      const result = await dialog.showOpenDialog(win, {
        title: "Import word-timed transcript JSON",
        properties: ["openFile"],
        filters: [{ name: "Transcript JSON", extensions: ["json"] }],
      });
      if (result.canceled) return state();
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
      return state();
    }
    case "transcribe": {
      if (agent) throw new Error("Run transcription in the editor");
      if (!store.project) throw new Error("Open a project");
      const id = store.project.id;
      const file = await store.assetPath(a.assetId),
        revision = store.project.revision;
      await job("Transcribing locally…", async () => {
        const entries = await transcribeLocal(
          file,
          a.modelId || "small",
          path.join(store.directory, ".cache"),
          (message) => {
            busy = message;
            store.onChange();
          },
        );
        if (store.project?.id !== id) throw new Error("Project changed");
        await store.commit(
          {
            type: "transcript",
            assetId: a.assetId,
            analysis: entries.analysis,
            words: entries.words.map((w: any) => ({
              id: uid(),
              assetId: a.assetId,
              text: w.text,
              start: ticks(w.start),
              end: ticks(w.end),
            })),
          },
          revision,
        );
      });
      return state();
    }
    case "reveal":
      if (agent) throw new Error("Not available");
      if (store.directory)
        shell.showItemInFolder(path.join(store.directory, "project.nami.json"));
      return;
    case "mcp":
      if (agent) throw new Error("Enable agent access in the app");
      if (a.enabled) await enableMcp();
      else await disableMcp();
      store.onChange();
      return state();
    default:
      throw new Error("Unknown editor operation");
  }
}
async function enableMcp() {
  if (mcp) return;
  if (!store.root)
    throw new Error("Choose a workspace before connecting agents");
  const token = randomBytes(32).toString("hex");
  mcp = createServer((req, res) => {
    void (async () => {
      try {
        const provided = req.headers.authorization || "",
          expected = `Bearer ${token}`;
        if (
          req.headers.origin ||
          provided.length !== expected.length ||
          !timingSafeEqual(Buffer.from(provided), Buffer.from(expected))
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
        const { name, args } = JSON.parse(data);
        const mapping: Record<string, string> = {
          editor_state: "state",
          editor_projects: "projects",
          editor_create: "create",
          editor_open: "open",
          editor_import: "import",
          editor_edit: "edit",
          editor_add_motion: "motion",
          editor_history: "history",
          editor_export: "export",
        };
        if (!mapping[name]) throw new Error("Unknown tool");
        const result = await dispatch(mapping[name], args, true);
        res.setHeader("content-type", "application/json");
        res.end(JSON.stringify(result));
      } catch (e) {
        res.writeHead(400, { "content-type": "application/json" });
        res.end(
          JSON.stringify({ error: e instanceof Error ? e.message : String(e) }),
        );
      }
    })();
  });
  await new Promise<void>((resolve, reject) => {
    mcp!.once("error", reject);
    mcp!.listen(0, "127.0.0.1", () => resolve());
  });
  const address = mcp.address();
  if (!address || typeof address === "string")
    throw new Error("Could not start agent bridge");
  mcpFile = path.join(app.getPath("userData"), "mcp-connection.json");
  await atomic(mcpFile, {
    url: `http://127.0.0.1:${address.port}/tools`,
    token,
  });
}
async function disableMcp() {
  mcp?.close();
  mcp = null;
  if (mcpFile) await fs.rm(mcpFile, { force: true });
}
app.on("before-quit", () => stopPreview());
app.whenReady().then(async () => {
  protocol.handle("nami-motion", (request) => {
    const u = new URL(request.url);
    const m =
      store.project?.motions.find((m) => m.id === u.pathname.slice(1)) ||
      templatePreviews.get(u.pathname.slice(1));
    if (u.hostname !== "composition" || !m)
      return new Response("", { status: 404 });
    return new Response(frameDocument(m), {
      headers: {
        "content-type": "text/html; charset=utf-8",
        "Content-Security-Policy":
          "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; font-src data:; connect-src 'none'; frame-src 'none'; form-action 'none'; base-uri 'none'",
      },
    });
  });
  protocol.handle("nami-media", async (request) => {
    try {
      const u = new URL(request.url);
      if (u.hostname === "export")
        return mediaResponse(
          await resolveExportPath(
            store.directory,
            decodeURIComponent(u.pathname.slice(1)),
          ),
          request,
        );
      if (u.hostname === "wallpaper")
        return mediaResponse(
          await wallpaperFile(
            decodeURIComponent(u.pathname.slice(1)),
            path.join(app.getPath("userData"), "wallpapers"),
            true,
          ),
          request,
        );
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
    minWidth: 1080,
    minHeight: 700,
    title: "Nami Editor",
    backgroundColor: "#202020",
    titleBarStyle: "hiddenInset",
    trafficLightPosition: { x: 18, y: 20 },
    icon: path.join(app.getAppPath(), "build/icon.png"),
    webPreferences: {
      preload: path.join(__dirname, "preload.cjs"),
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
    },
  });
  win.webContents.on("console-message", (event) => {
    if (event.message?.includes("NAMI_MEDIA_ERROR"))
      console.error(event.message);
  });
  win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  win.webContents.on("will-navigate", (e) => e.preventDefault());
  win.webContents.session.setPermissionRequestHandler((_w, _p, cb) =>
    cb(false),
  );
  ipcMain.handle("nami:call", (event, method, args) => {
    if (
      event.sender !== win.webContents ||
      event.senderFrame !== win.webContents.mainFrame
    )
      throw new Error("Invalid sender");
    return dispatch(method, args);
  });
  const testIndex = process.argv.indexOf("--workspace");
  if (testIndex >= 0) {
    await store.setWorkspace(process.argv[testIndex + 1]);
    const rows = await store.list();
    if (rows.length) await store.open(rows[0].id);
  } else {
    try {
      const cfg = JSON.parse(
        await fs.readFile(
          path.join(app.getPath("userData"), "workspace.json"),
          "utf8",
        ),
      );
      await store.setWorkspace(cfg.path);
    } catch {
      /* First launch asks for a folder. */
    }
  }
  libraries = await readLibraries(store.root);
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
    if (capturing) {
      e.preventDefault();
      emit({
        type: "error",
        message: "Stop the recording before closing Nami Editor.",
      });
    }
  });
});
app.on("window-all-closed", () => app.quit());
app.on("before-quit", () => {
  if (!capturing) void disableMcp();
});
