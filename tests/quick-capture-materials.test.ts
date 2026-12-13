import test from "node:test";
import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import { execFileSync } from "node:child_process";
import os from "node:os";
import path from "node:path";
import { apply, createProject, ticks, type Asset } from "../packages/project-core/index";
import { applyPageOps, emptyPage, validatePage, type Page } from "../packages/project-core/page";
import { clipName, placeMaterialOps, validTarget } from "../packages/project-core/material-place";
import { applyMaterialsOps, emptyMaterials, readMaterials, splitRecordedPairs, validateMaterials } from "../packages/project-core/materials";
import { readPage } from "../packages/project-core/project-home";
import { ProjectStore, binary } from "../packages/project-core/store";
import { grantAssetRoot } from "../packages/project-core/asset-roots";
import { TOOLS, TOOL_METHODS, PROJECT_METHODS, WRITE_METHODS } from "../packages/mcp/tools";
import { MaterialsService } from "../apps/desktop/materials-service";

let n = 0;
const id = () => `b${++n}`;
const user = { by: "user" as const };
function page(): Page {
  return applyPageOps(emptyPage(), [
    { op: "add", block: { id: "h1", type: "heading", text: "Proof", level: 2 } },
    { op: "add", block: { id: "p1", type: "text", text: "It's 3× faster than cutting by hand." } },
    { op: "add", block: { id: "e1", type: "text", text: "" } },
    { op: "add", block: { id: "t1", type: "table", header: true, rows: [["Part", "Spoken", "Materials"], ["1 Hook", "Stop spending…", ""], ["4 Proof", "Same video.", ""]] } },
  ], user);
}

test("clip names: heading above a line, the row's first cell, or Screen recording N from the panel", () => {
  const p = page();
  assert.equal(clipName(p, { kind: "line", blockId: "e1" }, []), "Proof · clip 1");
  assert.equal(clipName(p, { kind: "line", blockId: "e1" }, ["Proof · clip 1", "Proof · clip 3", "Hook · clip 9"]), "Proof · clip 4");
  assert.equal(clipName(p, { kind: "cell", blockId: "t1", r: 1, c: 2 }, []), "Hook · clip 1");
  assert.equal(clipName(p, { kind: "cell", blockId: "t1", r: 2, c: 2 }, ["Proof · clip 1"]), "Proof · clip 2");
  assert.equal(clipName(p, undefined, []), "Screen recording 1");
  assert.equal(clipName(null, undefined, ["Screen recording 2", "Screen recording x"]), "Screen recording 3");
  // A line with no heading above it, or a gone block, falls back to the panel name.
  const bare = applyPageOps(emptyPage(), [{ op: "add", block: { id: "x", type: "text", text: "" } }], user);
  assert.equal(clipName(bare, { kind: "line", blockId: "x" }, []), "Screen recording 1");
  assert.equal(clipName(p, { kind: "line", blockId: "gone" }, []), "Screen recording 1");
  // Names with regex characters still count up.
  const odd = applyPageOps(emptyPage(), [{ op: "add", block: { id: "h", type: "heading", text: "Demo (v2) + more", level: 2 } }], user);
  assert.equal(clipName(odd, { kind: "line", blockId: "h" }, ["Demo (v2) + more · clip 1"]), "Demo (v2) + more · clip 2");
});

