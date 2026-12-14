import { promptPage } from "./prompt-page";
import { promptBody, promptScript } from "./prompter-document";
import { barDocument, barScript, type RecorderViews } from "./recorder-bar";
import type { Page } from "../../packages/project-core/page";
import { pickerDocument } from "./picker-document";
import { validRegion } from "../../packages/project-core/capture-selection";
import { BrowserWindow, ipcMain, screen } from "electron";
import path from "node:path";
import {
  CAMERA_BOX_PAD, CAMERA_BOX_RADIUS, CameraBoxFeed, cameraBoxBounds, cameraBoxSpot, defaultCameraBox, resizeCameraBox,
  type CameraBoxPrefs, type CameraBoxSize, type CameraFrame,
} from "../../packages/project-core/camera-box";
let hud: BrowserWindow | null = null;
let prompter: BrowserWindow | null = null;
let promptRunning = false;
let hudBase: Electron.Rectangle | null = null;
const warnings = new Map<string, string>();
const WARNING_HEIGHT = 34;
const overlays = new Set<BrowserWindow>();
const styles = `*{box-sizing:border-box}body{margin:0;font:13px -apple-system,sans-serif;color:#eee}button{color:inherit;background:#353535;border:1px solid #555;border-radius:8px;padding:10px 14px;cursor:pointer}button:hover{background:#494949}.coral{background:#d95452;border-color:#d95452}.bar{display:flex;gap:10px;align-items:center;padding:10px;background:#242424;border:1px solid #555;border-radius:15px}.drag{-webkit-app-region:drag;padding:8px;color:#bbb}button{-webkit-app-region:no-drag}`;
function page(body: string, script: string) {
  return (
    "data:text/html;charset=utf-8," +
    encodeURIComponent(
      `<!doctype html><meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; script-src 'unsafe-inline'; style-src 'unsafe-inline'"><style>${styles}</style>${body}<script>${script}</script>`,
    )
  );
}
function options() {
  return {
    frame: false,
    transparent: true,
    backgroundColor: "#00000000",
    roundedCorners: false,
    alwaysOnTop: true,
    resizable: false,
    hasShadow: false,
    skipTaskbar: true,
    webPreferences: {
      preload: path.join(__dirname, "capture-preload.cjs"),
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
    },
  };
}
export function closeRecorderBar() {
  closeCountdown();
  hud?.destroy();
  hud = null;
  popoverOpen = false;
  boundary?.destroy();
  boundary = null;
  monitor?.destroy();
  monitor = null;
  monitorFeed = null;
  closeCameraBox();
  warnings.clear();
  prompter?.destroy();
  prompter = null;
}
let boundary: BrowserWindow | null = null;
let monitor: BrowserWindow | null = null;
let monitorFeed: CameraBoxFeed | null = null;
const monitorPrefs = new Map<string, boolean>();
function protect(w: BrowserWindow) {
  w.setAlwaysOnTop(true, "screen-saver");
  w.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  w.setContentProtection(true);
}
function onControl(w: BrowserWindow, action: string, fn: () => void) {
  const handler = (e: Electron.IpcMainEvent, value: string) => {
    if (!w.isDestroyed() && e.sender === w.webContents && e.senderFrame === w.webContents.mainFrame && value === action) fn();
  };
  ipcMain.on("capture:control", handler);
  w.on("closed", () => ipcMain.removeListener("capture:control", handler));
}
function visible(w: BrowserWindow | null, show: boolean) {
  if (!w || w.isDestroyed()) return;
  if (show) w.showInactive(); else w.hide();
  w.webContents.send("capture:status", {event:"visible", shown: show});
  tellBar();
}

export function showTeleprompter(area: Electron.Rectangle, text: string, wpm: number, doc?: Page) {
  const width = Math.min(584, area.width);
  const w = new BrowserWindow({ ...options(), width, height: doc ? 266 : 194, resizable:true, minWidth:380, minHeight:148,
    x: Math.round(area.x + (area.width - width) / 2), y: area.y + 32, show:false, title:"Teleprompter" });
  prompter = w;
  promptRunning = false;
  protect(w);
  onControl(w, "promptHide", () => visible(w,false));
  w.on("closed", () => { if (prompter === w) prompter = null; });
  const html = doc ? promptPage(doc) : "";
  w.webContents.once("did-finish-load", () => {
    if (w.isDestroyed()) return;
    w.webContents.send("capture:status", {event:"prompt", text, wpm, html, running:promptRunning});
    visible(w,true);
  });
  void w.loadURL(page(promptBody,promptScript));
}

