import test from "node:test";
import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import path from "node:path";
import os from "node:os";
import { createHash } from "node:crypto";
import { ProjectStore } from "../packages/project-core/store";
import { connectRoot, listLibrary } from "../packages/motion/catalogue";
import { pinLibraryStyle, readLibraryStyle, readPinnedStyle } from "../packages/motion/library-items";
import { readProjectContext } from "../packages/motion/library-instructions";

const hash = (s: string | Buffer) => createHash("sha256").update(s).digest("hex");
const wav = (n: number) => { const b = Buffer.alloc(44 + n * 2); b.write("RIFF", 0); b.write("WAVE", 8); return b; };

async function pack(t: any, style: any = {}, extra: (w: (f: string, d: any) => Promise<void>) => Promise<void> = async () => {}) {
  const base = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "namicut-style-pack-")));
  t.after(() => fs.rm(base, { recursive: true, force: true }));
  const source = path.join(base, "library"), workspace = path.join(base, "workspace");
  await fs.mkdir(path.join(source, "styles/candy/1.0.0/sounds"), { recursive: true }); await fs.mkdir(workspace);
  const store = new ProjectStore(); await store.setWorkspace(workspace); await store.create("Proof");
  const write = async (file: string, data: any) => { await fs.mkdir(path.dirname(path.join(source, file)), { recursive: true }); await fs.writeFile(path.join(source, file), typeof data === "string" || Buffer.isBuffer(data) ? data : JSON.stringify(data)); };
  const dir = "styles/candy/1.0.0/";
  await write(dir + "GUIDE.md", "# Candy\nClean violet cards.");
  await write(dir + "kit.json", { schema: "namicut.style-kit/1", colors: { violet: "#240C9C" } });
  await write(dir + "menu.json", { schema: "namicut.style-menu/1", options: [{ id: "tag-pop", name: "Tag pop" }] });
  await write(dir + "screen-look.json", { schema: "namicut.screen-look/1", id: "candy-screen", version: "1.0.0" });
  await write(dir + "prefs.json", { schema: "namicut.style-prefs/1", prefs: [{ note: "Quiet screen parts", date: "2026-12-01" }] });
  await write(dir + "sounds/pop.wav", wav(10)); await write(dir + "sounds/whoosh.wav", wav(20));
  await write(dir + "sounds.json", { schema: "namicut.style-sounds/1", library: { files: [{ id: "pop", path: "sounds/pop.wav", seconds: 0.12 }, { id: "whoosh", path: "sounds/whoosh.wav" }] } });
  await extra(write);
  await write(dir + "style.json", { schema: "namicut.style/1", id: "candy", version: "1.0.0", name: "Candy", guide: "GUIDE.md",
    kit: "kit.json", menu: "menu.json", sounds: "sounds.json", screenLook: "screen-look.json", prefs: "prefs.json", ...style });
  await write("collection.json", { schema: "namicut.collection/1", id: "candy-pack", items: [{ id: "candy", kind: "style", version: "1.0.0", manifest: dir + "style.json" }] });
  await connectRoot(workspace, source);
  const listing = await listLibrary(workspace);
  return { source, workspace, store, write, dir, style: listing.items.find(i => i.kind === "style")! };
}

