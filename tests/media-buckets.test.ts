import test from "node:test";
import assert from "node:assert/strict";
import { apply, createProject, freeSpot, ticks, type Asset, type Project } from "../packages/project-core/index";
import { applyMaterialsOps, emptyMaterials, validateMaterials, type Materials } from "../packages/project-core/materials";
import { classifyMedia, pictureAsset, replacementKey, sortOlderMedia } from "../packages/project-core/media-buckets";

const S = 1_000_000;
const video = (id: string, path: string, extra: Partial<Asset> = {}): Asset =>
  ({ id, name: path.split("/").pop()!, path, duration: ticks(10), kind: "video", width: 1920, height: 1080, ...extra, hasAudio: extra.hasAudio ?? false }) as Asset;
const image = (id: string, path: string, extra: Partial<Asset> = {}): Asset =>
  ({ id, name: path.split("/").pop()!, path, duration: ticks(5), kind: "image", width: 1920, height: 1080, ...extra }) as Asset;
const audio = (id: string, path: string): Asset => ({ id, name: path.split("/").pop()!, path, duration: ticks(3), kind: "audio", hasAudio: true });

/** Shaped like a real older project: a film, a take, style sounds, graphic renders, re-exported overlays, wallpapers. */
function fixture() {
  let p: Project = createProject("Buckets");
  const assets: Asset[] = [
    video("film", "media/talking-head.mp4", { hasAudio: true }),
    video("take1", "media/take-1.mov", { takeId: "t1" }),
    audio("pop", "library-pins/abc/sounds/pop.wav"),
    audio("whoosh", "library-pins/abc/sounds/whoosh.wav"),
    video("mg", "motion/g1/r3-render/render.mp4"),
    video("mgsrc", "motion-assets/logo.mp4"),
    video("exp", "exports/first-cut.mp4"),
    image("wall", "media/Sunset (landscape).png"),
    image("wallUsed", "media/wall.png"),
    video("screen", "media/Screen recording.mov", { originalPath: "/Users/x/Desktop/Screen recording.mov" }),
    video("ov1", "media/render.mp4", { originalPath: "/Users/x/Overlays/e-ask/render.mp4" }),
    video("ov2", "media/render-2.mp4", { originalPath: "/Users/x/Overlays/e-ask-r2/render.mp4" }),
    video("ov3", "media/render-3.mp4", { originalPath: "/Users/x/Overlays/e-ask-r3/render.mp4" }),
    video("b1", "media/broll-v1.mp4", { originalPath: "/Users/x/broll-v1.mp4" }),
    video("b2", "media/broll-v2.mp4", { originalPath: "/Users/x/broll-v2.mp4" }),
    audio("bgm", "media/bgm.wav"),
  ];
  p = apply(p, { type: "import", assets, insert: false } as any, p.revision);
  p = { ...p, takes: [{ id: "t1", assetIds: ["take1"] } as any], canvas: { ...p.canvas, backgroundAssetId: "wallUsed" } as any };
  // ov2 is on the timeline (so ov1 and ov3 are replaced); no broll is used (the newest, b2, stays).
  p = apply(p, { type: "insert", assetId: "ov2", start: 0 }, p.revision);
  return p;
}

test("Home picture: your own media, never the wallpapers a new project starts with", () => {
  let p: Project = createProject("Picture");
  const walls = ["landscape", "portrait"].map((f) => image(`w-${f}`, `media/Charcoal Sweep (${f}).webp`));
  p = apply(p, { type: "import", assets: walls, insert: false } as any, p.revision);
  p = { ...p, canvas: { ...p.canvas, wallpaperSet: { id: "charcoal", assets: { landscape: "w-landscape", portrait: "w-portrait" } } } as any };
  assert.equal(pictureAsset(p), undefined, "no media yet: the card keeps its icon");
  p = { ...p, assets: [...p.assets, image("sticker", "library-pins/abc/sticker.png"), video("cam", "media/cam.mov")] };
  assert.equal(pictureAsset(p)?.id, "cam");
  // A wallpaper swapped out later stays in the project, unused.
  assert.equal(pictureAsset({ ...p, canvas: { ...p.canvas, wallpaperSet: null } })?.id, "cam");
});

