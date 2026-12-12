import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile, mkdir, readFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { PartsHelpersService } from "../apps/desktop/parts-helpers-service";
import { saveParts } from "../packages/project-core/parts";
import { ProjectStore, binary } from "../packages/project-core/store";
import { createProject, ticks, upgradeProject, type Asset, type Project } from "../packages/project-core/index";
import { dedupeAssets } from "../packages/project-core/dedupe-assets";
import { readMaterials, updateMaterials } from "../packages/project-core/materials";
import { editPage, readPage } from "../packages/project-core/project-home";

const S = 1_000_000;

test("style sounds: placing the same pinned sound twice keeps one asset and adds two clips", async (t) => {
  const root = await mkdtemp(path.join(os.tmpdir(), "nami-sound-dedupe-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const store = new ProjectStore();
  await store.setWorkspace(root);
  const proj = (await store.create("Sound dedupe"))!;
  // A pinned style sound sits inside the project folder, like library-pins/<digest>/…/sounds/pop.wav.
  const rel = path.join("library-pins", "abc123", "sounds", "pop.wav");
  await mkdir(path.dirname(path.join(store.directory, rel)), { recursive: true });
  execFileSync(binary("ffmpeg"), ["-v", "error", "-y", "-f", "lavfi", "-i", "sine=frequency=880:duration=0.3", path.join(store.directory, rel)]);
  const film: Asset = { id: "film-1", name: "film.mp4", path: "media/film.mp4", duration: ticks(60), kind: "video", width: 1920, height: 1080, hasAudio: true };
  let p = await store.commit({ type: "import", assets: [film], insert: true }, proj.revision);
  await saveParts(store.directory, { film: film.id, parts: [
    { id: "r1", from: { blockId: "b", rowId: "r1" }, section: "", name: "One", source: { start: 0, end: 5 * S }, diff: [], status: "waiting", notes: [], picks: [], graphics: [] },
    { id: "r2", from: { blockId: "b", rowId: "r2" }, section: "", name: "Two", source: { start: 10 * S, end: 15 * S }, diff: [], status: "waiting", notes: [], picks: [], graphics: [] },
  ] }, 0);
  const svc = new PartsHelpersService({
    emit: () => {},
    stopProjectSessions: () => [],
    activeProjectHelpers: () => [],
    loadLibraryGraphic: async () => { throw new Error("unused"); },
    readProjectContext: async () => ({ projectId: proj.id, revision: store.project!.revision, instructions: [], materials: [], requirements: [],
      style: { sounds: [{ id: "pop", path: rel, seconds: 0.3 }] } }),
    prepareMotion: async (m) => m,
  });
  await svc.place(store, { partId: "r1", picks: [], sounds: [{ styleSound: "pop" }] }, store.project!.revision);
  await svc.place(store, { partId: "r2", picks: [], sounds: [{ styleSound: "pop" }] }, store.project!.revision);
  p = store.project!;
  const sounds = p.assets.filter((a) => a.path === rel);
  assert.equal(sounds.length, 1, "one asset for the one file");
  const clips = p.clips.filter((c) => c.assetId === sounds[0].id);
  assert.equal(clips.length, 2, "two clips use it");
});

function withDuplicates(): Project {
  const p = createProject("Old project");
  const sound = (id: string): Asset => ({ id, name: "pop.wav", path: "library-pins/abc/sounds/pop.wav", kind: "audio", duration: ticks(0.3), hasAudio: true, offset: 0 });
  p.assets.push(sound("s1"), sound("s2"), sound("s3"),
    { id: "v1", name: "clip.mp4", path: "media/v1.mp4", kind: "video", duration: ticks(10), width: 1920, height: 1080, hasAudio: true });
  const clip = (id: string, assetId: string, start: number, trackId = "audio") =>
    ({ id, assetId, trackId, name: "pop.wav", start, in: 0, duration: ticks(0.3), rect: { x: 0, y: 0, width: 1, height: 1 }, fit: "contain" as const, volume: 1, muted: false });
  p.clips.push(clip("c1", "s1", 0), clip("c2", "s2", S), clip("c3", "s3", 2 * S), clip("c4", "v1", 0, "video"));
  return p;
}

test("style sounds: opening a project with duplicate entries merges them and every clip keeps its file", () => {
  const before = withDuplicates();
  // Commands never merge anything (upgradeProject runs on every command).
  assert.equal(upgradeProject(before).assets.length, 4);
  const after = structuredClone(before);
  dedupeAssets(after);
  assert.deepEqual(after.assets.map((a) => a.id), ["s1", "v1"]);
  assert.deepEqual(after.clips.map((c) => c.assetId), ["s1", "s1", "s1", "v1"]);
  const file = (p: Project, assetId?: string) => p.assets.find((a) => a.id === assetId)?.path;
  for (const c of before.clips) assert.equal(file(after, after.clips.find((x) => x.id === c.id)!.assetId), file(before, c.assetId));
  // Running it again changes nothing.
  assert.equal(dedupeAssets(after).size, 0);
});

test("dedupe: two imports of the same ordinary file stay two files; only pinned style sounds merge", () => {
  const p = createProject("Two imports");
  const v = (id: string): Asset => ({ id, name: "clip.mp4", path: "media/clip.mp4", kind: "video", duration: ticks(10), width: 1920, height: 1080, hasAudio: true, offset: 0 });
  const a = (id: string): Asset => ({ id, name: "bgm.wav", path: "media/bgm.wav", kind: "audio", duration: ticks(3), hasAudio: true, offset: 0 });
  p.assets.push(v("v1"), v("v2"), a("a1"), a("a2"));
  assert.equal(dedupeAssets(p).size, 0);
  assert.deepEqual(p.assets.map((x) => x.id), ["v1", "v2", "a1", "a2"]);
});

test("style sounds: a project with duplicates reopens merged from disk", async (t) => {
  const root = await mkdtemp(path.join(os.tmpdir(), "nami-sound-reopen-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const store = new ProjectStore();
  await store.setWorkspace(root);
  const proj = (await store.create("Reopen"))!;
  const file = path.join(store.directory, "project.nami.json");
  const saved = JSON.parse(await readFile(file, "utf8"));
  const dup = withDuplicates();
  await writeFile(file, JSON.stringify({ ...saved, assets: dup.assets, clips: dup.clips }));
  const fresh = new ProjectStore();
  await fresh.setWorkspace(root);
  const p = await fresh.open(proj.id);
  assert.equal(p.assets.filter((a) => a.kind === "audio").length, 1);
  assert.equal(p.clips.filter((c) => c.assetId === "s1").length, 3);
});

test("dedupe on open repoints Materials and Page asset: refs to the kept file", async (t) => {
  const root = await mkdtemp(path.join(os.tmpdir(), "nami-sound-refs-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const store = new ProjectStore();
  await store.setWorkspace(root);
  const proj = (await store.create("Refs"))!;
  const dir = store.directory, file = path.join(dir, "project.nami.json");
  const saved = JSON.parse(await readFile(file, "utf8"));
  const dup = withDuplicates();
  await writeFile(file, JSON.stringify({ ...saved, assets: dup.assets, clips: dup.clips }));
  await updateMaterials(dir, [{ op: "add", assetIds: ["s2", "s3"], by: "user" }, { op: "sorted" }]);
  await editPage(dir, [
    { op: "add", block: { id: "f1", type: "file", path: "asset:s2", name: "pop.wav", caption: "" } },
    { op: "add", block: { id: "t1", type: "table", rows: [["a", "b"]], files: [{ r: 0, c: 1, paths: ["asset:s3", "asset:s1"] }] } },
  ], 0, { by: "user" });
  const fresh = new ProjectStore();
  await fresh.setWorkspace(root);
  await fresh.open(proj.id);
  const m = await readMaterials(dir);
  assert.deepEqual(m.materials.map((x) => x.assetId), ["s1"], "both entries point at the kept file, listed once");
  const page = await readPage(dir);
  assert.equal(page.blocks.find((b) => b.id === "f1")!.path, "asset:s1");
  assert.deepEqual(page.blocks.find((b) => b.id === "t1")!.files, [{ r: 0, c: 1, paths: ["asset:s1"] }]);
});
