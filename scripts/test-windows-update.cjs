// Disposable hosted Windows runner only: install the signed app, offer it a changed file, then a real update.
const assert = require("node:assert/strict");
const { spawn, execFileSync } = require("node:child_process");
const { createHash } = require("node:crypto");
const fs = require("node:fs");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");
const { setTimeout: delay } = require("node:timers/promises");
if (process.env.GITHUB_ACTIONS !== "true" || process.platform !== "win32") throw Error("Requires a hosted Windows test job");

const [installers, next] = process.argv.slice(2).map(p => path.resolve(p));
const setup = folder => {
  const files = fs.readdirSync(folder).filter(f => f.endsWith("-setup.exe"));
  assert.equal(files.length, 1);
  return path.join(folder, files[0]);
};
// Windows lists a running program by its full path, and the temp folder can be a short RUNNER~1 name.
const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "NamiCut update ")));
const target = path.join(root, "Installed app"), exe = path.join(target, "NamiCut.exe");
const profile = path.join(root, "Profile"), workspace = path.join(root, "Workspace");
fs.mkdirSync(profile);
fs.mkdirSync(workspace);
const powershell = command => execFileSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", command],
  { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], env: { ...process.env, PSModulePath: "", TARGET_EXE: exe } }).trim();
const running = () => powershell("@(Get-Process NamiCut -ErrorAction SilentlyContinue | Where-Object Path -eq $env:TARGET_EXE).Count") !== "0";
const stop = async () => {
  powershell("Get-Process NamiCut -ErrorAction SilentlyContinue | Where-Object Path -eq $env:TARGET_EXE | Stop-Process -Force");
  for (let i = 0; i < 50 && running(); i++) await delay(200);
};

const real = fs.readFileSync(setup(next));
const changed = Buffer.concat([real, Buffer.from("changed")]);
let offered = changed;
const server = http.createServer((request, response) => {
  if (request.url.startsWith("/latest.yml")) {
    const sha512 = createHash("sha512").update(offered).digest("base64");
    return response.end(`version: 99.0.0\nfiles:\n  - url: setup.exe\n    sha512: ${sha512}\n    size: ${offered.length}\npath: setup.exe\nsha512: ${sha512}\nreleaseDate: '2026-01-01T00:00:00.000Z'\n`);
  }
  if (request.url.startsWith("/setup.exe") && !request.url.includes("blockmap")) {
    response.setHeader("content-length", offered.length);
    return response.end(offered);
  }
  response.statusCode = 404;
  response.end();
});

async function open(feed) {
  fs.rmSync(path.join(profile, "DevToolsActivePort"), { force: true });
  const child = spawn(exe, ["--workspace", workspace, "--user-data-dir=" + profile,
    "--remote-debugging-address=127.0.0.1", "--remote-debugging-port=0"],
  { stdio: "inherit", env: { ...process.env, NAMI_USER_DATA: profile, NAMI_AGENT_HOME: path.join(root, "Agents"), NAMI_UPDATE_FEED: feed } });
  child.once("error", error => { console.error(error); process.exitCode = 1; });
  for (let i = 0; i < 300; i++, await delay(200)) {
    const file = path.join(profile, "DevToolsActivePort");
    if (!fs.existsSync(file)) continue;
    // Windows can hold the file for a moment while it is written.
    let port = 0;
    try { port = Number(fs.readFileSync(file, "utf8").split("\n")[0]); } catch {}
    if (!port) continue;
    const url = "http://127.0.0.1:" + port + "/json/list";
    const page = (await fetch(url).then(r => r.json()).catch(() => [])).find(p => p.type === "page" && p.url.startsWith("file:"));
    if (!page) continue;
    const socket = new WebSocket(page.webSocketDebuggerUrl);
    await new Promise((resolve, reject) => { socket.onopen = resolve; socket.onerror = reject; });
    let id = 0;
    const waiting = new Map();
    socket.onmessage = event => {
      const reply = JSON.parse(event.data), done = waiting.get(reply.id);
      if (!done) return;
      waiting.delete(reply.id);
      const error = reply.error?.message || reply.result?.exceptionDetails?.exception?.description;
      error ? done.reject(Error(error)) : done.resolve(reply.result.result.value);
    };
    const evaluate = expression => new Promise((resolve, reject) => {
      waiting.set(++id, { resolve, reject });
      socket.send(JSON.stringify({ id, method: "Runtime.evaluate", params: { expression, awaitPromise: true, returnByValue: true } }));
    });
    await evaluate(`new Promise(resolve => {const ready=()=>window.nami && document.querySelector("#root button") ? resolve(true) : setTimeout(ready,100);ready()})`);
    return { socket, call: (name, args = {}) => evaluate("window.nami.call(" + JSON.stringify(name) + "," + JSON.stringify(args) + ")") };
  }
  throw Error("No editor window");
}

