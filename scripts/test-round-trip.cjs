// Standalone QA driver. Only synthetic projects from this run may enter the exchange.
// Exercise the same renderer bridge in a development build and a clean NSIS install.
const assert = require("node:assert/strict");
const { spawn, execFileSync } = require("node:child_process");
const { createHash } = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { setTimeout: delay } = require("node:timers/promises");

const [phase, first, second] = process.argv.slice(2);
assert.ok(["create", "edit", "verify"].includes(phase));
const installed = process.env.NAMI_TEST_INSTALL;
const media = installed ? path.join(path.dirname(installed), "resources", "media-tools")
  : path.resolve("native/windows-x64/media-tools");
const tool = name => process.platform === "win32" ? path.join(media, name + ".exe")
  : process.env["NAMI_" + name.toUpperCase()] || name;
const hash = file => createHash("sha256").update(fs.readFileSync(file)).digest("hex");
if (installed && process.env.NAMI_TEST_GEOMETRY_HASH !== "not-applicable") {
  const expected = process.env.NAMI_TEST_GEOMETRY_HASH || "";
  assert.match(expected, /^[a-f0-9]{64}$/i, "Missing capture helper checksum");
  const helper = path.join(path.dirname(installed), "resources", "app.asar.unpacked", "dist", "nami-geometry.exe");
  assert.equal(hash(helper), expected.toLowerCase(), "Installed capture helper differs from build");
}
const json = file => JSON.parse(fs.readFileSync(file, "utf8"));
const source = `<!doctype html><html><body style="margin:0">
  <main data-composition-id="main" data-duration="1" data-width="320" data-height="180">
  <div id="block" style="width:80px;height:60px"></div></main>
  <script>window.__timelines={main:{seek(t){document.getElementById("block").style.background=t<.5?"lime":"yellow"}}}</script>
  </body></html>`;

// Use a new, loopback-only Electron debugging endpoint for each disposable profile.
// No automation entry point or test files are added to NamiCut.
async function connect(child, profile) {
  const file = path.join(profile, "DevToolsActivePort");
  for (let attempt = 0; attempt < 300; attempt++) {
    if (!child.pid || child.exitCode !== null) throw Error("Editor exited before opening");
    // Windows can hold the file for a moment while it is written.
    let port = 0;
    try { port = Number(fs.readFileSync(file, "utf8").split("\n")[0]); } catch {}
    if (port) {
      const url = "127.0.0.1:" + port;
      const pages = await fetch("http://" + url + "/json/list").then(r => r.json());
      const page = pages.find(p => p.type === "page" && p.url.startsWith("file:"));
      if (page) {
        assert.ok(page.webSocketDebuggerUrl.startsWith("ws://" + url + "/"));
        const socket = new WebSocket(page.webSocketDebuggerUrl);
        await new Promise((resolve, reject) => { socket.onopen = resolve; socket.onerror = reject; });
        let id = 0;
        const evaluate = expression => new Promise((resolve, reject) => {
          const timer = setTimeout(() => reject(Error("Editor command timed out")), 150000);
          socket.onclose = () => { clearTimeout(timer); reject(Error("Editor closed")); };
          socket.onmessage = event => {
            const reply = JSON.parse(event.data);
            if (reply.id !== id) return;
            clearTimeout(timer);
            const error = reply.error?.message || reply.result?.exceptionDetails?.exception?.description;
            if (error) reject(Error(error));
            else resolve(reply.result.result.value);
          };
          socket.send(JSON.stringify({ id: ++id, method: "Runtime.evaluate",
            params: { expression, awaitPromise: true, returnByValue: true } }));
        });
        return { socket, evaluate };
      }
    }
    await delay(100);
  }
  throw Error("No editor window");
}

function verifyMedia(directory, project, proof) {
  assert.equal(project.id, proof.id);
  const video = project.assets.find(asset => asset.kind === "video");
  assert.match(video.path, /^media\/[^/\\]+$/);
  assert.equal(hash(path.join(directory, video.path)), proof.sha256);
  for (const asset of project.assets) {
    assert.match(asset.path, /^media\/[^/\\]+$/);
    assert.ok(fs.statSync(path.join(directory, asset.path)).isFile());
  }
  return video.path;
}

function verifyExport(file) {
  const probe = JSON.parse(execFileSync(tool("ffprobe"), ["-v", "error", "-show_streams", "-show_format", "-of", "json", file]));
  const video = probe.streams.find(s => s.codec_type === "video");
  assert.deepEqual([video.width, video.height], [320, 180]);
  assert.ok(Math.abs(+probe.format.duration - 1.5) < 0.05);
  const audio = execFileSync(tool("ffmpeg"), ["-v", "error", "-i", file, "-vn", "-ac", "1", "-f", "s16le", "-"]);
  assert.ok(audio.some(byte => byte !== 0), "Silent export");
  const rgb = (time, x, y) => execFileSync(tool("ffmpeg"), ["-v", "error", "-ss", time, "-i", file,
    "-vf", "crop=8:8:" + x + ":" + y + ",scale=1:1", "-frames:v", "1", "-pix_fmt", "rgb24", "-f", "rawvideo", "-"]);
  for (const [time, x, y, expected] of [
    ["0.45", 250, 60, [255, 0, 0]], ["0.55", 250, 60, [0, 0, 255]],
    ["0.20", 20, 20, [0, 255, 0]], ["0.80", 20, 20, [255, 255, 0]],
  ]) {
    const pixel = rgb(time, x, y);
    assert.ok(expected.every((v, i) => Math.abs(pixel[i] - v) < 45), "Unexpected frame at " + time + "s: " + [...pixel]);
  }
  console.log("Verified 1.5 s MP4, sound, cut at 0.5 s and animated overlay");
}

