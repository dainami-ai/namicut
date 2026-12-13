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
      `<!doctype html><meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'"><style>${styles}</style>${body}<script>${script}</script>`,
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
  closeCameraBox();
  warnings.clear();
  prompter?.destroy();
  prompter = null;
}
const js = (v: string) => JSON.stringify(v).replace(/</g, "\\u003c");
const escape = (v: string) => v.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
/**
 * Teleprompter: the scene's line at the top centre of the recorded display, under the camera. Content-protected,
 * so screen capture leaves it out. Scrolls at the chosen pace, pauses with the recording, ↑/↓ scroll by hand.
 */
export function showTeleprompter(area: Electron.Rectangle, text: string, wpm: number, label: string) {
  prompter?.destroy();
  const bounds = { width: 640, height: 128, x: Math.round(area.x + (area.width - 640) / 2), y: area.y + 32 };
  const w = new BrowserWindow({ ...options(), ...bounds, focusable: true });
  prompter = w;
  promptRunning = false;
  w.setAlwaysOnTop(true, "screen-saver");
  w.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  w.setContentProtection(true);
  w.on("closed", () => { if (prompter === w) prompter = null; });
  w.webContents.once("did-finish-load", () => {
    if (!w.isDestroyed()) w.webContents.send("capture:status", {event:"prompt", words:text.split(/\s+/).filter(Boolean), running:promptRunning});
  });
  void w.loadURL(
    page(
      `<style>body{height:100vh;overflow:hidden}.t{height:128px;border-radius:16px;background:#141414f0;border:1px solid #ffffff1c;padding:12px 16px 16px;display:flex;flex-direction:column}.h{height:24px;flex:none;display:grid;grid-template-columns:8px minmax(0,1fr) auto 64px 64px;column-gap:8px;align-items:center;color:#a8a8a8;font-size:12px}.h b{font-weight:400;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.r{width:8px;height:8px;border-radius:50%;background:#ef6461}.h button{height:24px;padding:0;font-size:12px;border-radius:6px;background:#ffffff12;border:0;color:#ddd}.v{margin-top:8px;height:72px;overflow:hidden;position:relative}#l{margin:0;font-size:26px;line-height:36px;color:#7b7b7b;font-weight:500;transition:transform .35s ease}#l i{font-style:normal}#l i.on{color:#fff;font-weight:600}</style><div class="t"><div class="h"><span class="r"></span><b>${escape(label)}</b><span id="wpm"></span><button id="slow">Slower</button><button id="fast">Faster</button></div><div class="v"><p id="l"></p></div></div>`,
      `let wpm=${Math.round(wpm)},pos=0,running=false,last=Date.now(),words=[],first=-1,drawn=-1;
const l=document.getElementById('l'),ends=[],starts=[];
function draw(){
  document.getElementById('wpm').textContent=wpm+' wpm';
  if(!words.length)return;
  const i=Math.min(words.length-1,Math.floor(pos));
  if(i===drawn)return;
  const group=Math.floor(i/32)*32;
  if(group!==first){
    first=group;
    const nodes=[];
    for(let k=group;k<Math.min(words.length,group+64);k++){
      const node=document.createElement('i');node.textContent=words[k];nodes.push(node,document.createTextNode(' '));
    }
    l.replaceChildren(...nodes);
  }
  const items=l.children;
  for(let k=0;k<items.length;k++)items[k].className=first+k>=starts[i]&&first+k<=ends[i]?'on':'';
  l.style.transform='translateY('+(-items[i-first].offsetTop)+'px)';
  drawn=i;
}
setInterval(()=>{const now=Date.now();if(running)pos=Math.min(Math.max(0,words.length-1),pos+(now-last)/60000*wpm);last=now;draw()},100);
document.getElementById('slow').onclick=()=>{wpm=Math.max(80,wpm-10);draw()};document.getElementById('fast').onclick=()=>{wpm=Math.min(240,wpm+10);draw()};
addEventListener('keydown',e=>{const i=Math.floor(pos);if(e.key==='ArrowDown')pos=Math.min(words.length-1,(ends[i]??i)+1);if(e.key==='ArrowUp')pos=starts[Math.max(0,(starts[i]??i)-1)]??0;draw()});
addEventListener('wheel',e=>{pos=Math.max(0,Math.min(words.length-1,pos+e.deltaY/40));draw()});
window.captureUI.status(e=>{if(e.event==='prompt'){
  words=e.words;running=e.running;last=Date.now();
  let start=0,end=words.length-1;
  for(let i=0;i<words.length;i++){starts[i]=start;if(/[.!?]$/.test(words[i]))start=i+1}
  for(let i=words.length-1;i>=0;i--){if(/[.!?]$/.test(words[i]))end=i;ends[i]=end}
  draw();
}if(e.event==='countdown'){document.querySelector('.h b').textContent='Starting in '+e.remaining+'… · '+${js(label)}}if(e.event==='recording'){running=true;document.querySelector('.h b').textContent=${js(label)}}if(e.event==='paused')running=false});draw();`,
    ),
  );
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
  if (e.event === "recording") promptRunning = true;
  if (e.event === "paused" || e.event === "stopped") promptRunning = false;
  if (e?.event === "warning" && typeof e.code === "string") {
    if (e.active) warnings.set(e.code, String(e.message || e.code).slice(0, 200));
    else warnings.delete(e.code);
    layoutHud();
    hud?.webContents.send("capture:status", { event: "warnings", messages: [...warnings.values()] });
    return;
  }
  hud?.webContents.send("capture:status", e);
  prompter?.webContents.send("capture:status", e);
  if (e?.event === "countdown") counter?.webContents.send("capture:status", e);
  if (e?.event === "recording" || e?.event === "stopped" || e?.event === "error") closeCountdown();
}
/** The bar window: its base spot, grown upwards for warnings and for the camera popover (so it stays clickable). */
const POPOVER_HEIGHT = 120;
let popoverOpen = false;
let sizing = false;
function layoutHud() {
  if (!hud || hud.isDestroyed() || !hudBase) return;
  const extra = (warnings.size ? WARNING_HEIGHT : 0) + (popoverOpen ? POPOVER_HEIGHT : 0);
  sizing = true;
  hud.setBounds({ ...hudBase, y: hudBase.y - extra, height: hudBase.height + extra });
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
  hud?.webContents.send("capture:status", { event: "camera", shown: boxPrefs.shown, size: boxPrefs.size, open: popoverOpen });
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

const CAM_ICON = `<svg width="18" height="14" viewBox="0 0 18 14" fill="none" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="1.5" y="2.5" width="10.5" height="9" rx="2"/><path d="M12 6l4.5-2.5v7L12 8"/><path class="slash" d="M1 1l15.5 12"/></svg>`;
const CHEVRON = `<svg width="10" height="10" viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m3 7.5 3-3 3 3"/></svg>`;

/**
 * The floating recorder bar: `⠿ NamiCut ● 00:12 <scene> [camera ▴] Pause Finish`. The camera split button shows
 * only when the camera records: its icon hides/shows the camera box, its arrow opens Size + Show camera above the bar.
 */
export function showRecorderBar(control: (action: string) => void, scene = "", camera = false) {
  closeRecorderBar();
  popoverOpen = false;
  const width = (scene ? 470 : 380) + (camera ? 70 : 0);
  const b = screen.getDisplayNearestPoint(
    screen.getCursorScreenPoint(),
  ).workArea;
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
    else if (camera) cameraAction(action);
  };
  ipcMain.on("capture:control", handler);
  w.on("closed", () => ipcMain.removeListener("capture:control", handler));
  if (camera) w.webContents.once("did-finish-load", tellBar);
  const cam = camera
    ? `<div class="cam" id="cam"><button class="tog" id="tog" aria-label="Hide camera" title="Hide camera">${CAM_ICON}</button><button class="chev" id="chev" aria-label="Camera" aria-haspopup="dialog" aria-expanded="false" title="Camera">${CHEVRON}</button></div>`
    : "";
  const pop = camera
    ? `<div class="pop" id="pop" role="dialog" aria-label="Camera" hidden><div class="row"><span>Size</span><div class="seg" role="group" aria-label="Size">${["S", "M", "L"].map((s) => `<button data-size="${s}" aria-pressed="false">${s}</button>`).join("")}</div></div><div class="row"><span>Show camera</span><button class="sw" id="sw" role="switch" aria-checked="true" aria-label="Show camera"></button></div></div>`
    : "";
  void w.loadURL(
    page(
      `<style>body{height:100vh;display:flex;flex-direction:column;justify-content:flex-end;overflow:hidden}#warn{margin:0 0 4px;padding:6px 10px;border-radius:10px;background:#5a3b12;border:1px solid #a8742a;color:#ffe2b0;font-size:12px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;width:${width}px}.hud{position:relative;width:${width}px}.bar{width:${width}px;height:58px;padding:8px;gap:8px}#scene{min-width:0;flex:1;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;color:#ddd}.drag{padding:4px;white-space:nowrap}#time{font-variant-numeric:tabular-nums;min-width:43px}#pause{width:78px;${camera ? "" : "margin-left:auto"}}#stop{width:76px}.bar>button{height:40px;padding:0 8px}button:disabled{opacity:.55}
.cam{display:flex;flex:none;height:40px;${scene ? "" : "margin-left:auto;"}border:1px solid #555;border-radius:8px;background:#353535;overflow:hidden}.cam button{border:0;border-radius:0;background:transparent;padding:0;display:flex;align-items:center;justify-content:center;height:100%}.cam .tog{width:40px}.cam .tog svg{stroke:#eee}.cam .slash{display:none}.cam .chev{width:22px;border-left:1px solid #555;color:#bbb}.cam .tog:hover,.cam .chev:hover,.cam.open .chev{background:#494949}.cam.open .chev{color:#eee}.cam.off .tog{background:#ef64612b}.cam.off .tog:hover{background:#ef646140}.cam.off .tog svg{stroke:#f2a09e}.cam.off .slash{display:inline}
.pop{position:absolute;bottom:66px;width:212px;padding:10px 12px;border-radius:12px;background:#2a2a2a;border:1px solid #555;box-shadow:0 8px 16px #0009}.pop[hidden]{display:none}.pop::after{content:"";position:absolute;bottom:-6px;left:var(--caret,100px);width:10px;height:10px;background:#2a2a2a;border-right:1px solid #555;border-bottom:1px solid #555;transform:rotate(45deg)}.row{display:flex;align-items:center;justify-content:space-between;gap:12px;height:32px;color:#ddd}.row+.row{margin-top:8px}.seg{display:grid;grid-template-columns:repeat(3,34px);gap:4px;padding:4px;height:32px;background:#1d1d20;border-radius:7px}.seg button{height:24px;border:0;padding:0;background:transparent;border-radius:5px;color:#cfcfcf}.seg button:hover{background:#ffffff10}.seg button.on{background:#101012;color:#fff;box-shadow:0 1px 3px #0004}.sw{width:28px;height:16px;padding:0;border:0;border-radius:999px;background:#3a3a3a;position:relative}.sw:hover{background:#444}.sw::before{content:"";position:absolute;inset:-4px -2px}.sw::after{content:"";position:absolute;top:2px;left:2px;width:12px;height:12px;border-radius:50%;background:#bdbdbd;transition:left .12s}.sw.on,.sw.on:hover{background:#d95452}.sw.on::after{left:14px;background:#fff}</style><div id="warn" role="status" hidden></div><div class="hud">${pop}<div class="bar"><span class="drag">⠿ NamiCut</span><span style="color:#ef6461">●</span><b id="time">Ready…</b>${scene ? `<span id="scene" title="${escape(scene)}">${escape(scene)}</span>` : ""}${cam}<button id="pause" disabled>Pause</button><button class="coral" id="stop">Finish</button></div></div>`,
      `let paused=false,started=false,elapsed=0,last=Date.now();setInterval(()=>{let now=Date.now();if(started&&!paused)elapsed+=now-last;last=now;let s=Math.floor(elapsed/1000);if(started)document.getElementById('time').textContent=String(Math.floor(s/60)).padStart(2,'0')+':'+String(s%60).padStart(2,'0')},200);document.getElementById('pause').onclick=()=>{document.getElementById('pause').disabled=true;window.captureUI.control(paused?'resume':'pause')};document.getElementById('stop').onclick=()=>{document.getElementById('pause').disabled=true;document.getElementById('stop').disabled=true;document.getElementById('stop').textContent='Saving…';window.captureUI.control('stop')};
const cam=document.getElementById('cam'),pop=document.getElementById('pop');let shown=true,size='M',open=false;
function draw(){if(!cam)return;cam.classList.toggle('off',!shown);cam.classList.toggle('open',open);const t=document.getElementById('tog'),l=shown?'Hide camera':'Show camera';t.title=l;t.setAttribute('aria-label',l);document.getElementById('chev').setAttribute('aria-expanded',String(open));pop.hidden=!open;for(const b of pop.querySelectorAll('[data-size]')){b.classList.toggle('on',b.dataset.size===size);b.setAttribute('aria-pressed',String(b.dataset.size===size))}const sw=document.getElementById('sw');sw.classList.toggle('on',shown);sw.setAttribute('aria-checked',String(shown));
  if(open){const h=document.querySelector('.hud').getBoundingClientRect(),c=cam.getBoundingClientRect(),v=document.getElementById('chev').getBoundingClientRect(),left=Math.round(c.left+c.width/2-106-h.left);pop.style.left=left+'px';pop.style.setProperty('--caret',Math.round(v.left+v.width/2-h.left-left-5)+'px')}}
function setOpen(v){if(open===v)return;open=v;draw();window.captureUI.control(v?'popoverOpen':'popoverClose')}
function setShown(v){shown=v;draw();window.captureUI.control(v?'cameraShow':'cameraHide')}
if(cam){document.getElementById('tog').onclick=()=>setShown(!shown);document.getElementById('chev').onclick=()=>setOpen(!open);document.getElementById('sw').onclick=()=>setShown(!shown);
  for(const b of pop.querySelectorAll('[data-size]'))b.onclick=()=>{size=b.dataset.size;draw();window.captureUI.control('camera'+size)};
  addEventListener('mousedown',e=>{if(open&&!pop.contains(e.target)&&!document.getElementById('chev').contains(e.target))setOpen(false)},true);
  addEventListener('keydown',e=>{if(e.key==='Escape'&&open){e.preventDefault();setOpen(false)}});
  addEventListener('blur',()=>setOpen(false));draw()}
let through=false;addEventListener('mousemove',e=>{const t=document.elementFromPoint(e.clientX,e.clientY),solid=!!t&&!!t.closest('.bar,.pop:not([hidden]),#warn:not([hidden])');if(solid===through){through=!solid;window.captureUI.control(through?'pass':'hit')}});
window.captureUI.status(e=>{if(e.event==='camera'&&cam){shown=e.shown;size=e.size;open=e.open;draw()}if(e.event==='warnings'){const w=document.getElementById('warn');w.textContent=e.messages.length?'⚠ '+e.messages.join(' · '):'';w.title=w.textContent;w.hidden=!e.messages.length}if(e.event==='countdown')document.getElementById('time').textContent=e.remaining+'…';if(e.event==='recording'){started=true;paused=false}if(e.event==='paused')paused=true;if(e.event==='recording'||e.event==='paused'){document.getElementById('pause').disabled=false;document.getElementById('pause').textContent=paused?'Resume':'Pause'}});`,
    ),
  );
}
export async function pickDesktop(
  main: BrowserWindow,
  sources: any,
  mode: string,
): Promise<any> {
  if (!sources.displays?.length) throw new Error(sources.desktopError || "No display is available. Check Screen Recording permission and try again.");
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