test("style pack: kit, menu, sounds, screen look and prefs are pinned and readable", async t => {
  const f = await pack(t);
  const read = await readLibraryStyle(f.workspace, f.style.id);
  assert.equal(read.parts.kit.colors.violet, "#240C9C");
  assert.equal(read.parts.menu.options[0].id, "tag-pop");
  const pin = await pinLibraryStyle(f.workspace, f.style.id, f.store.directory);
  const roles = Object.fromEntries(pin.files.map(x => [x.path.replace(f.dir, ""), x.role]));
  assert.equal(roles["kit.json"], "kit"); assert.equal(roles["menu.json"], "menu"); assert.equal(roles["sounds.json"], "sounds");
  assert.equal(roles["screen-look.json"], "screen-look"); assert.equal(roles["prefs.json"], "prefs"); assert.equal(roles["sounds/pop.wav"], "audio");
  await f.store.commit({ type: "guidanceSelect", style: pin }, f.store.project!.revision);
  const context = await readProjectContext(f.store.project!, f.store.directory);
  assert.equal(context.style!.parts.screenLook.id, "candy-screen");
  assert.equal(context.style!.parts.prefs.prefs[0].note, "Quiet screen parts");
  assert.deepEqual(context.style!.sounds.map((s: any) => s.id), ["pop", "whoosh"]);
  for (const s of context.style!.sounds) assert.ok((await fs.stat(path.join(f.store.directory, s.path))).isFile());
  assert.equal(context.style!.sounds[0].seconds, 0.12);
  // The pinned copy stays readable after the library changes.
  await f.write(f.dir + "kit.json", { colors: { violet: "#000000" } });
  assert.equal((await readPinnedStyle(f.store.directory, pin)).parts.kit.colors.violet, "#240C9C");
});

test("style pack: a style without parts pins exactly as before", async t => {
  const f = await pack(t, { kit: undefined, menu: undefined, sounds: undefined, screenLook: undefined, prefs: undefined });
  const pin = await pinLibraryStyle(f.workspace, f.style.id, f.store.directory);
  const files = pin.files;
  assert.deepEqual(files.map(x => x.role), ["guide", "manifest"]);
  const metadata = JSON.stringify({ name: pin.name, guide: pin.guide, files });
  assert.equal(pin.ref.digest, hash(metadata));
  const read = await readPinnedStyle(f.store.directory, pin);
  assert.deepEqual(read.parts, {});
});

test("style pack: bad sound lists are refused and nothing is pinned", async t => {
  const outside = await pack(t, {}, async w => w("styles/candy/1.0.0/sounds.json", { schema: "namicut.style-sounds/1", library: { files: [{ id: "x", path: "../x.wav" }] } }));
  await assert.rejects(readLibraryStyle(outside.workspace, outside.style.id), /inside the connected folder/);
  await assert.rejects(pinLibraryStyle(outside.workspace, outside.style.id, outside.store.directory), /inside the connected folder/);
  assert.deepEqual((await fs.readdir(path.join(outside.store.directory, "library-pins")).catch(() => [])).filter(n => !n.startsWith(".")), []);
  const missing = await pack(t, {}, async w => w("styles/candy/1.0.0/sounds.json", { schema: "namicut.style-sounds/1", library: { files: [{ id: "gone", path: "sounds/gone.wav" }] } }));
  await assert.rejects(readLibraryStyle(missing.workspace, missing.style.id), /Missing style audio: .*gone\.wav/);
  const dupe = await pack(t, {}, async w => w("styles/candy/1.0.0/sounds.json", { schema: "namicut.style-sounds/1", library: { files: [{ id: "pop", path: "sounds/pop.wav" }, { id: "pop", path: "sounds/whoosh.wav" }] } }));
  await assert.rejects(readLibraryStyle(dupe.workspace, dupe.style.id), /Duplicate sound/);
  const kind = await pack(t, {}, async w => { await w("styles/candy/1.0.0/sounds/notes.txt", "x"); await w("styles/candy/1.0.0/sounds.json", { schema: "namicut.style-sounds/1", library: { files: [{ id: "n", path: "sounds/notes.txt" }] } }); });
  await assert.rejects(readLibraryStyle(kind.workspace, kind.style.id), /wav, mp3 or m4a/);
});

test("style pack: a part over 1 MB or not JSON is refused", async t => {
  const big = await pack(t, {}, async w => w("styles/candy/1.0.0/menu.json", JSON.stringify({ options: [{ id: "x", shows: "a".repeat(1_100_000) }] })));
  await assert.rejects(readLibraryStyle(big.workspace, big.style.id), /1 MB/);
  const bad = await pack(t, {}, async w => w("styles/candy/1.0.0/kit.json", "{not json"));
  await assert.rejects(readLibraryStyle(bad.workspace, bad.style.id), /kit\.json is not valid JSON/);
});
