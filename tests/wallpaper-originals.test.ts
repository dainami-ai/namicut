import test from "node:test";
import assert from "node:assert/strict";
import { cp, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { WallpaperOriginals, installWallpaper, projectOriginal } from "../apps/desktop/wallpaper-originals";
import { premiumWallpapers, DEFAULT_WALLPAPER } from "../packages/project-core/wallpaper-library";
import { wallpaperFormats } from "../packages/project-core/backgrounds";
import { planSnapshot } from "../packages/export/snapshot";
import { ProjectStore } from "../packages/project-core/store";

const pack = path.resolve("assets/wallpapers");
const origin = "https://wallpapers.invalid";
const design = premiumWallpapers[0];
const files = Object.values(design.variants);
const signal = () => new AbortController().signal;

async function fixture(t: import("node:test").TestContext) {
  const root = await mkdtemp(path.join(os.tmpdir(), "wallpaper-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const store = new ProjectStore();
  await store.setWorkspace(root);
  await store.create("Wallpaper");
  const cache = path.join(root, "cache");
  const requests: string[] = [];
  const request: typeof fetch = async (url, options) => {
    const variant = files.find(v => url === origin + "/v1/" + v.sha256 + ".webp");
    assert(variant);
    assert.equal(options?.redirect, "error");
    requests.push(variant.file);
    return new Response(new Uint8Array(await readFile(path.join(pack, variant.file))));
  };
  return { root, cache, store, request, requests, library: new WallpaperOriginals(pack, cache, origin, request) };
}

test("offline default, active format first, one undo step and verified project copies after moving offline", async t => {
  const { store, library, requests, root, cache } = await fixture(t);
  const { id, revision } = store.project!;
  await library.resolve(DEFAULT_WALLPAPER, "portrait", signal());
  assert.deepEqual(await library.available(), [DEFAULT_WALLPAPER]);
  await library.resolve(design.id, "portrait", signal());
  const selected = await installWallpaper(store, library, design.id, id, revision, signal(), true);
  assert.equal(requests.length, 4);
  assert.equal(requests[0], design.variants.portrait.file);
  assert.equal(store.project!.revision, revision + 1);
  assert.deepEqual(store.project!.canvas.wallpaperSet, selected);
  await store.history("undo", revision + 1);
  assert.equal(store.project!.assets.length, 0);
  await store.history("redo", revision + 2);
  await rm(cache, { recursive: true });
  const again = new ProjectStore();
  const moved = path.join(root, "offline");
  await cp(store.directory, path.join(moved, "NamiCut Projects", path.basename(store.directory)), { recursive: true });
  await again.setWorkspace(moved);
  await again.open(id);
  const snapshot = await planSnapshot(again.project!, again.directory, [], { start: 0, end: 1000000 });
  for (const format of wallpaperFormats) {
    assert(snapshot.files.some(file => file.target === "media/" + selected.assets[format] + ".webp"));
    const asset = await projectOriginal(again, design.id, format);
    assert.equal(asset?.id, selected.assets[format]);
    assert.deepEqual(await readFile(await again.assetPath(asset!.id)), await readFile(path.join(pack, design.variants[format].file)));
  }
  await installWallpaper(again, library, design.id, id, again.project!.revision, signal(), false);
  assert.equal(requests.length, 4);
  assert.equal(again.project!.assets.length, 4);
});

test("corrupt cache repairs once, untrusted bytes and invalid IDs cannot enter a project", async t => {
  const { store, cache, library, requests } = await fixture(t);
  const file = await library.resolve(design.id, "social", signal());
  await writeFile(file, "corrupt");
  await library.resolve(design.id, "social", signal());
  assert.equal(requests.length, 2);
  await assert.rejects(library.resolve("../../escape", "social", signal()), /not found/);
  const { id, revision } = store.project!;
  for (const size of [10, files[0].bytes, files[0].bytes + 1]) {
    const bad = new WallpaperOriginals(pack, cache, origin, async () => new Response(new Uint8Array(size)));
    await assert.rejects(installWallpaper(store, bad, design.id, id, revision, signal(), true), /verification failed|too large/);
  }
  assert.equal(store.project!.revision, revision);
  assert.equal((await readdir(cache)).length, 1);
  assert.deepEqual(await readdir(path.join(store.directory, "media")), []);
});

test("two listeners share one download and cancelling one leaves the other intact", async t => {
  const { cache, request, requests } = await fixture(t);
  let release!: () => void;
  const gate = new Promise<void>(r => { release = r; });
  const shared = new WallpaperOriginals(pack, cache, origin, async (...args) => {
    await gate;
    return request(...args);
  });
  const controller = new AbortController();
  const first = shared.resolve(design.id, "portrait", controller.signal);
  const second = shared.resolve(design.id, "portrait", signal());
  await new Promise(r => setTimeout(r, 40));
  controller.abort();
  await assert.rejects(first, /abort/i);
  release();
  await second;
  assert.equal(requests.length, 1);
  assert.equal((await readdir(cache)).length, 1);
});

test("stale revision or interrupted selection rolls back newly staged files", async t => {
  for (const stale of [false, true]) {
    const { cache, store, request } = await fixture(t);
    const controller = new AbortController();
    const { id, revision } = store.project!;
    let calls = 0;
    const files = new WallpaperOriginals(pack, cache, origin, async (...args) => {
      if (++calls === 2) {
        if (stale) await store.commit({ type: "rename", name: "New name" }, revision);
        else controller.abort();
      }
      return request(...args);
    });
    await assert.rejects(installWallpaper(store, files, design.id, id, revision, controller.signal, true), /Project changed|abort/i);
    assert.deepEqual(await readdir(path.join(store.directory, "media")), []);
    assert.equal(store.project!.assets.length, 0);
    assert.equal(store.project!.revision, revision + Number(stale));
    assert(!(await readdir(cache).catch(() => [])).some(f => f.endsWith(".part")));
  }
});