test("placing a Material: an empty line becomes the block, other lines get it after, a cell gets a chip", () => {
  const p = page();
  const video = { assetId: "a1", kind: "video" as const, name: "Proof · clip 1" };
  // Empty line (where /material or /record was typed): replaced.
  let next = applyPageOps(p, placeMaterialOps(p, { kind: "line", blockId: "e1" }, video, id), user);
  assert.ok(!next.blocks.some((b) => b.id === "e1"));
  const at = next.blocks.findIndex((b) => b.path === "asset:a1");
  assert.equal(next.blocks[at].type, "video");
  assert.equal(next.blocks[at - 1].id, "p1");
  assert.equal(next.blocks[at].name, "Proof · clip 1");
  assert.equal(next.blocks[at].caption, "");
  // Text line: the block goes right after it.
  next = applyPageOps(p, placeMaterialOps(p, { kind: "line", blockId: "p1" }, { assetId: "i1", kind: "image", name: "Stat" }, id), user);
  assert.equal(next.blocks[next.blocks.findIndex((b) => b.id === "p1") + 1].type, "image");
  // Sound is a file chip.
  next = applyPageOps(p, placeMaterialOps(p, { kind: "line", blockId: "p1" }, { assetId: "s1", kind: "audio", name: "Lo-fi" }, id), user);
  assert.equal(next.blocks.find((b) => b.path === "asset:s1")!.type, "file");
  // Cell: a chip, nothing else changes; twice is still one chip.
  next = applyPageOps(p, placeMaterialOps(p, { kind: "cell", blockId: "t1", r: 1, c: 2 }, video, id), user);
  next = applyPageOps(next, placeMaterialOps(next, { kind: "cell", blockId: "t1", r: 1, c: 2 }, video, id), user);
  const table = next.blocks.find((b) => b.id === "t1")!;
  assert.deepEqual(table.files, [{ r: 1, c: 2, paths: ["asset:a1"] }]);
  assert.equal(next.blocks.length, p.blocks.length);
  assert.deepEqual(table.rows, p.blocks.find((b) => b.id === "t1")!.rows);
  // A spot that is gone still lands on the Page (at the end), never lost.
  next = applyPageOps(p, placeMaterialOps(p, { kind: "line", blockId: "gone" }, video, id), user);
  assert.equal(next.blocks.at(-1)!.path, "asset:a1");
  validatePage(next);
  // Targets from the renderer are checked.
  assert.equal(validTarget({ kind: "cell", blockId: "t1", r: -1, c: 0 }), undefined);
  assert.equal(validTarget({ kind: "line", blockId: "../x" }), undefined);
  assert.deepEqual(validTarget({ kind: "line", blockId: "e1", extra: 1 }), { kind: "line", blockId: "e1" });
});

test("materials: a recorded set keeps its sources; older files without them still open; swaps repoint them", () => {
  const sources = [{ assetId: "scr", role: "screen" as const, startOffset: 30_000 }, { assetId: "cam", role: "camera" as const, startOffset: 81_000 }];
  let m = applyMaterialsOps(emptyMaterials(), [{ op: "add", assetIds: ["scr"], by: "recorded", name: { scr: "Proof · clip 1" }, with: { scr: ["cam", "mic"] }, sources: { scr: sources } }]);
  assert.deepEqual(m.materials[0], { assetId: "scr", addedAt: m.materials[0].addedAt, by: "recorded", name: "Proof · clip 1", with: ["cam", "mic"], sources });
  // Bad source rows are dropped, not fatal.
  const v = validateMaterials({ ...m, materials: [{ ...m.materials[0], sources: [...sources, { assetId: "x", role: "keyboard", startOffset: 0 }, { assetId: "y", role: "screen", startOffset: -1 }] }] });
  assert.deepEqual(v.materials[0].sources, sources);
  // A file written before these fields existed.
  const old = validateMaterials({ schemaVersion: 1, version: 3, updatedAt: "", film: null, materials: [{ assetId: "a", addedAt: "" }] });
  assert.equal(old.materials[0].sources, undefined);
  m = applyMaterialsOps(m, [{ op: "swap", from: "cam", to: "cam2" }]);
  assert.deepEqual(m.materials[0].with, ["cam2", "mic"]);
  assert.equal(m.materials[0].sources!.find((s) => s.role === "camera")!.assetId, "cam2");
});

