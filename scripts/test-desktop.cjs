// Development-only Electron entry point. No test commands or extra IPC in the shipped app.
const assert = require("node:assert/strict");
const { execFileSync, spawnSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");

const testRecording = process.platform === "win32" && process.env.GITHUB_ACTIONS === "true" && process.env.NAMI_TEST_RECORDING === "1";
const staged = process.platform === "win32" && path.resolve("native/windows-x64/media-tools");
const ffmpeg = process.env.NAMI_FFMPEG || (staged && fs.existsSync(staged) ? path.join(staged, "ffmpeg.exe") : "ffmpeg");
const ffprobe = process.env.NAMI_FFPROBE || (staged && fs.existsSync(staged) ? path.join(staged, "ffprobe.exe") : "ffprobe");

function run() {
  const full = process.argv.includes("--runtime");
  if (full) assert.ok(process.env.NAMI_TEST_SPEECH, "Supply the whisper.cpp jfk.wav sample");
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "NamiCut editor "));
  console.log("Isolated desktop test folder", root);
  const appData = process.platform === "win32" ? path.join(root, "AppData", "Roaming")
    : path.join(root, "Library", "Application Support");
  const profile = path.join(appData, "Nami Editor");
  const workspace = path.join(root, "Test workspace");
  fs.mkdirSync(workspace);
  fs.mkdirSync(profile, { recursive: true });
  const source = path.join(root, "test clip.mp4");
  execFileSync(ffmpeg, [
    "-v", "error", "-f", "lavfi", "-i", "testsrc2=size=320x180:rate=30:duration=2",
    "-f", "lavfi", "-i", "sine=frequency=440:duration=2", "-c:v", "libx264", "-c:a", "aac", source,
  ]);
  const original = fs.readFileSync(source);
  function exercisePhase(phase, timeout) {
    console.log("Starting editor", phase);
    const child = spawnSync(require("electron"), [__filename, "--workspace", workspace, "--user-data-dir=" + profile], {
      env: { ...process.env, NAMI_USER_DATA: profile, NAMI_AGENT_HOME: path.join(root, "agents"),
        TEST_CLIP: source, TEST_PHASE: phase, TEST_RUNTIME: full ? "1" : "" },
      stdio: "inherit", timeout,
    });
    if (child.error) throw child.error;
    assert.equal(child.status, 0, phase + " failed");
    assert.ok(fs.existsSync(path.join(profile, phase + ".ok")), phase + " did not finish");
    assert.deepEqual(fs.readFileSync(source), original);
  }
  exercisePhase("edit", 150000);
  exercisePhase("reopen", full ? 360000 : 150000);
  if (testRecording) {
    // Keep fake devices out of the real window test. Report both phases even if one fails.
    const failures = [];
    for (const phase of ["window", "camera"]) {
      try { exercisePhase(phase, 90000); }
      catch (error) { console.error("Failed phase", phase, error); failures.push(phase); }
    }
    assert.deepEqual(failures, []);
  }
  fs.rmSync(root, { recursive: true, maxRetries: 5 });
  console.log("Desktop smoke passed on", process.platform, process.arch);
}

async function verifyRuntime(call, project, evaluate) {
  const source = `<!doctype html><html><body style="margin:0">
    <main data-composition-id="main" data-duration="1" data-width="320" data-height="180">
    <div id="block" style="width:100vw;height:100vh"></div></main>
    <script>window.__timelines={main:{seek(t){document.getElementById("block").style.background=t<.5?"lime":"blue"}}}</script>
    </body></html>`;
  const motion = await call("motion", { revision: project.revision, source, duration: 1000000, start: 0 });
  const result = await call("export", { revision: motion.project.revision, filename: "overlay.mp4" });
  const pixel = time => execFileSync(ffmpeg, ["-v", "error", "-ss", time, "-i", result.file,
    "-vf", "crop=8:8:156:86,scale=1:1", "-frames:v", "1", "-pix_fmt", "rgb24", "-f", "rawvideo", "-"]);
  const early = pixel("0.20"), late = pixel("0.80");
  assert.ok(early[1] > 200 && early[2] < 40 && late[2] > 200 && late[1] < 40,
    "Motion did not render the two expected colours");
  console.log("Motion verified at 0.20 and 0.80 seconds");

  const modelId = process.env.NAMI_TEST_MODEL || "tiny.en";
  await call("transcriptionPrefs", { autoTranscribe: false, model: modelId, language: "en" });
  await call("modelDownload", { id: modelId });
  const speech = await call("create", { name: "Local speech" });
  const imported = await call("import", { revision: speech.project.revision, files: [process.env.NAMI_TEST_SPEECH] });
  const assetId = imported.project.assets.find(asset => asset.kind === "audio").id;
  const transcribed = await call("transcribe", { assetId, modelId });
  const words = transcribed.project.transcript.filter(word => word.assetId === assetId);
  assert.match(words.map(word => word.text).join(" "), /country/i);
  assert.ok(words.length > 5 && words.every(word => word.end > word.start && word.start >= 0));
  console.log("Speech verified", modelId, words.length, "timed words");

  // Exercise the interactive IPC separately from long media transcription.
  const audio = execFileSync(ffmpeg, ["-v", "error", "-i", process.env.NAMI_TEST_SPEECH,
    "-ar", "16000", "-ac", "1", "-f", "s16le", "-"]);
  const id = "desktop-review";
  await call("reviewMic", { id, projectId: speech.project.id, model: modelId });
  try {
    const phrase = await evaluate(`window.nami.call("reviewSpeech", { id: "desktop-review",
      audio: Uint8Array.from(atob("${audio.toString("base64")}"), c => c.charCodeAt(0)) })`);
    assert.match(phrase.map(word => word.text).join(" "), /country/i);
    assert.ok(phrase.length > 5 && phrase.every(word => word.end > word.start && word.start >= 0));
    const silence = await evaluate('window.nami.call("reviewSpeech", { id: "desktop-review", audio: new Uint8Array(32000) })');
    assert.deepEqual(silence, []);
    console.log("Review voice verified", modelId, phrase.length, "timed words and silence");
  } finally {
    await call("reviewMicCancel", { id });
  }
}

// Exercise all file adapters with disposable profiles. No agent CLI or login is needed.
async function checkAgentConnection(call, id) {
  const { Client } = require("@modelcontextprotocol/sdk/client/index.js");
  const { StdioClientTransport } = require("@modelcontextprotocol/sdk/client/stdio.js");
  const relative = { kimi: ".kimi-code/mcp.json", muse: ".config/muse/settings.json", opencode: ".config/opencode/opencode.json" };
  const file = path.join(process.env.NAMI_AGENT_HOME, relative[id]);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const row = async () => (await call("agentApps")).find(app => app.id === id);
  const change = async (method) => {
    const { workspace, mcpEnabled } = await call("state");
    return call(method, { id, revision: (await row()).revision, workspace, enabled: mcpEnabled });
  };
  if (process.env.TEST_PHASE === "edit") {
    if (id === "kimi") assert.equal((await call("state")).mcpEnabled, false);
    await change("agentConnect");
    assert.equal((await row()).restart, true, "a saved entry still needs to load in the client");
  }
  assert.equal((await call("state")).mcpEnabled, true);
  assert.equal(await call("agentCheck"), true);
  const config = JSON.parse(fs.readFileSync(file, "utf8"));
  const local = config.mcp?.namicut;
  const entry = id === "opencode"
    ? { command: local.command[0], args: local.command.slice(1), env: local.environment }
    : config.mcpServers.namicut;
  const client = new Client({ name: id, version: "test" });
  try {
    await client.connect(new StdioClientTransport({ ...entry, stderr: "ignore" }));
    await client.listTools();
    // Discovery sends a best-effort acknowledgement independently of the tool list response.
    for (let attempt = 0; attempt < 50 && (await row()).restart; attempt++)
      await new Promise(resolve => setTimeout(resolve, 40));
    assert.equal((await row()).restart, false, "the connector loaded this setup");
    assert.equal((await row()).lastUsed, 0, "self-test and discovery cannot count as usage");
    const failed = await client.callTool({ name: "editor_open", arguments: { id: "missing" } });
    assert.ok(failed.isError);
    assert.equal((await row()).lastUsed, 0);
    const result = await client.callTool({ name: "editor_guide", arguments: {} });
    assert.ok(!result.isError && (await row()).live);
  } finally { await client.close(); }
  if (id !== "kimi" && process.env.TEST_PHASE === "reopen") {
    await change("agentDisconnect");
    assert.equal((await row()).connected, false);
  }
  console.log("Isolated MCP connection verified", id, process.env.TEST_PHASE);
}

