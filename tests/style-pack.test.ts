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
  assert.deepEqual(context.style!.pictures, pin.files.filter(x => x.role === "image").map(x => `${pin.path}/${x.path}`));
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

import { apply, createProject } from "../packages/project-core";
import { computeLayout } from "../packages/project-core/layout-kinds";
import { screenLookCommand } from "../packages/project-core/screen-look";

const candyLook = {
  schema: "namicut.screen-look/1", id: "candy-screen", version: "1.0.0",
  apply: {
    layoutStyle: { padding: 0.022, cameraShape: "rounded", cameraSize: 1.2, screenRadius: 0.0073, cameraRadius: 0.13, bubbleAt: { x: 1, y: 0.923 }, bubbleMargin: 0.014 },
    gradient: { type: "radial", angle: 0, center: { x: 0.85, y: 0 }, stops: [{ color: "#3355FF", position: 0 }, { color: "#4466FF", position: 0.15 }, { color: "#6688FF", position: 0.3 }, { color: "#2233AA", position: 0.85 }, { color: "#111155", position: 1 }] },
    zoomStyle: { defaultLevel: 1.4, shrinkCamera: false },
  },
};

test("screen look: applies layout, background and zoom in one step and undo restores them", () => {
  let p = createProject();
  p = apply(p, { type: "layoutStyle", value: { padding: 0.05, cameraSize: 0.8 } }, p.revision);
  p = apply(p, { type: "zoomStyle", value: { defaultLevel: 2.5 } }, p.revision);
  p.canvas.wallpaperId = null;
  const before = structuredClone({ layoutStyle: p.layoutStyle, canvas: p.canvas, zoomStyle: p.zoomStyle });
  const command = screenLookCommand(candyLook, { styleId: "candy", version: "1.0.0" });
  const q = apply(p, command, p.revision);
  assert.equal(q.revision, p.revision + 1);
  assert.equal(q.layoutStyle!.padding, 0.022); assert.equal(q.layoutStyle!.screenRadius, 0.0073); assert.deepEqual(q.layoutStyle!.bubbleAt, { x: 1, y: 0.923 });
  assert.equal(q.canvas.gradient!.type, "radial"); assert.equal(q.canvas.wallpaperSet ?? null, null); assert.equal(q.canvas.backgroundAssetId ?? null, null);
  assert.equal(q.zoomStyle!.defaultLevel, 1.4); assert.equal(q.zoomStyle!.shrinkCamera, false);
  // The command is pure: the earlier project is unchanged (this is what undo restores).
  assert.deepEqual({ layoutStyle: p.layoutStyle, canvas: p.canvas, zoomStyle: p.zoomStyle }, before);
});

test("screen look: invalid values are refused", () => {
  const p = createProject();
  const bad = (layoutStyle: any, extra: any = {}) => screenLookCommand({ ...candyLook, apply: { ...candyLook.apply, layoutStyle: { ...candyLook.apply.layoutStyle, ...layoutStyle }, ...extra } });
  assert.throws(() => apply(p, bad({ screenRadius: 0.2 }), p.revision), /Invalid layout style/);
  assert.throws(() => apply(p, bad({ bubbleAt: { x: 2, y: 0 } }), p.revision), /Invalid layout style/);
  assert.throws(() => apply(p, bad({ cameraRadius: 0.9 }), p.revision), /Invalid layout style/);
  assert.throws(() => apply(p, bad({}, { gradient: { type: "linear", angle: 0, stops: [{ color: "#000000", position: 0 }] } }), p.revision), /gradient/i);
  assert.throws(() => screenLookCommand({ schema: "namicut.screen-look/1" }), /no settings to apply/);
  assert.throws(() => apply(p, bad({ unknownThing: 1 }), p.revision), /Invalid layout style/);
});

