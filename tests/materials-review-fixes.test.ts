import test from "node:test";
import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import { execFileSync } from "node:child_process";
import os from "node:os";
import path from "node:path";
import { ticks, type Asset } from "../packages/project-core/index";
import { readMaterials, updateMaterials, MATERIALS_LIMIT } from "../packages/project-core/materials";
import { editPage, readPage } from "../packages/project-core/project-home";
import { ProjectStore, binary } from "../packages/project-core/store";
import { recordChange } from "../packages/project-core/change-log";
import { MaterialsService } from "../apps/desktop/materials-service";

const video = (id: string, file: string): Asset =>
  ({ id, name: path.basename(file), path: file, duration: ticks(10), kind: "video", width: 1920, height: 1080, hasAudio: false }) as Asset;
const image = (id: string, file: string): Asset =>
  ({ id, name: path.basename(file), path: file, duration: ticks(5), kind: "image", width: 640, height: 360 }) as Asset;

async function setup(t: any) {
  const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "nami-review-fixes-")));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const store = new ProjectStore();
  await store.setWorkspace(root);
  await store.create("Review fixes");
  await fs.mkdir(path.join(store.directory, "media"), { recursive: true });
  const trashed: string[] = [];
  const svc = new MaterialsService({
    viewFor: async () => store, emit: () => {},
    indexer: { ensure: async () => ({ assetId: "", state: "ready" }), read: async () => null, cancel: () => {}, retry: () => {}, thumb: () => "" } as any,
    pick: async () => null, transcribe: async () => {}, replace: async () => "", trash: async (f: string) => { trashed.push(f); },
  });
  const file = async (name: string) => { await fs.writeFile(path.join(store.directory, "media", name), Buffer.alloc(1000)); return `media/${name}`; };
  const replace = async (from: string, to: Asset) => {
    await store.commit({ type: "replaceMedia", replacements: [{ from, asset: to }], transcript: "clear" }, store.project!.revision);
    await svc.swapped(store, [{ from, to: to.id }]);
  };
  const ff = (...args: string[]) => execFileSync(binary("ffmpeg"), ["-v", "error", "-y", ...args]);
  return { root, store, svc, trashed, file, replace, ff };
}

test("replace A→B, undo, replace A→C: the Materials card follows to C", async (t) => {
  const { store, svc, file, replace } = await setup(t);
  await store.commit({ type: "import", assets: [video("A", await file("a.mp4"))], insert: true }, store.project!.revision);
  await svc.addImported(store, ["A"], "user");
  await replace("A", video("B", await file("b.mp4")));
  assert.deepEqual((await svc.view(store.project!.id)).items.map((i) => i.assetId), ["B"]);
  await store.history("undo", store.project!.revision);
  assert.deepEqual((await svc.view(store.project!.id)).items.map((i) => i.assetId), ["A"], "after undo the card shows A again");
  await replace("A", video("C", await file("c.mp4")));
  const items = (await svc.view(store.project!.id)).items;
  assert.deepEqual(items.map((i) => i.assetId), ["C"]);
  assert.ok(items[0].ids?.includes("A") && items[0].ids?.includes("B"), "Page refs to any earlier file still find the card");
});

test("replace rewrites Page asset: blocks and cell chips; Clean up keeps a file the Page shows", async (t) => {
  const { store, svc, file, replace, trashed } = await setup(t);
  await store.commit({ type: "import", assets: [video("A", await file("a.mp4"))], insert: true }, store.project!.revision);
  await svc.addImported(store, ["A"], "user");
  await editPage(store.directory, [
    { op: "add", block: { id: "v1", type: "video", path: "asset:A", name: "a.mp4", caption: "" } },
    { op: "add", block: { id: "t1", type: "table", rows: [["Part", "Materials"]], files: [{ r: 0, c: 1, paths: ["asset:A"] }] } },
  ], 0, { by: "user" });
  await replace("A", video("B", await file("b.mp4")));
  let page = await readPage(store.directory);
  assert.equal(page.blocks.find((b) => b.id === "v1")!.path, "asset:B");
  assert.deepEqual(page.blocks.find((b) => b.id === "t1")!.files, [{ r: 0, c: 1, paths: ["asset:B"] }]);
  assert.equal(page.blocks.find((b) => b.id === "v1")!.editedBy, undefined, "not credited as anyone's edit");
  // The old file is in Clean up, until the Page shows it again.
  assert.deepEqual((await svc.cleanupPlan(store.project!.id)).replaced.assetIds, ["A"]);
  page = await editPage(store.directory, [{ op: "add", block: { id: "f1", type: "file", path: "asset:A", name: "a.mp4", caption: "" } }], page.version, { by: "user" });
  assert.deepEqual((await svc.cleanupPlan(store.project!.id)).replaced.assetIds, []);
  await svc.cleanup(store.project!.id);
  assert.deepEqual(trashed, []);
  assert.ok(store.project!.assets.some((a) => a.id === "A"));
});