// Exercise the actual portable archive against a disposable editor profile, without launching Claude.
async function checkDesktopExtension(call) {
  const { Client } = require("@modelcontextprotocol/sdk/client/index.js");
  const { StdioClientTransport } = require("@modelcontextprotocol/sdk/client/stdio.js");
  const AdmZip = require("adm-zip");
  const root = path.dirname(process.env.TEST_CLIP);
  const install = path.join(root, "Claude Extensions", "NamiCut");
  const zip = new AdmZip(path.resolve("dist/NamiCut.mcpb"));
  const manifest = JSON.parse(zip.readAsText("manifest.json"));
  assert.equal(manifest.version, require("../package.json").version);
  assert.ok(zip.getEntry(manifest.icon) && zip.getEntry("LICENSE"));
  assert.ok(zip.getEntries().every(e => ["manifest.json", manifest.icon, "LICENSE", "NOTICE",
    manifest.server.entry_point].includes(e.entryName) || e.entryName.startsWith("licenses/")));
  assert.ok(!zip.readAsText(manifest.server.entry_point).includes(os.homedir()));
  if (process.env.TEST_PHASE === "edit") zip.extractAllTo(install);
  const config = manifest.server.mcp_config;
  assert.equal(config.command, "node");
  const client = new Client({ name: "Test host", version: "1" });
  const desktop = async () => (await call("agentApps", { all: true })).find(a => a.name === "Claude Desktop");
  try {
    await client.connect(new StdioClientTransport({
      command: process.execPath, args: config.args.map(arg => arg.replace("${__dirname}", install)),
      env: { HOME: root, USERPROFILE: root, APPDATA: path.dirname(process.env.NAMI_USER_DATA), ELECTRON_RUN_AS_NODE: "1" },
      stderr: "ignore",
    }));
    await client.listTools();
    assert.equal(await desktop(), undefined);
    const guide = await client.callTool({ name: "editor_guide", arguments: {} });
    assert.ok(!guide.isError && (await desktop())?.live);
  } finally { await client.close(); }

  console.log("Extracted Claude extension verified", process.env.TEST_PHASE);
}