test("dropping a recorded set on the timeline keeps each file's sync offset, also when the spot is taken", () => {
  const a = (id: string, kind: Asset["kind"], name: string, offset: number): Asset =>
    ({ id, kind, name, path: `recordings/r/${name}`, duration: ticks(4), width: kind === "video" ? 1280 : undefined, height: kind === "video" ? 720 : undefined, hasAudio: false, offset });
  let p = createProject();
  p = apply(p, { type: "import", insert: false, assets: [a("scr", "video", "screen.mov", 0), a("cam", "video", "camera.mov", 51_000), a("mic", "audio", "microphone.m4a", 12_000)] }, p.revision);
  p = apply(p, { type: "insert", assetId: "scr", start: ticks(1), trackId: "video", free: true, with: ["cam", "mic"] }, p.revision);
  const start = (id: string) => p.clips.find((c) => c.assetId === id)!.start;
  assert.equal(start("scr"), ticks(1));
  assert.equal(start("cam") - start("scr"), 51_000);
  assert.equal(start("mic") - start("scr"), 12_000);
  assert.equal(p.clips.find((c) => c.assetId === "cam")!.trackId, "camera");
  assert.equal(new Set(p.clips.map((c) => c.linkId)).size, 1, "one linked set");
  // Dropped again on the same spot: the whole set moves after the first one, offsets kept.
  p = apply(p, { type: "insert", assetId: "scr", start: ticks(1), trackId: "video", free: true, with: ["cam", "mic"] }, p.revision);
  const second = p.clips.filter((c) => c.assetId === "scr")[1], cam2 = p.clips.filter((c) => c.assetId === "cam")[1];
  assert.ok(second.start >= ticks(1) + ticks(4));
  assert.equal(cam2.start - second.start, 51_000);
});

test("editor_materials_add is a revision-checked, undoable project write", () => {
  const tool = TOOLS.find((t) => t.name === "editor_materials_add")!;
  assert.ok(tool, "the tool is listed");
  assert.equal(TOOL_METHODS.editor_materials_add, "materialsImport");
  assert.ok(PROJECT_METHODS.has("materialsImport") && WRITE_METHODS.has("materialsImport"));
  assert.deepEqual((tool.inputSchema as any).required, ["files", "revision"]);
  assert.ok((tool.inputSchema.properties as any).projectId, "projectId targets a project");
  assert.match(tool.description, /asset:<id>/);
});

async function workspace(t: any) {
  const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "nami-quick-capture-")));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const store = new ProjectStore();
  await store.setWorkspace(root);
  await store.create("Quick capture");
  const svc = new MaterialsService({
    viewFor: async () => store, emit: () => {},
    indexer: { ensure: async () => ({ assetId: "", state: "ready" }), read: async () => null, cancel: () => {}, retry: () => {}, thumb: () => "" } as any,
    pick: async () => null, transcribe: async () => {}, replace: async () => "", trash: async () => {},
  });
  const ff = (...args: string[]) => execFileSync(binary("ffmpeg"), ["-v", "error", "-y", ...args]);
  return { root, store, svc, ff };
}

