import { pickerDocument } from "./picker-document";
import { validRegion } from "../../packages/project-core/capture-selection";
import { BrowserWindow, ipcMain, screen } from "electron";
import path from "node:path";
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
  hud?.destroy();
  hud = null;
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
/** Live capture warnings (screen frozen, mic silent, camera busy) grow the bar upwards. */
export function recorderEvent(e: any) {
  if (e.event === "recording") promptRunning = true;
  if (e.event === "paused" || e.event === "stopped") promptRunning = false;
  if (e?.event === "warning" && typeof e.code === "string") {
    if (e.active) warnings.set(e.code, String(e.message || e.code).slice(0, 200));
    else warnings.delete(e.code);
    if (hud && hudBase) {
      const extra = warnings.size ? WARNING_HEIGHT : 0;
      hud.setBounds({ ...hudBase, y: hudBase.y - extra, height: hudBase.height + extra });
    }
    hud?.webContents.send("capture:status", { event: "warnings", messages: [...warnings.values()] });
    return;
  }
  hud?.webContents.send("capture:status", e);
  prompter?.webContents.send("capture:status", e);
}
export function showRecorderBar(control: (action: string) => void, scene = "") {
  closeRecorderBar();
  const width = scene ? 470 : 380;
  const b = screen.getDisplayNearestPoint(
    screen.getCursorScreenPoint(),
  ).workArea;
  hudBase = { width, height: 62, x: Math.round(b.x + (b.width - width) / 2), y: b.y + b.height - 90 };
  const w = new BrowserWindow({ ...options(), ...hudBase });
  hud = w;
  w.setAlwaysOnTop(true, "screen-saver");
  w.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  w.setContentProtection(true);
  const handler = (e: Electron.IpcMainEvent, action: string) => {
    if (
      e.sender !== w.webContents ||
      e.senderFrame !== w.webContents.mainFrame ||
      !["pause", "resume", "stop"].includes(action)
    )
      return;
    control(action);
  };
  ipcMain.on("capture:control", handler);
  w.on("closed", () => ipcMain.removeListener("capture:control", handler));
  void w.loadURL(
    page(
      `<style>body{height:100vh;display:flex;flex-direction:column;justify-content:flex-end}#warn{margin:0 0 4px;padding:6px 10px;border-radius:10px;background:#5a3b12;border:1px solid #a8742a;color:#ffe2b0;font-size:12px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;width:${width}px}.bar{width:${width}px;height:58px;padding:8px;gap:8px}#scene{min-width:0;flex:1;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;color:#ddd}.drag{padding:4px;white-space:nowrap}#time{font-variant-numeric:tabular-nums;min-width:43px}#pause{width:78px;margin-left:auto}#stop{width:76px}button{padding:9px 8px}button:disabled{opacity:.55}</style><div id="warn" role="status" hidden></div><div class="bar"><span class="drag">⠿ NamiCut</span><span style="color:#ef6461">●</span><b id="time">Ready…</b>${scene ? `<span id="scene" title="${escape(scene)}">${escape(scene)}</span>` : ""}<button id="pause" disabled>Pause</button><button class="coral" id="stop">Finish</button></div>`,
      `let paused=false,started=false,elapsed=0,last=Date.now();setInterval(()=>{let now=Date.now();if(started&&!paused)elapsed+=now-last;last=now;let s=Math.floor(elapsed/1000);if(started)document.getElementById('time').textContent=String(Math.floor(s/60)).padStart(2,'0')+':'+String(s%60).padStart(2,'0')},200);document.getElementById('pause').onclick=()=>{document.getElementById('pause').disabled=true;window.captureUI.control(paused?'resume':'pause')};document.getElementById('stop').onclick=()=>{document.getElementById('pause').disabled=true;document.getElementById('stop').disabled=true;document.getElementById('stop').textContent='Saving…';window.captureUI.control('stop')};window.captureUI.status(e=>{if(e.event==='warnings'){const w=document.getElementById('warn');w.textContent=e.messages.length?'⚠ '+e.messages.join(' · '):'';w.title=w.textContent;w.hidden=!e.messages.length}if(e.event==='countdown')document.getElementById('time').textContent=e.remaining+'…';if(e.event==='recording'){started=true;paused=false}if(e.event==='paused')paused=true;if(e.event==='recording'||e.event==='paused'){document.getElementById('pause').disabled=false;document.getElementById('pause').textContent=paused?'Resume':'Pause'}});`,
    ),
  );
}
/**
 * Quick capture's stop pill: `● 0:12 · ❚❚ · ■ Stop` at the top centre of the screen being recorded.
 * Content-protected like the recorder bar, so the recording leaves it out.
 */