function outline(r?: Electron.Rectangle) {
  if (!boundary) return;
  if (!r || ![r.x,r.y,r.width,r.height].every(Number.isFinite) || r.width < 1 || r.height < 1) {
    boundary.hide();
    return;
  }
  // A window may span displays. Clip only at the outer edges of the displays it intersects.
  const displays = screen.getAllDisplays().map(d=>d.bounds).filter(b=>
    r.x < b.x+b.width && r.x+r.width > b.x && r.y < b.y+b.height && r.y+r.height > b.y);
  if (!displays.length) { boundary.hide(); return; }
  const x = Math.max(Math.min(...displays.map(b=>b.x)),r.x-2), y = Math.max(Math.min(...displays.map(b=>b.y)),r.y-2);
  const right = Math.min(Math.max(...displays.map(b=>b.x+b.width)),r.x+r.width+2), bottom = Math.min(Math.max(...displays.map(b=>b.y+b.height)),r.y+r.height+2);
  if (right<=x || bottom<=y) { boundary.hide(); return; }
  boundary.setBounds({x:Math.round(x),y:Math.round(y),width:Math.round(right-x),height:Math.round(bottom-y)});
  boundary.showInactive();
}
export function monitorFrame(f:CameraFrame) { monitorFeed?.frame(f); }
export function showScreenMonitor(area: Electron.Rectangle, rect: Electron.Rectangle, name: string,
  control:(action:string)=>void, ack:(sequence:number)=>void) {
  const edge = new BrowserWindow({...options(),show:false,focusable:false, title:"Capture boundary"});
  boundary=edge;
  protect(edge);
  edge.setIgnoreMouseEvents(true);
  void edge.loadURL(page('<style>body{height:100vh;border:2px solid #ef6461;overflow:hidden}</style>',""));
  outline(rect);
  const width = 244, height = Math.round(Math.max(84, Math.min(310, width*rect.height/rect.width)))+30;
  const x = rect.x+rect.width+width+24 <= area.x+area.width ? rect.x+rect.width+12
    : rect.x-width-12 >= area.x ? rect.x-width-12 : area.x+area.width-width-16;
  const y = area.y+16;
  const w = new BrowserWindow({...options(),title:name,show:false,width,height,x:Math.round(x),y,acceptFirstMouse:true});
  monitor = w;
  protect(w);
  const frames = new CameraBoxFeed(f=>w.webContents.send("capture:status",{event:"frame",...f}));
  monitorFeed=frames;
  let ready=false;
  const toggle=(show:boolean) => {
    monitorPrefs.set(name,show);
    if (!ready) return;
    frames.setVisible(show);
    visible(w,show);
    control(show?"monitorOn":"monitorOff");
  };
  onControl(w,"monitorHide",()=>toggle(false));
  if (hud) {
    onControl(hud,"monitorShow",()=>toggle(true));
    onControl(hud,"monitorHide",()=>toggle(false));
  }
  const drawn = (e: Electron.IpcMainEvent, n: unknown) => {
    if (!w.isDestroyed() && e.sender === w.webContents && e.senderFrame === w.webContents.mainFrame && frames.ack(n)) ack(n as number);
  };
  ipcMain.on("capture:frameAck",drawn);
  w.on("closed",()=>ipcMain.removeListener("capture:frameAck",drawn));
  const initial = monitorPrefs.get(name) ?? name === "Area preview";
  w.webContents.once("did-finish-load",()=>{
    if (w.isDestroyed()) return;
    ready=true;
    const show=monitorPrefs.get(name) ?? initial;
    frames.setVisible(show);
    visible(w,show);
    if (show!==initial) control(show?"monitorOn":"monitorOff");
  });
  void w.loadURL(page(`<style>body{background:#19191c;border:1px solid #555;border-radius:11px;overflow:hidden;height:100vh;display:flex;flex-direction:column}header{height:28px;flex:none;display:flex;align-items:center;justify-content:space-between;font-size:12px;padding:0 8px;-webkit-app-region:drag}button{padding:0 5px;border:none;background:none}img{width:100%;height:0;flex:1;min-height:0;object-fit:contain}</style>
    <header>⠿ ${name}<button title="Minimize">—</button></header><img alt="">`,
    `document.querySelector('button').onclick=()=>window.captureUI.control('monitorHide');
     window.captureUI.status(e=>{if(e.event!=='frame')return;const img=document.querySelector('img');img.onload=img.onerror=()=>window.captureUI.frameAck(e.sequence);img.src=e.image});`));
  return initial;
}
/* ---------- 3 · 2 · 1 ---------- */
let counter: BrowserWindow | null = null;
let counterShownAt = 0;
export function closeCountdown() {
  counter?.destroy();
  counter = null;
}
/**
 * A big 3 · 2 · 1 in the middle of the display being recorded, from the moment Start is pressed until the recording
 * runs. Floating, click-through and content-protected (and a NamiCut window, which the recorder leaves out).
 * `onShown` gets the time it became visible.
 */
