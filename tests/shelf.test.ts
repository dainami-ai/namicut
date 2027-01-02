import test from "node:test";
import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import { createServer } from "node:http";
import { createHash } from "node:crypto";
import os from "node:os";
import path from "node:path";
import { CommunityShelf } from "../apps/desktop/community-shelf";
import { encodeCommunityArchive, installCommunity } from "../packages/motion/community";
import { listLibrary } from "../packages/motion/catalogue";
import { newer, readShelf, shelfFiles, shelfFile, shelfLimits } from "../packages/motion/shelf";

const named = (bytes: Buffer, type: string) => createHash("sha256").update(bytes).digest("hex") + "." + type;
const song = Buffer.from("song"), json = (v: unknown) => Buffer.from(JSON.stringify(v));
const pack = (version = "1.0.0") => encodeCommunityArchive([
  { path: "collection.json", data: json({ schema: "namicut.collection/1", id: "lamp", name: "Lamp light", version, provenance: { author: "A", license: "Free" }, items: [{ kind: "material", id: "lamp", version, manifest: "lamp.json" }] }) },
  { path: "lamp.json", data: json({ schema: "namicut.material/1", id: "lamp", version, name: "Lamp light", role: "music", file: "music/lamp.mp3" }) },
  { path: "music/lamp.mp3", data: song }]);
const row = (more: object = {}) => ({ id: "lamp", kind: "music", name: "Lamp light", description: "Calm.", author: "A", license: "Free", version: "1.0.0", pack: named(pack(), "namicutpack"), tags: [],
  sounds: [{ name: "Lamp light", sound: named(song, "mp3"), seconds: 67.2, levels: [1, 100] }], ...more });
const list = (...items: unknown[]) => ({ schema: "namicut.shelf/1", items });

async function online(t: any, room?: number) {
  const base = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "shelf-"))), files = new Map<string, Buffer>(), asked: string[] = [], sent: any[] = [];
  files.set("catalogue.json", json(list(row()))); files.set("files/" + named(song, "mp3"), song); files.set("files/" + named(pack(), "namicutpack"), pack());
  let mode = "";
  const server = createServer((q, r) => {
    const name = q.url!.slice(1), body = files.get(name); asked.push(name); sent.push(q.headers);
    if (mode === "stuck" && name.endsWith("pack")) { r.writeHead(200, { "content-length": body!.length }); r.write(body!.subarray(0, 9)); return; }
    if (mode === "moved") { r.writeHead(302, { location: "/elsewhere" }); return void r.end(); }
    if (mode === "down" || !body) { r.writeHead(503); return void r.end(); }
    r.writeHead(200, { "content-length": body.length }); r.end(body);
  });
  await new Promise<void>(done => server.listen(0, "127.0.0.1", done));
  t.after(async () => { server.closeAllConnections(); server.close(); await fs.rm(base, { recursive: true, force: true }); });
  const origin = `http://127.0.0.1:${(server.address() as any).port}/`, cache = path.join(base, "cache");
  return { base, files, asked, sent, cache, set: (m: string) => { mode = m; }, open: () => new CommunityShelf(origin, cache, "0.16.0", fetch, room) };
}

