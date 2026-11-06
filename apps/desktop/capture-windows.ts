import { BrowserWindow, ipcMain, screen } from "electron";
import path from "node:path";
let hud: BrowserWindow | null = null;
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
}
export function recorderEvent(e: any) {
  hud?.webContents.send("capture:status", e);
}
export function showRecorderBar(control: (action: string) => void) {
  closeRecorderBar();
  const b = screen.getDisplayNearestPoint(
    screen.getCursorScreenPoint(),
  ).workArea;
  const w = new BrowserWindow({
    ...options(),
    width: 350,
    height: 62,
    x: Math.round(b.x + (b.width - 350) / 2),
    y: b.y + b.height - 90,
  });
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
      `<style>.bar{width:350px;height:58px;padding:8px;gap:8px}.drag{padding:4px}#time{font-variant-numeric:tabular-nums;min-width:43px}#pause{width:78px;margin-left:auto}#stop{width:76px}button{padding:9px 8px}button:disabled{opacity:.55}</style><div class="bar"><span class="drag">⠿ Nami</span><span style="color:#ef6461">●</span><b id="time">Ready…</b><button id="pause" disabled>Pause</button><button class="coral" id="stop">Finish</button></div>`,
      `let paused=false,started=false,elapsed=0,last=Date.now();setInterval(()=>{let now=Date.now();if(started&&!paused)elapsed+=now-last;last=now;let s=Math.floor(elapsed/1000);if(started)document.getElementById('time').textContent=String(Math.floor(s/60)).padStart(2,'0')+':'+String(s%60).padStart(2,'0')},200);document.getElementById('pause').onclick=()=>{document.getElementById('pause').disabled=true;window.captureUI.control(paused?'resume':'pause')};document.getElementById('stop').onclick=()=>{document.getElementById('pause').disabled=true;document.getElementById('stop').disabled=true;document.getElementById('stop').textContent='Saving…';window.captureUI.control('stop')};window.captureUI.status(e=>{if(e.event==='countdown')document.getElementById('time').textContent=e.remaining+'…';if(e.event==='recording'){started=true;paused=false}if(e.event==='paused')paused=true;if(e.event==='recording'||e.event==='paused'){document.getElementById('pause').disabled=false;document.getElementById('pause').textContent=paused?'Resume':'Pause'}});`,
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
          Object.values(value.region).every(
            (n) => typeof n === "number" && Number.isFinite(n),
          ))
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
      void w.loadURL(
        page(
          `<style>body{width:100vw;height:100vh;background:rgba(0,0,0,.12);cursor:crosshair;user-select:none}#box{position:absolute;border:2px solid #ef6461;box-shadow:0 0 0 9999px #0007;pointer-events:none;display:none}#tools{position:absolute;top:20px;left:50%;transform:translateX(-50%);z-index:2;white-space:nowrap}#hint{padding:0 10px}#size{position:absolute;bottom:20px;left:50%;transform:translateX(-50%);padding:10px;background:#242424;border-radius:8px}</style><div id="box"></div><div class="bar" id="tools"><span id="hint">${mode === "area" ? "Drag an area" : mode === "window" ? "Click a window" : "Click this display"}</span><button id="confirm" class="coral" style="display:none">Use selection</button><button id="cancel">Cancel</button></div><div id="size">Escape to cancel</div>`,
          `const mode=${JSON.stringify(mode)},display=${JSON.stringify(display)},windows=${JSON.stringify(windows).replace(/</g, "\\u003c")};let start=null,rect=null,selected=null;const box=document.getElementById('box'),size=document.getElementById('size'),confirm=document.getElementById('confirm');function show(r){box.style.display='block';Object.assign(box.style,{left:r.x+'px',top:r.y+'px',width:r.width+'px',height:r.height+'px'});size.textContent=Math.round(r.width)+' × '+Math.round(r.height)}function point(e){return{x:Math.max(0,Math.min(innerWidth,e.clientX)),y:Math.max(0,Math.min(innerHeight,e.clientY))}}window.onmousedown=e=>{if(e.target.closest('#tools'))return;if(mode==='area'){start=point(e);confirm.style.display='none'}else if(mode==='display'){window.captureUI.pick({kind:'display',sourceId:display.id})}else if(selected){window.captureUI.pick({kind:'window',sourceId:selected.id})}};window.onmousemove=e=>{const p=point(e);if(mode==='window'){selected=windows.find(w=>p.x>=w.x&&p.x<=w.x+w.width&&p.y>=w.y&&p.y<=w.y+w.height);if(selected){show(selected);size.textContent=selected.name}else box.style.display='none'}if(start){rect={x:Math.min(start.x,p.x),y:Math.min(start.y,p.y),width:Math.abs(p.x-start.x),height:Math.abs(p.y-start.y)};show(rect)}};window.onmouseup=e=>{if(!start)return;const p=point(e);rect={x:Math.round(Math.min(start.x,p.x)),y:Math.round(Math.min(start.y,p.y)),width:Math.round(Math.abs(p.x-start.x)),height:Math.round(Math.abs(p.y-start.y))};start=null;show(rect);confirm.style.display=rect.width>=16&&rect.height>=16?'':'none'};confirm.onclick=()=>window.captureUI.pick({kind:'display',sourceId:display.id,region:rect});document.getElementById('cancel').onclick=()=>window.captureUI.pick(null);window.onkeydown=e=>{if(e.key==='Escape')window.captureUI.pick(null);if(e.key==='Enter'&&rect&&rect.width>=16&&rect.height>=16)confirm.click()};`,
        ),
      );
    }
    if (!sources.displays.length) finish(null);
  });
}