test("editor_materials_add: approved files only, stale revisions refused, undo and redo take the card out and back", async (t) => {
  const { root, store, svc, ff } = await workspace(t);
  const approved = path.join(root, "renders");
  const outside = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "nami-outside-")));
  t.after(() => fs.rm(outside, { recursive: true, force: true }));
  await fs.mkdir(approved, { recursive: true });
  const card = path.join(approved, "stat-card.png"), secret = path.join(outside, "private.png");
  ff("-f", "lavfi", "-i", "color=c=orange:s=320x180", "-frames:v", "1", card);
  ff("-f", "lavfi", "-i", "color=c=gray:s=64x64", "-frames:v", "1", secret);
  // Outside the workspace and approved folders: refused, nothing changes.
  const rev = store.project!.revision;
  await assert.rejects(svc.importForAgent(store, [secret], rev, "Claude"), /approved|outside|folder|allowed/i);
  assert.equal(store.project!.revision, rev);
  // Stale revision: refused.
  await assert.rejects(svc.importForAgent(store, [card], rev - 1, "Claude"), /changed|revision/i);
  // Inside the workspace: one Material, by the agent, not on the timeline.
  const r = await svc.importForAgent(store, [card], rev, "Claude");
  assert.equal(r.materials.length, 1);
  assert.equal(r.materials[0].path, `asset:${r.materials[0].assetId}`);
  assert.equal(r.revision, rev + 1);
  assert.equal(store.project!.clips.length, 0);
  let view = await svc.view(store.project!.id);
  assert.deepEqual(view.items.map((i) => [i.assetId, i.by, i.kind]), [[r.materials[0].assetId, "Claude", "image"]]);
  // A file in an approved asset folder outside the workspace works once granted.
  await grantAssetRoot(root, outside);
  const r2 = await svc.importForAgent(store, [secret], store.project!.revision, "Claude");
  assert.equal(r2.materials.length, 1);
  // Undo the second add: its card goes; redo brings it back.
  await store.history("undo", store.project!.revision);
  view = await svc.view(store.project!.id);
  assert.deepEqual(view.items.map((i) => i.assetId), [r.materials[0].assetId]);
  await store.history("redo", store.project!.revision);
  view = await svc.view(store.project!.id);
  assert.equal(view.items.length, 2);
});

