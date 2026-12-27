import { app, BrowserWindow, desktopCapturer, screen, session } from "electron";
import { spawn } from "node:child_process";
import { EventEmitter } from "node:events";
import { promises as fs } from "node:fs";
import path from "node:path";
import { createInterface } from "node:readline";
import { PassThrough, Writable } from "node:stream";
import { validRegion } from "../../packages/project-core/capture-selection";
import type { CursorFileV2 } from "../../packages/project-core/cursor-data";
import { run } from "../../packages/project-core/store";
import { finishTrack, segmentName, type Track } from "./windows-tracks";

function geometry() {
  return path.join(app.isPackaged ? path.join(process.resourcesPath, "app.asar.unpacked", "dist") : __dirname, "nami-geometry.exe");
}

async function desktop() {
  const [sources, rows] = await Promise.all([
    desktopCapturer.getSources({ types: ["screen", "window"], thumbnailSize: { width: 0, height: 0 } }),
    run(geometry(), []),
  ]);
  const byId = new Map(sources.filter(s => s.id.startsWith("window:"))
    .map(source => [Number(source.id.split(":")[1]), source]));
  const windows = rows.trim().split(/\r?\n/).flatMap(line => {
    const [id, pid, x, y, width, height] = line.split(" ").map(Number);
    const source = byId.get(id);
    if (!source || pid === process.pid || width < 50 || height < 50) return [];
    const bounds = screen.screenToDipRect(null, { x, y, width, height });
    return [{ id, pid, name: source.name, x: bounds.x, y: bounds.y, width, height,
      logicalWidth: bounds.width, logicalHeight: bounds.height, pixelScale: width / bounds.width }];
  });
  const displays = screen.getAllDisplays().map(({ id, label, bounds, scaleFactor }, i) => ({
    id, name: label || "Display " + (i + 1), x: bounds.x, y: bounds.y,
    logicalWidth: bounds.width, logicalHeight: bounds.height, pixelScale: scaleFactor,
    width: Math.round(bounds.width * scaleFactor), height: Math.round(bounds.height * scaleFactor),
  }));
  return { windows, displays, sources };
}

type Device = { kind: string; id: string; name: string };
let active: BrowserWindow | undefined;
let selected: Electron.DesktopCapturerSource | undefined;
let loopback = false;
function recorderWindow() {
  // Nonpersistent, shared only among recorder windows so device IDs survive rediscovery.
  const ses = session.fromPartition("namicut-windows-recorder");
  const w = new BrowserWindow({ show: false, skipTaskbar: true, webPreferences: {
    session: ses, sandbox: true, contextIsolation: true, nodeIntegration: false,
    preload: path.join(__dirname, "windows-media.cjs"), backgroundThrottling: false,
  } });
  w.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  w.webContents.on("will-navigate", e => e.preventDefault());
  const owns = (wc: Electron.WebContents | null) => !!active && !active.isDestroyed() && wc === active.webContents;
  // The discovery window needs device labels and IDs but cannot request an input stream.
  ses.setPermissionCheckHandler((wc, permission) =>
    (permission === "media" && (owns(wc) || (!w.isDestroyed() && wc === w.webContents))) ||
    (permission === "display-capture" && owns(wc) && !!selected));
  ses.setPermissionRequestHandler((wc, permission, callback) => callback(owns(wc) &&
    (permission === "media" || (permission === "display-capture" && !!selected))));
  ses.setDisplayMediaRequestHandler((request, callback) => {
    if (!active || active.isDestroyed() || request.frame !== active.webContents.mainFrame ||
        !selected || !request.videoRequested || request.audioRequested !== loopback) return callback(null);
    const video = selected;
    selected = undefined;
    callback({ video, ...(loopback ? { audio: "loopback" as const } : {}) });
  });
  return w;
}

export async function windowsSources() {
  const w = active || recorderWindow();
  const own = w !== active;
  try {
    if (own) await w.loadFile(path.join(__dirname, "windows-media.html"));
    const devices: Device[] = await w.webContents.executeJavaScript("window.recorder.devices()");
    const list = (kind: string, name: string) => devices.filter(d => d.kind === kind && d.id && d.id !== "communications")
      .map((d, i) => ({ id: d.id, name: d.name || name + " " + (i + 1) }));
    const { displays, windows, desktopError } = await desktop().then(d => ({ ...d, desktopError: "" }),
      error => ({ displays: [], windows: [], desktopError: String(error) }));
    return { displays, windows, desktopError, applications: [], cameras: list("videoinput", "Camera"),
      microphones: list("audioinput", "Microphone") };
  } finally {
    if (own && !w.isDestroyed()) w.destroy();
  }
}