test("buckets: an older project sorts into film, materials and app files", () => {
  const p = fixture();
  const m: Materials = { ...emptyMaterials(), film: { assetId: "film" }, materials: [{ assetId: "screen", addedAt: "" }] };
  const sort = sortOlderMedia(p, m);
  assert.deepEqual(sort.add, ["ov2", "b2", "bgm"]);
  assert.deepEqual(sort.was, { ov2: ["ov1", "ov3"], b2: ["b1"] });
  const sorted = applyMaterialsOps(m, [{ op: "add", assetIds: sort.add }, { op: "sorted", was: sort.was }]);
  const b = classifyMedia(p, sorted);
  const of = (id: string) => { const x = b.get(id)!; return x.app ? `app:${x.app}` : x.bucket; };
  assert.equal(of("film"), "film");
  assert.equal(of("take1"), "film");
  assert.equal(of("pop"), "app:style");
  assert.equal(of("whoosh"), "app:style");
  assert.equal(of("mg"), "app:graphic");
  assert.equal(of("mgsrc"), "app:graphic");
  assert.equal(of("exp"), "app:export");
  assert.equal(of("wall"), "app:wallpaper");
  assert.equal(of("wallUsed"), "app:wallpaper");
  for (const id of ["screen", "ov2", "b2", "bgm"]) assert.equal(of(id), "material", id);
  for (const id of ["ov1", "ov3", "b1"]) assert.equal(of(id), "app:replaced", id);
  // Sorting again adds nothing.
  assert.deepEqual(sortOlderMedia(p, sorted).add, []);
});

test("buckets: re-exports group by original folder and name without -vN / -rN", () => {
  const p = fixture();
  const key = (id: string) => replacementKey(p.assets.find((a) => a.id === id)!);
  assert.equal(key("ov1"), key("ov3"));
  assert.equal(key("b1"), key("b2"));
  assert.notEqual(key("ov1"), key("b1"));
});