test("a recorded Material (Record material): screen + camera become two paired cards, placed where it was started, never Film", async (t) => {
  const { store, svc, ff } = await workspace(t);
  // Each capture gets its own recordings/<id>/ folder, like the app.
  let take = 0;
  const record = async (files: string[]) => {
    const dir = path.join(store.directory, "recordings", `q${++take}`);
    await fs.mkdir(dir, { recursive: true });
    if (files.includes("screen.mov")) ff("-f", "lavfi", "-i", "color=c=blue:s=320x200:r=30:d=1", "-c:v", "libx264", "-pix_fmt", "yuv420p", path.join(dir, "screen.mov"));
    if (files.includes("camera.mov")) ff("-f", "lavfi", "-i", "color=c=red:s=192x108:r=30:d=1", "-c:v", "libx264", "-pix_fmt", "yuv420p", path.join(dir, "camera.mov"));
    if (files.includes("microphone.m4a")) ff("-f", "lavfi", "-i", "anullsrc=r=48000:cl=mono", "-t", "1", "-c:a", "aac", path.join(dir, "microphone.m4a"));
    return files.map((f) => path.join(dir, f));
  };
  // The Page has a Proof heading and an empty line under it (where /record was typed), and a scene board.
  const { editPage } = await import("../packages/project-core/project-home");
  await editPage(store.directory, page().blocks.map((b) => ({ op: "add" as const, block: b })), 0, user);
  const save = async (files: string[], place?: any) => {
    // The recorder bar shows the name the clip will get.
    const label = await svc.nextName(store, place);
    const before = new Set(store.project!.assets.map((a) => a.id));
    await store.importFiles(await record(files), store.project!.revision, { insert: false, offsets: { "camera.mov": 51_000 }, trusted: true });
    const added = store.project!.assets.filter((a) => !before.has(a.id));
    const roles: any = {}, starts: any = {};
    for (const a of added) { roles[a.id] = a.name === "screen.mov" ? "screen" : a.name === "camera.mov" ? "camera" : "microphone"; starts[a.id] = a.name === "camera.mov" ? 81_000 : 30_000; }
    const saved = await svc.recorded(store, added.map((a) => a.id), roles, starts, place);
    assert.equal(saved.name, label, "the bar's label is the saved name");
    return saved;
  };
  // From the line: "Proof · clip 1", replaces the empty line.
  const line = await save(["camera.mov", "screen.mov", "microphone.m4a"], { kind: "line", blockId: "e1" });
  assert.equal(line.name, "Proof · clip 1");
  const screenId = store.project!.assets.find((a) => a.id === line.assetId)!;
  assert.equal(screenId.name, "screen.mov", "the screen leads the set even when listed later");
  assert.equal(line.with.length, 0, "the screen card has no system sound here; the mic goes with the camera");
  const cameraOf = store.project!.assets.find((a) => a.id === (line as any).pair)!;
  assert.equal(cameraOf.name, "camera.mov");
  let p = await readPage(store.directory);
  assert.ok(!p.blocks.some((b) => b.id === "e1"));
  // Both files on the Page where it was started: the screen, then its camera right after it.
  const at = p.blocks.findIndex((b) => b.path === `asset:${line.assetId}`);
  assert.equal(p.blocks[at].type, "video");
  assert.deepEqual([p.blocks[at].name, p.blocks[at + 1].path, p.blocks[at + 1].name], ["Proof · clip 1 · Screen", `asset:${cameraOf.id}`, "Proof · clip 1 · Camera"]);
  // A second clip from the same line (Record material keeps recording): it follows the camera, still "Proof".
  assert.deepEqual(line.next, { kind: "line", blockId: p.blocks[at + 1].id });
  const again = await save(["screen.mov"], line.next);
  assert.equal(again.name, "Proof · clip 2");
  p = await readPage(store.directory);
  const vids = p.blocks.filter((b) => b.type === "video").map((b) => b.name);
  assert.deepEqual(vids, ["Proof · clip 1 · Screen", "Proof · clip 1 · Camera", "Proof · clip 2"], "in order, under Proof");
  // From a cell: named after the row, a chip in that cell.
  const cell = await save(["screen.mov"], { kind: "cell", blockId: "t1", r: 2, c: 2 });
  assert.equal(cell.name, "Proof · clip 3");
  assert.deepEqual(cell.next, { kind: "cell", blockId: "t1", r: 2, c: 2 }, "a cell keeps its spot");
  p = await readPage(store.directory);
  assert.deepEqual(p.blocks.find((b) => b.id === "t1")!.files, [{ r: 2, c: 2, paths: [`asset:${cell.assetId}`] }]);
  // From the panel: Materials only.
  const panel = await save(["screen.mov"]);
  assert.equal(panel.name, "Screen recording 1");
  assert.equal((await readPage(store.directory)).blocks.length, p.blocks.length);
  // Screen + camera: two cards side by side marked as a pair, each with its own files and the shared clock.
  const m = await readMaterials(store.directory);
  const entry = m.materials.find((x) => x.assetId === line.assetId)!, cam = m.materials.find((x) => x.assetId === cameraOf.id)!;
  assert.equal(entry.by, "recorded");
  assert.equal(cam.by, "recorded");
  assert.deepEqual([entry.pair, cam.pair], [cameraOf.id, line.assetId]);
  assert.deepEqual(entry.sources?.map((s) => [s.role, s.startOffset]), [["screen", 30_000]]);
  assert.deepEqual(cam.sources?.map((s) => [s.role, s.startOffset]).sort(), [["camera", 81_000], ["microphone", 30_000]]);
  assert.equal(store.project!.assets.find((a) => a.id === cam.with![0])!.name, "microphone.m4a", "the mic sound goes with the camera card");
  const view = await svc.view(store.project!.id);
  assert.deepEqual(view.items.map((i) => i.name), ["Proof · clip 1 · Screen", "Proof · clip 1 · Camera", "Proof · clip 2", "Proof · clip 3", "Screen recording 1"]);
  assert.deepEqual([view.items[0].pair, view.items[1].pair], [cameraOf.id, line.assetId]);
  assert.equal(view.items[0].cameraId, undefined, "no small face: the camera has its own card");
  assert.equal(store.project!.clips.length, 0);
  assert.equal(store.project!.takes.length, 0);
  assert.equal(m.film, null);
  const summary = await svc.summary(store);
  assert.equal(summary.film.length, 0);
  // Agents see both cards and the pair.
  assert.deepEqual(summary.materials.slice(0, 2).map((x: any) => x.pair), [cameraOf.id, line.assetId]);
  // The microphone saved first: the screen still leads, the camera still gets the mic.
  const mixed = await save(["microphone.m4a", "camera.mov", "screen.mov"]);
  const items = (await svc.view(store.project!.id)).items, mixedItem = items.find((i) => i.assetId === mixed.assetId)!;
  assert.equal(store.project!.assets.find((a) => a.id === mixedItem.assetId)!.name, "screen.mov");
  const mixedCam = items.find((i) => i.assetId === mixedItem.pair)!;
  assert.equal(store.project!.assets.find((a) => a.id === mixedCam.assetId)!.name, "camera.mov");
  assert.equal(store.project!.assets.find((a) => a.id === mixedCam.with![0])!.name, "microphone.m4a");
  assert.equal(items.indexOf(mixedCam), items.indexOf(mixedItem) + 1, "side by side");
  // Removing one card of a pair keeps the other, on its own.
  await svc.remove(store.project!.id, mixedCam.assetId);
  const after = (await svc.view(store.project!.id)).items.find((i) => i.assetId === mixed.assetId)!;
  assert.equal(after.pair, undefined);
  // A camera-only recording is one card with its mic.
  const solo = await save(["camera.mov", "microphone.m4a"]);
  assert.equal(store.project!.assets.find((a) => a.id === solo.assetId)!.name, "camera.mov");
  assert.equal(solo.with.length, 1);
});