function pointer(windowId: number, area: Electron.Rectangle) {
  const { x, y, width, height } = area;
  const child = spawn(geometry(), [windowId, x, y, width, height].map(String), { windowsHide: true });
  const data: CursorFileV2 = { version: 2, baked: true, area, moves: [], clicks: [], keys: [] };
  let down = false, pending = false, lost = false, start = 0, elapsed = 0;
  child.on("error", () => { lost = true; });
  child.stdin.on("error", () => { lost = true; });
  child.on("close", () => { lost = true; });
  const timer = setInterval(() => {
    if (start && !pending && !lost) { pending = true; child.stdin.write("sample\n"); }
  }, 33);
  createInterface({ input: child.stdout }).on("line", line => {
    pending = false;
    if (!start || line === "-") { down = false; return; }
    const [px, py, w, h, pressed] = line.split(" ").map(Number);
    if (!(w > 0 && h > 0)) return;
    const point = { t: elapsed + Math.round((performance.now() - start) * 1000), x: px / w, y: py / h };
    data.moves.push(point);
    if (pressed && !down) data.clicks.push(point);
    down = !!pressed;
  });
  return {
    start() { start = performance.now(); },
    pause() { start = 0; },
    advance(duration: number) { elapsed += duration; },
    stop() { clearInterval(timer); child.stdin.end(); return { data, lost }; },
  };
}