// Shared workspace compatibility is exercised above. Upgrade the disposable
// profile, then use the actual connector builds with no model or account.
async function checkPermissions(call, project, evaluate) {
  const { Client } = require("@modelcontextprotocol/sdk/client/index.js");
  const { StdioClientTransport } = require("@modelcontextprotocol/sdk/client/stdio.js");
  const profile = process.env.NAMI_USER_DATA;
  const workspace = (await call("state")).workspace;
  const read = () => call("agentApps", { progress: true });
  const change = async (action, fields) => {
    const version = action === "approve" ? (await read()).approvals.find(r => r.id === fields.id)?.policyVersion : undefined;
    return call("agentPermissions", { workspace, action, version, ...fields });
  };
  const connect = async (name, config) => {
    const client = new Client({ name, version: "1" });
    await client.connect(new StdioClientTransport({ ...config, stderr: "ignore" }));
    return client;
  };
  const slot = (name) => read().then(rows => rows.pending.find(r => r.slot === name));
  const approve = async (name, role) => {
    const row = await slot(name);
    assert.ok(row, "permission request expected");
    await change("approve", { id: row.id, role, projects: [project.id] });
  };
  const run = async (client, name, args = {}, refused = false) => {
    const result = await client.callTool({ name, arguments: args });
    assert.equal(!!result.isError, refused, name + (result.isError && !refused ? " " + result.content[0].text : ""));
    assert.ok(!JSON.stringify(result).includes("mcp-connection.json"));
    if (!refused) return JSON.parse(result.content[0].text);
  };
  const tools = async client => (await client.listTools()).tools.map(t => t.name);
  const setup = JSON.parse(fs.readFileSync(path.join(process.env.NAMI_AGENT_HOME, "manual.json"))).mcpServers.namicut;
  const manualSlot = setup.env.NAMICUT_SETUP_ID;
  const connection = path.join(profile, "mcp-connection.json");
  const shared = JSON.parse(fs.readFileSync(connection));
  await change("switch", { confirm: true, enabled: true });
  const endpoint = JSON.parse(fs.readFileSync(connection));
  assert.ok(!endpoint.token && endpoint.enrollment);
  const legacy = await fetch(endpoint.url, {
    method: "POST", redirect: "error", headers: { authorization: "Bearer " + shared.token },
    body: JSON.stringify({ name: "editor_projects" }),
  });
  assert.ok(!legacy.ok);
  const manual = await connect("Test host", setup);
  const root = path.dirname(process.env.TEST_CLIP);
  const extension = path.join(root, "Claude Extensions", "NamiCut");
  const config = JSON.parse(fs.readFileSync(path.join(extension, "manifest.json"))).server.mcp_config;
  const desktop = await connect("Test host", {
    command: process.execPath, args: config.args.map(a => a.replace("${__dirname}", extension)),
    env: { HOME: root, USERPROFILE: root, APPDATA: path.dirname(profile), ELECTRON_RUN_AS_NODE: "1" },
  });
  const cliSession = (session, ...args) => require("node:util").promisify(require("node:child_process").execFile)(
    process.execPath, [path.resolve("dist/cli.cjs"), ...args],
    { env: { ...process.env, ELECTRON_RUN_AS_NODE: "1", NAMICUT_SETUP_ID: "", NAMICUT_SESSION: session } });
  const cli = (...args) => cliSession("", ...args);
  try {
    assert.deepEqual(await tools(manual), ["editor_discover"]);
    assert.deepEqual(await tools(desktop), ["editor_discover"]);
    await assert.rejects(cli("discover"), e => e.stderr.includes("denied"));
    await approve("cli", "viewer");
    assert.equal(JSON.parse((await cli("discover")).stdout).access.role, "viewer");
    assert.ok(!(await cli("tools")).stdout.includes("editor_edit"));
    await approve("desktop", "viewer");
    await approve(manualSlot, "editor");
    assert.ok(!(await tools(desktop)).includes("editor_edit"));
    assert.ok((await tools(manual)).includes("editor_edit"));
    // Wait for a fresh notification on the same live connector for each
    // direct project change, including a downgrade back to the default.
    const { ToolListChangedNotificationSchema } = require("@modelcontextprotocol/sdk/types.js");
    async function directShare(role, editing) {
      const row = (await read()).approvals.find(r => r.slot === "desktop");
      let signal;
      const changed = new Promise(resolve => { signal = resolve; });
      desktop.setNotificationHandler(ToolListChangedNotificationSchema, signal);
      await change("share", { id: row.id, projectId: project.id, role, version: row.policyVersion ?? 0 });
      let timer;
      try {
        await Promise.race([changed, new Promise((_, reject) => {
          timer = setTimeout(() => reject(new Error("Missing tool list notification")), 6500);
        })]);
      } finally { clearTimeout(timer); }
      assert.equal((await tools(desktop)).includes("editor_edit"), editing);
    }
    await directShare("full", true);
    await directShare("default", false);
    console.log("Direct sharing tool notifications verified");
    const args = { id: project.id };
    await run(desktop, "editor_open", args);
    const state = await run(manual, "editor_open", args);
    assert.ok(!state.project.assets && !state.workspace);
    const edit = { revision: state.project.revision, requestId: "one", command: { type: "rename", name: "Scoped edit" } };
    await run(desktop, "editor_edit", edit, true);
    await run(desktop, "editor_preview", { start: 0, end: 500000, show: ["video"] }, true);
    const frame = await desktop.callTool({ name: "editor_frame", arguments: { time: 0, revision: edit.revision } });
    assert.ok(!frame.isError, frame.content[0]?.text);
    assert.equal(frame.content[1]?.type, "image");
    const kept = await run(manual, "editor_edit", {
      revision: edit.revision, command: { type: "rename", name: "Keep this edit" },
    });
    edit.revision = kept.project.revision;
    await run(manual, "editor_edit", edit);
    assert.ok((await run(manual, "editor_edit", edit)).repeatedRequest);
    assert.equal((await run(desktop, "editor_state")).project.name, "Scoped edit");
    const undo = { action: "undo", requestId: "undo-once" };
    const original = await run(manual, "editor_history", undo);
    const helper = await connect("Helper", setup);
    try {
      assert.ok((await tools(helper)).includes("editor_team"));
      assert.ok(!(await tools(desktop)).includes("editor_team"));
      const code = (await run(manual, "editor_team", { name: "Test" })).team.code;
      const retried = await run(manual, "editor_history", undo);
      assert.ok(retried.repeatedRequest);
      assert.deepEqual(retried.undone, original.undone);
      await run(manual, "editor_history", { ...undo, changeIds: [kept.changeId] }, true);
      assert.equal((await run(manual, "editor_state")).project.name, "Keep this edit");
      await run(manual, "editor_history", { action: "undo", changeIds: [kept.changeId] });
      await run(helper, "editor_open", args);
      await run(desktop, "editor_focus", { team: code }, true);
      await run(helper, "editor_focus", { team: code, name: "Intro", start: 0, end: 1000000 });
      const group = await run(manual, "editor_state");
      assert.equal(group.onThisVideo.length, 2);
      const update = await run(helper, "editor_edit", { ...edit, revision: group.project.revision });
      await run(manual, "editor_history", { action: "undo", changeIds: [update.changeId] });
      const shared = await run(manual, "editor_focus", { team: code, name: "Shared task" });
      assert.ok(shared.sharedSession);
      const current = (await run(helper, "editor_state")).project;
      const patch = name => ({ revision: current.revision, command: {
        type: "patch", id: current.clips[0].id, value: { name },
      } });
      const edits = await Promise.all([manual, helper].map((client, index) =>
        client.callTool({ name: "editor_edit", arguments: patch("Cut " + index) })));
      assert.equal(edits.filter(r => r.isError).length, 1);
      assert.equal(edits.find(r => r.isError).structuredContent.code, "changed");
      const winner = JSON.parse(edits.find(r => !r.isError).content[0].text);
      await run(manual, "editor_history", { action: "undo", changeIds: [winner.changeId] });
      const parts = await run(helper, "editor_parts_read");
      const proposal = await run(helper, "editor_parts_write", {
        version: parts.version, ops: [{ op: "propose", id: "intro", name: "Intro" }],
      });
      const placement = { partId: "intro", partsVersion: proposal.version,
        revision: (await run(manual, "editor_state")).project.revision,
        layout: { kind: "screen", start: 0, duration: 500000 } };
      await run(helper, "editor_part_place", placement, true);
      const placed = await run(manual, "editor_part_place", placement);
      await run(manual, "editor_history", { action: "undo", changeIds: [placed.changeId] });
      const lead = (await call("agents")).find(r => r.team?.code === code && r.team.lead);
      await call("agentStop", { id: lead.id, team: true });
      await run(helper, "editor_state", {}, true);
      await run(manual, "editor_state", {}, true);
      await run(desktop, "editor_state");
      console.log("One approval, helper proposal, lead placement, team undo and isolated Stop team verified");
    } finally { await helper.close(); }
    const grant = (await read()).approvals.find(r => r.slot === manualSlot);
    await change("approve", { id: grant.id, projects: [project.id], role: "viewer" });
    await run(manual, "editor_edit", edit, true);
    const revoked = (await read()).approvals.find(r => r.slot === "desktop");
    await change("revoke", { id: revoked.id });
    await run(desktop, "editor_projects", {}, true);
    assert.equal((await run(manual, "editor_projects")).length, 1);
    const cliGrant = (await read()).approvals.find(r => r.slot === "cli");
    await change("approve", { id: cliGrant.id, projects: [project.id], role: "editor" });
    const named = async (suffix, tool, input = {}) => JSON.parse((await cliSession("a".repeat(62) + suffix,
      "call", tool, JSON.stringify(input))).stdout);
    await named("A", "editor_open", args);
    const { team } = await named("A", "editor_team", { name: "Independent" });
    assert.equal((await named("B", "editor_open", args)).team, null);
    const before = (await named("A", "editor_state")).project;
    const own = await named("A", "editor_edit", {
      revision: before.revision, command: { type: "rename", name: "A's edit" },
    });
    const undoOwn = { action: "undo", changeIds: [own.changeId] };
    await assert.rejects(named("B", "editor_history", undoOwn), e => e.stderr.includes("notYours"));
    await named("A", "editor_history", undoOwn);
    const lead = (await call("agents")).find(r => r.team?.code === team.code && r.team.lead);
    await call("agentStop", { id: lead.id, team: true });
    await assert.rejects(named("A", "editor_state"));
    assert.equal((await named("B", "editor_state")).project.id, project.id);

    // Full production uses an isolated source folder, a second project, and
    // the actual MCP connector. It must leave the user's open video alone.
    const sourceDir = path.join(root, "Approved inputs");
    fs.mkdirSync(sourceDir);
    const clip = path.join(sourceDir, "sample.mp4");
    fs.copyFileSync(process.env.TEST_CLIP, clip);
    const permit = async (slot, projects, extra = {}) =>
      change("approve", { id: (await read()).approvals.find(r => r.slot === slot).id, role: "full", projects, ...extra });
    await permit(manualSlot, "workspace", { folder: sourceDir, library: true, posting: true });
    assert.equal((await tools(manual)).length, 71);
    await permit("cli", "workspace", { library: true, posting: true });
    assert.deepEqual(JSON.parse((await cli("discover")).stdout).tools.sort(), (await tools(manual)).sort());
    for (const name of await tools(manual)) {
      const sdk = await run(manual, "editor_discover", { tool: name });
      const command = JSON.parse((await cli("tools", name)).stdout);
      assert.deepEqual(sdk.inputSchema, command.inputSchema, name);
      assert.deepEqual(sdk.example, command.example, name);
    }
    // A browser take survives reconnect, with the same approved inputs in MCP and CLI.
    const home = await run(manual,"editor_folders");
    const batch = {version:home.version,requestId:"folders-1",actions:[
      {type:"create",name:"Tutorials",ref:"parent",parentId:null},
      {type:"create",name:"Shorts",parentId:"parent",ref:"child"},
      {type:"moveProjects",ids:[project.id],parentId:"child"},
    ]};
    await run(manual,"editor_organize",{...batch,preview:true});
    assert.equal((await run(manual,"editor_folders")).version,home.version);
    const filed=await run(manual,"editor_organize",batch);
    assert.equal((await run(manual,"editor_organize",batch)).replayed,true);
    const [parent,folderId]=filed.created;
    assert.ok((await run(manual,"editor_projects",{folderId:parent,descendants:true})).some(p=>p.id===project.id && p.folderPath==="Tutorials / Shorts"));
    const creation = { name: "Browser demo", requestId: "create-demo",folderId };
    const createdDemo = await run(manual, "editor_create", creation);
    assert.equal(createdDemo.project.folderId,folderId);
    const moved=await run(manual,"editor_organize",{version:(await run(manual,"editor_folders")).version,requestId:"back",
      actions:[{type:"moveProjects",ids:[createdDemo.project.id,project.id],parentId:null}]});
    assert.ok(moved.changed);
    const createRetry = await connect("New session", setup);
    try {
      const again = await run(createRetry, "editor_create", creation);
      assert.equal(again.project.id, createdDemo.project.id);
      assert.equal(again.project.folderId,null);
      await run(createRetry,"editor_create",{...creation,folderId:parent},true);
      await run(createRetry,"editor_organize",{version:(await run(createRetry,"editor_folders")).version,requestId:"lift",
        actions:[{type:"remove",id:folderId},{type:"remove",id:parent}]});
      console.log("Home preview, nested batch, filters, retries and manual moves verified");
    } finally { await createRetry.close(); }
    assert.ok(createdDemo.skills?.available.some(skill => skill.name === "First Cut"));
    const demo = createdDemo.project;
    await permit(manualSlot, [demo.id], { folder: sourceDir });
    await permit("cli", [demo.id], { folder: sourceDir });
    const demoCall = (name, input) => named("Demo", name, { ...input, projectId: demo.id });
    const changeRole = async (slot, role) => change("approve", {
      id: (await read()).approvals.find(row => row.slot === slot).id, role, projects:[demo.id],
    });
    const video = { files: ["source/sample.mp4"], revision: demo.revision,
      browser: { id: "take-1", eventsFile: "source/pointer.json" } };
    const sha256 = require("node:crypto").createHash("sha256").update(fs.readFileSync(clip)).digest("hex");
    fs.writeFileSync(path.join(sourceDir, "pointer.json"), JSON.stringify({
      version: 1, clock: "media-us", width: 320, height: 180, sha256, baked: false, automated: true,
      events: [{ type: "move", t: 0, x: 0.3, y: 0.2 }, { type: "down", t: 600000, x: 0.3, y: 0.2 }],
    }));
    await run(manual, "editor_open", { id: demo.id });
    assert.match((await run(manual, "editor_guide", { topic: "browser-demos" })).guide, /eventsFile/);
    assert.match((await named("Demo","editor_guide", { topic: "browser-demos" })).guide, /eventsFile/);
    const preflight = {action:"preflight",revision:demo.revision,file:video.files[0],eventsFile:video.browser.eventsFile};
    const selected = await demoCall("editor_state",{demo:preflight});
    assert.equal(selected.width,320);
    assert.equal(selected.height,180);
    assert.equal(selected.file,"source/sample.mp4");
    assert.ok(!JSON.stringify(selected).includes(sourceDir));
    assert.equal((await run(manual,"editor_state",{demo:preflight})).eventsFile,"source/pointer.json");
    await assert.rejects(demoCall("editor_state",{demo:{...preflight,file:"source/../private.mp4"}}));
    await run(manual,"editor_import",{...video,browser:{...video.browser,eventsFile:"source/../pointer.json"}},true);
    await assert.rejects(demoCall("editor_import",{...video, start:0}));
    const take = await run(manual,"editor_import",video);
    assert.ok(take.changeId && take.assetId && take.takeId);
    assert.equal(take.clicks,1);
    assert.equal((await demoCall("editor_import",video)).replay,true);
    const reconnected = await connect("Fresh demo reader", setup);
    try {
      for (const request of [
        (tool, args) => run(reconnected, tool, args),
        (tool, args) => named("Restart", tool, args),
      ]) {
        await request("editor_open", { id: demo.id });
        assert.equal((await request("editor_import", video)).replay, true);
        const state = await request("editor_state", {
          demo: { action: "actions", revision: take.revision, assetId: take.assetId },
        });
        assert.equal(state.rows[0].timeline, 600000);
      }
    } finally { await reconnected.close(); }
    const spare = await demoCall("editor_import",{...video,revision:take.revision,browser:{id:"take-2",insert:false}});
    assert.equal(spare.project.clips.length,1);
    const query = {action:"actions",revision:spare.revision,assetId:take.assetId};
    assert.equal((await demoCall("editor_state",{demo:query})).rows[0].timeline,600000);
    const focus = await run(manual,"editor_state",{demo:{...query,action:"focus",index:0}});
    const apply = {revision:focus.revision,command:focus.command};
    const applied = await demoCall("editor_edit",apply);
    await run(manual,"editor_edit",{...apply,revision:applied.project.revision},true);
    const demoDetail = await run(manual,"editor_state",{detail:{revision:applied.project.revision,clipIds:[take.project.clips[0].id]}});
    const zoom = demoDetail.project.detail.clips[0].zooms[0];
    assert.ok(zoom.id);
    const patchZoom = {revision:applied.project.revision,command:{type:"zoomUpdate",id:zoom.id,value:{level:1.4}}};
    for (const role of ["viewer","editor"]) {
      await changeRole(manualSlot,role);
      await changeRole("cli",role);
      await run(manual,"editor_import",video,true);
      await assert.rejects(demoCall("editor_import",video));
      await run(manual,"editor_state",{demo:preflight},true);
      await assert.rejects(demoCall("editor_state",{demo:preflight}));
      await run(manual,"editor_state",{demo:query},true);
      await assert.rejects(demoCall("editor_state",{demo:query}));
      if(role==="viewer"){
        await run(manual,"editor_edit",patchZoom,true);
        await assert.rejects(demoCall("editor_edit",patchZoom));
      }else{
        await run(manual,"editor_open",{id:demo.id});
        assert.equal((await demoCall("editor_state",{})).project.zooms[0].id,zoom.id);
        await run(manual,"editor_edit",patchZoom);
        assert.equal((await demoCall("editor_state",{})).project.zooms[0].level,1.4);
      }
    }
    await permit(manualSlot, [demo.id], { folder: sourceDir });
    await run(manual, "editor_open", { id: demo.id });
    const pointerFrame = async revision => {
      const result = await manual.callTool({ name: "editor_frame", arguments: { time: 650000, revision } });
      assert.equal(result.content[1]?.type, "image");
      return result.content[1].data;
    };
    const active = (await run(manual, "editor_state")).project;
    const shownPointer = await pointerFrame(active.revision);
    const noPointer = await run(manual, "editor_edit", {
      revision: active.revision, command: { type: "cursorStyle", value: { visible: false } },
    });
    assert.ok(shownPointer !== await pointerFrame(noPointer.project.revision), "Pointer missing from rendered frame");
    await permit(manualSlot,"workspace",{folder:sourceDir,library:true,posting:true});
    await permit("cli","workspace",{library:true,posting:true});
    console.log("Browser import, actions, scoped focus, stale refusal, role changes and cross-client retry verified");

    // A sample and an inline scene use different sources. Saving must return
    // the Library digest so the next edit can use it immediately.
    const styleProject = (await run(manual, "editor_create", { name: "Style preview" })).project;
    const title = await run(manual, "editor_add_motion", {
      revision: styleProject.revision, start: 0, duration: 1000000,
      source: '<!doctype html><html><body><main data-composition-id="main" data-duration="1" data-width="320" data-height="180">Title</main><script>window.__timelines={main:{seek(){}}}</script></body></html>',
    });
    const style = { action: "draft", revision: title.project.revision, spec: {
      name: "Sample style", look: "Bold type", workflow: "Start with a title",
      components: [{ clipId: title.project.clips[0].id, name: "Title", when: "At the start", kind: "graphic" }],
      sample: { path: "source/sample.mp4" },
    } };
    await run(manual, "editor_pack", { ...style, spec: { ...style.spec, sample: { path: process.env.TEST_CLIP } } }, true);
    const draftStyle = await run(manual, "editor_pack", style);
    assert.ok(draftStyle.files.some(f => f.path.endsWith("preview.mp4")));
    const savedStyle = await run(manual, "editor_pack", { ...style, action: "save", digest: draftStyle.review });
    await run(manual, "editor_library_edit", { action: "draft", id: savedStyle.id, digest: savedStyle.digest,
      changes: { sample: style.spec.sample } });
    console.log("Shared style video and follow-up edit verified");

    // Posting through an agent: every field of a row, one set by its key and read back. With nothing connected a
    // NamiCut send gets the plain connect answer and NamiCut opens Connect accounts.
    await run(manual, "editor_open", { id: demo.id });
    const unpacked = await run(manual, "editor_publish_read");
    assert.equal(unpacked.canPost, false);
    assert.match(unpacked.connect, /Ask the user to connect an account in NamiCut/);
    await run(manual, "editor_publish_write", { version: unpacked.version, ops: [{ op: "title.set", text: "Agent title" },
      { op: "app.set", app: "youtube", text: "Agent description", set: { notify: false, privacy: "Unlisted" } }] });
    const wrongKey = await manual.callTool({ name: "editor_publish_write", arguments: { version: unpacked.version + 1, ops: [{ op: "app.set", app: "youtube", set: { playlist: "x" } }] } });
    assert.ok(wrongKey.isError);
    assert.match(wrongKey.content[0].text, /YouTube has no field "playlist"\. Its fields: titleId, text/);
    const packed = await run(manual, "editor_publish_read");
    const youtube = packed.rows.find(r => r.app === "youtube");
    const field = key => youtube.fields.find(f => f.key === key);
    assert.equal(youtube.postsTo, "by hand");
    assert.equal(field("notify").value, false);
    assert.deepEqual([field("privacy").value, field("privacy").by], ["Unlisted", "hand"]);
    assert.equal(field("text").value, "Agent description");
    assert.ok(!/hasKey|apiKey|secret/i.test(JSON.stringify(packed)));
    const noConnection = await manual.callTool({ name: "editor_publish_send", arguments: { sender: "Blotato", when: "next" } });
    assert.ok(noConnection.isError);
    assert.match(noConnection.content[0].text, /Nothing is connected.*Ask the user to connect an account in NamiCut/);
    let popUp = false;
    for (let i = 0; i < 50 && !popUp; i++) popUp = await evaluate("!!document.querySelector('.bc-dialog')") || (await new Promise(r => setTimeout(r, 100)), false);
    assert.ok(popUp, "Connect accounts opens when an agent asks to post with nothing connected");
    await evaluate("document.querySelector('.bc-dialog .bc-x').click()");
    console.log("Agent posting: fields read, set by key and read back; nothing connected answered plainly with Connect accounts open");

    const film = (await run(manual, "editor_create", { name: "Production" })).project;
    await permit(manualSlot, [film.id], { folder: sourceDir });
    const catalogue = await tools(manual);
    assert.ok(catalogue.includes("editor_export") && !catalogue.includes("editor_publish_send"));
    assert.ok(!catalogue.includes("editor_library_get") && !catalogue.includes("editor_create"));
    await run(manual, "editor_open", args, true);
    await run(manual, "editor_open", { id: film.id });
    await run(manual, "editor_publish_send", { apps: ["youtube"] }, true);
    await run(manual, "editor_import", { revision: film.revision, files: [process.env.TEST_CLIP] }, true);
    const discover = await run(manual, "editor_discover", { tool: "editor_import" });
    assert.ok(discover.inputs.includes("source/") && !JSON.stringify(discover).includes(sourceDir));
    const add = { revision: film.revision, files: ["source/sample.mp4"], start: 0, requestId: "only-once" };
    const imported = await run(manual, "editor_import", add);
    assert.equal(imported.project.assets.filter(asset => asset.name === "sample.mp4").length, 1);
    assert.ok(!JSON.stringify(imported).includes(root));
    assert.ok((await run(manual, "editor_import", add)).repeatedRequest);
    const crew = [];
    const productionTeam = (await run(manual, "editor_team", { name: "Production" })).team.code;
    let revision = imported.project.revision;
    try {
      for (const name of ["Rough cut", "Captions", "Page", "Title"]) {
        const client = await connect(name, setup);
        crew.push(client);
        await run(client, "editor_open", { id: film.id });
        await run(client, "editor_focus", { team: productionTeam, name, start: 0, end: 1000000 });
      }
      assert.equal((await run(manual, "editor_state")).onThisVideo.length, 5);
      const split = await run(crew[0], "editor_edit", { revision,
        command: { type: "split", id: imported.project.clips[0].id, at: 500000 } });
      fs.writeFileSync(path.join(sourceDir, "words.json"), JSON.stringify([{ word: "Hello", start: 0.1, end: 0.4 }]));
      const assetId = imported.project.assets.find(asset => asset.name === "sample.mp4").id;
      const words = await run(crew[1], "editor_import_transcript", { revision: split.project.revision, assetId, path: "source/words.json" });
      const caption = await run(crew[1], "editor_edit", { revision: words.project.revision, command: { type: "captions", assetId } });
      revision = caption.project.revision;
      const page = await run(crew[2], "editor_page_read");
      const saved = await run(crew[2], "editor_page_write", { version: page.version,
        ops: [{ op: "add", block: { type: "text", text: "The opening" } }] });
      assert.ok(saved.version > page.version);
      assert.ok(JSON.stringify(await run(manual, "editor_page_read")).includes("The opening"));
      const motion = await run(crew[3], "editor_add_motion", { revision, templateId: "clear-title", start: 0, duration: 1000000 });
      assert.equal(motion.project.motions.length, 1);
      assert.equal(motion.project.clips.at(-1).duration, 1000000);
      revision = motion.project.revision;
      assert.deepEqual(fs.readFileSync(clip), fs.readFileSync(process.env.TEST_CLIP));
    } finally {
      await Promise.all(crew.map(c => c.close()));
    }
    const assetId = imported.project.assets.find(a => a.name === "sample.mp4").id;
    const picture = (await run(manual, "editor_state")).project.clips.filter(c => c.assetId === assetId);
    const ids = picture.sort((a, b) => a.start - b.start).map(c => c.id);
    assert.equal(ids.length, 2);
    await run(manual, "editor_quality", { revision });
    await run(manual, "editor_reference", { revision, assetId });
    for (const mode of ["style", "scene"]) {
      const study = await run(manual, "editor_reference", { assetId, mode, end: 500000, fps: 12 });
      assert.equal(study.revision, revision);
      assert.equal(study.mode, mode);
    }
    await run(manual, "editor_reference", { revision: revision - 1, assetId, mode: "style" }, true);
    await run(manual, "editor_reference", { revision, assetId, mode: "scene", saved: true }, true);
    assert.equal((await run(manual, "editor_state")).project.revision, revision);
    await run(manual, "editor_visual_check", { revision, clipIds: ids });
    await run(manual, "editor_transcribe", { action: "status" });
    const editPicture = async (command, refused = false) => {
      const reply = await run(manual, "editor_edit", { revision, command }, refused);
      if (!refused) revision = reply.project.revision;
      return reply;
    };
    await editPicture({ type: "gradeCopy", sourceProjectId: "unshared" }, true);
    await editPicture({ type: "gradeSave", name: "Outside", cubePath: "unshared.cube" }, true);
    const mix = { action: "mix", revision, clipIds: [ids[1]], denoise: 85 };
    await run(manual, "editor_process_audio", { ...mix, revision: revision - 1 }, true);
    let mixJob = await run(manual, "editor_process_audio", mix);
    const mixDeadline = Date.now() + 16000;
    while (["queued", "running"].includes(mixJob.state) && Date.now() < mixDeadline) {
      await new Promise(resolve => setTimeout(resolve, 200));
      mixJob = await run(manual, "editor_process_audio", { action: "status", jobId: mixJob.id });
    }
    assert.equal(mixJob.state, "ready", JSON.stringify(mixJob));
    const mixed = (await run(manual, "editor_state")).project;
    assert.deepEqual(mixed.sound.map(r => r.denoise), [0, 85]);
    assert.ok(mixed.sound[1].agent);
    assert.equal(mixed.revision, revision + 1);
    const all = await run(manual, "editor_process_audio", { ...mix, revision: mixed.revision, clipIds: ids, denoise: 60 });
    assert.equal(all.state, "ready");
    assert.deepEqual((await run(manual, "editor_state")).project.sound.map(r => r.denoise), [60]);
    await run(manual, "editor_history", { action: "undo", changeIds: [all.changeId] });
    const restoredMix = (await run(manual, "editor_state")).project;
    assert.deepEqual(restoredMix.sound.map(r => r.denoise), [0, 85]);
    revision = restoredMix.revision;
    console.log("Paired Sound mix, stale revision, cached apply to all and undo verified");
    const job = await run(manual, "editor_process_audio", { action: "denoise", revision, assetId, reductionDb: 6 });
    let report = job;
    const deadline = Date.now() + 16000;
    while (["queued", "running"].includes(report.state) && Date.now() < deadline) {
      await new Promise(resolve => setTimeout(resolve, 200));
      report = await run(manual, "editor_process_audio", { action: "status", jobId: job.id });
    }
    assert.equal(report.state, "ready", JSON.stringify(report));
    revision = (await run(manual, "editor_state")).project.revision;
    await editPicture({ type: "audioApply", clipIds: ids, voiceId: report.voiceId });
    await editPicture({ type: "pictureFix", clipIds: ids, colour: false, denoise: 0.1 });
    await editPicture({ type: "cutTransition", leftId: ids[0], rightId: ids[1], style: "flash", duration: 100000 });
    await editPicture({ type: "gradeSave", name: "Daylight", params: { temperature: 0.15 } });
    const detail = async client => (await run(client, "editor_state", {
      detail: { revision, clipIds: ids, gradeOffset: 0, captionOffset: 0 }
    })).project.detail;
    const settings = await detail(manual);
    assert.ok(settings.captions.items[0].id);
    assert.ok(settings.clips.every(c => c.linkedAudio.some(a => a.assetId === report.voiceId)));
    const gradeId = settings.grades.items[0].id;
    const looks = await run(manual, "editor_reference", { revision, saved: true });
    assert.equal(looks.looks[0].gradeId, gradeId);
    assert.ok(!("copy" in looks.looks[0]));
    await editPicture({ type: "gradeApply", gradeId, clipIds: ids, strength: 0.7 });
    const second = await connect("Colour", setup);
    try {
      await run(second, "editor_open", { id: film.id });
      const before = await detail(second);
      const effect = before.clips[1].effects.find(e => e.gradeId === gradeId);
      assert.equal(effect.params.strength, 0.7);
      assert.ok(!("code" in effect));
      const update = await run(second, "editor_edit", { revision, command: {
        type: "effectUpdate", id: effect.id, value: { params: { strength: 0.3 } }
      } });
      revision = update.project.revision;
      const after = await detail(second);
      assert.deepEqual(after.clips[0], before.clips[0]);
      assert.equal(after.clips[1].effects.find(e => e.id === effect.id).params.strength, 0.3);
      await run(second, "editor_history", { action: "undo", changeIds: [update.changeId] });
      revision = (await run(second, "editor_state")).project.revision;
      assert.deepEqual(await detail(second), before);
    } finally {
      await second.close();
    }
    console.log("Paired production verified with linked voice, picture correction, transition and second-session grade undo");
    const sized = await run(manual, "editor_edit", { revision,
      command: { type: "canvas", value: { width: 320, height: 180 } } });
    const output = await run(manual, "editor_export", { projectId: film.id, revision: sized.project.revision,
      range: { start: 0, end: 1000000 }, options: { kind: "video", size: "original" } });
    assert.equal(path.basename(output.file), output.file);
    const receipt = (await call("exportList")).find(job => job.id === output.jobId);
    assert.equal(path.basename(receipt.result.file), output.file);
    assert.ok(output.exportId);
    assert.equal(output.exportId, receipt.result.exportId);
    const checkExport = { revision: sized.project.revision, exportId: output.exportId, times: [200000, 800000] };
    const comparison = await run(manual, "editor_visual_check", checkExport);
    assert.equal(comparison.samples.length, 2);
    const streams = JSON.parse(execFileSync(ffprobe, ["-v", "error", "-show_streams", "-of", "json", receipt.result.file])).streams;
    assert.ok(streams.some(s => s.codec_type === "video") && streams.some(s => s.codec_type === "audio"));
    assert.equal((await run(manual, "editor_export_list")).length, 1);
    await permit("cli", [film.id]);
    assert.deepEqual(await named("C", "editor_export_list"), []);
    await assert.rejects(named("C", "editor_export_status", { jobId: output.jobId }));
    assert.equal((await named("C", "editor_open", { id: film.id })).project.assets.filter(asset => asset.name === "sample.mp4").length, 1);
    await assert.rejects(named("C", "editor_visual_check", checkExport));
    await assert.rejects(named("C", "editor_process_audio", { action: "cancel", jobId: job.id }));
    assert.equal((await call("state")).project.id, project.id);
    const pending = await run(manual, "editor_export_submit", { projectId: film.id, revision: sized.project.revision,
      options: { kind: "video", size: "original" } });
    await permit(manualSlot, [film.id], { role: "viewer" });
    const currentStage = async () => (await call("exportList")).find(j => j.id === pending.id).stage;
    for (let attempt = 0; attempt < 100 && await currentStage() !== "cancelled"; attempt++)
      await new Promise(resolve => setTimeout(resolve, 50));
    assert.equal(await currentStage(), "cancelled");
    await run(manual, "editor_export_status", { jobId: pending.id }, true);
    const inspection = await tools(manual);
    assert.equal(inspection.length, 11);
    assert.ok(inspection.includes("editor_request_access") && !inspection.includes("editor_handoff_update"));
    await run(manual, "editor_export_status", { jobId: output.jobId }, true);
    console.log("Editor with all options has 71 matching MCP and CLI schemas, lead + four helpers, split, captions, Page, title, video + audio export, isolated jobs and downgrade cancellation verified");

    const folder = path.join(profile, "agent-permissions");
    const records = fs.readdirSync(folder);
    assert.equal(records.length, 1);
    // Lose the approval after the project temp file is flushed, before it
    // replaces the live file. Both the response and the saved edit must fail.
    await permit(manualSlot, [film.id], { role: "editor" });
    const beforeLoss = (await run(manual, "editor_open", { id: film.id })).project;
    const openFile = fs.promises.open;
    let interrupted;
    try {
      fs.promises.open = async function (file, ...options) {
        const handle = await openFile.call(this, file, ...options);
        if (!interrupted && /^project\.nami\.json\..+\.tmp$/.test(path.basename(String(file)))) {
          const sync = handle.sync.bind(handle);
          handle.sync = async () => {
            await sync();
            const document = path.join(path.dirname(file), "project.nami.json");
            if (JSON.parse(fs.readFileSync(document)).id !== film.id) return;
            interrupted = document;
            fs.unlinkSync(path.join(folder, records[0]));
          };
        }
        return handle;
      };
      await run(manual, "editor_edit", { revision: beforeLoss.revision, command: { type: "rename", name: "Revoked" } }, true);
    } finally { fs.promises.open = openFile; }
    assert.ok(interrupted);
    // Revoking the edit must also roll back the folder rename.
    const projects = path.join(workspace, "NamiCut Projects");
    assert.equal(interrupted, path.join(projects, "Revoked", "project.nami.json"));
    assert.equal(fs.existsSync(path.dirname(interrupted)), false);
    const unchanged = JSON.parse(fs.readFileSync(path.join(projects, beforeLoss.name, "project.nami.json")));
    assert.equal(unchanged.id, film.id);
    assert.equal(unchanged.name, beforeLoss.name);
    assert.equal(unchanged.revision, beforeLoss.revision);
    await run(manual, "editor_projects", {}, true);
    await assert.rejects(named("B", "editor_state"));
    await run(manual, "editor_import", { ...video, projectId: demo.id }, true);
    await assert.rejects(demoCall("editor_import", video));
    await run(manual, "editor_state", { projectId: demo.id, demo: query }, true);
    await assert.rejects(demoCall("editor_state", { demo: query }));
    assert.deepEqual((await read()).approvals, []);
    console.log("Restricted CLI, desktop extension, manual approval, composed frame, edit, downgrade and revoke verified");
    console.log("Undo retry across team creation, distinct long CLI names and live approval loss verified");
  } finally {
    await Promise.all([manual.close(), desktop.close()]);
    fs.rmSync(extension, { recursive: true, force: true });
  }
}