test("an older recorded Material with the camera inside it shows as two paired cards, also on the Page; files stay put", async (t) => {
  const { store, svc, ff } = await workspace(t);
  const dir = path.join(store.directory, "recordings", "old");
  await fs.mkdir(dir, { recursive: true });
  ff("-f", "lavfi", "-i", "color=c=blue:s=320x200:r=30:d=1", "-c:v", "libx264", "-pix_fmt", "yuv420p", path.join(dir, "screen.mov"));
  ff("-f", "lavfi", "-i", "color=c=red:s=192x108:r=30:d=1", "-c:v", "libx264", "-pix_fmt", "yuv420p", path.join(dir, "camera.mov"));
  ff("-f", "lavfi", "-i", "anullsrc=r=48000:cl=mono", "-t", "1", "-c:a", "aac", path.join(dir, "microphone.m4a"));
  await store.importFiles(["screen.mov", "camera.mov", "microphone.m4a"].map((f) => path.join(dir, f)), store.project!.revision, { insert: false, trusted: true });
  const id = (n: string) => store.project!.assets.find((a) => a.name === n)!.id;
  const [scr, cam, mic] = [id("screen.mov"), id("camera.mov"), id("microphone.m4a")];
  const paths = store.project!.assets.map((a) => a.path);
  // The shape round 1 saved (Calvin's "Intro · clip 1"): camera + mic inside the screen card's set.
  const { atomic } = await import("../packages/project-core/store");
  await atomic(path.join(store.directory, "materials.nami.json"), { schemaVersion: 1, version: 3, updatedAt: "", film: null, sorted: 1, materials: [
    { assetId: scr, addedAt: "2026-12-12T17:41:00.263Z", by: "recorded", name: "Intro · clip 1", with: [cam, mic],
      sources: [{ assetId: scr, role: "screen", startOffset: 15717 }, { assetId: cam, role: "camera", startOffset: 4756 }, { assetId: mic, role: "microphone", startOffset: 8991 }] },
  ] });
  const { editPage } = await import("../packages/project-core/project-home");
  await editPage(store.directory, [
    { op: "add", block: { id: "h", type: "heading", text: "Intro", level: 2 } },
    { op: "add", block: { id: "v", type: "video", path: `asset:${scr}`, name: "Intro · clip 1", caption: "" } },
    { op: "add", block: { id: "v2", type: "video", path: `asset:${scr}`, name: "Intro · clip 1", caption: "" } },
    { op: "add", block: { id: "t", type: "table", header: true, rows: [["Part", "Materials"], ["Intro", ""]] } },
    { op: "update", id: "t", patch: { files: [{ r: 1, c: 1, paths: [`asset:${scr}`] }] } as any },
  ], 0, user);
  const view = await svc.view(store.project!.id);
  assert.deepEqual(view.items.map((i) => [i.assetId, i.name, i.pair, i.with ?? []]), [
    [scr, "Intro · clip 1 · Screen", cam, []], [cam, "Intro · clip 1 · Camera", scr, [mic]],
  ]);
  const m = await readMaterials(store.directory);
  assert.equal(m.version, 4, "saved once");
  assert.deepEqual(m.materials[1].sources, [{ assetId: cam, role: "camera", startOffset: 4756 }, { assetId: mic, role: "microphone", startOffset: 8991 }]);
  const p = await readPage(store.directory);
  const v = p.blocks.findIndex((b) => b.id === "v");
  assert.deepEqual([p.blocks[v + 1].type, p.blocks[v + 1].path], ["video", `asset:${cam}`], "the camera right after the screen");
  assert.equal(p.blocks.filter((b) => b.path === `asset:${cam}`).length, 1, "a screen shown twice gets one camera block");
  assert.deepEqual(p.blocks.find((b) => b.id === "t")!.files, [{ r: 1, c: 1, paths: [`asset:${scr}`, `asset:${cam}`] }]);
  assert.deepEqual(store.project!.assets.map((a) => a.path), paths, "no file moved or copied");
  // Clean up never offers any file of the pair (both cards, the mic with the camera).
  const plan = await svc.cleanupPlan(store.project!.id);
  const offered = JSON.stringify(plan);
  for (const id of [scr, cam, mic]) assert.ok(!offered.includes(id), "Clean up leaves the recording alone");
  // Agents see both cards, paired.
  const summary = await svc.summary(store);
  assert.deepEqual(summary.materials.map((x: any) => [x.assetId, x.pair]), [[scr, cam], [cam, scr]]);
  // Opening again changes nothing more.
  await svc.view(store.project!.id);
  assert.equal((await readMaterials(store.directory)).version, 4);
  assert.equal((await readPage(store.directory)).blocks.filter((b) => b.path === `asset:${cam}`).length, 1);
});

