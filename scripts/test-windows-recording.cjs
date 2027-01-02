// Hosted Windows only. Never choose a user's desktop, camera or microphone.
const assert = require("node:assert/strict");
const { execFile, spawn } = require("node:child_process");
const run = require("node:util").promisify(execFile);
const { setTimeout: delay } = require("node:timers/promises");
const fs = require("node:fs");
const path = require("node:path");

const marker = () => path.join(process.env.NAMI_USER_DATA, "source-window.json");
let sourceWindow;
if (process.env.TEST_TITLE && process.versions.electron) {
  const { app, BrowserWindow } = require("electron");
  app.whenReady().then(async () => {
    sourceWindow = new BrowserWindow({ title: process.env.TEST_TITLE, width: 400, height: 300,
      alwaysOnTop: true, backgroundColor: "#00ff00" });
    await sourceWindow.loadURL("data:text/html," + encodeURIComponent(
      '<title>' + process.env.TEST_TITLE + '</title><body style="background:lime"><h1>Window test</h1>'));
    sourceWindow.show();
    sourceWindow.setTitle(process.env.TEST_TITLE);
    const id = sourceWindow.getNativeWindowHandle().readUInt32LE(0);
    console.log("Fixture media ID", sourceWindow.getMediaSourceId(), "visible", sourceWindow.isVisible());
    fs.writeFileSync(marker(), JSON.stringify({ id, pid: process.pid }), { flag: "wx" });
    console.log("Generated test window ready", id);
    // Electron on Windows may see EOF on stdin before the parent closes it.
    // Retain the fixture until its owner removes the marker or its watchdog expires.
    const check = setInterval(() => {
      if (!fs.existsSync(marker())) { clearInterval(check); app.quit(); }
    }, 200);
    setTimeout(() => app.quit(), 85000).unref();
    app.on("quit", () => console.log("Generated test window closed"));
  });
}