// Legacy connectors send no session header. Retrying an unqualified undo must
// return the same receipt, never undo the previous edit too.
async function checkLegacyUndo(projectId) {
  const { url, token } = JSON.parse(fs.readFileSync(path.join(process.env.NAMI_USER_DATA, "mcp-connection.json"), "utf8"));
  const run = async (name, args = {}) => {
    const response = await fetch(url, {
      method: "POST", redirect: "error",
      headers: { authorization: "Bearer " + token, "content-type": "application/json" },
      body: JSON.stringify({ name, args }),
    });
    const result = await response.json();
    assert.ok(response.ok, result.error);
    return result;
  };
  const { project } = await run("editor_open", { id: projectId });
  const rename = (revision, name) => run("editor_edit", { revision, command: { type: "rename", name } });
  const first = await rename(project.revision, "First legacy edit");
  const second = await rename(first.project.revision, "Second legacy edit");
  const undo = { direction: "undo", requestId: "legacy-undo" };
  const original = await run("editor_history", undo);
  const retry = await run("editor_history", undo);
  const { project: current } = await run("editor_state");
  assert.equal(current.name, first.project.name, "retry must preserve the earlier edit");
  assert.equal(current.revision, original.revision);
  assert.deepEqual(retry.undone, original.undone);
  assert.ok(retry.repeatedRequest);
  assert.ok(original.undone.includes(second.changeId));
  await run("editor_history", { direction: "undo", requestId: "legacy-cleanup" });
  assert.equal((await run("editor_state")).project.name, project.name);
  await run("agent_release");
  console.log("Legacy undo retry verified");
}