test("materials: rename, swap (no versions) and the sort mark survive a save", () => {
  let m = applyMaterialsOps(emptyMaterials(), [{ op: "add", assetIds: ["a", "b"], by: "Claude", with: { a: ["cam"] } }]);
  m = applyMaterialsOps(m, [{ op: "rename", assetId: "a", name: "  Intro screen  " }]);
  m = applyMaterialsOps(m, [{ op: "swap", from: "a", to: "a2" }, { op: "swap", from: "cam", to: "cam2" }]);
  assert.deepEqual(m.materials[0], { assetId: "a2", addedAt: m.materials[0].addedAt, by: "Claude", name: "Intro screen", with: ["cam2"], was: ["a"] });
  m = applyMaterialsOps({ ...m, materials: [{ assetId: "x", addedAt: "", with: ["cam"] }] }, [{ op: "swap", from: "cam", to: "cam2" }]);
  assert.deepEqual(m.materials[0].with, ["cam2"]);
  m = applyMaterialsOps(m, [{ op: "sorted", was: { x: ["old"] } }]);
  const again = validateMaterials(JSON.parse(JSON.stringify({ ...m, version: 1 })));
  assert.equal(again.sorted, 1);
  assert.deepEqual(again.materials[0].was, ["old"]);
  assert.throws(() => applyMaterialsOps(m, [{ op: "rename", assetId: "nope", name: "x" }]), /isn't in Materials/);
});

test("drag to timeline: lands on the lane, never covers a clip, a set lands linked, one undo step", () => {
  let p = fixture();
  const lane = (id: string) => p.tracks.find((t) => t.id === id)!;
  assert.ok(lane("video") && lane("camera") && lane("audio"));
  // Free spot: lands right at the drop time.
  p = apply(p, { type: "insert", assetId: "b2", start: 30 * S, trackId: "video", free: true }, p.revision);
  let c = p.clips.at(-1)!;
  assert.equal(c.trackId, "video");
  assert.equal(c.start, 30 * S);
  // Taken spot: lands right after the clip that is there.
  const rev = p.revision;
  p = apply(p, { type: "insert", assetId: "screen", start: 32 * S, trackId: "video", free: true }, p.revision);
  c = p.clips.at(-1)!;
  assert.equal(c.start, 40 * S);
  assert.equal(p.revision, rev + 1);
  // Sound must go on an audio lane; pictures not on one.
  assert.throws(() => apply(p, { type: "insert", assetId: "bgm", start: 0, trackId: "video" }, p.revision), /audio lane/);
  assert.throws(() => apply(p, { type: "insert", assetId: "b2", start: 0, trackId: "audio" }, p.revision), /video or overlay lane/);
  // Screen + camera set: both land, linked, at one free time on both lanes.
  p = apply(p, { type: "insert", assetId: "screen", start: 0, trackId: "video", free: true, with: ["take1"] }, p.revision);
  const [screen, cam] = p.clips.slice(-2);
  assert.equal(screen.trackId, "video");
  assert.equal(cam.trackId, "camera");
  assert.ok(screen.linkId && screen.linkId === cam.linkId);
  assert.equal(screen.start, cam.start);
  for (const other of p.clips.filter((x) => x !== screen && x !== cam && (x.trackId === "video" || x.trackId === "camera")))
    assert.ok(other.start + other.duration <= screen.start || other.start >= screen.start + Math.max(screen.duration, cam.duration), "no overlap");
  assert.equal(freeSpot([{ start: 0, duration: 5 }, { start: 5, duration: 5 }], 2, 3), 10);
});

test("clean up: forgets only files nothing uses, with their words", () => {
  let p = fixture();
  p = { ...p, transcript: [{ id: "w1", assetId: "ov1", text: "hi", start: 0, end: 1 } as any] };
  assert.throws(() => apply(p, { type: "forgetAssets", assetIds: ["ov2"] }, p.revision), /still used/);
  assert.throws(() => apply(p, { type: "forgetAssets", assetIds: ["wallUsed"] }, p.revision), /still used/);
  assert.throws(() => apply(p, { type: "forgetAssets", assetIds: ["missing"] }, p.revision), /not found/);
  const next = apply(p, { type: "forgetAssets", assetIds: ["ov1", "ov3"] }, p.revision);
  assert.deepEqual(next.assets.map((a) => a.id).filter((id) => id.startsWith("ov")), ["ov2"]);
  assert.equal(next.transcript.length, 0);
  assert.equal(next.revision, p.revision + 1);
});

test("replace a clip (agent re-export): same Materials card, the old file shows in Clean up and goes to the Trash", async (t) => {
  const { mkdtemp, rm, mkdir, writeFile } = await import("node:fs/promises");
  const os = await import("node:os"), path = await import("node:path");
  const { ProjectStore } = await import("../packages/project-core/store");
  const { MaterialsService } = await import("../apps/desktop/materials-service");
  const root = await mkdtemp(path.join(os.tmpdir(), "nami-replace-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const store = new ProjectStore();
  await store.setWorkspace(root);
  const proj = (await store.create("Replace"))!;
  await mkdir(path.join(store.directory, "media"), { recursive: true });
  for (const f of ["intro.mp4", "intro-v2.mp4"]) await writeFile(path.join(store.directory, "media", f), Buffer.alloc(1000));
  const old = video("old", "media/intro.mp4");
  let p = await store.commit({ type: "import", assets: [old], insert: true }, proj.revision);
  const trashed: string[] = [];
  const svc = new MaterialsService({
    viewFor: async () => store, emit: () => {},
    indexer: { ensure: async () => ({ assetId: "", state: "ready" }), read: async () => null, cancel: () => {}, retry: () => {}, thumb: () => "" } as any,
    pick: async () => null, transcribe: async () => {}, replace: async () => "", trash: async (f: string) => { trashed.push(f); },
  });
  await svc.addImported(store, ["old"], "Claude");
  p = await store.commit({ type: "replaceMedia", replacements: [{ from: "old", asset: video("new", "media/intro-v2.mp4") }], transcript: "clear" }, p.revision);
  await svc.swapped(store, [{ from: "old", to: "new" }]);
  const summary = await svc.summary(store);
  assert.deepEqual(summary.materials.map((x) => [x.assetId, x.addedBy, x.used]), [["new", "Claude", true]]);
  const plan = await svc.cleanupPlan(proj.id);
  assert.deepEqual(plan.replaced.assetIds, ["old"]);
  assert.equal(plan.replaced.bytes, 1000);
  await svc.cleanup(proj.id);
  assert.deepEqual(trashed, [path.join(store.directory, "media", "intro.mp4")]);
  assert.deepEqual(store.project!.assets.map((a) => a.id), ["new"]);
  assert.equal((await svc.cleanupPlan(proj.id)).replaced.count, 0);
});