export function showCountdown(display: Electron.Rectangle, seconds: number, onShown?: (at: number) => void) {
  closeCountdown();
  const size = 360; // room for the circle's shadow, so it never ends in a hard edge
  const w = new BrowserWindow({
    ...options(), width: size, height: size, x: Math.round(display.x + (display.width - size) / 2),
    y: Math.round(display.y + (display.height - size) / 2), focusable: false, show: false, title: "Countdown",
  });
  counter = w;
  w.setIgnoreMouseEvents(true);
  w.setAlwaysOnTop(true, "screen-saver");
  w.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  w.setContentProtection(true);
  w.on("closed", () => { if (counter === w) counter = null; });
  w.webContents.once("did-finish-load", () => {
    if (w.isDestroyed()) return;
    w.showInactive();
    counterShownAt = Date.now();
    onShown?.(counterShownAt);
  });
  void w.loadURL(page(
    `<title>Countdown</title><style>body{height:100vh;display:grid;place-items:center;overflow:hidden;pointer-events:none}.c{width:220px;height:220px;border-radius:50%;background:#141414d9;border:1px solid #ffffff24;box-shadow:0 12px 40px #0008;display:grid;place-items:center}#n{font:600 120px/1 -apple-system,sans-serif;color:#fff;font-variant-numeric:tabular-nums;animation:pop .32s ease-out}@keyframes pop{from{transform:scale(.72);opacity:.2}to{transform:scale(1);opacity:1}}</style><div class="c"><span id="n">${Math.max(1, Math.round(seconds))}</span></div>`,
    `window.captureUI.status(e=>{if(e.event==='countdown'&&e.remaining>0){const n=document.getElementById('n');if(n.textContent!==String(e.remaining)){const m=n.cloneNode();m.textContent=e.remaining;n.replaceWith(m)}}});`,
  ));
}

/** Live capture warnings (screen frozen, mic silent, camera busy) grow the bar upwards. */
export function recorderEvent(e: any) {
  if (e.event === "windowBounds") { outline(e); return; }
  if (e.event === "error") boundary?.hide();
  if (e.event === "recording") promptRunning = true;
  if (e.event === "paused" || e.event === "stopped") promptRunning = false;
  if (e?.event === "warning" && typeof e.code === "string") {
    if (e.active) warnings.set(e.code, String(e.message || e.code).slice(0, 200));
    else warnings.delete(e.code);
    layoutHud();
    hud?.webContents.send("capture:status", { event: "warnings", messages: [...warnings.values()], codes:[...warnings.keys()] });
    return;
  }
  hud?.webContents.send("capture:status", e);
  if (e.event === "recording" || e.event === "paused") prompter?.webContents.send("capture:status", e);
  if (e?.event === "countdown") counter?.webContents.send("capture:status", e);
  if (e?.event === "recording" || e?.event === "stopped" || e?.event === "error") closeCountdown();
}
/** The bar window: its base spot, grown upwards for warnings and for the camera popover (so it stays clickable). */
const POPOVER_HEIGHT = 130;
let popoverOpen = false;
let sizing = false;
function layoutHud() {
  if (!hud || hud.isDestroyed() || !hudBase) return;
  const extra = (warnings.size ? WARNING_HEIGHT : 0) + (popoverOpen ? POPOVER_HEIGHT : 0);
  sizing = true;
  const a=screen.getDisplayMatching(hudBase).workArea;
  hud.setBounds({ ...hudBase, x:Math.max(a.x,Math.min(hudBase.x,a.x+a.width-hudBase.width)),
    y: Math.max(a.y,hudBase.y - extra), height: hudBase.height + extra });
  sizing = false;
}

