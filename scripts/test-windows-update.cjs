// Disposable hosted Windows runner only: install the signed app, offer it a changed file, then a real update.
// With --close the app downloads the update by itself and installs it when its window is closed.
const assert = require("node:assert/strict");
const { spawn, execFileSync } = require("node:child_process");
const { pair, metadata, refuseChanged, verifyInstalled } = require("./windows-update-qa.cjs");
const fs = require("node:fs");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");
const { setTimeout: delay } = require("node:timers/promises");
if (process.env.GITHUB_ACTIONS !== "true" || process.platform !== "win32") throw Error("Requires a hosted Windows test job");

const closing = process.argv.includes("--close");
const [installers, next] = process.argv.slice(2).filter(a => a !== "--close").map(p => path.resolve(p));
// Windows lists a running program by its full path, and the temp folder can be a short RUNNER~1 name.
const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "NamiCut update ")));
const target = path.join(root, "Installed app"), exe = path.join(target, "NamiCut.exe");
const profile = path.join(root, "Profile"), workspace = path.join(root, "Workspace");
fs.mkdirSync(profile);
fs.mkdirSync(workspace);
// The app's own background download would race the steps below, so only the --close run leaves it on.
fs.writeFileSync(path.join(profile, "updates.json"), JSON.stringify({ auto: closing, lastChecked: null }));
const powershell = (command, file = exe) => execFileSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", command],
  { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], env: { ...process.env, PSModulePath: "", TARGET_EXE: file } }).trim();
const running = () => powershell("@(Get-Process NamiCut -ErrorAction SilentlyContinue | Where-Object Path -eq $env:TARGET_EXE).Count") !== "0";
const stop = async () => {
  // PowerShell exits with 1 when nothing is running, as after --close. The check below catches one that stays open.
  powershell("Get-Process NamiCut -ErrorAction SilentlyContinue | Where-Object Path -eq $env:TARGET_EXE | Stop-Process -Force; exit 0");
  for (let i = 0; i < 50 && running(); i++) await delay(200);
  assert.equal(running(), false, "The installed app did not stop");
};

const { previous, candidate } = pair(installers, next, process.env, file => {
  powershell(`$s = Get-AuthenticodeSignature -LiteralPath $env:TARGET_EXE -ErrorAction Stop
    if ($s.Status -ne 'Valid' -or $s.SignerCertificate.Subject -cne $env:SIGNER -or !$s.TimeStamperCertificate) {
      throw 'Invalid installer signature'
    }`, file);
});
const real = fs.readFileSync(candidate.file);
const changed = Buffer.concat([real, Buffer.from("changed")]);
let offered = { version: candidate.version, bytes: closing ? real : changed };
let checks = 0;
const server = http.createServer((request, response) => {
  response.setHeader("cache-control", "no-store");
  response.setHeader("X-Content-Type-Options", "nosniff");
  if (request.url.startsWith("/latest.yml")) {
    response.setHeader("Content-Type", "text/plain; charset=utf-8");
    checks++;
    return response.end(metadata(offered));
  }
  if (request.url.startsWith("/setup.exe") && !request.url.includes("blockmap")) {
    response.setHeader("Content-Type", "application/octet-stream");
    response.setHeader("content-length", offered.bytes.length);
    return response.end(offered.bytes);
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
    return { socket, close: () => void evaluate("window.close()").catch(() => {}), call: (name, args = {}) => evaluate("window.nami.call(" + JSON.stringify(name) + "," + JSON.stringify(args) + ")") };
  }
  throw Error("No editor window");
}

async function run() {
  execFileSync(previous.file, ["/S", "/D=" + target], { windowsVerbatimArguments: true });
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
  const canvas = { width: 640, height: 360 };
  await app.call("edit", { revision: imported.project.revision, command: { type: "canvas", value: canvas } });
  const before = (await app.call("updateState")).version;
  assert.equal(before, previous.version);
  let view;
  if (closing) {
    for (let i = 0; i < 180; i++, await delay(1000)) {
      view = await app.call("updateState");
      if (view.phase === "ready" || view.phase === "error") break;
    }
    assert.equal(view.phase, "ready", JSON.stringify(view));
    assert.equal(view.next?.version, candidate.version);
    console.log("Downloaded by itself");
    // The window's own close button. A runner without a visible window closes it from the page.
    let pressed = "";
    try { pressed = powershell("(Get-Process NamiCut -ErrorAction Stop | Where-Object { $_.Path -eq $env:TARGET_EXE -and $_.MainWindowHandle -ne 0 } | Select-Object -First 1).CloseMainWindow()"); } catch {}
    console.log("Closing by", pressed === "True" ? "window button" : "page");
    if (pressed !== "True") app.close();
  } else {
    await refuseChanged(app.call, candidate.version);
    console.log("Refused a changed file");
    offered = { version: candidate.version, bytes: real };
    view = await app.call("updateCheck");
    assert.equal(view.phase, "available", JSON.stringify(view));
    assert.equal(view.next?.version, candidate.version);
    view = await app.call("updateDownload");
    assert.equal(view.phase, "ready", JSON.stringify(view));
    app.call("updateInstall").catch(() => {});
  }
  const version = () => { try { return powershell("(Get-Item -LiteralPath $env:TARGET_EXE -ErrorAction Stop).VersionInfo.ProductVersion"); } catch { return ""; } };
  // electron-updater starts the installer with --updated. The app must stay closed after --close, so wait for setup instead.
  const installing = () => powershell("@(Get-CimInstance Win32_Process | Where-Object { $_.Name -ne 'powershell.exe' -and $_.CommandLine -like '*--updated*' }).Count") !== "0";
  let updated = false;
  for (let i = 0; i < 90 && !updated; i++, await delay(1000))
    updated = version().split(".").slice(0, 3).join(".") === candidate.version && (closing ? !installing() : running());
  app.socket.close();
  if (!updated) console.error(powershell("Get-Process NamiCut -ErrorAction SilentlyContinue | Format-List Id,Path,StartTime | Out-String"));
  assert.ok(updated, "Did not update" + (closing ? "" : " and reopen") + ". Version " + version() + ", running " + running());
  if (closing) {
    await delay(5000);
    assert.equal(running(), false, "Reopened without being asked");
  }
  console.log("Updated", before, "to", candidate.version, closing ? "on close and stayed closed" : "and reopened");
  await stop();

  app = await open(feed);
  if (closing) assert.equal((await app.call("updateState")).version, candidate.version);
  else await verifyInstalled({
    call: app.call, version: candidate.version, previous: previous.version, real, changed,
    readPrevious: () => fs.readFileSync(previous.file), offer: data => { offered = data; }, count: () => checks,
  });
  const reopened = (await app.call("open", { id: project.id })).project;
  assert.equal(reopened.id, project.id);
  assert.equal(reopened.canvas.width, canvas.width);
  assert.equal(reopened.canvas.height, canvas.height);
  app.socket.close();
  const saved = JSON.parse(fs.readFileSync(path.join(projectDirectory, "project.nami.json"), "utf8"));
  assert.equal(saved.id, project.id);
  assert.deepEqual(fs.readFileSync(media), fs.readFileSync(clip));
  console.log("Preserved edits and media" + (closing ? "" : ". Refused downgrade and verified current version"));
}
run().catch(error => { console.error(error); process.exitCode = 1; }).finally(async () => {
  await stop();
  server.closeAllConnections();
  server.close();
});