// Copy a known set of files, including across the Windows runner's checkout and temp drives.
function copyProject(from, to, proof) {
  const saved = json(path.join(from, "project.nami.json"));
  verifyMedia(from, saved, proof);
  fs.mkdirSync(path.join(to, "media"), { recursive: true });
  for (const asset of saved.assets) {
    delete asset.originalPath;
    fs.copyFileSync(path.join(from, asset.path), path.join(to, asset.path));
  }
  fs.writeFileSync(path.join(to, "project.nami.json"), JSON.stringify(saved));
  return json(path.join(to, "project.nami.json"));
}

async function run(root) {
  const workspace = path.join(root, "Fresh workspace"), profile = path.join(root, "Profile");
  fs.mkdirSync(workspace);
  fs.mkdirSync(profile);
  const input = path.join(workspace, "NamiCut Projects", "Moved project 測試");
  let proof;
  if (phase !== "create") {
    proof = json(path.join(first, "proof.json"));
    const saved = copyProject(path.resolve(first, "project"), input, proof);
    const file = path.join(input, verifyMedia(input, saved, proof));
    fs.renameSync(file, file + ".offline");
    assert.throws(() => verifyMedia(input, saved, proof), { code: "ENOENT" });
    fs.renameSync(file + ".offline", file);
    console.log("Missing media detected by transfer check");
  }
  const child = spawn(installed || require(path.resolve("node_modules/electron")), [
    ...(installed ? [] : ["."]), "--workspace", workspace, "--user-data-dir=" + profile,
    "--remote-debugging-address=127.0.0.1", "--remote-debugging-port=0",
  ], { stdio: "inherit", env: { ...process.env, NAMI_USER_DATA: profile, NAMI_AGENT_HOME: path.join(root, "Agents") } });
  const exited = new Promise(resolve => child.once("close", resolve));
  child.once("error", error => { console.error(error); process.exitCode = 1; });
  let session;
  try {
    session = await connect(child, profile);
    const { evaluate } = session;
    await evaluate(`new Promise(resolve => {const ready=()=>window.nami && document.querySelector("#root button") ? resolve(true) : setTimeout(ready,100);ready()})`);
    const call = (name, args = {}) => evaluate("window.nami.call(" + JSON.stringify(name) + "," + JSON.stringify(args) + ")");
    let { project, projectDirectory } = await call("state");
    const edit = async command => {
      ({ project } = await call("edit", { revision: project.revision, command }));
    };
    if (phase === "create") {
      const clip = path.join(root, "Source 影片.mp4");
      execFileSync(tool("ffmpeg"), ["-v", "error", "-f", "lavfi", "-i",
        "color=red:s=320x180:r=30:d=2,drawbox=color=blue:t=fill:enable='gte(t,1)'",
        "-f", "lavfi", "-i", "sine=frequency=440:duration=2", "-c:v", "libx264", "-c:a", "aac", clip]);
      ({ project, projectDirectory } = await call("create", { name: "Transfer 測試" }));
      proof = { id: project.id, sha256: hash(clip), origin: process.platform };
      ({ project } = await call("import", { revision: project.revision, files: [clip], mode: "copy" }));
      await edit({ type: "canvas", value: { width: 320, height: 180 } });
      const assetId = project.assets.find(a => a.kind === "video").id;
      await edit({ type: "transcript", assetId, words: [
        { id: "hello", assetId, text: "Hello", start: 100000, end: 400000 },
      ] });
      await edit({ type: "captions" });
      await edit({ type: "cutRange", start: 500000, end: 1000000, ripple: true });
      ({ project } = await call("motion", { revision: project.revision, source, duration: 1000000, start: 0 }));
      assert.equal(hash(clip), proof.sha256);
    }
    verifyMedia(projectDirectory, project, proof);
    assert.equal(project.captions[0].text, phase === "verify" ? "Returned" : "Hello");
    if (phase === "edit") {
      await edit({ type: "caption", id: project.captions[0].id, value: { text: "Returned" } });
      assert.equal(project.captions[0].text, "Returned");
    }
    const result = await call("export", { revision: project.revision, filename: "roundtrip.mp4" });
    verifyExport(result.file);
    verifyMedia(projectDirectory, project, proof);
    if (phase !== "verify") {
      const out = phase === "create" ? first : second;
      const target = path.join(out, "project");
      fs.mkdirSync(out);
      copyProject(projectDirectory, target, proof);
      fs.writeFileSync(path.join(out, "proof.json"), JSON.stringify(proof));
    }
    console.log("Passed", phase, proof.origin, "on", process.platform, installed ? "installed app" : "source", proof.sha256);
  } finally {
    session?.socket.close();
    if (child.exitCode === null) child.kill();
    await exited;
  }
}
const root = fs.mkdtempSync(path.join(os.tmpdir(), "NamiCut exchange "));
run(root).finally(() => fs.rmSync(root, { recursive: true, force: true, maxRetries: 5 }))
  .catch(error => { console.error(error); process.exitCode = 1; });