test("screen look: bubble geometry matches a measured reference frame at 4K", () => {
  const W = 3840, H = 2160, style: any = candyLook.apply.layoutStyle;
  const f = computeLayout("bubble", {}, style, W, H, { screen: 1.6 });
  const near = (a: number, b: number, tol: number, what: string) => assert.ok(Math.abs(a - b) <= tol, `${what}: ${a} vs ${b}`);
  near(f.screen.x, 278, 0.005 * W, "screen x"); near(f.screen.y, 48, 0.005 * H, "screen y"); near(f.screen.w, 3284, 0.005 * W, "screen w");
  near(f.camera.w, 706, 0.005 * W, "bubble side"); near(f.camera.x + f.camera.w, 3786, 0.005 * W, "bubble right"); near(f.camera.y, 1302, 0.005 * H, "bubble top");
  near(f.screen.r, 28, 3, "screen radius"); near(f.camera.r / f.camera.w, 0.13, 0.01, "bubble radius share");
});

test("screen look: layouts without the new fields are unchanged", () => {
  const W = 1920, H = 1080;
  const f = computeLayout("bubble", {}, { padding: 0.065 }, W, H, { screen: 16 / 9 });
  assert.deepEqual(f, computeLayout("bubble", {}, { padding: 0.065, screenRadius: undefined, cameraRadius: undefined, bubbleAt: undefined, bubbleMargin: undefined } as any, W, H, { screen: 16 / 9 }));
  assert.equal(Math.round(f.screen.r * 100) / 100, Math.round(0.0095 * 1920 * 100) / 100);
  assert.equal(Math.round(f.camera.r / f.camera.w * 100) / 100, 0.22);
  assert.equal(Math.round(f.camera.x + f.camera.w), Math.round(W - 0.022 * W));
});

import { loadSourcePackage, validateVariables, pinProjectImages } from "../packages/motion/source-package";
import { readGraphic, loadGraphic } from "../packages/motion/portable-graphic";

const png = Buffer.from("89504e470d0a1a0a0000000d4948445200000001000000010806000000", "hex");
async function imageGraphic(t: any) {
  const base = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "namicut-image-var-")));
  t.after(() => fs.rm(base, { recursive: true, force: true }));
  const src = path.join(base, "src"), dest = path.join(base, "project");
  await fs.mkdir(path.join(src, "assets"), { recursive: true }); await fs.mkdir(dest);
  await fs.writeFile(path.join(src, "assets", "bot.png"), png);
  const variables = [{ id: "mascot", type: "image", label: "Mascot", default: "assets/bot.png", options: [{ value: "assets/bot.png", label: "Bot" }] }, { id: "label", type: "string", default: "Email" }];
  await fs.writeFile(path.join(src, "index.html"), `<!doctype html><html data-composition-variables='${JSON.stringify(variables)}'><body><main data-composition-id="main" data-width="640" data-height="360" data-duration="2"><img id="m"></main><script>window.__timelines={main:{seek(){},time(){return 0}}};</script></body></html>`);
  return { base, src, dest, variables };
}

test("image variables: validate, load and refuse paths outside the graphic", async t => {
  const f = await imageGraphic(t);
  const m = await loadSourcePackage({ entry: path.join(f.src, "index.html"), projectRoot: f.src, destination: f.dest, roots: [{ id: "s", name: "S", path: f.src }] });
  assert.equal(m.parameters.mascot, "assets/bot.png");
  assert.ok(m.package!.files.some(x => x.path === "assets/bot.png"));
  validateVariables(f.variables as any, { mascot: "assets/other.webp" });
  assert.throws(() => validateVariables(f.variables as any, { mascot: "../x.png" }), /image inside the graphic/);
  assert.throws(() => validateVariables(f.variables as any, { mascot: "assets/x.txt" }), /must be an image/);
  assert.throws(() => validateVariables(f.variables as any, { mascot: "https://x.test/a.png" }), /image inside the graphic/);
  assert.throws(() => validateVariables(f.variables as any, { mascot: "asset:abc" }), /image inside the graphic/);
  validateVariables(f.variables as any, { mascot: "asset:abc" }, { assetRefs: true });
});