module.exports = async function testRecording(call, evaluate, ffprobe, ffmpeg, windowOnly) {
  const title = "NamiCut generated source " + process.pid;
  const child = windowOnly && spawn(process.execPath, [__filename, "--user-data-dir=" + path.join(process.env.NAMI_USER_DATA, "source")],
    { env: { ...process.env, TEST_TITLE: title }, stdio: ["ignore", "inherit", "inherit"] });
  const closed = child && new Promise(resolve => child.once("close", resolve));
  try {
    await call("transcriptionPrefs", { autoTranscribe: false, model: "tiny.en", language: "en" });
    await evaluate(`window.recordingTest = []; window.nami.subscribe(e => {
      if (["capture","preview","takeReady","error"].includes(e.type))
        window.recordingTest.push({ type:e.type,event:e.event,channel:e.channel,message:e.message });
    }); true`);
    const wait = async (name, count = 1) => {
      for (let i = 0; i < 450; i++) {
        const events = await evaluate("window.recordingTest");
        const failure = events.find(e => e.type === "error" || e.event === "error");
        if (failure) throw Error(failure.message);
        if (events.filter(e => (e.event || e.type) === name).length >= count) return;
        await delay(100);
      }
      throw Error("Capture did not reach " + name);
    };
    const record = async (options, roles) => {
      await evaluate("window.recordingTest.length = 0");
      await call("create", { name: "Recording test" });
      console.log("Starting preview", options.kind);
      await call("preview", { ...options, sessionId: "test" });
      await wait("preview-ready");
      await wait("frame");
      await call("previewStop", { sessionId: "test" });
      console.log("Starting capture", options.kind);
      await call("capture", { ...options, fps: 30, countdownSeconds: 0 });
      await wait("recording");
      await delay(1300);
      await call("captureControl", { action: "pause" });
      await wait("paused");
      await delay(800);
      await call("captureControl", { action: "resume" });
      await wait("recording", 2);
      await delay(1300);
      await call("captureControl", { action: "stop" });
      await wait("takeReady");
      // Saving a take returns to Record, which opens a live preview for the next take.
      const close = `document.querySelector('button[aria-label="Close Record"]:not(:disabled)')`;
      let closedStudio = false;
      for (let i = 0; i < 100 && !closedStudio; i++) {
        closedStudio = await evaluate(`(() => { const b = ${close}; if (!b) return false; b.click(); return true; })()`);
        if (!closedStudio) await delay(50);
      }
      assert.ok(closedStudio, "Record did not reopen after saving the take");
      const { project, projectDirectory } = await call("state");
      const capture = project.takes.at(-1).capture;
      assert.deepEqual(capture.sources.map(s => s.role).sort(), roles);
      const lengths = await Promise.all(capture.sources.map(async s => {
        const asset = project.assets.find(a => a.id === s.assetId);
        const file = path.join(projectDirectory, asset.path);
        const probe = await run(ffprobe, ["-v", "error", "-show_entries", "format=duration",
          "-of", "default=nw=1:nk=1", file], { windowsHide: true });
        return Number(probe.stdout);
      }));
      assert.ok(lengths.every(n => n >= 2.5 && n < 3.4), "Pause timing: " + lengths);
      assert.ok(Math.max(...lengths) - Math.min(...lengths) < 0.06, "Track sync: " + lengths);
      const root = path.join(projectDirectory, "recordings");
      const take = path.join(root, fs.readdirSync(root)[0]);
      if (roles.includes("screen")) {
        assert.match(capture.cursor.path, /^recordings\/[^/]+\/cursor\.json$/);
        assert.ok(!capture.cursor.lost);
        const { stdout: pixel } = await run(ffmpeg, ["-v", "error", "-ss", "0.5", "-i", path.join(take, "screen.mov"),
          "-vf", "crop=8:8,scale=1:1", "-frames:v", "1", "-pix_fmt", "rgb24", "-f", "rawvideo", "-"],
          { encoding: "buffer", windowsHide: true });
        assert.ok(pixel[0] < 60 && pixel[1] > 190 && pixel[2] < 60, "Expected generated green window");
      }
      const originals = fs.readdirSync(take).filter(name => name.endsWith(".webm"));
      // Screen plus camera on a small PC is the only recording that uses H.264.
      const small = require("node:os").cpus().length < 8 && roles.includes("screen") && roles.includes("camera");
      for (const name of originals.filter(name => /^(screen|camera)-/.test(name))) {
        const { stdout: codec } = await run(ffprobe, ["-v", "error", "-select_streams", "v:0", "-show_entries", "stream=codec_name",
          "-of", "default=nw=1:nk=1", path.join(take, name)], { windowsHide: true });
        assert.equal(codec.trim(), small ? "h264" : "vp8", name);
      }
      const sizes = () => originals.map(name => fs.statSync(path.join(take, name)).size);
      const before = sizes();
      // Exercise the standalone CLI without blocking the editor during take import.
      const recovery = await run(process.execPath, [require.resolve("./recover-windows.cjs"), take], {
        env: { ...process.env, ELECTRON_RUN_AS_NODE: "1", NAMI_FFMPEG: ffmpeg }, windowsHide: true,
      });
      const result = JSON.parse(recovery.stdout);
      assert.equal(result.recovered.length, 2 * roles.length);
      assert.deepEqual(result.failed, []);
      assert.deepEqual(sizes(), before);
      const saved = await call("state");
      assert.deepEqual(saved.project.takes.at(-1).capture, capture);
      assert.equal(require("electron").BrowserWindow.getAllWindows().length, 1, "Recorder windows still open");
      console.log("Recording verified", roles.join(", "), lengths, "seconds excluding pause");
    };
    // The recorder window dies mid-recording: the take is still saved and the editor is free again.
    const crash = async options => {
      await evaluate("window.recordingTest.length = 0");
      await call("create", { name: "Crash test" });
      await call("capture", { ...options, fps: 30, countdownSeconds: 0 });
      await wait("recording");
      await delay(3000);
      const { webContents } = require("electron");
      const recorder = webContents.getAllWebContents().find(wc => wc.getURL().includes("windows-media.html"));
      assert.ok(recorder, "Recorder window not found");
      recorder.forcefullyCrashRenderer();
      let events = [];
      for (let i = 0; i < 450 && !events.some(e => e.type === "takeReady"); i++) {
        await delay(100);
        events = await evaluate("window.recordingTest");
      }
      assert.ok(events.some(e => e.type === "takeReady"), "Crashed recording was not saved");
      assert.ok(events.some(e => /closed unexpectedly.*saved/.test(e.message || "")), "Missing crash message");
      const { project, projectDirectory } = await call("state");
      for (const s of project.takes.at(-1).capture.sources) {
        const { stdout } = await run(ffprobe, ["-v", "error", "-show_entries", "format=duration", "-of", "default=nw=1:nk=1",
          path.join(projectDirectory, project.assets.find(a => a.id === s.assetId).path)], { windowsHide: true });
        assert.ok(Number(stdout) > 1.5 && Number(stdout) < 4.5, s.role + " length " + stdout);
      }
      console.log("Crashed recorder kept its take");
    };
    if (!windowOnly) {
      const sources = await call("sources");
      const camera = sources.cameras.find(d => /fake/i.test(d.name));
      const mic = sources.microphones.find(d => /fake/i.test(d.name));
      assert.ok(camera && mic, "Missing Chromium test devices");
      const options = { kind: "camera", cameraId: camera.id, microphone: true, microphoneId: mic.id };
      await record(options, ["camera", "microphone"]);
      await crash(options);
      // Quit with a live preview as well as with a closed studio in the window phase.
      await evaluate("window.recordingTest.length = 0");
      await call("preview", { ...options, sessionId: "quit-check" });
      await wait("preview-ready");
      await wait("frame");
      console.log("Quitting with live camera preview");
      return;
    }
    // Window titles can be localized or suffixed. Select only the exact HWND
    // returned by the live fixture process, never a different listed window.
    for (let i = 0; i < 100 && !fs.existsSync(marker()); i++) await delay(100);
    const { id, pid } = JSON.parse(fs.readFileSync(marker(), "utf8"));
    assert.equal(pid, child.pid);
    assert.ok(Number.isSafeInteger(id) && id > 0);
    let source;
    for (let i = 0; i < 15 && !source; i++) {
      if (child.exitCode !== null) break;
      await delay(300);
      const { windows, desktopError } = await call("sources");
      assert.ok(!desktopError, desktopError);
      source = windows.find(w => w.id === id && w.pid === pid);
    }
    if (!source) {
      const all = await require("electron").desktopCapturer.getSources({
        types: ["window"], thumbnailSize: { width: 0, height: 0 },
      });
      const { stdout: rows } = await run(path.resolve("dist/nami-geometry.exe"), [], { windowsHide: true });
      console.log("Fixture exit code", child.exitCode, "handles owned by fixture",
        rows.split(/\r?\n/).filter(line => Number(line.split(" ")[1]) === pid),
        "Electron window count", all.length, "fixture listed",
        all.some(w => Number(w.id.split(":")[1]) === id), "Win32 fixture",
        rows.split(/\r?\n/).find(line => line.startsWith(id + " " + pid + " ")) || "missing");
    }
    assert.ok(source && child.exitCode === null, "Generated window missing from picker");
    await record({ kind: "window", sourceId: source.id }, ["screen"]);
    const fake = (await call("sources")).cameras.find(d => /fake/i.test(d.name));
    assert.ok(fake, "Missing Chromium test camera");
    await record({ kind: "window", sourceId: source.id, cameraId: fake.id }, ["camera", "screen"]);
    // A window on top of the recorded one keeps its pointer and clicks out of the recording.
    const { BrowserWindow } = require("electron");
    const x = Math.round(source.x + source.logicalWidth / 2), y = Math.round(source.y + source.logicalHeight / 2);
    const sampler = spawn(path.resolve("dist/nami-geometry.exe"), [id, 0, 0, 1, 1].map(String), { windowsHide: true });
    const lines = require("node:readline").createInterface({ input: sampler.stdout })[Symbol.asyncIterator]();
    const sample = async () => { sampler.stdin.write("sample\n"); return (await lines.next()).value; };
    await run("powershell", ["-NoProfile", "-Command", "Add-Type -AssemblyName System.Windows.Forms; " +
      `[System.Windows.Forms.Cursor]::Position = New-Object System.Drawing.Point(${x}, ${y})`], { windowsHide: true });
    assert.match(await sample(), /^\d+ \d+ \d+ \d+ 0$/, "Pointer over the recorded window");
    const cover = new BrowserWindow({ x: x - 100, y: y - 100, width: 200, height: 200, frame: false, focusable: false });
    cover.setAlwaysOnTop(true, "screen-saver");
    cover.moveTop();
    await delay(700);
    assert.equal(await sample(), "-", "Pointer over a covering window");
    cover.destroy();
    sampler.stdin.end();
    console.log("Covered window keeps its pointer private");
  } finally {
    if (child) {
      fs.rmSync(marker(), { force: true });
      const timer = setTimeout(() => child.kill(), 3000);
      await closed;
      clearTimeout(timer);
    }
  }
};