// Keep the line-oriented helper contract shared with the Mac take importer.
export class WindowsRecorder extends EventEmitter {
  readonly stdout = new PassThrough();
  readonly stderr = new PassThrough();
  readonly stdin = new Writable({ write: (chunk, _encoding, done) => {
    try {
      const message = JSON.parse(chunk.toString());
      if (message.action === "start") void this.start(message).catch(error => this.fail(error));
      else if (message.action === "stop" && !this.ready) this.kill();
      else this.window?.webContents.send("recorder:control", message);
      done();
    } catch (error) { done(error as Error); }
  } });
  exitCode: number | null = null;
  private window?: BrowserWindow;
  private ready = false;
  private pointer?: ReturnType<typeof pointer>;
  private finishing = false;
  private send(event: object) { this.stdout.write(JSON.stringify(event) + "\n"); }
  private fail(error: unknown) {
    if (this.exitCode !== null) return;
    this.send({ event: "error", message: String(error) + (this.finishing ? " Raw segments remain in the project's recordings folder." : "") });
    this.kill();
  }
  kill() {
    if (this.exitCode !== null) return false;
    this.exitCode = 0;
    this.pointer?.stop();
    if (active === this.window) { active = undefined; selected = undefined; loopback = false; }
    if (this.window && !this.window.isDestroyed()) this.window.destroy();
    this.stdout.end();
    this.stderr.end();
    this.stdin.destroy();
    setImmediate(() => this.emit("close", 0));
    return true;
  }
  private async start(request: any) {
    if (active) throw Error("A recording session is already open");
    if (!["window", "display", "camera", "audio"].includes(request.kind)) throw Error("Choose a recording source");
    if (request.systemAudioAppPid) throw Error("Windows supports system sound from all apps only");
    const w = this.window = active = recorderWindow();
    const wc = w.webContents;
    const { directory, fps, preview } = request;
    // Discovery and acquisition must not leave the main editor hidden indefinitely.
    const startup = setTimeout(() => this.fail("Recording source timed out"), 30000);
    this.once("close", () => clearTimeout(startup));
    const durations: number[] = [];
    const roles = new Set<Track>();
    let area: Electron.Rectangle | undefined;
    let region;
    const targetWindow = request.kind === "window";
    if (targetWindow || request.kind === "display") {
      const { displays, windows, sources } = await desktop();
      if (w.isDestroyed()) return;
      const target = (targetWindow ? windows : displays).find(d => d.id === request.sourceId);
      selected = sources.find(s => targetWindow ? s.id.startsWith("window:" + request.sourceId + ":")
        : s.id.startsWith("screen:") && s.display_id === String(request.sourceId));
      if (!selected && !targetWindow && displays.length === 1) {
        const monitors = sources.filter(s => s.id.startsWith("screen:"));
        if (monitors.length === 1 && !monitors[0].display_id) selected = monitors[0];
      }
      if (!target || !selected) throw Error("Selected window or display is no longer available");
      const { logicalWidth: width, logicalHeight: height } = target;
      const r = request.region || { x: 0, y: 0, width, height };
      if (request.region && (targetWindow || !validRegion(r, width, height))) throw Error("Invalid capture area");
      region = { x: r.x / width, y: r.y / height, width: r.width / width, height: r.height / height };
      area = screen.dipToScreenRect(null, { x: target.x + r.x, y: target.y + r.y, width: r.width, height: r.height });
      roles.add("screen");
    }
    if (request.cameraId) roles.add("camera");
    if (request.microphone) roles.add("microphone");
    if (request.systemAudio) roles.add("system");
    loopback = !!request.systemAudio;
    // Preview closes stdin with the stop command. Let the media window release
    // its devices and meters before destroying it. stopPreview bounds this wait.
    if (!preview) this.stdin.once("finish", () => this.kill());
    wc.once("render-process-gone", () => this.fail("Recorder closed unexpectedly"));
    wc.ipc.handle("recorder:write", async (e, role: Track, index: number, bytes: ArrayBuffer) => {
      if (preview || e.senderFrame !== wc.mainFrame || !roles.has(role) || index !== durations.length ||
          !(bytes instanceof ArrayBuffer) || bytes.byteLength > 64 * 1024 ** 2) throw Error("Invalid recording data");
      await fs.appendFile(path.join(directory, segmentName(role, index)), Buffer.from(bytes));
    });
    wc.ipc.handle("recorder:segment", async (e, index: number, duration: number) => {
      if (preview || e.senderFrame !== wc.mainFrame || index !== durations.length ||
          !Number.isSafeInteger(duration) || duration <= 0) throw Error("Invalid recording interval");
      durations.push(duration);
      this.pointer?.advance(duration);
      await fs.writeFile(path.join(directory, "interval-" + index + ".json"),
        JSON.stringify({ duration, fps, roles: [...roles] }), { flag: "wx" });
    });
    wc.ipc.on("recorder:event", (e, event) => {
      if (e.senderFrame !== wc.mainFrame || this.finishing || this.exitCode !== null) return;
      if (["preview-ready", "recording", "finalize"].includes(event.event)) clearTimeout(startup);
      if (event.event === "fatal") return this.fail(event.message);
      if (event.event === "finalize") {
        this.finishing = true;
        const cursor = this.pointer?.stop();
        this.pointer = undefined;
        void (async () => {
          if (preview) {
            this.send({ event: "preview-stopped" });
            this.kill();
            return;
          }
          const files = [];
          if (durations.length) {
            if (cursor) await fs.writeFile(path.join(directory, "cursor.json"), JSON.stringify(cursor.data), { flag: "wx" });
            for (const role of roles) files.push(await finishTrack(directory, role, durations, fps));
          }
          this.send({ event: "stopped", files, screenFPS: fps, cursorBaked: true,
            ...(cursor ? { cursor: "cursor.json", cursorError: cursor.lost } : {}) });
        })().catch(error => this.fail(error));
        return;
      }
      if (!["recording", "paused", "frame", "level", "preview-ready", "error", "countdown"].includes(event.event)) return;
      if (!preview && event.event === "recording" && area && request.excludeCursor) {
        this.pointer ??= pointer(targetWindow ? request.sourceId : 0, area);
        this.pointer.start();
      }
      if (event.event === "paused") this.pointer?.pause();
      this.send(event);
    });
    await w.loadFile(path.join(__dirname, "windows-media.html"));
    if (w.isDestroyed()) return;
    const options = { kind: request.kind, preview: !!preview, fps, region, systemAudio: loopback,
      cameraId: request.cameraId, cameraBox: !!request.cameraBox, cameraMirrored: !!request.cameraMirrored,
      microphone: !!request.microphone, microphoneId: request.microphoneId,
      countdownSeconds: Math.min(10, Math.max(0, Math.floor(Number(request.countdownSeconds) || 0))) };
    this.ready = true;
    await wc.executeJavaScript("window.recorder.start(" + JSON.stringify(options) + ")", true);
  }
}
