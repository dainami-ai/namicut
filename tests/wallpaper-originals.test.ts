import test from "node:test";
import assert from "node:assert/strict";
import { cp, mkdtemp, readFile, readdir, rm, symlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { WallpaperStorage } from "../apps/desktop/wallpaper-storage";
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

test("offline downloads require space, survive restart, repair corruption and never clear project copies", async t => {
  const { library, cache, store, requests } = await fixture(t);
  const total = files.reduce((n, file) => n + file.bytes, 0);
  let done: () => void;
  const make = (free = 1e9) => new WallpaperStorage(library, () => done(), [design], async () => free);
  const download = async (s: WallpaperStorage) => {
    const finished = new Promise<void>(r => { done = r; });
    await s.run("download");
    await finished;
    return (await s.run("status"))!;
  };
  assert.match((await download(make(0))).error!, /space/);
  assert.equal(requests.length, 0);
  const s = make();
  assert.equal((await download(s)).bytes, total);
  assert.equal(requests.length, 4);
  const restarted = make();
  assert.equal((await restarted.run("status"))?.pinned, true);
  await assert.rejects(restarted.run("clear"), /protected/);
  const damaged = files[1];
  await writeFile(path.join(cache, damaged.sha256 + ".webp"), new Uint8Array(damaged.bytes));
  assert.equal((await restarted.run("status"))?.missing, damaged.bytes);
  assert.equal((await download(restarted)).missing, 0);
  assert.equal(requests.length, 5);
  const { id, revision } = store.project!;
  await installWallpaper(store, library, design.id, id, revision, signal(), true);
  assert.equal((await restarted.run("unpin"))?.bytes, total);
  await writeFile(path.join(cache, "unrelated.webp"), "untouched");
  await assert.rejects(restarted.run("clear", true), /in use/);
  for (let i = 0; i < 10; i++) {
    await library.resolve(design.id, "portrait", signal());
    assert.equal((await restarted.run("clear"))?.bytes, 0);
    assert.deepEqual(await readdir(cache), ["unrelated.webp"]);
  }
  for (const f of wallpaperFormats) assert(await projectOriginal(store, design.id, f));
  assert.equal(store.project!.revision, revision + 1);
});

test("background download cancellation never pins a partial set or cancels a foreground selection", async t => {
  const { cache, request } = await fixture(t);
  let release!: () => void, started!: () => void, done!: () => void;
  const gate = new Promise<void>(r => { release = r; });
  const waiting = new Promise<void>(r => { started = r; });
  const finished = new Promise<void>(r => { done = r; });
  const files = new WallpaperOriginals(pack, cache, origin, async (...args) => {
    started();
    await gate;
    return request(...args);
  });
  const s = new WallpaperStorage(files, done, [design]);
  await s.run("download");
  await waiting;
  await assert.rejects(s.run("clear"), /progress/);
  const foreground = files.resolve(design.id, wallpaperFormats[0], signal());
  await s.run("cancel");
  release();
  await finished;
  await foreground;
  assert.equal((await s.run("status"))?.pinned, false);
  assert(await files.local(design.id, wallpaperFormats[0]));
});

test("storage refuses redirected cache directories and stays hidden on fully bundled builds", async t => {
  const { store, library, cache } = await fixture(t);
  const media = path.join(store.directory, "media");
  const file = path.join(media, files[0].sha256 + ".webp");
  await writeFile(file, "saved project");
  await symlink(media, cache, "junction");
  const s = new WallpaperStorage(library, () => {}, [design]);
  await assert.rejects(s.run("clear"), /Invalid/);
  await assert.rejects(library.resolve(design.id, wallpaperFormats[0], signal()), /Invalid/);
  assert.equal(await readFile(file, "utf8"), "saved project");
  assert.equal(await new WallpaperStorage(new WallpaperOriginals(pack, cache, ""), () => {}).run("status"), null);
});

test("legacy wallpaper filenames reuse the right local originals offline across platforms", async t => {
  const { store, cache, library, requests } = await fixture(t);
  const { id, revision } = store.project!;
  const selected = await installWallpaper(store, library, design.id, id, revision, signal(), true);
  await rm(cache, { recursive: true });
  const p = store.project!;
  for (const a of p.assets) {
    const format = wallpaperFormats.find(f => selected.assets[f] === a.id)!;
    a.name = format + ".webp";
    const relative = design.variants[format].file;
    a.originalPath = format === "portrait" ? "C:\\old\\" + relative.replaceAll("/", "\\") : "/old/" + relative;
  }
  const available = await library.available(p);
  assert(available.includes(design.id));
  assert(!available.includes(premiumWallpapers[1].id));
  // Project exchange can drop provenance. Only the verified copy under media counts.
  for (const a of p.assets) delete a.originalPath;
  const again = await installWallpaper(store, library, design.id, id, p.revision, signal(), false);
  assert.deepEqual(again, selected);
  assert.equal(requests.length, 4);
  assert.equal(await projectOriginal(store, premiumWallpapers[1].id, "portrait"), undefined);
  const file = await store.assetPath(selected.assets.portrait);
  await writeFile(file, new Uint8Array(design.variants.portrait.bytes));
  assert.equal(await projectOriginal(store, design.id, "portrait"), undefined);
});
