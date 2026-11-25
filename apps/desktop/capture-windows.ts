import { pickerDocument } from "./picker-document";
import { validRegion } from "../../packages/project-core/capture-selection";
import { BrowserWindow, ipcMain, screen } from "electron";
import path from "node:path";
let hud: BrowserWindow | null = null;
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
}
/** Live capture warnings (screen frozen, mic silent, camera busy) grow the bar upwards. */
export function recorderEvent(e: any) {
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
}
export function showRecorderBar(control: (action: string) => void) {
  closeRecorderBar();
  const b = screen.getDisplayNearestPoint(
    screen.getCursorScreenPoint(),
  ).workArea;
  hudBase = { width: 380, height: 62, x: Math.round(b.x + (b.width - 380) / 2), y: b.y + b.height - 90 };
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
      `<style>body{height:100vh;display:flex;flex-direction:column;justify-content:flex-end}#warn{margin:0 0 4px;padding:6px 10px;border-radius:10px;background:#5a3b12;border:1px solid #a8742a;color:#ffe2b0;font-size:12px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;width:380px}.bar{width:380px;height:58px;padding:8px;gap:8px}.drag{padding:4px;white-space:nowrap}#time{font-variant-numeric:tabular-nums;min-width:43px}#pause{width:78px;margin-left:auto}#stop{width:76px}button{padding:9px 8px}button:disabled{opacity:.55}</style><div id="warn" role="status" hidden></div><div class="bar"><span class="drag">⠿ NamiCut</span><span style="color:#ef6461">●</span><b id="time">Ready…</b><button id="pause" disabled>Pause</button><button class="coral" id="stop">Finish</button></div>`,
      `let paused=false,started=false,elapsed=0,last=Date.now();setInterval(()=>{let now=Date.now();if(started&&!paused)elapsed+=now-last;last=now;let s=Math.floor(elapsed/1000);if(started)document.getElementById('time').textContent=String(Math.floor(s/60)).padStart(2,'0')+':'+String(s%60).padStart(2,'0')},200);document.getElementById('pause').onclick=()=>{document.getElementById('pause').disabled=true;window.captureUI.control(paused?'resume':'pause')};document.getElementById('stop').onclick=()=>{document.getElementById('pause').disabled=true;document.getElementById('stop').disabled=true;document.getElementById('stop').textContent='Saving…';window.captureUI.control('stop')};window.captureUI.status(e=>{if(e.event==='warnings'){const w=document.getElementById('warn');w.textContent=e.messages.length?'⚠ '+e.messages.join(' · '):'';w.title=w.textContent;w.hidden=!e.messages.length}if(e.event==='countdown')document.getElementById('time').textContent=e.remaining+'…';if(e.event==='recording'){started=true;paused=false}if(e.event==='paused')paused=true;if(e.event==='recording'||e.event==='paused'){document.getElementById('pause').disabled=false;document.getElementById('pause').textContent=paused?'Resume':'Pause'}});`,
    ),
  );
}
export async function pickDesktop(
  main: BrowserWindow,
  sources: any,
  mode: string,
): Promise<any> {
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
