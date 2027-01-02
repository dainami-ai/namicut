import "./codeql-scope.test";
import "./release-text.test";
import "./public-updates.test";
import "./release-windows.test";
import "./release-draft.test";
import "./windows-update-qa.test";
import "./windows-files.test";
import "./release-dependencies.test";
import "./platform-words.test";
import "./network-paths.test";
import "./telemetry.test";
import "./picture-edits.test";
// Also included by the full suite. Keep these tests independent of native helpers and media tools.
import "./workflow.test";
import "./agent-apps.test";
import "./mcp-discovery.test";
import "./mcp-permissions.test";
import "./mcp-roles.test";
import "./mcp-handoff.test";
import "./agent-pairing.test";
import "./agent-access-help.test";
import "./agent-drafts.test";
import "./editor-layout.test";
import "./wallpaper-originals.test";
import "./local-models.test";
import "./review-state.test";
import "./timeline-view.test";
import "./timeline-zoom.test";
import "./playback-clock.test";
import "./paint-loop.test";
import "./playback-transport.test";
import "./view-time.test";
import "./smooth-timeline.test";
import "./frame-step.test";
import "./composition-blocks.test";
import "./preview-budget.test";
import "./motion-cache-limit.test";
import "./player-engine.test";
import "./editing-engine.test";
import "./browser-demo.test";
import "./browser-queue.test";
import "./time-stretch.test";
import "./caption-linkage.test";
import "./transcript-editing.test";
import "./first-cut.test";
import "./agent-skills.test";
import "./graphic-discovery.test";
import "./graphic-matches.test";
import "./style-lessons.test";
import "./private-pack.test";
import "./story-check.test";
import "./import-placement.test";
import "./ripple-delete-and-gaps.test";
import "./viewer-zoom.test";
import "./check-ui.test";
import "./speech-sources.test";
import "./transcription-queue.test";
import "./transcript-dropdown.test";
import "./home-calm.test";
import "./folder-tree.test";
import "./stages-board.test";
import "./posting.test";
import "./publishing-senders.test";
import "./post-queue.test";
import "./post-manage.test";
import "./many-accounts.test";
import "./post-fields.test";
import "./post-send.test";
import "./hand-list.test";
import "./publish-agent.test";
import "./connect-accounts.test";
import "./post-reconnect.test";
import "./lane-order.test";
import "./shortcuts.test";
import "./compositor-alpha.test";
import "./timeline-look.test";
import "./agent-moves.test";
import "./timeline-feel.test";
import "./clip-sound-captions.test";
import "./effects.test";
import "./looks.test";
import "./starter-packs.test";
import "./shelf.test";

import { ConnectionActivity, clientLabel } from "../apps/desktop/agent-access";
import test from "node:test";
import { createRequire } from "node:module";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, readFile, readdir, writeFile, realpath, rm } from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { recordExport, resolveExportPath } from "../packages/project-core/delivery";