export function showStopPill(control: (action: string) => void, area?: Electron.Rectangle) {
  closeRecorderBar();
  const width = 196, height = 44;
  const b = area ?? screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).workArea;
  hudBase = { width, height, x: Math.round(b.x + (b.width - width) / 2), y: b.y + 12 };
  const w = new BrowserWindow({ ...options(), ...hudBase });
  hud = w;
  w.setAlwaysOnTop(true, "screen-saver");
  w.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  w.setContentProtection(true);
  const handler = (e: Electron.IpcMainEvent, action: string) => {
    if (e.sender !== w.webContents || e.senderFrame !== w.webContents.mainFrame || !["pause", "resume", "stop"].includes(action)) return;
    control(action);
  };
  ipcMain.on("capture:control", handler);
  w.on("closed", () => ipcMain.removeListener("capture:control", handler));
  void w.loadURL(
    page(
      `<style>body{height:100vh;display:flex;align-items:center;justify-content:center;font:13px -apple-system,sans-serif}.pill{-webkit-app-region:drag;height:${height}px;width:${width}px;display:flex;align-items:center;gap:8px;padding:0 6px 0 14px;border-radius:999px;background:#2a2a2af0;border:1px solid #ffffff22;color:#fff}.dot{width:8px;height:8px;border-radius:50%;background:#ef6461;flex:none}.paused .dot{background:#9a9a9a}#time{flex:1;font-variant-numeric:tabular-nums;font-weight:600}button{-webkit-app-region:no-drag;height:30px;min-width:30px;padding:0 10px;border-radius:999px;border:0;background:#ffffff14;color:#eee;font-size:12px;cursor:pointer;display:flex;align-items:center;gap:6px}button:hover{background:#ffffff24}button:disabled{opacity:.5}#stop{background:#ef6461;color:#21191b;font-weight:650}#stop:hover{background:#f27a77}#stop i{width:9px;height:9px;border-radius:2px;background:#21191b}#pause{padding:0;width:30px;justify-content:center}#pause i{display:block;width:9px;height:10px;border-left:3px solid #eee;border-right:3px solid #eee;box-sizing:border-box}.paused #pause i{width:0;height:0;border-left:9px solid #eee;border-right:0;border-top:6px solid transparent;border-bottom:6px solid transparent}</style><div class="pill" id="pill"><span class="dot"></span><span id="time">3</span><button id="pause" aria-label="Pause" title="Pause" disabled><i></i></button><button id="stop" aria-label="Stop"><i></i>Stop</button></div>`,
      `let paused=false,started=false,elapsed=0,last=Date.now();const t=document.getElementById('time'),p=document.getElementById('pause'),s=document.getElementById('stop'),pill=document.getElementById('pill');
setInterval(()=>{const now=Date.now();if(started&&!paused)elapsed+=now-last;last=now;const n=Math.floor(elapsed/1000);if(started)t.textContent=Math.floor(n/60)+':'+String(n%60).padStart(2,'0')},200);
p.onclick=()=>{p.disabled=true;window.captureUI.control(paused?'resume':'pause')};
s.onclick=()=>{p.disabled=true;s.disabled=true;window.captureUI.control('stop')};
addEventListener('keydown',e=>{if(e.key==='Escape')s.click()});
window.captureUI.status(e=>{if(e.event==='countdown')t.textContent=String(e.remaining);if(e.event==='recording'){started=true;paused=false}if(e.event==='paused')paused=true;if(e.event==='recording'||e.event==='paused'){p.disabled=false;p.setAttribute('aria-label',paused?'Resume':'Pause');p.title=paused?'Resume':'Pause';pill.classList.toggle('paused',paused)}});`,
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