test("image variables: a project image is copied into the graphic and survives deleting the original", async t => {
  const f = await imageGraphic(t);
  const m = await loadSourcePackage({ entry: path.join(f.src, "index.html"), projectRoot: f.src, destination: f.dest, roots: [{ id: "s", name: "S", path: f.src }] });
  const own = path.join(f.base, "logo.png"); await fs.writeFile(own, Buffer.concat([png, Buffer.from("logo")]));
  const notImage = path.join(f.base, "clip.mov"); await fs.writeFile(notImage, "x");
  const files: Record<string, { file: string; kind: string }> = { logo: { file: own, kind: "image" }, clip: { file: notImage, kind: "video" } };
  const lookup = async (id: string) => { if (!files[id]) throw new Error("Asset not found"); return files[id]; };
  const r = await pinProjectImages(m, { mascot: "asset:logo" }, f.dest, lookup);
  assert.equal(r.parameters.mascot, "materials/logo.png");
  assert.ok(r.motion.package!.files.some(x => x.path === "materials/logo.png"));
  const pinned = path.join(f.dest, "motion-sources", m.package!.id, "materials/logo.png");
  await fs.rm(own);
  assert.equal((await fs.readFile(pinned)).subarray(-4).toString(), "logo");
  await assert.rejects(pinProjectImages(m, { mascot: "asset:clip" }, f.dest, lookup), /must be an image/);
  await assert.rejects(pinProjectImages(m, { mascot: "asset:nope" }, f.dest, lookup), /not found/);
  const same = await pinProjectImages(m, { label: "Bills" }, f.dest, lookup);
  assert.deepEqual(same.parameters, { label: "Bills" }); assert.equal(same.motion, m);
});

test("image variables: portable graphics declare them; older manifests still load", async t => {
  const f = await imageGraphic(t);
  const data = await fs.readFile(path.join(f.src, "index.html")), bot = await fs.readFile(path.join(f.src, "assets/bot.png"));
  const files = [{ path: "index.html", bytes: data.length, hash: hash(data) }, { path: "assets/bot.png", bytes: bot.length, hash: hash(bot) }];
  await fs.writeFile(path.join(f.src, "graphic.json"), JSON.stringify({ schema: "namicut.graphic/1", id: "tag", version: "1.0.0", name: "Tag", engine: "hyperframes/1", entry: "index.html", width: 640, height: 360, duration: 2000000, parameters: { mascot: "assets/bot.png", label: "Email" }, variables: f.variables, files }));
  const manifest = await readGraphic(f.src);
  assert.equal(manifest.variables[0].type, "image");
  const motion = await loadGraphic(f.src, f.dest);
  assert.equal(motion.parameters.mascot, "assets/bot.png");
});

import { addStylePref, readStylePrefs, styleIdForPin } from "../packages/motion/style-prefs";
import { grantInstructionDestination } from "../packages/motion/instruction-save";
import { TOOLS } from "../packages/mcp/tools";
import { AGENT_GUIDE } from "../packages/mcp/guide";

test("tastes: an agreed taste is saved into a writable pack; the project's pinned copy does not change", async t => {
  const f = await pack(t);
  const pin = await pinLibraryStyle(f.workspace, f.style.id, f.store.directory);
  assert.equal(await styleIdForPin(f.workspace, pin), f.style.id);
  const before = await readStylePrefs(f.workspace, f.style.id);
  assert.equal(before.prefs.length, 1);
  await assert.rejects(addStylePref(f.workspace, { styleId: f.style.id, note: "Fewer pops in screen parts", expectedDigest: before.digest }), /writable/);
  await grantInstructionDestination(f.workspace, f.source);
  const saved = await addStylePref(f.workspace, { styleId: f.style.id, note: "Fewer pops in screen parts", project: "Proof", expectedDigest: before.digest });
  assert.equal(saved.prefs.length, 2); assert.equal(saved.prefs[1].note, "Fewer pops in screen parts"); assert.equal(saved.prefs[1].source, "review");
  assert.match(saved.prefs[1].date, /^\d{4}-\d{2}-\d{2}$/);
  const onDisk = JSON.parse(await fs.readFile(path.join(f.source, f.dir, "prefs.json"), "utf8"));
  assert.equal(onDisk.prefs.length, 2); assert.equal(onDisk.schema, "namicut.style-prefs/1");
  assert.equal((await readPinnedStyle(f.store.directory, pin)).parts.prefs.prefs.length, 1);
  // A second writer with the old digest is refused and nothing is lost.
  await assert.rejects(addStylePref(f.workspace, { styleId: f.style.id, note: "Louder intro", expectedDigest: before.digest }), /changed/);
  assert.equal((await readStylePrefs(f.workspace, f.style.id)).prefs.length, 2);
  await assert.rejects(addStylePref(f.workspace, { styleId: f.style.id, note: " ", expectedDigest: saved.digest }), /1 to 500/);
  await assert.rejects(addStylePref(f.workspace, { styleId: f.style.id, note: "x".repeat(501), expectedDigest: saved.digest }), /1 to 500/);
});

