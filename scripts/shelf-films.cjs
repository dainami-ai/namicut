// Short preview films for the community shelf, made on this computer. Nothing is uploaded.
// electron scripts/shelf-films.cjs <jobs.json>
// jobs.json is a list of { page, files, out, width, height, size, seconds, alpha, stage?, over? }:
//   page     the scene or graphic HTML file (its timeline is window.__timelines.main)
//   files    every file the page may read. Nothing else on this computer, and nothing online, can be opened.
//   out      the film to write: .mp4 (silent H.264) or .webm (VP9 with a see-through background when alpha is true)
//   width, height  the size the page is made for; size is the film width
//   stage    a colour, or "img:<file>", drawn behind the page. over: a picture laid on top.
// The page is shown with its default words, stepped frame by frame at 30 fps, then held for half a second.
// Up to three films are made at a time. A film that shows one flat colour all along is refused; one that does not move is kept with a warning.
const { app, BrowserWindow, powerSaveBlocker, session } = require("electron");
const { spawn } = require("node:child_process");
const fs = require("node:fs"), os = require("node:os"), path = require("node:path"), { fileURLToPath, pathToFileURL } = require("node:url");

const FPS = 30, HOLD = 0.5, AT_ONCE = 3;
const profile = fs.mkdtempSync(path.join(os.tmpdir(), "shelf-films-"));
app.setPath("userData", profile);
app.commandLine.appendSwitch("disable-renderer-backgrounding");
app.commandLine.appendSwitch("force-color-profile", "srgb");
app.dock?.hide();
app.on("window-all-closed", () => {});
const done = code => { fs.rmSync(profile, { recursive: true, force: true }); app.exit(code); };

function encoder(job, w, h) {
  const webm = job.out.endsWith(".webm"), tmp = job.out + ".part" + (webm ? ".webm" : ".mp4");
  const args = ["-v", "error", "-nostdin", "-y", "-f", "rawvideo", "-pix_fmt", "bgra", "-s", `${w}x${h}`, "-r", String(FPS), "-i", "-", "-an", "-map_metadata", "-1",
    ...(webm ? ["-c:v", "libvpx-vp9", "-pix_fmt", job.alpha ? "yuva420p" : "yuv420p", "-b:v", "0", "-crf", "36", "-deadline", "good", "-cpu-used", "4", "-row-mt", "1", "-auto-alt-ref", "0"]
      : ["-c:v", "libx264", "-preset", "slow", "-crf", "28", "-pix_fmt", "yuv420p", "-movflags", "+faststart"]), "-threads", "2", tmp];
  const p = spawn(process.env.SHELF_FFMPEG || "ffmpeg", args, { stdio: ["pipe", "ignore", "pipe"] });
  let err = "";
  p.stderr.on("data", d => { err += d; });
  const closed = new Promise((ok, no) => p.on("close", c => c === 0 ? ok() : no(new Error("ffmpeg: " + err.trim().slice(0, 300)))));
  return {
    write: buf => new Promise((ok, no) => p.stdin.write(buf, e => e ? no(e) : ok())),
    end: async () => { p.stdin.end(); await closed; fs.renameSync(tmp, job.out); },
    kill: () => { p.kill(); fs.rmSync(tmp, { force: true }); },
  };
}

// Chromium hands out premultiplied pixels. A see-through film needs them straight.
function straight(px) {
  for (let i = 0; i < px.length; i += 4) {
    const a = px[i + 3];
    if (a && a < 255) { px[i] = Math.min(255, Math.round(px[i] * 255 / a)); px[i + 1] = Math.min(255, Math.round(px[i + 1] * 255 / a)); px[i + 2] = Math.min(255, Math.round(px[i + 2] * 255 / a)); }
  }
  return px;
}
const flat = px => { for (let i = 4; i < px.length; i += 4) if (px[i] !== px[0] || px[i + 1] !== px[1] || px[i + 2] !== px[2] || px[i + 3] !== px[3]) return false; return true; };
const differs = (a, b) => { let n = 0; for (let i = 0; i < a.length; i += 4) if (Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2]) + Math.abs(a[i + 3] - b[i + 3]) > 24) n++; return n > a.length / 4 / 2000; };