test("one bad row or one for a later app is left out and the rest still show", () => {
  const good = row({ id: "good" });
  const rows = readShelf(list(good, row({ id: "../x" }), row({ id: "later", app: "0.17.0" }), row({ id: "now", app: "0.16.0" }), row({ id: "odd", kind: "robot" }), row({ id: "link", pack: "https://example.com/x" }),
    row({ id: "wrong", cover: named(song, "mp4") }), row({ id: "silent", sounds: [] }), row({ id: "words", sounds: [{ name: "Song", sound: named(song, "mp3"), seconds: "3", levels: [] }] }), null, good), "0.16.0");
  assert.deepEqual(rows.map(i => i.id), ["good", "now"]);
  assert.throws(() => readShelf({ items: [] }, "0.16.0"), /cannot be read/);
  assert(newer("1.10.0", "1.9.9") && !newer("1.0.0", "1.0.0"));
});
test("scene films, notes, instructions and see-through films show before a download", () => {
  const jpg = named(Buffer.from("cover"), "jpg"), mp4 = named(Buffer.from("scene"), "mp4"), webm = named(Buffer.from("alpha"), "webm");
  const style = row({ id: "calm", kind: "style", sounds: [{ name: "Song", sound: named(song, "mp3"), seconds: 30, levels: [], note: "The song", music: true }, { name: "Pop", sound: named(song, "mp3"), seconds: 1, levels: [], note: "A small thing appears" }],
    scenes: [{ name: "Opening", cover: jpg, note: "First 3 seconds. Use the name.", film: mp4 }, { name: "Plain", cover: jpg }], text: "## The look\n\nWarm.\n\n## How to edit\n\nCut." });
  const arrow = row({ id: "arrow", kind: "graphic", sounds: undefined, cover: jpg, film: webm, tile: "#AABBCC", text: "### When to use it\n\nPoints." });
  const [calm, shown] = readShelf(list(style, arrow), "0.16.0");
  assert.deepEqual(calm.scenes, [{ name: "Opening", cover: jpg, note: "First 3 seconds. Use the name.", film: mp4 }, { name: "Plain", cover: jpg }]);
  assert.deepEqual(calm.sounds!.map(s => [s.note, s.music]), [["The song", true], ["A small thing appears", undefined]]);
  assert.match(calm.text!, /## How to edit/);
  assert.equal(shown.film, webm); assert.equal(shown.tile, "#aabbcc");
  assert.deepEqual([...shelfFiles([calm, shown])].sort(), [jpg, mp4, webm, named(song, "mp3")].sort(), "scene films can be served");
  assert.equal(shelfFile.exec(webm)?.[2], "webm"); assert.equal(shelfLimits.webm, 2 * 1024 ** 2);
  const bad = readShelf(list(
    row({ id: "long", text: "x".repeat(200_001) }), row({ id: "fits", text: "x".repeat(200_000) }),
    row({ id: "webm-style", kind: "style", film: webm }), row({ id: "tile-on-music", tile: "#000000" }), row({ id: "red", kind: "graphic", sounds: undefined, tile: "red" }),
    row({ id: "scene-film", kind: "style", scenes: [{ name: "A", cover: jpg, film: webm }] }), row({ id: "scene-note", kind: "style", scenes: [{ name: "A", cover: jpg, note: 5 }] }),
    row({ id: "note", sounds: [{ name: "Lamp", sound: named(song, "mp3"), seconds: 2, levels: [], note: "" }] })), "0.16.0");
  assert.deepEqual(bad.map(i => i.id), ["fits"]);
});
test("a song plays before it is added, then lands in My Library as one item", async t => {
  const f = await online(t), shelf = f.open(), { items, offline } = await shelf.list();
  assert.equal(offline, false); assert.equal(items.length, 1);
  assert.deepEqual(f.asked, ["catalogue.json"], "looking at the list fetches nothing else");
  const sound = items[0].sounds![0].sound;
  await Promise.all([shelf.file(sound), shelf.file(sound)]);
  assert.deepEqual(await fs.readFile(await shelf.file(sound)), song);
  assert.equal(f.asked.filter(n => n.endsWith("mp3")).length, 1, "fetched once");
  await assert.rejects(shelf.file("0".repeat(64) + ".mp3"), /Not in the community/);
  await assert.rejects(shelf.file("../catalogue.json"), /Not in the community/);
  const seen: number[] = [], got = await shelf.pack("lamp", new AbortController().signal, v => seen.push(v));
  assert.equal(seen.at(-1), 1);
  const workspace = path.join(f.base, "workspace");
  await fs.mkdir(path.join(workspace, ".nami-editor"), { recursive: true }); await fs.writeFile(path.join(workspace, ".nami-editor/workspace.json"), "{}");
  await installCommunity(workspace, "private", got.bytes, null);
  const mine = await listLibrary(workspace, { section: "assets", assetType: "music" });
  assert.deepEqual(mine.items.map(i => [i.id, i.name]), [["private:lamp:lamp", "Lamp light"]]);
  assert.deepEqual(await fs.readFile(path.join(workspace, ".nami-editor/packs", mine.items[0].path)), song);
  assert.equal((await listLibrary(workspace, { section: "skills" })).total, 0, "a song adds no skill");
  assert(f.sent.every(h => !h.cookie && !h.authorization && !h.referer));
});
test("offline shows the last list, and a first visit says what to do", async t => {
  const f = await online(t); f.set("down");
  await assert.rejects(f.open().list(), /Check your internet/);
  f.set(""); const first = f.open(); await first.list(); await first.file(named(song, "mp3"));
  f.set("down"); const later = f.open(), requests = f.asked.length;
  assert.equal((await later.cached())?.items.length, 1);
  assert.equal(f.asked.length, requests, "reopening uses the checked disk copy without a network request");
  const shown = await later.list();
  assert.equal(f.asked.length, requests+1, "the cached result still refreshes");
  assert.equal(shown.offline, true); assert.equal(shown.items.length, 1);
  assert.deepEqual(await fs.readFile(await later.file(named(song, "mp3"))), song, "a song heard before still plays");
  await assert.rejects(later.pack("lamp", new AbortController().signal, () => {}), /Check your internet/);
  f.set(""); assert.equal((await later.list(true)).offline, false);
  f.files.set("catalogue.json", Buffer.from("<html>sign in to hotel wifi")); assert.equal((await later.list(true)).offline, true, "a wrong page never replaces the list");
});
test("damaged, moved, swapped and stopped downloads are refused", async t => {
  const f = await online(t), shelf = f.open(), get = (signal = new AbortController().signal) => shelf.pack("lamp", signal, () => {});
  await shelf.list();
  f.set("moved"); await assert.rejects(get(), /Check your internet/);
  f.set("stuck"); const stop = new AbortController(), waiting = get(stop.signal); setTimeout(() => stop.abort(), 50); await assert.rejects(waiting, { name: "AbortError" });
  f.set(""); const name = "files/" + named(pack(), "namicutpack");
  f.files.set(name, Buffer.from("broken")); await assert.rejects(get(), /damaged/);
  f.files.set(name, pack()); await get();
  await assert.rejects(shelf.pack("lamp", new AbortController().signal, () => {}, named(song, "namicutpack")), /just updated/);
  // The right bytes under another item's name.
  f.files.set("catalogue.json", json(list(row({ id: "other" })))); await shelf.list(true);
  await assert.rejects(shelf.pack("other", new AbortController().signal, () => {}), /damaged/);
  f.files.set("files/" + named(song, "mp3"), Buffer.from("noise")); await assert.rejects(shelf.file(named(song, "mp3")), /damaged/);
  assert.deepEqual((await fs.readdir(f.cache)).filter(n => n !== "catalogue.json"), [], "nothing damaged is kept");
});
test("a preview changed on disk is fetched again and old previews make room", async t => {
  const f = await online(t, 5), name = named(song, "mp3");
  const shelf = f.open(); await shelf.list(); await fs.writeFile(await shelf.file(name), "other");
  const next = f.open(); await next.list(); assert.deepEqual(await fs.readFile(await next.file(name)), song);
  const drum = Buffer.from("drum"), other = named(drum, "mp3"); f.files.set("files/" + other, drum);
  f.files.set("catalogue.json", json(list(row(), row({ id: "drum", sounds: [{ name: "Drum", sound: other, seconds: 1, levels: [] }] })))); await next.list(true);
  await fs.utimes(path.join(f.cache, name), 1, 1); await next.file(other);
  assert.deepEqual((await fs.readdir(f.cache)).sort(), ["catalogue.json", other].sort());
});