/* ---------- Camera box ---------- */
let box: BrowserWindow | null = null;
let boxPrefs: CameraBoxPrefs = defaultCameraBox();
let savePrefs: (p: CameraBoxPrefs) => void = () => {};
let feed: CameraBoxFeed | null = null;
let boxReady = false;
export function closeCameraBox() {
  box?.destroy();
  box = null;
  feed = null;
  boxReady = false;
}
/** A camera frame from the recorder (its `box` channel) for the camera box. */
export function cameraBoxFrame(f: CameraFrame) {
  feed?.frame(f);
}
function boxDisplay() {
  return box && !box.isDestroyed() ? screen.getDisplayMatching(box.getBounds()).workArea : screen.getPrimaryDisplay().workArea;
}
function remember() {
  if (box && !box.isDestroyed()) boxPrefs = { ...boxPrefs, ...cameraBoxSpot(box.getBounds()) };
  savePrefs(boxPrefs);
}
function tellBar() {
  hud?.webContents.send("capture:status", { event: "camera", shown: boxPrefs.shown, size: boxPrefs.size, prompt: !!prompter?.isVisible(), monitor: !!monitor?.isVisible() });
}
/** One camera action from the recorder bar. Hiding never touches the recording: only this window goes. */
function cameraAction(action: string) {
  if (action === "cameraShow" || action === "cameraHide") {
    boxPrefs = { ...boxPrefs, shown: action === "cameraShow" };
    if (box && !box.isDestroyed()) {
      if (boxPrefs.shown) box.showInactive();
      else box.hide();
      feed?.setVisible(boxReady && boxPrefs.shown);
    }
    remember();
  } else if (/^camera[SML]$/.test(action)) {
    const size = action.slice(6) as CameraBoxSize;
    boxPrefs = { ...boxPrefs, size };
    if (box && !box.isDestroyed()) {
      box.setBounds(resizeCameraBox(box.getBounds(), size, boxDisplay()));
      box.webContents.send("capture:status", { event: "size", size, radius: CAMERA_BOX_RADIUS[size] });
    }
    remember();
  } else if (action === "popoverOpen" || action === "popoverClose") {
    popoverOpen = action === "popoverOpen";
    layoutHud();
  } else return;
  tellBar();
}
/**
 * The live camera in a rounded square while recording: picture only, drag anywhere to move it. Frameless,
 * transparent, on top on every Space and content-protected, so screen recording leaves it out (as does
 * `excludePid`). It never opens the camera: it shows small frames the recorder sends while recording (`ack` tells
 * the recorder a frame was drawn), so the camera has one client and records at its full size.
 */
export function showCameraBox(o: { area: Electron.Rectangle; prefs: CameraBoxPrefs; save: (p: CameraBoxPrefs) => void; ack: (sequence: number) => void }) {
  closeCameraBox();
  boxPrefs = o.prefs;
  savePrefs = o.save;
  const bounds = cameraBoxBounds(boxPrefs, o.area, screen.getAllDisplays().map((d) => d.workArea));
  const base = options();
  const w = new BrowserWindow({
    ...base, ...bounds, focusable: false, acceptFirstMouse: true, show: false, title: "Camera",
    webPreferences: { ...base.webPreferences, backgroundThrottling: false },
  });
  box = w;
  const mine = new CameraBoxFeed((f) => { if (!w.isDestroyed()) w.webContents.send("capture:status", { event: "frame", sequence: f.sequence, image: f.image }); });
  feed = mine;
  w.setAlwaysOnTop(true, "screen-saver");
  w.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  w.setContentProtection(true);
  const fromBox = (e: Electron.IpcMainEvent) => e.sender === w.webContents && e.senderFrame === w.webContents.mainFrame && !w.isDestroyed();
  const drag = (e: Electron.IpcMainEvent, phase: unknown, dx: unknown, dy: unknown) => {
    if (!fromBox(e)) return;
    if (phase === "end") { remember(); return; }
    if (phase !== "move" || !Number.isFinite(dx) || !Number.isFinite(dy)) return;
    const [x, y] = w.getPosition();
    w.setPosition(Math.round(x + (dx as number)), Math.round(y + (dy as number)));
  };
  const drawn = (e: Electron.IpcMainEvent, sequence: unknown) => {
    if (fromBox(e) && mine.ack(sequence)) o.ack(sequence as number);
  };
  ipcMain.on("capture:drag", drag);
  ipcMain.on("capture:frameAck", drawn);
  w.on("closed", () => {
    ipcMain.removeListener("capture:drag", drag);
    ipcMain.removeListener("capture:frameAck", drawn);
    if (box === w) { box = null; feed = null; boxReady = false; }
  });
  w.webContents.once("did-finish-load", () => {
    if (w.isDestroyed()) return;
    w.webContents.send("capture:status", { event: "size", size: boxPrefs.size, radius: CAMERA_BOX_RADIUS[boxPrefs.size] });
    boxReady = true;
    if (boxPrefs.shown) w.showInactive();
    mine.setVisible(boxPrefs.shown);
  });
  void w.loadFile(path.join(__dirname, "camera-box.html"), {
    query: { pad: String(CAMERA_BOX_PAD), radius: String(CAMERA_BOX_RADIUS[boxPrefs.size]) },
  });
}