// A pack comes from someone else. Its pages see their own files and nothing more.
let sessions = 0;
function closed(job) {
  const own = session.fromPartition("film-" + ++sessions), art = [job.stage?.startsWith("img:") && job.stage.slice(4), job.over].filter(Boolean);
  const allowed = new Set([job.page, ...job.files, ...art].map(f => fs.realpathSync(f)));
  own.setPermissionRequestHandler((_w, _p, answer) => answer(false));
  own.setPermissionCheckHandler(() => false);
  own.webRequest.onBeforeRequest((d, answer) => {
    let ok = /^(data|blob):/.test(d.url);
    if (d.url.startsWith("file:")) try { ok = allowed.has(fs.realpathSync(fileURLToPath(d.url.split(/[?#]/, 1)[0]))); } catch { ok = false; }
    if (d.resourceType === "subFrame") ok = false;
    answer({ cancel: !ok });
  });
  return own;
}

async function film(job) {
  const win = new BrowserWindow({ show: false, width: job.width, height: job.height, useContentSize: true, frame: false, transparent: !!job.alpha, backgroundColor: job.alpha ? "#00000000" : "#000000",
    webPreferences: { session: closed(job), offscreen: true, backgroundThrottling: false, sandbox: true, contextIsolation: true, nodeIntegration: false, javascript: true } });
  win.webContents.setFrameRate(FPS);
  win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  win.webContents.on("will-navigate", e => e.preventDefault());
  win.webContents.setWebRTCIPHandlingPolicy("disable_non_proxied_udp");
  const errors = [];
  win.webContents.on("console-message", e => { if (e.level === "error") errors.push(e.message); });
  let out;
  try {
    win.setContentSize(job.width, job.height);
    await win.loadURL(pathToFileURL(job.page).href);
    const stage = job.stage ? (job.stage.startsWith("img:") ? `url("${pathToFileURL(job.stage.slice(4)).href}") center/cover` : job.stage) : "";
    const over = job.over ? pathToFileURL(job.over).href : "";
    const length = await win.webContents.executeJavaScript(`(async () => {
      await document.fonts.ready;
      await Promise.all([...document.images].map(i => i.decode().catch(() => 0)));
      const stage = ${JSON.stringify(stage)}, over = ${JSON.stringify(over)};
      if (stage) document.documentElement.style.background = stage;
      if (${!!job.alpha}) { document.documentElement.style.background = "transparent"; document.body.style.background = "transparent"; }
      if (over) { const i = document.createElement("img"); i.src = over; i.alt = ""; i.style.cssText = "position:fixed;left:0;top:0;z-index:999"; document.body.append(i); await i.decode(); }
      if (window.measure) window.measure();
      const t = window.__timelines && window.__timelines.main;
      if (!t) throw new Error("The page has no window.__timelines.main");
      if (typeof t.pause === "function") t.pause(); return typeof t.duration === "function" ? t.duration() : 0;
    })()`);
    const seconds = Math.min(job.seconds || length, length || job.seconds), frames = Math.max(2, Math.round(seconds * FPS)), hold = Math.round(HOLD * FPS);
    const w = job.size, h = Math.round(job.height * job.size / job.width / 2) * 2;
    out = encoder(job, w, h);
    let first, middle, last, detail = false;
    for (let f = 0; f < frames; f++) {
      const t = Math.min(f / FPS, seconds - 0.001);
      await win.webContents.executeJavaScript(`window.__timelines.main.seek(${t}); new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))`);
      const shot = (await win.webContents.capturePage()).resize({ width: w, height: h, quality: "best" }), px = shot.toBitmap();
      if (px.length !== w * h * 4) throw new Error("A frame came out the wrong size");
      if (job.alpha) straight(px);
      if (!detail && f % 10 === 0 && !flat(px)) detail = true;
      if (f === 0) first = Buffer.from(px);
      if (f === Math.floor(frames / 2)) middle = Buffer.from(px);
      last = px;
      await out.write(px);
    }
    for (let i = 0; i < hold; i++) await out.write(last);
    if (!detail && flat(last)) throw new Error("The film shows one flat colour");
    if (!differs(first, middle) && !differs(middle, last)) errors.unshift("it does not move");
    await out.end(); out = null;
    return errors;
  } finally {
    out?.kill();
    win.destroy();
  }
}

app.whenReady().then(async () => {
  const blocker = powerSaveBlocker.start("prevent-app-suspension");
  const jobs = JSON.parse(fs.readFileSync(process.argv.at(-1), "utf8")), queue = [...jobs];
  let failed = 0;
  const worker = async () => {
    for (let job; (job = queue.shift());) {
      try {
        const errors = await film(job);
        console.log("made " + job.out + (errors.length ? " (" + errors[0].slice(0, 200) + ")" : ""));
      } catch (e) { failed++; console.log("failed " + job.out + ": " + e.message); }
    }
  };
  await Promise.all(Array.from({ length: Math.min(AT_ONCE, jobs.length) }, worker));
  powerSaveBlocker.stop(blocker);
  done(failed ? 1 : 0);
}).catch(e => { console.error(e); done(1); });