async function run() {
  execFileSync(setup(installers), ["/S", "/D=" + target], { windowsVerbatimArguments: true });
  assert.ok(fs.existsSync(exe), "Not installed");
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  const feed = "http://127.0.0.1:" + server.address().port + "/";

  let app = await open(feed);
  // An empty project is cleared on quit, so give it a clip.
  const clip = path.join(root, "clip.mp4");
  execFileSync(path.join(target, "resources", "media-tools", "ffmpeg.exe"),
    ["-v", "error", "-f", "lavfi", "-i", "color=red:s=320x180:r=30:d=1", "-c:v", "libx264", clip]);
  const { project, projectDirectory } = await app.call("create", { name: "Kept project" });
  const imported = await app.call("import", { revision: project.revision, files: [clip], mode: "copy" });
  const media = path.join(projectDirectory, imported.project.assets.find(a => a.kind === "video").path);
  const before = (await app.call("updateState")).version;
  assert.notEqual(before, "99.0.0");
  let view = await app.call("updateCheck");
  assert.equal(view.phase, "available", JSON.stringify(view));
  view = await app.call("updateDownload");
  assert.equal(view.phase, "error", "A changed file was accepted: " + JSON.stringify(view));
  assert.match(view.message, /signature could not be verified/);
  console.log("Refused a changed file:", view.message);

  offered = real;
  view = await app.call("updateCheck");
  assert.equal(view.phase, "available", JSON.stringify(view));
  view = await app.call("updateDownload");
  assert.equal(view.phase, "ready", JSON.stringify(view));
  app.call("updateInstall").catch(() => {});
  const version = () => { try { return powershell("(Get-Item -LiteralPath $env:TARGET_EXE -ErrorAction Stop).VersionInfo.ProductVersion"); } catch { return ""; } };
  let updated = false;
  for (let i = 0; i < 90 && !updated; i++, await delay(1000)) updated = version().startsWith("99.0.0") && running();
  app.socket.close();
  if (!updated) console.error(powershell("Get-Process NamiCut -ErrorAction SilentlyContinue | Format-List Id,Path,StartTime | Out-String"));
  assert.ok(updated, "Did not update and reopen. Version " + version() + ", running " + running());
  console.log("Updated", before, "to 99.0.0 and reopened");
  await stop();

  app = await open(feed);
  view = await app.call("updateCheck");
  assert.equal(view.version, "99.0.0");
  assert.equal(view.phase, "latest", JSON.stringify(view));
  app.socket.close();
  const saved = JSON.parse(fs.readFileSync(path.join(projectDirectory, "project.nami.json"), "utf8"));
  assert.equal(saved.id, project.id);
  assert.deepEqual(fs.readFileSync(media), fs.readFileSync(clip));
  console.log("The project and its clip are still there and the app says it is up to date");
}
run().catch(error => { console.error(error); process.exitCode = 1; }).finally(async () => {
  await stop();
  server.closeAllConnections();
  server.close();
});