export function showRecorderBar(control: (action: string) => void, scene:string, views: RecorderViews) {
  closeRecorderBar();
  const b = screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).workArea;
  const width = Math.min(b.width, (scene ? 640 : 540) - (views.microphone || views.system ? 0 : 116));
  hudBase = { width, height: 62, x: Math.round(b.x + (b.width - width) / 2), y: b.y + b.height - 90 };
  const w = new BrowserWindow({ ...options(), ...hudBase, acceptFirstMouse: true });
  hud = w;
  w.setAlwaysOnTop(true, "screen-saver");
  w.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  w.setContentProtection(true);
  // Dragged by its handle: the base spot follows, so growing for warnings or the popover never jumps back.
  w.on("move", () => {
    if (sizing || w.isDestroyed() || !hudBase) return;
    const now = w.getBounds(), extra = now.height - hudBase.height;
    hudBase = { ...hudBase, x: now.x, y: now.y + extra };
  });
  const handler = (e: Electron.IpcMainEvent, action: string) => {
    if (e.sender !== w.webContents || e.senderFrame !== w.webContents.mainFrame || typeof action !== "string") return;
    if (["pause", "resume", "stop"].includes(action)) control(action);
    // The window's empty, transparent part (above the bar while the popover or warnings grow it) lets clicks through
    // to the apps under it; the page says when the pointer is over the bar, popover or warning, or not.
    else if (action === "pass" || action === "hit") w.setIgnoreMouseEvents(action === "pass", { forward: true });
    else if (action === "promptShow" || action === "promptHide") visible(prompter,action === "promptShow");
    else if (views.camera || action === "popoverOpen" || action === "popoverClose") cameraAction(action);
  };
  ipcMain.on("capture:control", handler);
  w.on("closed", () => ipcMain.removeListener("capture:control", handler));
  w.webContents.once("did-finish-load", tellBar);
  void w.loadURL(page(barDocument(scene,views),barScript));
}
export async function pickDesktop(
  main: BrowserWindow,
  sources: any,
  mode: string,
): Promise<any> {
  if (!sources.displays?.length) throw new Error(sources.desktopError || "No display is available. Retry to reconnect.");
  if (overlays.size) throw new Error("Finish the current selection");
  main.hide();
  return new Promise((resolve) => {
    let done = false;
    const finish = (value: any) => {
      if (done) return;
      done = true;
      ipcMain.removeListener("capture:pick", handler);
      for (const w of overlays) w.destroy();
      overlays.clear();
      main.show();
      main.focus();
      resolve(value);
    };
    const handler = (e: Electron.IpcMainEvent, value: any) => {
      const w = [...overlays].find((w) => w.webContents === e.sender);
      if (!w || e.senderFrame !== w.webContents.mainFrame) return;
      if (value === null) {
        finish(null);
        return;
      }
      const d = sources.displays.find((d: any) => d.id === value.sourceId);
      if (value.kind === "window") {
        if (sources.windows.some((w: any) => w.id === value.sourceId))
          finish(value);
      } else if (
        d &&
        (!value.region ||
          validRegion(value.region, d.logicalWidth, d.logicalHeight))
      )
        finish(value);
    };
    ipcMain.on("capture:pick", handler);
    for (const display of sources.displays) {
      const b = {
        x: Math.round(display.x),
        y: Math.round(display.y),
        width: Math.round(display.logicalWidth),
        height: Math.round(display.logicalHeight),
      };
      const w = new BrowserWindow({
        ...options(),
        ...b,
        title: `Select ${mode} · ${display.name}`,
      });
      overlays.add(w);
      w.setAlwaysOnTop(true, "screen-saver");
      w.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
      const windows = sources.windows
        .filter((v: any) => v.pid !== process.pid)
        .map((v: any) => ({ ...v, x: v.x - b.x, y: v.y - b.y }));
      const point = screen.getCursorScreenPoint();
      const doc = pickerDocument(mode, display, windows, {
        x: point.x - b.x,
        y: point.y - b.y,
      });
      void w.loadURL(page(doc.body, doc.script));
      w.on("closed", () => {
        if (!done) finish(null);
      });
    }
    if (!sources.displays.length) finish(null);
  });
}