test("a pair's roles are saved: renaming a card never swaps screen and camera", () => {
  const base = { schemaVersion: 1, version: 1, updatedAt: "", film: null, materials: [
    { assetId: "s1", addedAt: "", by: "recorded", name: "Intro · clip 1", with: ["c1", "m1"] },
  ] };
  const split = splitRecordedPairs(validateMaterials(base), [
    { id: "s1", name: "screen.mov", kind: "video" }, { id: "c1", name: "camera.mov", kind: "video" }, { id: "m1", name: "microphone.m4a", kind: "audio" },
  ] as any);
  assert.deepEqual(split.materials.materials.map((x) => [x.assetId, x.role]), [["s1", "screen"], ["c1", "camera"]]);
  const renamed = validateMaterials(applyMaterialsOps(split.materials, [{ op: "rename", assetId: "c1", name: "Face" }]));
  assert.equal(renamed.materials[1].role, "camera", "the role outlives the name");
  // Removing one card drops the other's pair and role.
  const alone = applyMaterialsOps(renamed, [{ op: "remove", assetId: "c1" }]);
  assert.deepEqual([alone.materials[0].pair, alone.materials[0].role], [undefined, undefined]);
  // A camera that is the filmed video is never split out as a card.
  const film = splitRecordedPairs(validateMaterials({ ...base, film: { assetId: "c1" } }), [
    { id: "s1", name: "screen.mov", kind: "video" }, { id: "c1", name: "camera.mov", kind: "video" },
  ] as any);
  assert.equal(film.pairs.length, 0);
});

