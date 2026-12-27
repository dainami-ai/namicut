import test from "node:test";
import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { createHash } from "node:crypto";
import { checkStyles, styleParts } from "../packages/motion/style-check";
import { encodeCommunityArchive, installCommunity, installedCommunity, fetchCommunityArchive } from "../packages/motion/community";
import { listLibrary } from "../packages/motion/catalogue";
import { copyStyle } from "../packages/motion/copy-style";
import { readLibraryStyle } from "../packages/motion/library-items";

const sha = (b: Buffer | string) => createHash("sha256").update(b).digest("hex");
// Small stand-in for a complete style: every part is present, nothing is rendered.
function pack(version = "1.0.0", change: (files: Map<string, string>) => void = () => {}) {
  const files = new Map<string, string>(), put = (name: string, v: unknown) => files.set(name, typeof v === "string" ? v : JSON.stringify(v));
  const picture = "picture", scene = `<html data-composition-variables='[{"id":"text","label":"Text","type":"string","default":"Hi"}]'><body><main data-composition-id="main" data-width="1920" data-height="1080" data-duration="1"><img src="images/one.jpg"></main><script>window.__timelines={main:{seek(){},duration:()=>1}}</script></body></html>`;
  put("sample.mp4", "\0\0\0\x18ftypisom vide soun"); put("cover.jpg", "cover"); put("STYLE.md", "Calm."); put("SKILL.md", "Cut first.");
  put("images/one.jpg", picture); put("title.html", scene); put("sounds/song.mp3", "song");
  put("sounds.json", { library: { files: [{ id: "song", path: "sounds/song.mp3", group: "music" }] } });
  put("title.json", { schema: "namicut.graphic/1", id: "title", version, name: "Title", engine: "hyperframes/1", entry: "title.html", width: 1920, height: 1080, duration: 1000000,
    variables: [{ id: "text", label: "Text", type: "string", default: "Hi" }], parameters: { text: "Hi" },
    files: [["title.html", scene], ["images/one.jpg", picture]].map(([p, v]) => ({ path: p, bytes: v.length, hash: sha(v) })) });
  put("edit.json", { schema: "namicut.instruction/1", id: "edit", version, name: "Edit", entry: "SKILL.md", requirements: [{ id: "clip", kind: "external", label: "Your talking clip", required: true }] });
  put("calm.json", { schema: "namicut.style/1", id: "calm", version, name: "Calm", description: "Quiet.", category: "Short form", width: 1920, height: 1080, guide: "STYLE.md", sounds: "sounds.json", preview: "sample.mp4",
    materials: [], graphics: ["title"], instructions: ["edit"], entryInstruction: "edit" });
  put("collection.json", { schema: "namicut.collection/1", id: "calm", name: "Calm", version, items: [
    { kind: "graphic", id: "title", version, manifest: "title.json" }, { kind: "instruction", id: "edit", version, manifest: "edit.json" },
    { kind: "style", id: "calm", version, manifest: "calm.json", poster: "cover.jpg" }] });
  change(files);
  return [...files].map(([p, v]) => ({ path: p, data: Buffer.from(v) }));
}
async function folder(t: any, files: ReturnType<typeof pack>) {
  const dir = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "starter-")));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  for (const f of files) { await fs.mkdir(path.dirname(path.join(dir, f.path)), { recursive: true }); await fs.writeFile(path.join(dir, f.path), f.data); }
  return dir;
}
test("a complete starter style passes all six parts", async t => {
  const [result] = await checkStyles(await folder(t, pack()));
  assert.deepEqual(result.parts.map(p => p.part), [...styleParts]);
  assert(result.ok, JSON.stringify(result.parts));
});
test("each missing part is named in plain words", async t => {
  const edit = (name: string, f: (v: any) => void) => (files: Map<string, string>) => { const v = JSON.parse(files.get(name)!); f(v); files.set(name, JSON.stringify(v)); };
  const cases: [string, (files: Map<string, string>) => void, RegExp][] = [
    ["Sample", f => f.set("sample.mp4", "\0\0\0\x18ftypisom vide"), /no sound/],
    ["Sample", f => f.delete("sample.mp4"), /sample.mp4 is missing/],
    ["Look", f => f.set("STYLE.md", ""), /empty/],
    ["Scenes", edit("title.json", v => { v.files.pop(); }), /add images\/one.jpg to its file list/],
    ["Scenes", edit("title.json", v => { v.variables = []; }), /nothing to edit/],
    ["Scenes", f => f.set("images/one.jpg", "other"), /changed after/],
    ["Scenes", f => { const v = JSON.parse(f.get("title.json")!), css = "h1{color:var(--text)}"; f.set("look.css", css); v.files.push({ path: "look.css", bytes: css.length, hash: sha(css) }); f.set("title.json", JSON.stringify(v)); }, /rename the field text/],
    ["Sounds", edit("sounds.json", v => { v.library.files[0].group = "click"; }), /Add a song/],
    ["Instructions", f => f.delete("SKILL.md"), /SKILL.md is missing/],
    ["What you need", edit("edit.json", v => { v.requirements = []; }), /must bring/],
  ];
  for (const [part, change, message] of cases) {
    const [result] = await checkStyles(await folder(t, pack("1.0.0", change)));
    assert(!result.ok);
    assert.match(result.parts.find(p => p.part === part)!.problems.join(), message);
  }
});
test("a scene that shares the name of a pack file is caught", async t => {
  const dir = await folder(t, pack("1.0.0", f => {
    const index = JSON.parse(f.get("collection.json")!), style = JSON.parse(f.get("calm.json")!);
    index.items[0] = { kind: "graphic", id: "menu", version: "1.0.0", manifest: "menu.json" }; style.graphics = ["menu"];
    f.set("collection.json", JSON.stringify(index)); f.set("calm.json", JSON.stringify(style)); f.set("menu.json", "{}");
  }));
  assert.match((await checkStyles(dir))[0].parts[2].problems.join(), /Rename the scene menu/);
});
test("a starter downloads into private packs, keeps its cover, and updates", async t => {
  const base = await folder(t, []), workspace = path.join(base, "workspace"), shelf = path.join(base, "shelf");
  await fs.mkdir(path.join(workspace, ".nami-editor"), { recursive: true }); await fs.writeFile(path.join(workspace, ".nami-editor/workspace.json"), "{}"); await fs.mkdir(shelf);
  const save = async (version: string) => {
    const bytes = encodeCommunityArchive(pack(version)); await fs.writeFile(path.join(shelf, "calm.namicutpack"), bytes);
    return fetchCommunityArchive({ id: "calm", version, artifact: "calm.namicutpack", bundled: true, sha256: sha(bytes) } as any, shelf);
  };
  await installCommunity(workspace, "private", await save("1.0.0"), null);
  const before = await installedCommunity(workspace, "private", "calm");
  await installCommunity(workspace, "private", await save("1.1.0"), before.digest);
  const { items, collections } = await listLibrary(workspace, { kind: "style" });
  assert.deepEqual(collections.flatMap(c => c.issues), []);
  assert.equal(items.length, 1);
  assert.equal(items[0].id, "private:calm:calm");
  for (const file of [items[0].posterPath!, items[0].previewPath!]) {
    assert.match(file, /versions\/1\.1\.0\//);
    await fs.access(path.join(workspace, ".nami-editor/packs", file));
  }
  const copy = await copyStyle(workspace, items[0].id, (await readLibraryStyle(workspace, items[0].id)).digest, "My calm");
  const mine = (await listLibrary(workspace, { kind: "style" })).items.find(i => i.id === copy)!;
  assert.equal(await fs.readFile(path.join(workspace, ".nami-editor/packs", mine.posterPath!), "utf8"), "cover", "a copy of a download keeps its cover");
});
test("a sound that two styles share is listed once", async t => {
  const base = await folder(t, []), packs = path.join(base, ".nami-editor/packs");
  await fs.mkdir(packs, { recursive: true }); await fs.writeFile(path.join(base, ".nami-editor/workspace.json"), "{}");
  for (const [id, song] of [["one", "song"], ["two", "song"], ["three", "another song"], ["four", "gong"]]) for (const f of pack("1.0.0", files => {
    files.set("sounds/song.mp3", song);
    const style = JSON.parse(files.get("calm.json")!), index = JSON.parse(files.get("collection.json")!);
    style.materials = [{ path: "sounds/song.mp3", role: "music" }]; index.id = id;
    files.set("calm.json", JSON.stringify(style)); files.set("collection.json", JSON.stringify(index));
  })) { const file = path.join(packs, id, f.path); await fs.mkdir(path.dirname(file), { recursive: true }); await fs.writeFile(file, f.data); }
  assert.equal((await listLibrary(base, { section: "assets", assetType: "music" })).total, 3, "same name and size, other sound: both stay");
  assert.equal((await listLibrary(base, { section: "assets", assetType: "music", includeParts: true })).total, 4);
});
test("a changed download is refused and leaves nothing behind", async t => {
  const base = await folder(t, []), workspace = path.join(base, "workspace");
  await fs.mkdir(path.join(workspace, ".nami-editor"), { recursive: true }); await fs.writeFile(path.join(workspace, ".nami-editor/workspace.json"), "{}");
  await fs.writeFile(path.join(base, "calm.namicutpack"), encodeCommunityArchive(pack()));
  await assert.rejects(fetchCommunityArchive({ id: "calm", version: "1.0.0", artifact: "calm.namicutpack", bundled: true, sha256: "0".repeat(64) } as any, base), /checksum/);
  assert.equal((await listLibrary(workspace, {})).total, 0);
});