test("tastes: a style without a tastes file says so", async t => {
  const f = await pack(t, { prefs: undefined });
  await assert.rejects(readStylePrefs(f.workspace, f.style.id), /no tastes file/);
});

test("style pack tools: agents are told how to use a style pack", () => {
  const tool = TOOLS.find((x: any) => x.name === "editor_style_prefs");
  assert.ok(tool && /expectedDigest/.test(JSON.stringify(tool.inputSchema)));
  assert.match(AGENT_GUIDE, /style\.parts/); assert.match(AGENT_GUIDE, /editor_style_prefs/); assert.match(AGENT_GUIDE, /ask/i); assert.match(AGENT_GUIDE, /defaults: follow them, and go beyond them when a part needs it, saying why/);
});

test("graphics load where hard links are not supported (Nami Cloud) by copying instead", async t => {
  const f = await imageGraphic(t);
  const link = fs.link;
  (fs as any).link = async () => { const e: any = new Error("Unknown system error -72"); e.errno = -72; e.code = "Unknown system error -72"; throw e; };
  t.after(() => { (fs as any).link = link; });
  const m = await loadSourcePackage({ entry: path.join(f.src, "index.html"), projectRoot: f.src, destination: f.dest, roots: [{ id: "s", name: "S", path: f.src }] });
  const pinned = path.join(f.dest, "motion-sources", m.package!.id, "assets/bot.png");
  assert.deepEqual(await fs.readFile(pinned), png);
  const own = path.join(f.base, "logo.png"); await fs.writeFile(own, png);
  const r = await pinProjectImages(m, { mascot: "asset:logo" }, f.dest, async () => ({ file: own, kind: "image" }));
  assert.ok((await fs.stat(path.join(f.dest, "motion-sources", m.package!.id, r.parameters.mascot as string))).isFile());
});

import { frameDocument } from "../packages/motion/index";
test("graphics get the same resolved image URLs on every seek as on first load", async t => {
  const f = await imageGraphic(t);
  const m = await loadSourcePackage({ entry: path.join(f.src, "index.html"), projectRoot: f.src, destination: f.dest, roots: [{ id: "s", name: "S", path: f.src }] });
  const doc = frameDocument(m);
  const url = `nami-motion://asset/${m.package!.id}/assets/bot.png`;
  assert.ok(doc.includes(`"mascot":"${url}"`), "first load resolves the image");
  // The table the frame uses to resolve parameters sent with nami:seek / nami:parameters.
  assert.ok(doc.includes(`"assets/bot.png":"${url}"`), "seek-time parameters are resolved with the same table");
  assert.match(doc, /__setParameters\?\.\(resolveParameters\(e\.data\.parameters\|\|\{\}\)\)/);
});

import { publishExclusive } from "../packages/export/desktop-runner";
test("exports publish on drives that cannot hard-link, and never replace an existing file", async t => {
  const base = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "namicut-publish-")));
  t.after(() => fs.rm(base, { recursive: true, force: true }));
  const link = fs.link;
  (fs as any).link = async () => { const e: any = new Error("Unknown system error -72"); e.errno = -72; throw e; };
  t.after(() => { (fs as any).link = link; });
  await fs.writeFile(path.join(base, ".a.partial"), "video");
  await publishExclusive(path.join(base, ".a.partial"), path.join(base, "a.mp4"));
  assert.equal(await fs.readFile(path.join(base, "a.mp4"), "utf8"), "video");
  await fs.writeFile(path.join(base, ".b.partial"), "other");
  await assert.rejects(publishExclusive(path.join(base, ".b.partial"), path.join(base, "a.mp4")), /EEXIST|exists/);
  assert.equal(await fs.readFile(path.join(base, "a.mp4"), "utf8"), "video");
});
