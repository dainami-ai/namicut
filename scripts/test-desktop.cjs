// Development-only Electron entry point. No test commands or extra IPC in the shipped app.
const assert = require("node:assert/strict");
const { execFileSync, spawnSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");

function run() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "NamiCut editor "));
  console.log("Isolated desktop test folder", root);
  const profile = path.join(root, "profile");
  const workspace = path.join(root, "Test workspace");
  fs.mkdirSync(workspace);
  fs.mkdirSync(profile);
  const source = path.join(root, "test clip.mp4");
  execFileSync(process.env.NAMI_FFMPEG || "ffmpeg", [
    "-v", "error", "-f", "lavfi", "-i", "testsrc2=size=320x180:rate=30:duration=2",
    "-f", "lavfi", "-i", "sine=frequency=440:duration=2", "-c:v", "libx264", "-c:a", "aac", source,
  ]);
  const original = fs.readFileSync(source);
  for (const phase of ["edit", "reopen"]) {
    const child = spawnSync(require("electron"), [__filename, "--workspace", workspace, "--user-data-dir=" + profile], {
      env: { ...process.env, NAMI_USER_DATA: profile, NAMI_AGENT_HOME: path.join(root, "agents"),
        TEST_CLIP: source, TEST_PHASE: phase },
      stdio: "inherit", timeout: 150000,
    });
    if (child.error) throw child.error;
    assert.equal(child.status, 0, phase + " failed");
    assert.ok(fs.existsSync(path.join(profile, phase + ".ok")), phase + " did not finish");
    assert.deepEqual(fs.readFileSync(source), original);
  }
  fs.rmSync(root, { recursive: true, maxRetries: 5 });
  console.log("Desktop smoke passed on", process.platform, process.arch);
}

async function exercise(win) {
  const evaluate = code => win.webContents.executeJavaScript(code);
  const call = (name, args = {}) => evaluate(`window.nami.call(${JSON.stringify(name)}, ${JSON.stringify(args)})`);
  const waitFor = async expression => {
    const deadline = Date.now() + 15000;
    while (!await evaluate("Boolean(" + expression + ")")) {
      if (Date.now() > deadline) throw Error("Editor did not reach " + expression);
      await new Promise(resolve => setTimeout(resolve, 100));
    }
  };
  await waitFor('document.querySelector("#root button")');
  const phase = process.env.TEST_PHASE;
  let { project } = await call("state");
  if (phase === "edit") {
    if (process.platform !== "darwin") {
      const message = await evaluate('window.nami.call("sources", {}).then(() => "", e => e.message)');
      assert.match(message, /Recording currently requires macOS/);
    }
    ({ project } = await call("create", { name: "Portable edit" }));
    ({ project } = await call("import", { revision: project.revision, files: [process.env.TEST_CLIP], mode: "copy" }));
    const edit = async command => (await call("edit", { revision: project.revision, command })).project;
    project = await edit({ type: "canvas", value: { width: 320, height: 180 } });
    project = await edit({ type: "cutRange", start: 500000, end: 1000000, ripple: true });
    assert.equal(project.clips.length, 2);
    assert.equal((await call("history", { direction: "undo" })).project.clips.length, 1);
    ({ project } = await call("history", { direction: "redo" }));
  }
  assert.equal(project.name, "Portable edit");
  assert.ok(project.assets.some(asset => asset.kind === "video" && asset.hasAudio));
  assert.ok(project.assets.some(asset => asset.kind === "image"), "Missing default wallpaper");
  for (const asset of project.assets) assert.match(asset.path, /^media\/[^/\\]+$/);
  assert.equal(project.clips.length, 2);
  assert.equal(Math.max(...project.clips.map(c => c.start + c.duration)), 1500000);
  if (phase === "reopen") {
    const click = async selector => {
      const button = "document.querySelector(" + JSON.stringify(selector) + ")";
      await waitFor(button + " && !" + button + ".disabled");
      await win.webContents.executeJavaScript(button + ".click()", true);
    };
    await click('[aria-label="Open Portable edit"]');
    await click(".project-view-tabs button:nth-child(2)");
    await waitFor('document.querySelector(".timeline-viewport")?.offsetWidth');
    assert.equal((await call("state")).project.id, project.id);
    const result = await call("export", { revision: project.revision, filename: "example.mp4" });
    assert.equal(result.delivery.exports[0].path, "exports/example.mp4");
    const probe = JSON.parse(execFileSync(process.env.NAMI_FFPROBE || "ffprobe",
      ["-v", "error", "-show_format", "-show_streams", "-of", "json", result.file], { encoding: "utf8" }));
    const video = probe.streams.find(s => s.codec_type === "video");
    assert.deepEqual([video.width, video.height], [320, 180]);
    assert.ok(probe.streams.some(s => s.codec_type === "audio"));
    assert.ok(Math.abs(Number(probe.format.duration) - 1.5) < 0.1);
    const samples = execFileSync(process.env.NAMI_FFMPEG || "ffmpeg",
      ["-v", "error", "-i", result.file, "-vn", "-ac", "1", "-f", "s16le", "-"]);
    assert.ok(samples.some(byte => byte !== 0), "Exported audio is silent");
    console.log("Export verified", video.width, video.height, probe.format.duration, "seconds with audio");
  }
  fs.writeFileSync(path.join(process.env.NAMI_USER_DATA, phase + ".ok"), "passed");
  console.log("Editor verified", phase);
}

if (!process.versions.electron) run();
else {
  const { app } = require("electron");
  const fail = error => { console.error(error); app.exit(1); };
  process.on("unhandledRejection", fail);
  app.once("browser-window-created", (_, win) => {
    win.webContents.once("did-finish-load", () => exercise(win).then(() => app.quit(), fail));
    win.webContents.once("render-process-gone", (_, info) => fail(info.reason));
  });
  require("../dist/main.cjs");
}