test("an absolute native export is recorded as a portable path and can be reopened", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "Portable delivery "));
  try {
    const file = path.join(dir, "exports", "sample.mp4");
    await mkdir(path.dirname(file));
    await writeFile(file, "video");
    const record = { path: file, revision: 1, duration: 1_500_000, width: 320, height: 180, fps: 30 };
    const { exports: [saved] } = await recordExport(dir, record);
    assert.equal(saved.path, "exports/sample.mp4");
    assert.equal(await resolveExportPath(dir, saved.id), await realpath(file));
    await assert.rejects(recordExport(dir, { ...record, path: "exports/../sample.mp4" }), /inside/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("Unsigned Windows builds use staged resources without an update feed", () => {
  const load = createRequire(path.resolve("package.json"));
  const config = load("./scripts/windows-builder.cjs");
  assert.equal(config.publish, null);
  assert.equal(config.directories.output, "release/windows");
  assert.deepEqual(config.win.target, [{ target: "nsis", arch: ["x64"] }]);
  assert.deepEqual(config.extraResources, [
    { from: "assets/hush-one", to: "hush-one" },
    { from: "dist/redistribution", to: "licenses" },
    { from: "dist/NamiCut.mcpb", to: "NamiCut.mcpb" },
    ...["media-tools", "transcription", "export-browser"].map(to => ({ from: "native/windows-x64/" + to, to })),
    { from: "native/windows-x64/cpp-runtime", to: "app.asar.unpacked/node_modules/onnxruntime-node/bin/napi-v6/win32/x64" },
    { from: "assets/bin/namicut.cmd", to: "bin/namicut.cmd" },
    { from: "dist/mcp.cjs", to: "mcp.cjs" },
    { from: "dist/cli.cjs", to: "cli.cjs" },
  ]);
  assert.match(load("./package.json").scripts["pack:windows"], /npm run package:windows$/);
  assert.match(load("./package.json").scripts["package:windows"], /--publish never$/);
});

test("Windows builds are signed only with a complete certificate setup", () => {
  const load = createRequire(path.resolve("package.json"));
  const file = load.resolve("./scripts/windows-builder.cjs");
  const values = { AZURE_ENDPOINT: "https://sea.codesigning.azure.net/", AZURE_CODE_SIGNING_NAME: "account",
    AZURE_CERT_PROFILE_NAME: "profile", WINDOWS_PUBLISHER_NAME: "Publisher" };
  const before = { ...process.env };
  const build = (env: Record<string, string>) => {
    for (const key of Object.keys(values)) delete process.env[key];
    Object.assign(process.env, env);
    delete load.cache[file];
    return load(file);
  };
  try {
    const plain = build({});
    assert.equal(plain.win.signExecutable, false);
    assert.equal(plain.forceCodeSigning, false);
    assert.equal(plain.publish, null);
    const signed = build(values);
    assert.equal(signed.forceCodeSigning, true);
    assert.deepEqual(signed.publish, load("./package.json").build.publish);
    assert.equal(signed.win.signExecutable, undefined);
    assert.equal(signed.win.azureSignOptions.publisherName, "Publisher");
    assert.throws(() => build({ AZURE_ENDPOINT: values.AZURE_ENDPOINT }), /needs all of/);
    assert.throws(() => build({ ...values, AZURE_ENDPOINT: "https://example.com/" }), /Invalid/);
  } finally {
    for (const key of Object.keys(values)) if (key in before) process.env[key] = before[key]; else delete process.env[key];
    delete load.cache[file];
  }
});

test("failed Windows tool replacement restores the previous tools and allows a retry", async () => {
  const load = createRequire(path.resolve("package.json"));
  const { replaceWindowsTools } = load("./scripts/replace-windows-tools.cjs");
  const root = await mkdtemp(path.join(os.tmpdir(), "Windows tools "));
  const target = path.join(root, "windows-x64");
  const incoming = path.join(root, "incoming");
  const tool = path.join(target, "ffmpeg.exe");
  try {
    await mkdir(incoming);
    await writeFile(path.join(incoming, "ffmpeg.exe"), "working");
    await replaceWindowsTools(incoming, target);

    // The incoming folder is gone. The second rename must fail after saving the first set.
    await assert.rejects(replaceWindowsTools(incoming, target), { code: "ENOENT" });
    assert.equal(await readFile(tool, "utf8"), "working");
    assert.deepEqual(await readdir(root), ["windows-x64"]);

    await mkdir(incoming);
    await writeFile(path.join(incoming, "ffmpeg.exe"), "updated");
    await replaceWindowsTools(incoming, target);
    assert.equal(await readFile(tool, "utf8"), "updated");
    assert.deepEqual(await readdir(root), ["windows-x64"]);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

import { runInNewContext } from "node:vm";
import { readFileSync } from "node:fs";
import { needsH264, RecordingWatch, segmentName, trackArgs } from "../apps/desktop/windows-tracks";
test("Windows capture segments stay confined and use a shared pause-free timeline", () => {
  assert.equal(segmentName("system", 1), "system-1.webm");
  assert.throws(() => segmentName("../screen" as any, 0));
  assert.throws(() => segmentName("camera", -1));
  assert.throws(() => trackArgs("system", [0], 30));
  const spans = [1250000, 800000];
  for (const role of ["screen", "camera", "system", "microphone"] as const) {
    const args = trackArgs(role, spans, 30);
    assert.ok(args.includes("-n"));
    const filter = args[args.indexOf("-filter_complex") + 1];
    const audio = role === "system" || role === "microphone";
    assert.match(filter, audio ? /end_sample=60000\b/ : /end_frame=38\b/);
    assert.match(filter, audio ? /end_sample=38400\b/ : /end_frame=24\b/);
    assert.match(filter, /concat=n=2/);
  }
});
test("the card after an update has changes to show on this system", () => {
  const load = createRequire(path.resolve("package.json"));
  const entry = load("./scripts/changelog.cjs").changelogEntry(readFileSync("CHANGELOG.md", "utf8"), load("./package.json").version);
  assert.ok(entry.items.length > 0);
});
test("only screen plus camera beyond what a Windows PC can do in VP8 records H.264", () => {
  const hd = 1920 * 1080, uhd = 3840 * 2160, both = new Set(["screen", "camera"] as const);
  assert.equal(needsH264(new Set(["screen", "camera", "microphone"]), 4, hd), true);
  assert.equal(needsH264(both, 8, hd), false);
  assert.equal(needsH264(both, 8, 2560 * 1440), false);
  assert.equal(needsH264(both, 8, uhd), true);
  assert.equal(needsH264(both, 16, uhd), false);
  assert.equal(needsH264(new Set(["screen", "microphone"]), 4, uhd), false);
  assert.equal(needsH264(new Set(["camera"]), 2, 0), false);
});
test("the Windows recorder is rescued when stuck, never for a hiccup, silence or a pause", () => {
  const ticks = (watch: RecordingWatch, limit = 100) => { for (let i = 1; i <= limit; i++) if (watch.tick()) return i; return 0; };
  const watch = new RecordingWatch();
  assert.equal(ticks(watch), 0, "before recording");
  watch.recording(["screen", "camera", "microphone"]);
  watch.wrote("microphone"); watch.wrote("screen");
  assert.equal(ticks(watch), 10, "the camera never started");
  watch.recording(["screen", "camera"]);
  for (let i = 0; i < 20; i++) { watch.wrote("screen"); watch.wrote("camera"); assert.equal(ticks(watch, 29), 0, "a hiccup"); }
  assert.equal(ticks(watch), 1, "one video silent for 30 seconds");
  watch.idle();
  assert.equal(ticks(watch), 0, "paused");
  watch.recording(["microphone", "system"]);
  assert.equal(ticks(watch), 0, "sound only, silent");
  watch.ending();
  assert.equal(ticks(watch, 29), 0);
  watch.wrote("microphone");
  assert.equal(ticks(watch), 30, "Stop hangs");
  watch.recording(["screen", "microphone"]);
  watch.ending();
  let waited = 1;
  while (!watch.tick() && waited < 500) { waited++; watch.wrote("microphone"); if (waited === 60) watch.ending(); }
  assert.equal(waited, 120, "sound keeps coming while the video hangs");
});
test("a Windows H.264 picture fits the encoder and other recordings keep their size", () => {
  const scope: any = { require: () => ({ ipcRenderer: { on() {}, send() {} }, contextBridge: { exposeInMainWorld() {} } }) };
  runInNewContext(readFileSync("apps/desktop/windows-media.cjs", "utf8"), scope);
  const size = (w: number, h: number, h264: boolean, fps = 30) => [...scope.pictureSize(w, h, 3840, h264, fps)];
  assert.deepEqual(size(1366, 768, false), [1366, 768]);
  assert.deepEqual(size(5120, 2881, false), [3840, 2160]);
  assert.deepEqual(size(1920, 1080, true), [1920, 1080]);
  assert.deepEqual(size(3840, 2160, true), [3840, 2160]);
  assert.deepEqual(size(3840, 2160, true, 60), [2688, 1512]);
  assert.deepEqual(size(2560, 1440, true, 60), [2560, 1440]);
  assert.deepEqual(size(3840, 2160, false, 60), [3840, 2160]);
  for (const [w, h] of [[1366, 768], [3840, 2560], [3000, 6000], [5120, 1440], [1283, 719], [50, 51], [2, 2]]) {
    const [width, height] = size(w, h, true);
    assert.equal(width % 16, 0);
    assert.equal(height % 2, 0);
    assert.ok(height <= 4096 && width / 16 * Math.ceil(height / 16) <= 36864, width + "x" + height);
    if (w > 50) assert.ok(Math.abs(width / height / (w / h) - 1) < 0.003, "shape kept: " + width + "x" + height);
  }
});
import "./cutout.test";

test("agent verification needs a successful call tied to this setup, client and workspace", () => {
  const activity = new ConnectionActivity();
  const setup = "31743c49-585a-488b-a344-620ba06571f7";
  const idle = { lastUsed: 0, live: false, sessions: [] };
  const live = () => true;
  assert.equal(activity.record("", "unknown", "Kimi"), true);
  assert.deepEqual(activity.status(setup, "Kimi", live), idle);
  activity.record(setup, "a", "Kimi");
  activity.record(setup, "b", "Kimi");
  activity.record(setup, "other", "Unknown client");
  assert.deepEqual(activity.status(setup, "Codex", live), idle);
  assert.deepEqual(activity.status("replaced", "Kimi", live), idle);
  activity.release("a");
  assert.ok(activity.status(setup, "Kimi", live).live);
  assert.equal(activity.status(setup, "Kimi", () => false).live, false);
  activity.release("b");
  const last = activity.status(setup, "Kimi", live);
  assert.ok(!last.live && last.lastUsed > 0);
  activity.clear();
  assert.deepEqual(activity.status(setup, "Kimi", live), idle);
});

test("manual MCP sessions survive sibling releases and stay separate from presets and namesakes", () => {
  const activity = new ConnectionActivity();
  const id = "31743c49-585a-488b-a344-620ba06571f7";
  const other = "31743c49-585a-488b-a344-620ba06571f8";
  const managed = [{ setupId: id, name: "Kimi" }];
  const rows = () => activity.manual(managed, () => true);
  activity.record(id, "a", "Helper");
  activity.record(id, "b", "Helper");
  activity.record(other, "c", "Helper");
  activity.record(id, "d", "Kimi");
  assert.deepEqual(rows().map(r => r.sessions), [["a", "b"], ["c"]]);
  assert.deepEqual(activity.status(id, "Kimi", () => true).sessions, ["d"]);
  activity.release("a");
  assert.deepEqual(rows()[0].sessions, ["b"]);
  activity.release("b");
  assert.equal(rows()[0].live, false);
  assert.ok(rows()[0].lastUsed);
  assert.ok(activity.manual(managed, () => false).every(r => !r.live));
  activity.clear();
  assert.deepEqual(rows(), []);
});

test("unlabelled clients appear only during their session and names are safe to display", () => {
  const activity = new ConnectionActivity();
  assert.equal(clientLabel("  Test\n   Agent\u202e  "), "Test Agent");
  assert.equal(clientLabel("\u0000"), "Agent");
  assert.equal(clientLabel("🎬".repeat(50)), "🎬".repeat(40));
  for (const session of ["s1", "s2"]) activity.record("bad-label", session, "Test Agent");
  assert.equal(activity.manual([], () => true).length, 2);
  activity.release("s1");
  assert.deepEqual(activity.manual([], () => true).map(r => r.sessions), [["s2"]]);
  assert.deepEqual(activity.manual([], () => false), []);
  activity.release("s2");
  assert.deepEqual(activity.manual([], () => true), []);
});

test("removing setup keeps live sessions visible and never converts past activity into a manual setup", () => {
  const id = "1220c23b-2d2b-4764-81fa-985584960175";
  const activity = new ConnectionActivity();
  const rows = () => activity.manual([], () => true);
  activity.record(id, "one", "OpenCode");
  activity.record(id, "two", "OpenCode");
  activity.removeSetup(id, "OpenCode");
  assert.deepEqual(rows()[0].sessions, ["one", "two"]);
  activity.release("one");
  assert.deepEqual(rows()[0].sessions, ["two"]);
  activity.release("two");
  assert.deepEqual(rows(), []);
  activity.record(id, "closed", "Muse Code");
  activity.release("closed");
  activity.removeSetup(id, "Muse Code");
  assert.deepEqual(rows(), []);
});
import "./quality.test";


test("a style may preview a local export separately from editable assets",async t=>{
  const {listLibrary,readLibraryFile}=await import("../packages/motion/catalogue");
  const dir=await mkdtemp(path.join(os.tmpdir(),"style-film-"));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  const library=path.join(dir,"library"),pack=path.join(library,"sample");
  await mkdir(path.join(dir,".nami-editor"));
  await mkdir(pack,{recursive:true});
  await writeFile(path.join(dir,".nami-editor/workspace.json"),JSON.stringify({libraryFolders:[await realpath(library)]}));
  const entry={id:"look",kind:"style",version:"1.0.0",manifest:"look.json"};
  await writeFile(path.join(pack,"collection.json"),JSON.stringify({schema:"namicut.collection/1",id:"sample",items:[entry]}));
  const inspect=async(preview:string)=>{
    await writeFile(path.join(pack,"look.json"),JSON.stringify({...entry,schema:"namicut.style/1",guide:"STYLE.md",preview}));
    const listing=await listLibrary(dir,{});
    assert.equal(listing.total,1);
    return listing.items[0];
  };
  const item=await inspect("example.mp4");
  assert.equal(item.previewPath,"sample/example.mp4");
  await writeFile(path.join(pack,"example.mp4"),"sample");
  assert.equal((await readLibraryFile(dir,item.rootId,item.previewPath)).mediaKind,"video");
  for(const value of ["../example.mp4","nested/clip.mp4","https://example.org/example.mp4","example.html",".hidden.mp4"])
    assert.equal((await inspect(value)).previewPath,undefined);
});

test("Library sections filter before paging and keep pack instructions and scenes discoverable",async t=>{
  const {listLibrary,readLibraryFile}=await import("../packages/motion/catalogue");
  const {copyItem}=await import("../packages/motion/own-items");
  const {readLibraryStyle}=await import("../packages/motion/library-items");
  const dir=await realpath(await mkdtemp(path.join(os.tmpdir(),"style-browser-")));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  const folder=path.join(dir,"source");
  await mkdir(folder);await mkdir(path.join(dir,".nami-editor"));
  await writeFile(path.join(dir,".nami-editor/workspace.json"),JSON.stringify({libraryFolders:[folder]}));
  const write=(name:string,data:object|string)=>writeFile(path.join(folder,name),typeof data==="string"?data:JSON.stringify(data));
  const entry=(kind:string,id:string,poster?:string)=>({kind,id,manifest:id+".json",version:"1.0.0",poster});
  const items=[entry("style","aurora","cover.jpg"),entry("instruction","edit"),entry("instruction","trim"),entry("graphic","ring","../secret.jpg")];
  await write("collection.json",{schema:"namicut.collection/1",id:"aurora-pack",items});
  await write("cover.jpg","preview");await write("extra.txt","do not copy");
  await write("STYLE.md","# Aurora");await write("SKILL.md","Use a gentle zoom");
  await write("ring.json",{...items[3],schema:"namicut.graphic/1",name:"Ring"});
  for(const i of items.slice(1,3))await write(i.manifest,{...i,schema:"namicut.instruction/1",entry:"SKILL.md",
    requirements:[{id:"presenter",kind:"external",required:true,label:"Talking video"},{id:"logo",kind:"external",required:false,label:"Logo"}]});
  const look={...items[0],schema:"namicut.style/1",name:"Aurora",category:"SaaS launch",guide:"STYLE.md",instructions:["edit"],entryInstruction:"edit",preview:"film.mp4",
    materials:[{role:"audio",path:"hit.wav"},{role:"audio",path:"beat.mp3"}],sounds:"sounds.json"};
  await write("sounds.json",{library:{files:[{id:"beat",path:"beat.mp3",group:"music"}]}});
  await write("beat.mp3","test");await write("hit.wav","test");
  await write("aurora.json",{...look,graphics:["ring"]});
  const styles=await listLibrary(dir,{section:"styles",category:"SaaS launch"});
  assert.equal(styles.total,1);
  const style=styles.items[0];
  assert.deepEqual(style.inputs,[{label:"Talking video",required:true},{label:"Logo",required:false}]);
  assert.equal((await listLibrary(dir,{section:"styles",category:"Short form"})).total,0);
  assert.deepEqual((await listLibrary(dir,{section:"skills"})).items.map(i=>i.itemId),["trim"]);
  assert.equal((await listLibrary(dir,{section:"skills",includeParts:true})).total,2);
  assert.equal((await listLibrary(dir,{section:"assets",limit:1})).total,2);
  assert.equal((await listLibrary(dir,{section:"assets",assetType:"music"})).items[0].path,"beat.mp3");
  assert.equal((await listLibrary(dir,{section:"assets",assetType:"audio"})).items[0].path,"hit.wav");
  assert.equal((await listLibrary(dir,{styleId:style.id,kind:"graphic"})).items[0].posterPath,undefined);
  assert.equal((await listLibrary(dir)).total,6);
  await write("aurora.json",look);
  await writeFile(path.join(folder,"film.mp4"),Buffer.alloc(8_000_001));
  await writeFile(path.join(folder,"other.mp4"),Buffer.alloc(8_000_001));
  assert.equal((await readLibraryFile(dir,style.rootId,"film.mp4")).mediaKind,"video");
  assert.equal((await readLibraryFile(dir,style.rootId,"other.mp4")).mediaKind,undefined);
  const original=await readLibraryStyle(dir,style.id);
  await assert.rejects(copyItem(dir,style.id,"stale","Test"),/changed/);
  const {id}=await copyItem(dir,style.id,original.digest,"New look");
  assert.equal((await readLibraryStyle(dir,style.id)).digest,original.digest);
  const saved=await readLibraryStyle(dir,id);
  assert.equal(saved.item.name,"New look");
  assert.equal(saved.item.rootId,"private");
  assert.equal(saved.pack?.entry,id.replace(/:aurora$/,":edit"));
  assert.ok(saved.item.posterPath);
  const next=await readLibraryStyle(dir,(await copyItem(dir,id,saved.digest,"Second copy")).id);
  assert.equal(next.item.path,next.item.collectionId.split(":")[1]+"/versions/1.0.0/aurora.json");
  assert.equal(next.pack?.entry,next.item.collectionId+":edit");
  assert.ok(!(await readdir(path.join(dir,".nami-editor","packs",id.split(":")[1]),{recursive:true})).includes("extra.txt"));
  await rm(folder,{recursive:true});
  assert.equal((await readLibraryStyle(dir,id)).digest,saved.digest);
  assert.equal((await readLibraryFile(dir,"private",saved.item.posterPath)).mediaKind,"image");
});

test("speech models use plain names and narrow timeline toolbar stays below modal backdrops", async () => {
  const { SPEECH_MODEL_META, modelName } = await import("../apps/desktop/renderer/transcription-ui");
  assert.equal(SPEECH_MODEL_META.length, 6);
  assert.equal(modelName("small.en"), "English Balanced");
  assert.equal(modelName("tiny.en"), "English Quick");
  assert.equal(modelName("large-v3-turbo-q5_0"), "Multilingual Best");
  for (const m of SPEECH_MODEL_META) {
    assert.doesNotMatch(m.label, /whisper|demucs/i);
    assert.ok(m.uses.length > 0 && m.accuracy >= 1 && m.accuracy <= 4);
  }
  const agentsCss = await readFile(path.resolve("apps/desktop/renderer/agents.css"), "utf8");
  const narrowRule = agentsCss.match(/\.app\.narrow\s+\.timeline-toolbar\s*\{[^}]*\}/);
  assert.ok(narrowRule, "narrow timeline toolbar rule exists");
  assert.match(narrowRule[0], /z-index:\s*20\b/);
});