// A client with no preset reuses the same setup across launches, without a model account.
async function checkManualConnection(call, project, evaluate) {
  const { Client } = require("@modelcontextprotocol/sdk/client/index.js");
  const { StdioClientTransport } = require("@modelcontextprotocol/sdk/client/stdio.js");
  const file = path.join(process.env.NAMI_AGENT_HOME, "manual.json");
  const edit = process.env.TEST_PHASE === "edit";
  if (edit) fs.writeFileSync(file, await call("agentConfig", { client: "json" }));
  const setup = JSON.parse(fs.readFileSync(file, "utf8")).mcpServers.namicut;
  assert.deepEqual(Object.keys(setup.env).sort(), ["ELECTRON_RUN_AS_NODE", "NAMICUT_SETUP_ID"]);
  const manual = async () => (await call("agentApps", { all: true })).filter(a => a.manual);
  const client = new Client({ name: "Sample assistant", version: "1" });
  const run = async (name, args = {}) => {
    const result = await client.callTool({ name, arguments: args });
    assert.ok(!result.isError, result.content[0].text);
    return JSON.parse(result.content[0].text);
  };
  try {
    await client.connect(new StdioClientTransport({ ...setup, stderr: "ignore" }));
    await client.listTools();
    assert.deepEqual(await manual(), []);
    const initial = await run("editor_discover");
    assert.equal(initial.target.id, project.id);
    assert.equal(initial.target.pinned, false);
    assert.equal(initial.connectorVersion, require("../package.json").version);
    assert.equal(initial.editorVersion, initial.connectorVersion);
    assert.equal(initial.access.mode, "shared");
    assert.ok(!JSON.stringify(initial).includes(process.env.NAMI_USER_DATA));
    const cli = (...args) => require("node:util").promisify(require("node:child_process").execFile)(
      process.execPath, [path.resolve("dist/cli.cjs"), ...args], { env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" } });
    assert.deepEqual(JSON.parse((await cli("discover")).stdout), initial);
    const detail = await run("editor_discover", { tool: "editor_first_cut" });
    assert.deepEqual(JSON.parse((await cli("tools", "editor_first_cut")).stdout), detail);
    const guide = await run("editor_guide", { topic: "first-cut" });
    assert.equal((await cli("guide", "first-cut")).stdout.trim(), guide.guide);
    const invalid = { action: "apply" };
    const error = await client.callTool({ name: "editor_first_cut", arguments: invalid });
    assert.ok(error.isError);
    assert.equal(error.structuredContent.code, "invalid_input");
    await assert.rejects(cli("call", "editor_first_cut", JSON.stringify(invalid)),
      e => JSON.parse(e.stderr).code === error.structuredContent.code);
    console.log("Discovery, topic and error parity verified", JSON.stringify(initial).length, "characters");
    await run("editor_open", { id: project.id });
    const [row] = await manual();
    assert.equal(row.name, "Sample assistant");
    assert.ok(row.live && row.lastUsed);
    assert.equal((await run("editor_state")).project.id, project.id);
    if (edit) {
      for (const tab of ["page", "post", "edit"]) {
        const shown = await run("editor_show", { tab });
        assert.equal(shown.shownProjectId, project.id);
        assert.equal(shown.movedAgent, false);
        assert.equal(await evaluate('document.querySelector(".project-view-tabs .active")?.textContent.toLowerCase()'), tab);
      }
      await call("pointerSet", { projectId: project.id, clipIds: [project.clips[0].id] });
      assert.equal((await run("editor_pointer")).clips[0].id, project.clips[0].id);
      const pinned = await run("editor_discover");
      assert.ok(pinned.target.pinned);
      assert.deepEqual(pinned.selection.clipIds, [project.clips[0].id]);
      const write = { requestId: "rename-once", revision: project.revision, command: { type: "rename", name: "Manual edit" } };
      const changed = await run("editor_edit", write);
      const again = await run("editor_edit", write);
      assert.ok(again.repeatedRequest && again.changeId === changed.changeId);
      const conflict = await client.callTool({ name: "editor_edit", arguments: { ...write, command: { type: "rename", name: "Other" } } });
      assert.ok(conflict.isError);
      assert.equal(conflict.structuredContent.code, "request_conflict");
      const stale = await client.callTool({ name: "editor_edit", arguments: { revision: project.revision, command: { type: "rename", name: "Other" } } });
      assert.equal(stale.structuredContent.code, "changed");
      assert.ok(stale.structuredContent.changes.some(c => c.changeId === changed.changeId));
      console.log("Request replay, conflict and stale edit verified");
      assert.equal(changed.project.name, "Manual edit");
      const undone = await run("editor_history", { revision: changed.project.revision, direction: "undo" });
      assert.equal(undone.undone.length, 1);
      const restored = (await run("editor_state")).project;
      assert.equal(restored.name, project.name);
      const transcript = path.join((await call("state")).workspace, "sample-words.json");
      fs.writeFileSync(transcript, JSON.stringify([
        { text: "first", start: 0.1, end: 0.2 },
        { text: "removed", start: 0.6, end: 0.8 },
        { text: "second", start: 1.2, end: 1.3 },
      ]));
      await run("editor_import_transcript", { revision: restored.revision, assetId: project.clips[0].assetId, path: transcript });
      const range = { start: 0, end: 1500000, limit: 1 };
      const first = await run("editor_transcript_range", range);
      assert.equal(first.words[0].text, "first");
      const next = await run("editor_transcript_range", { ...range, offset: first.nextOffset, revision: first.revision });
      assert.deepEqual(next.words.map(w => [w.text, w.start]), [["second", 700000]]);
      assert.equal(next.nextOffset, null);
      const plan = await run("editor_first_cut", { action: "plan", assetId: project.clips[0].assetId });
      assert.equal(plan.action, "plan");
      assert.equal(plan.revision, first.revision);
      assert.equal((await run("editor_discover")).target.revision, first.revision);
      console.log("Timeline transcript paging and first cut plan verified", first.revision);
    }
  } finally { await client.close(); }
  await checkDesktopExtension(call);
  if (edit) await checkLegacyUndo(project.id);
  if (!edit) {
    const { workspace, mcpEnabled } = await call("state");
    const kimi = (await call("agentApps")).find(a => a.id === "kimi");
    await call("agentDisconnect", { id: "kimi", revision: kimi.revision, workspace, enabled: mcpEnabled });
    assert.equal((await call("agentApps")).find(a => a.id === "kimi").connected, false);
    await checkPermissions(call, project, evaluate);
    await call("mcp", { enabled: false });
    assert.deepEqual(await manual(), []);
  }
  console.log("Manual MCP connection verified", process.env.TEST_PHASE);
}

// Electron 44 clipboard writes return promises. Catch a false failure or an early success
// without reading or overwriting the system clipboard.
async function checkSetupCopy(call) {
  const { clipboard } = require("electron");
  const original = clipboard.writeText;
  const { workspace } = await call("state");
  const text = await call("agentConfig", { client: "json", workspace });
  let copied;
  const write = async value => {
    await new Promise(resolve => setTimeout(resolve, 75));
    copied = value;
  };
  try {
    clipboard.writeText = write;
    assert.equal(clipboard.writeText, write);
    assert.equal(await call("agentCopy", { text, workspace }), true);
    assert.equal(copied, text);
    clipboard.writeText = async () => { throw Error("Clipboard unavailable"); };
    await assert.rejects(call("agentCopy", { text, workspace }), /Clipboard unavailable/);
  } finally { clipboard.writeText = original; }
  console.log("Async setup copy verified");
}

async function verifyLibrarySelection(win, call, evaluate, waitFor) {
  const { workspace, project } = await call("state");
  assert.ok(!project.library?.style);
  const folder = path.join(workspace, ".nami-editor", "packs", "preview-check");
  fs.mkdirSync(folder, { recursive: true });
  const write = (name, data) => fs.writeFileSync(path.join(folder, name), typeof data === "string" ? data : JSON.stringify(data));
  const version = "1.0.0", root = "private:preview-check:";
  const items = [["old", "style"], ["bundle", "style"], ["rules", "instruction"], ["title", "graphic"]]
    .map(([id, kind]) => ({ id, kind, version, manifest: id + ".json" }));
  write("collection.json", { schema: "namicut.collection/1", id: "preview-check", name: "Preview check", version, items });
  write("STYLE.md", "Keep titles brief.");
  write("SKILL.md", "Use a title.");
  write("rules.json", { schema: "namicut.instruction/1", id: "rules", name: "Rules", version, entry: "SKILL.md" });
  const style = { schema: "namicut.style/1", version, guide: "STYLE.md" };
  write("old.json", { ...style, id: "old", name: "Original style" });
  write("bundle.json", { ...style, id: "bundle", name: "Updated style", instructions: ["rules"], entryInstruction: "rules", graphics: ["title"] });
  function title(text) {
    const html = '<html><body><main data-composition-id="main" data-width="320" data-height="180" data-duration="1">' + text +
      '</main><script>window.__timelines={main:{seek(){},duration(){return 1},pause(){}}}</script></body></html>';
    write("index.html", html);
    write("title.json", { schema: "namicut.graphic/1", id: "title", name: "Title", version, entry: "index.html",
      engine: "hyperframes/1", width: 320, height: 180, duration: 1000000, variables: [], parameters: {},
      files: [{ path: "index.html", bytes: Buffer.byteLength(html), hash: require("node:crypto").createHash("sha256").update(html).digest("hex") }] });
  }
  title("Original title");
  const projectId = project.id;
  win.webContents.send("nami:event", { type: "reveal", tab: "library", workspace, displayed: projectId, projectId, ids: [root + "old"], key: "legacy" });
  const button = 'document.querySelector(".library-style-detail button.primary")';
  await waitFor(button);
  assert.equal(await evaluate(button + ".disabled"), false, "An unstyled video must allow the first legacy selection");
  await evaluate(button + ".click()");
  await waitFor("!" + button + ' && document.querySelector(".style-chip")?.textContent === "Original style"');
  const selected = (await call("state")).project;
  assert.equal(selected.library.style.ref.itemId, "old");
  assert.deepEqual(selected.clips, project.clips);
  const id = root + "title", pack = await call("libraryStyle", { id: root + "bundle" });
  const pinned = (await call("selectGuidance", { projectId, revision: selected.revision, style: root + "bundle", styleDigest: pack.digest })).project;
  const preview = () => call("libraryGraphicPreview", { id });
  const old = await preview();
  title("Revised title");
  const updated = await preview();
  assert.match(updated.motion.source, /Revised title/);
  assert.notEqual(old.digest, updated.digest);
  const add = value => call("libraryGraphicAdd", { projectId, revision: pinned.revision, previewId: value.motion.id, start: 0, fitToCanvas: true });
  await assert.rejects(add(old), /changed since preview/);
  const result = (await add(updated)).project;
  assert.ok(result.motions.some(m => m.source.includes("Revised title")));
  assert.deepEqual(result.library.style, pinned.library.style);
  console.log("First legacy selection and updated Library preview and placement verified");
}

async function checkHandoff(call, evaluate, waitFor, project) {
  const { workspace } = await call("state");
  const projectId = project.id;
  const note = (action, fields) => call("agentPermissions", { workspace, action, projectId, ...fields });
  const panel = 'document.querySelector(".project-share")';
  const click = selector => evaluate(panel + ".querySelector(" + JSON.stringify(selector) + ").click()");
  const text = panel + '.querySelector("textarea")';
  await evaluate('window.dispatchEvent(new CustomEvent("namicut-share", { detail: ' +
    JSON.stringify({id:projectId, name:project.name}) + ' }))');
  await waitFor(panel);
  await click("nav button:nth-child(3)");
  await waitFor(text + '?.disabled === false');
  await evaluate(`(() => {
    const input = ${text};
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value").set.call(input, "Draft");
    input.dispatchEvent(new Event("input", {bubbles:true}));
  })()`);
  await click("nav button:first-child");
  await click("nav button:nth-child(3)");
  await waitFor(text + '.value === "Draft"');
  await click("header button");
  await waitFor(panel + '.querySelector(".handoff-leave")');
  await click(".handoff-leave button");
  await note("saveHandoff", { note: { summary:"Incoming", done:"", next:"", version:0,
    revision:project.revision, requestId:"other-writer" } });
  await waitFor(panel + '.querySelector(".handoff-conflict")');
  assert.equal(await evaluate(text + ".value"), "Draft");
  assert.ok(await evaluate(panel + '.querySelector(".handoff-actions .primary").disabled'));
  await click(".handoff-actions button:first-of-type");
  await waitFor(text + '.value === "Incoming"');
  await note("saveHandoff", { note: { summary:"Refreshed", done:"", next:"", version:1,
    revision:project.revision, requestId:"refresh" } });
  await waitFor(text + '.value === "Refreshed"');
  await click("header button");
  await waitFor("!" + panel);
  console.log("Handoff draft, conflict and live refresh verified");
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
  if (testRecording && ["window", "camera"].includes(phase)) {
    await require("./test-windows-recording.cjs")(call, evaluate, ffprobe, ffmpeg, phase === "window");
    fs.writeFileSync(path.join(process.env.NAMI_USER_DATA, phase + ".ok"), "passed");
    return;
  }
  if (phase === "edit") {
    // Seed an existing opt-in using the editor's canonical workspace path.
    // The parent process can use a different spelling of the same folder.
    const { workspace } = await call("state");
    fs.writeFileSync(path.join(process.env.NAMI_USER_DATA, "agent-access.json"), JSON.stringify({
      schemaVersion: 1, enabled: false, workspace, changedAt: new Date().toISOString()
    }));
  }
  for (const id of ["kimi", "opencode", "muse"]) await checkAgentConnection(call, id);
  if (phase === "edit") await checkSetupCopy(call);
  let { project } = await call("state");
  if (phase === "edit") {
    if (process.platform !== "darwin" && process.platform !== "win32") {
      const message = await evaluate('window.nami.call("sources", {}).then(() => "", e => e.message)');
      assert.match(message, /Recording currently requires macOS/);
    }
    const mac = process.platform === "darwin";
    const key = async (key, extra = {}) => {
      const init = { key, bubbles: true, cancelable: true, [mac ? "metaKey" : "ctrlKey"]: true, ...extra };
      return evaluate('!document.body.dispatchEvent(new KeyboardEvent("keydown", ' + JSON.stringify(init) + '))');
    };
    await waitFor('document.querySelector(".sb-new:not(:disabled)")');
    assert.deepEqual(await evaluate('Array.from(document.querySelectorAll(".sb-main kbd"), k => k.textContent)'),
      mac ? ["⌘N", "⌘K"] : ["Ctrl+N", "Ctrl+K"]);
    // Simulate the same state updates the main process sends while Home is open.
    const home = await call("state");
    const showHome = patch => win.webContents.send("nami:event", { type: "state", state: { ...home, ...patch } });
    showHome({ busy: "Importing" });
    await waitFor('document.querySelector(".sb-new:disabled")');
    const newWhileBusy = await key("n");
    showHome({ workspace: "" });
    await waitFor('document.querySelector(".sb-new + button:disabled")');
    const searchWithoutWorkspace = await key("k");
    assert.deepEqual({ newWhileBusy, searchWithoutWorkspace }, { newWhileBusy: false, searchWithoutWorkspace: false });
    showHome({});
    await waitFor('document.querySelector(".sb-new:not(:disabled)")');
    assert.equal(await evaluate('document.querySelector(".sb-new").ariaExpanded'), "false");
    assert.equal(await evaluate('document.querySelector(".home-search-field") === null'), true);
    assert.equal(await key("k", { altKey: true }), false);
    assert.equal(await key("k"), true);
    await waitFor('document.activeElement.matches(".home-search-field input")');
    // Esc goes back to where search was opened from.
    await evaluate('document.activeElement.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })), true');
    await waitFor('!document.querySelector(".home-search-field") && document.querySelector(".sb-home.on")');
    assert.equal(await key("\\"), true);
    await waitFor('!document.querySelector(".sb-main")');
    assert.equal(await key("n"), true);
    await waitFor('document.querySelector(".sb-new")?.ariaExpanded === "true"');
    await evaluate('document.querySelector(".sb-new").click()');
    console.log("Home shortcuts verified on", process.platform);
    ({ project } = await call("create", { name: "Portable edit" }));
    ({ project } = await call("import", { revision: project.revision, files: [process.env.TEST_CLIP], mode: "copy" }));
    await checkHandoff(call, evaluate, waitFor, project);
    const edit = async command => (await call("edit", { revision: project.revision, command })).project;
    project = await edit({ type: "canvas", value: { width: 320, height: 180 } });
    project = await edit({ type: "cutRange", start: 500000, end: 1000000, ripple: true });
    assert.equal(project.clips.length, 2);
    // An undo intended for a different project must leave this cut alone.
    await assert.rejects(call("history", { projectId: "another-project", direction: "undo" }), /open project changed/);
    assert.equal((await call("state")).project.revision, project.revision);
    assert.equal((await call("history", { projectId: project.id, direction: "undo" })).project.clips.length, 1);
    ({ project } = await call("history", { direction: "redo" }));
  }
  await checkManualConnection(call, project, evaluate);
  // The scoped rename and undo each advance the project revision.
  if (phase === "reopen") ({ project } = await call("state"));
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
    // Simulate the two navigation events without moving any desktop windows.
    const { workspace } = await call("state");
    win.webContents.send("nami:event", { type: "reveal", tab: "library", workspace, displayed: project.id, projectId: project.id, ids: [], key: "browse" });
    await waitFor('document.querySelector(".library-browser")?.offsetWidth');
    win.webContents.send("nami:event", { type: "reveal", tab: "edit", workspace, displayed: project.id, projectId: project.id, key: "return" });
    await waitFor('!document.querySelector(".library-browser") && document.querySelector(".timeline-viewport")?.offsetWidth');
    console.log("Return from Library to the editor verified");
    const current = await call("state");
    assert.equal(current.project.id, project.id);
    const frame = await call("reviewCapture", { projectId: project.id, revision: project.revision, time: 0 });
    assert.equal(frame.renderer, "composed");
    assert.deepEqual([frame.width, frame.height], [320, 180]);
    assert.match(current.capabilities.review.quality, /user.*export engine.*1600/i);
    assert.doesNotMatch(current.capabilities.review.quality, /displayed resolution/i);
    const result = await call("export", { revision: project.revision, filename: "example.mp4" });
    assert.equal(result.delivery.exports[0].path, "exports/example.mp4");
    const probe = JSON.parse(execFileSync(ffprobe,
      ["-v", "error", "-show_format", "-show_streams", "-of", "json", result.file], { encoding: "utf8" }));
    const video = probe.streams.find(s => s.codec_type === "video");
    assert.deepEqual([video.width, video.height], [320, 180]);
    assert.ok(probe.streams.some(s => s.codec_type === "audio"));
    assert.ok(Math.abs(Number(probe.format.duration) - 1.5) < 0.1);
    const samples = execFileSync(ffmpeg,
      ["-v", "error", "-i", result.file, "-vn", "-ac", "1", "-f", "s16le", "-"]);
    assert.ok(samples.some(byte => byte !== 0), "Exported audio is silent");
    console.log("Export verified", video.width, video.height, probe.format.duration, "seconds with audio");
    // Load while the editor panel is hidden. A zero-width frame at script
    // startup would cache zero advances and stack letters after reopening.
    await click(".project-view-tabs button:first-child");
    const measured = await call("motion", { revision: project.revision, duration: 1000000, start: 0,
      source: `<!doctype html><html><body><main data-composition-id="main" data-duration="1" data-width="320" data-height="180">
      <svg><text id="word" y="20">Layout</text></svg></main><script>
      window.initialWidth=document.getElementById('word').getComputedTextLength();
      window.__timelines={main:{seek(){},duration(){return 1},pause(){}}}
      </script></body></html>` });
    await click(".project-view-tabs button:nth-child(2)");
    await waitFor('document.querySelector(".stage .motion-player[data-state=ready]")');
    const graphic = win.webContents.mainFrame.framesInSubtree.find(f=>f.url.startsWith("nami-motion://composition/"));
    assert.ok(graphic && await graphic.executeJavaScript("window.initialWidth > 0"),"Graphic initialized before text could be measured");
    console.log("Graphic measured text on first load");
    if (process.env.TEST_RUNTIME) await verifyRuntime(call, measured.project, evaluate);
    await verifyLibrarySelection(win, call, evaluate, waitFor);
  }
  fs.writeFileSync(path.join(process.env.NAMI_USER_DATA, phase + ".ok"), "passed");
  console.log("Editor verified", phase);
}

if (!process.versions.electron) run();
else {
  const { app } = require("electron");
  if (testRecording && ["window", "camera"].includes(process.env.TEST_PHASE)) app.commandLine.appendSwitch("use-fake-device-for-media-stream");
  app.setAppPath(path.resolve(__dirname, ".."));
  const fail = error => { console.error(error); app.exit(1); };
  process.on("unhandledRejection", fail);
  if (testRecording) {
    process.on("uncaughtException", fail);
    for (const event of ["before-quit", "will-quit", "quit"])
      app.on(event, () => console.log(process.env.TEST_PHASE, event));
  }
  app.once("browser-window-created", (_, win) => {
    win.webContents.once("did-finish-load", () => exercise(win).then(() => app.quit(), fail));
    win.webContents.once("render-process-gone", (_, info) => fail(info.reason));
  });
  require("../dist/main.cjs");
}