test("a screen + camera recording with one free Materials slot stays one card instead of failing", async (t) => {
  const { store, svc, ff } = await workspace(t);
  const dir = path.join(store.directory, "recordings", "full");
  await fs.mkdir(dir, { recursive: true });
  ff("-f", "lavfi", "-i", "color=c=blue:s=320x200:r=30:d=1", "-c:v", "libx264", "-pix_fmt", "yuv420p", path.join(dir, "screen.mov"));
  ff("-f", "lavfi", "-i", "color=c=red:s=192x108:r=30:d=1", "-c:v", "libx264", "-pix_fmt", "yuv420p", path.join(dir, "camera.mov"));
  await store.importFiles(["screen.mov", "camera.mov"].map((f) => path.join(dir, f)), store.project!.revision, { insert: false, trusted: true });
  const id = (n: string) => store.project!.assets.find((a) => a.name === n)!.id;
  const { atomic } = await import("../packages/project-core/store");
  const { MATERIALS_LIMIT } = await import("../packages/project-core/materials");
  await atomic(path.join(store.directory, "materials.nami.json"), { schemaVersion: 1, version: 1, updatedAt: "", film: null, sorted: 1,
    materials: Array.from({ length: MATERIALS_LIMIT - 1 }, (_, i) => ({ assetId: `gone${i}`, addedAt: "" })) });
  const saved = await svc.recorded(store, [id("screen.mov"), id("camera.mov")], { [id("screen.mov")]: "screen", [id("camera.mov")]: "camera" }, {});
  assert.equal(saved.assetId, id("screen.mov"));
  assert.deepEqual(saved.with, [id("camera.mov")], "the camera stays inside the screen's card");
  const m = await readMaterials(store.directory);
  assert.equal(m.materials.length, MATERIALS_LIMIT);
});

test("a paired card adds alone with its own sound; both together keep the recorder's clock", () => {
  const a = (id: string, kind: Asset["kind"], name: string, offset: number): Asset =>
    ({ id, kind, name, path: `recordings/r/${name}`, duration: ticks(4), width: kind === "video" ? 1280 : undefined, height: kind === "video" ? 720 : undefined, hasAudio: kind === "audio", offset });
  let p = createProject();
  p = apply(p, { type: "import", insert: false, assets: [a("scr", "video", "screen.mov", 15717), a("cam", "video", "camera.mov", 4756), a("mic", "audio", "microphone.m4a", 8991)] }, p.revision);
  // Camera card alone: the camera and its mic, linked, mic 4235 µs after the camera.
  let q = apply(p, { type: "insert", assetId: "cam", start: ticks(2), free: true, with: ["mic"] }, p.revision);
  assert.deepEqual(q.clips.map((c) => c.assetId).sort(), ["cam", "mic"]);
  assert.equal(q.clips.find((c) => c.assetId === "mic")!.start - q.clips.find((c) => c.assetId === "cam")!.start, 8991 - 4756);
  // Screen card alone: just the screen.
  q = apply(p, { type: "insert", assetId: "scr", start: ticks(2), free: true }, p.revision);
  assert.deepEqual(q.clips.map((c) => c.assetId), ["scr"]);
  // Both (Add to timeline with its pair): screen leads, camera + mic on the same clock, one linked set.
  q = apply(p, { type: "insert", assetId: "scr", start: ticks(2), trackId: "video", free: true, with: ["cam", "mic"] }, p.revision);
  const s = (id: string) => q.clips.find((c) => c.assetId === id)!;
  assert.equal(s("cam").trackId, "camera");
  assert.equal(s("cam").in - s("scr").in, 15717 - 4756, "the camera starts earlier: its head is trimmed so both line up");
  assert.equal(new Set(q.clips.map((c) => c.linkId)).size, 1);
});