test("Clean up can't be undone, and undo never steps back past it", async (t) => {
  const { store, svc, file, replace } = await setup(t);
  // Like the app: every change goes into the project's change list.
  store.onSessionChange = (s, c) => { if (c) void s.exclusive(() => recordChange(s.directory, c)); };
  await store.commit({ type: "import", assets: [video("A", await file("a.mp4"))], insert: true }, store.project!.revision);
  await svc.addImported(store, ["A"], "user");
  await replace("A", video("B", await file("b.mp4")));
  await svc.cleanup(store.project!.id);
  const session = store.session!;
  assert.equal(session.defaultTarget({ kind: "user" }, "undo"), undefined, "Undo has nothing to take back");
  const before = store.project!.revision;
  await session.undoChanges(undefined, "undo", { kind: "user" }).catch(() => {});
  assert.equal(store.project!.revision, before);
  const cleanupId = session.receipts.at(-1)!.id, replaceId = session.receipts.at(-2)!.id;
  await assert.rejects(session.undoChanges([cleanupId], "undo", { kind: "user" }), /Clean up/);
  await assert.rejects(session.undoChanges([replaceId], "undo", { kind: "user" }), /Clean up/);
  // The plain history stops there too.
  await store.history("undo", store.project!.revision);
  assert.equal(store.project!.revision, before);
  // Later changes undo as usual.
  await store.commit({ type: "rename", name: "After clean up" } as any, store.project!.revision);
  assert.ok(session.defaultTarget({ kind: "user" }, "undo"));
  // Reopened, the change list still knows.
  await store.session!.exclusive(async () => {});
  const fresh = new ProjectStore();
  await fresh.setWorkspace(store.root);
  await fresh.open(store.project!.id);
  await assert.rejects(fresh.session!.undoChanges([replaceId], "undo", { kind: "user" }), /Clean up/);
});

test("older project with more loose files than Materials hold: sorted once up to the limit, Materials keep working", async (t) => {
  const { store, svc } = await setup(t);
  const assets = Array.from({ length: MATERIALS_LIMIT + 5 }, (_, i) => image(`i${i}`, `media/still-${i}-${i * 7}x.png`));
  await store.commit({ type: "import", assets, insert: false }, store.project!.revision);
  const summary = await svc.summary(store);
  assert.equal(summary.materials.length, MATERIALS_LIMIT);
  const m = await readMaterials(store.directory);
  assert.equal(m.sorted, 1);
  // Again: no sort, no error.
  assert.equal((await svc.summary(store)).materials.length, MATERIALS_LIMIT);
  await updateMaterials(store.directory, [{ op: "remove", assetId: "i0" }]);
  assert.equal((await svc.summary(store)).materials.length, MATERIALS_LIMIT - 1);
});

test("agent page write: GIF and SVG fall back to page files; pictures and videos import in one step, only when the Page saves", async (t) => {
  const { root, store, svc, ff } = await setup(t);
  const dir = path.join(root, "renders");
  await fs.mkdir(dir, { recursive: true });
  const gif = path.join(dir, "spin.gif"), svg = path.join(dir, "logo.svg"), png = path.join(dir, "card.png"), mp4 = path.join(dir, "clip.mp4");
  ff("-f", "lavfi", "-i", "color=c=red:s=64x64:r=10:d=0.5", gif);
  await fs.writeFile(svg, `<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><rect width="10" height="10"/></svg>`);
  ff("-f", "lavfi", "-i", "color=c=orange:s=320x180", "-frames:v", "1", png);
  ff("-f", "lavfi", "-i", "color=c=blue:s=320x180:r=30:d=1", "-c:v", "libx264", "-pix_fmt", "yuv420p", mp4);
  const media = async () => (await fs.readdir(path.join(store.directory, "media"))).sort();
  // A bad edit in the same write: refused before anything is copied or imported.
  const rev = store.project!.revision, mediaBefore = await media();
  await assert.rejects(svc.pageWriteForAgent(store, [
    { op: "add", block: { type: "image", source: png } },
    { op: "update", id: "nope", patch: { text: "x" } },
  ], 0, "Claude"), /not found/i);
  assert.equal(store.project!.revision, rev);
  assert.deepEqual(await media(), mediaBefore);
  assert.equal((await readMaterials(store.directory)).materials.length, 0);
  assert.equal((await readPage(store.directory)).version, 0);
  // GIF, SVG, PNG and MP4 together.
  const r = await svc.pageWriteForAgent(store, [
    { op: "add", block: { type: "image", source: gif } },
    { op: "add", block: { type: "image", source: svg } },
    { op: "add", block: { type: "image", source: png } },
    { op: "add", block: { type: "video", source: mp4 } },
  ], 0, "Claude");
  assert.equal(r.version, 1);
  assert.equal(store.project!.revision, rev + 1, "one import step for both files");
  const page = await readPage(store.directory);
  const paths = page.blocks.map((b) => b.path!);
  assert.match(paths[0], /^page-files\//);
  assert.match(paths[1], /^page-files\//);
  assert.match(paths[2], /^asset:/);
  assert.match(paths[3], /^asset:/);
  const m = await readMaterials(store.directory);
  assert.deepEqual(m.materials.map((x) => [`asset:${x.assetId}`, x.by]), [[paths[2], "Claude"], [paths[3], "Claude"]]);
  assert.equal(store.project!.clips.length, 0);
});
