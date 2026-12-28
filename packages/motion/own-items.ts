import { createHash, randomUUID } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import { atomic, confined, publishNewDirectory } from "../project-core/store";
import { moveFile } from "../project-core/files";
import { checkOperation } from "../project-core/operation-scope";
import { discoverCollections, libraryResolver, olderSeries, privatePackDirectory, type LibraryItem, type LibraryRoot } from "./catalogue";
import { readLibraryStyle } from "./library-items";
import { readLibraryInstruction } from "./instruction-source";
import { readGraphic, type GraphicManifest } from "./portable-graphic";
import { archiveLimits } from "./community";
import { categories } from "./library-browse";
import { instructionBody } from "./instructions-text";

/** The user's own styles, graphics and skills. The app and connected agents save through this file only.
 *  Every save writes a complete new version beside the old one, then switches the index in one step. */
export type Need = string;
export type ReadyScene = { name: string; when: string; kind: "graphic" | "scene" | "transition"; design: GraphicManifest; files: { path: string; data: Buffer }[] };
export type ReadySound = { name: string; when: string; seconds: number; extension: string; data: Buffer; music?: boolean };
export type Changes = {
  name?: string; description?: string; category?: string; needs?: Need[];
  text?: string; look?: string; workflow?: string; mix?: string;
  scenes?: { id: string; name?: string; when?: string; remove?: boolean }[];
  sounds?: { id: string; name?: string; when?: string; remove?: boolean }[];
  addScenes?: ReadyScene[]; addSounds?: ReadySound[];
  /** Parts to put in, or null to take one out. The rest stays. */ menu?: Record<string, unknown>; kit?: Record<string, unknown>;
  /** A finished mp4, ready to save. */ sample?: Buffer;
  /** A picture, or the scene whose picture to use. */ cover?: { data: Buffer; extension: string } | { sceneId: string };
};
type Entry = { id: string; kind: LibraryItem["kind"]; version: string; manifest: string; poster?: string };
type Bundle = { kind: "style" | "graphic" | "instruction"; name: string; version: string; provenance?: unknown; entries: Entry[]; main: string; files: Map<string, Buffer> };

const KEEP = 10;
const hash = (v: Buffer | string) => createHash("sha256").update(v).digest("hex");
export const slug = (v: string) => v.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60) || "item";
const at = (from: string, file: string) => path.posix.join(path.posix.dirname(from), file);
const next = (v: string) => { const [a, b, c] = v.split(".").map(Number); return `${a}.${b}.${c + 1}`; };
const later = (a: string, b: string) => { const x = a.split(".").map(Number), y = b.split(".").map(Number); return (x[0] - y[0] || x[1] - y[1] || x[2] - y[2]) > 0 ? a : b; };
function words(value: unknown, max: number, label: string) {
  if (typeof value !== "string" || !value.trim() || value.length > max || /[\x00-\x08\x0b\x0c\x0e-\x1f]/.test(value)) throw new Error(`${label} needs 1 to ${max.toLocaleString("en")} characters.`);
  return value.replace(/\r\n/g, "\n").trim();
}
const PRIVATE = /file:\/\/|nami-(?:media|motion):|\/(?:Users|Volumes|home|private)\/|[a-z]:\\\\/i;
/** Text that travels with an item must not point at this computer. */
export function portable(name: string, text: string) { if (PRIVATE.test(text)) throw new Error("Remove local references from " + name); return text; }

// One write at a time per workspace. The digest check then sees every earlier save.
const queues = new Map<string, Promise<unknown>>();
function inTurn<T>(workspace: string, work: () => Promise<T>): Promise<T> {
  const run = (queues.get(workspace) ?? Promise.resolve()).catch(() => {}).then(work);
  queues.set(workspace, run.catch(() => {}));
  return run;
}

async function source(workspace: string, id: string, builtin?: LibraryRoot) {
  const found = await (await libraryResolver(workspace, id, builtin))(id);
  return found;
}
/** What an item says about itself right now. A save must name this digest. */
export async function itemDigest(workspace: string, id: string, builtin?: LibraryRoot) { return (await load(workspace, id, builtin)).digest; }

/** Read exactly the declared files of one item, checked, with paths that do not depend on where it was stored. */
async function load(workspace: string, id: string, builtin?: LibraryRoot) {
  const resolve = await libraryResolver(workspace, id, builtin), { item, root, basePath, provenance } = await resolve(id);
  const local = (file: string) => {
    const name = path.posix.relative(basePath || ".", file);
    if (!name || name.split("/").some(p => p === ".." || p === ".")) throw new Error("Only self-contained items can be copied.");
    return name;
  };
  const files = new Map<string, Buffer>();
  async function put(name: string, file: string, expected?: string) {
    if (files.has(name)) return;
    const data = await fs.readFile(file);
    if (expected && hash(data) !== expected) throw new Error("This item changed. Open it again, then retry.");
    files.set(name, data);
  }
  let digest: string, members: LibraryItem[] = [];
  if (item.kind === "style") {
    const style = await readLibraryStyle(workspace, id);
    if (!item.version || !item.path.endsWith(".json") || !style.pack || style.pack.members.some(m => m.kind === "scene" || !m.id.startsWith(item.collectionId + ":")))
      throw new Error("Only self-contained style packs can be copied.");
    members = await Promise.all(style.pack.members.map(async m => (await resolve(m.id)).item));
    for (const f of style.files) await put(local(f.role === "pack" ? f.path.slice("pack-items/".length) : f.path), f.source, f.hash);
    digest = style.digest;
  } else if (item.kind === "instruction") {
    const skill = await readLibraryInstruction(workspace, id, builtin);
    if (!item.path.endsWith(".json")) throw new Error("This skill has no version. Make a new skill from its text.");
    for (const f of skill.files) await put(local(f.path), f.source, f.hash);
    digest = skill.digest;
  } else if (item.kind === "graphic" && item.native && item.path.endsWith(".json") && path.basename(item.path) !== "template.json") {
    const file = path.join(root.path, item.path), manifest = await readGraphic(path.dirname(file), path.basename(file));
    await put(local(item.path), file);
    for (const f of manifest.files) await put(local(at(item.path, f.path)), await confined(root.path, path.join(root.path, at(item.path, f.path))), f.hash);
    digest = hash(JSON.stringify([item.id, files.get(local(item.path))!.toString("utf8"), null])); // The same one editor_library_get and the preview give.
  } else throw new Error(item.kind === "material" ? "Add this sound or picture to a video instead of copying it." : "Only styles, editable graphics and skills can be copied.");
  let covers = 0;
  const entries: Entry[] = [];
  for (const i of [item, ...members]) {
    const entry: Entry = { id: i.itemId, kind: i.kind, version: i.version!, manifest: local(i.path) };
    if (i.posterPath) {
      const file = await confined(root.path, path.join(root.path, i.posterPath)), stat = await fs.stat(file), name = path.posix.basename(i.posterPath);
      if (!stat.isFile() || stat.size > 8_000_000 || (covers += stat.size) > 32_000_000) throw new Error("Covers exceed the copy limit.");
      await put(name, file);
      entry.poster = name;
    }
    entries.push(entry);
  }
  if (item.previewPath) {
    const file = await confined(root.path, path.join(root.path, item.previewPath)), stat = await fs.stat(file);
    if (!stat.isFile() || stat.size > 24_000_000) throw new Error("The sample exceeds the 24 MB limit.");
    await put(local(item.previewPath), file);
  }
  if (item.kind === "style") {
    // Members are in this collection. Their long names become short ones.
    const manifest = JSON.parse(files.get(local(item.path))!.toString());
    for (const key of ["graphics", "instructions", "scenes"]) if (manifest[key]?.length) manifest[key] = manifest[key].map(short);
    if (manifest.entryInstruction) manifest.entryInstruction = short(manifest.entryInstruction);
    if (!item.previewPath) delete manifest.preview;
    files.set(local(item.path), Buffer.from(JSON.stringify(manifest, null, 2)));
  }
  const bundle: Bundle = { kind: item.kind as Bundle["kind"], name: item.name, version: item.version!, provenance: Object.keys(provenance).length ? provenance : undefined, entries, main: entries[0].manifest, files };
  return { item, digest, bundle };
}

const short = (ref: string) => typeof ref === "string" ? ref.split(":").at(-1)! : "";
const read = (b: Bundle, file: string) => { const data = b.files.get(file); if (!data) throw new Error("Missing item file: " + file); return JSON.parse(data.toString("utf8")); };
const write = (b: Bundle, file: string, value: unknown) => { b.files.set(file, Buffer.from(typeof value === "string" ? value : JSON.stringify(value, null, 2))); };

/** Drop files nothing refers to any more, such as the art of a removed scene. */
function tidy(b: Bundle) {
  const keep = new Set<string>();
  for (const e of b.entries) {
    keep.add(e.manifest); if (e.poster) keep.add(e.poster);
    const m = read(b, e.manifest), add = (f?: string) => { if (typeof f === "string") keep.add(at(e.manifest, f)); };
    if (e.kind === "graphic") for (const f of m.files) add(f.path);
    if (e.kind === "instruction") { add(m.entry); for (const r of [...(m.materials ?? []), ...(m.requirements ?? [])]) add(r.path); }
    if (e.kind === "style") { for (const k of ["guide", "kit", "menu", "sounds", "screenLook", "prefs", "preview"]) add(m[k]); for (const f of m.materials ?? []) add(f.path);
      if (m.sounds) { const listed = at(e.manifest, m.sounds); for (const f of read(b, listed).library?.files ?? []) keep.add(at(listed, f.path)); } }
  }
  for (const name of b.files.keys()) if (!keep.has(name)) b.files.delete(name);
}
function setVersion(b: Bundle, version: string) {
  b.version = version;
  for (const e of b.entries) { const m = read(b, e.manifest); m.version = e.version = version; write(b, e.manifest, m); }
}
/** The page shows the name already, so people edit the text without it. A file that had a title keeps one. */
function titled(name: string, value: string, old = "") {
  const matter = (t: string) => /^---\n[\s\S]*?\n---\s*/.exec(t)?.[0] ?? "", title = (t: string) => /^# ([^\n]*)/.exec(t.slice(matter(t).length).trimStart())?.[1].trim();
  const front = matter(value) || matter(old), body = value.slice(matter(value).length).trim(), own = title(body), before = title(old);
  if (own === undefined ? before === undefined : own !== before && own !== name) return front + body;
  return front + "# " + name + "\n\n" + instructionBody(body) + "\n";
}

function apply(b: Bundle, c: Changes): Pick<EditResult, "changed" | "removed" | "mentions" | "video"> {
  const changed: string[] = [], removed: string[] = [], entry = b.entries[0];
  const only = (allowed: string[]) => { for (const k of Object.keys(c)) if ((c as any)[k] !== undefined && !allowed.includes(k)) throw new Error(`A ${b.kind === "instruction" ? "skill" : b.kind} has no ${k}.`); };
  const main = read(b, b.main);
  if (c.name !== undefined) { const name = words(c.name, 100, "The name"); if (name !== main.name) changed.push("name"); main.name = b.name = name; }
  if (c.description !== undefined) { const line = c.description === "" ? "" : words(c.description, 1000, "The description"); if (line !== (main.description ?? "")) changed.push("description"); main.description = line; }
  if (b.kind === "graphic") {
    only(["name", "description", "text"]);
    if (c.text !== undefined) { main.guide = portable("the instructions", words(c.text, 100_000, "The text")); changed.push("instructions"); }
    write(b, b.main, main);
    return { changed, removed, mentions: [] };
  }
  const needs = (m: any) => {
    if (!Array.isArray(c.needs) || c.needs.length > 12) throw new Error("List up to 12 things people need.");
    const list = c.needs.map(n => words(n, 60, "Each thing people need")), ids = new Set<string>();
    const kept = (m.requirements ?? []).filter((r: any) => !(r.kind === "external" && r.required === true));
    for (const r of kept) ids.add(r.id);
    m.requirements = [...list.map(label => {
      let id = slug(label); while (ids.has(id)) id += "-2"; ids.add(id);
      return { id, kind: "external", label, required: true };
    }), ...kept];
    changed.push("what you need");
  };
  if (b.kind === "instruction") {
    only(["name", "description", "text", "needs"]);
    const file = at(b.main, main.entry), old = b.files.get(file)?.toString("utf8");
    if (c.text !== undefined) { write(b, file, portable("the instructions", titled(b.name, words(c.text, 500_000, "The text"), old))); changed.push("instructions"); }
    else if (c.name !== undefined && old) write(b, file, titled(b.name, old, old));
    if (c.needs !== undefined) needs(main);
    write(b, b.main, main);
    return { changed, removed, mentions: [] };
  }
  only(["name", "description", "category", "needs", "look", "workflow", "mix", "scenes", "sounds", "addScenes", "addSounds", "menu", "kit", "sample", "cover"]);
  if (c.category !== undefined) { if (!categories.includes(c.category)) throw new Error("Choose a category: " + categories.join(", ") + "."); main.category = c.category; changed.push("category"); }
  const guide = at(b.main, main.guide), skill = b.entries.find(e => e.id === main.entryInstruction)!, direction = read(b, skill.manifest), steps = at(skill.manifest, direction.entry);
  for (const [value, file, label] of [[c.look, guide, "look"], [c.workflow, steps, "how to edit"]] as const) {
    const old = b.files.get(file)?.toString("utf8");
    if (value !== undefined) { write(b, file, portable(label, titled(b.name, words(value, 500_000, "The " + label), old))); changed.push(label); }
    else if (c.name !== undefined && old) write(b, file, titled(b.name, old, old));
  }
  if (c.needs !== undefined) { needs(direction); write(b, skill.manifest, direction); }
  const graphics = new Map(b.entries.filter(e => e.kind === "graphic").map(e => [e.id, e])), gone: string[] = [];
  const unique = () => { const names = [...graphics.values()].map(e => read(b, e.manifest).name); if (new Set(names).size !== names.length) throw new Error("Give each scene a unique name."); };
  for (const s of c.scenes ?? []) {
    const e = graphics.get(short(s?.id)); if (!e) throw new Error("This style has no scene called " + s?.id + ".");
    const m = read(b, e.manifest);
    if (s.remove) { graphics.delete(e.id); b.entries = b.entries.filter(x => x !== e); removed.push(m.name); gone.push(e.id, m.name); continue; }
    if (s.name !== undefined) m.name = words(s.name, 100, "A scene name");
    if (s.when !== undefined) m.description = words(s.when, 240, "When to use a scene");
    write(b, e.manifest, m); changed.push("scene " + m.name);
  }
  for (const s of c.addScenes ?? []) {
    const old = [...graphics.values()].find(e => read(b, e.manifest).name === s.name);
    let id = old?.id, n = 1; if (!id) { while (b.entries.some(e => e.id === "part-" + n) || b.files.has(`part-${n}/graphic.json`)) n++; id = "part-" + n; }
    // A replaced scene gets a fresh folder. Its old picture no longer matches.
    let folder = id; while ([...b.files.keys()].some(f => f.startsWith(folder + "/"))) folder += "-new";
    const manifest = folder + "/graphic.json", e: Entry = { id, kind: "graphic", version: b.version, manifest };
    for (const f of s.files) b.files.set(folder + "/" + f.path, f.data);
    write(b, manifest, { ...s.design, id, name: words(s.name, 100, "A scene name"), description: words(s.when, 240, "When to use a scene"), tags: [s.kind], version: b.version });
    if (old) b.entries[b.entries.indexOf(old)] = e; else b.entries.push(e);
    graphics.set(id, e); changed.push("scene " + s.name);
  }
  unique();
  if (!graphics.size && (c.scenes || c.addScenes)) throw new Error("Keep at least one scene.");
  if (graphics.size > 99) throw new Error("A style can contain up to 99 scenes.");
  main.graphics = [...graphics.keys()];
  if (c.sounds?.length || c.addSounds?.length || c.mix !== undefined) {
    main.sounds ??= "sounds.json";
    const file = at(b.main, main.sounds), data = b.files.has(file) ? read(b, file) : { library: { files: [] } }, list: any[] = data.library?.files ?? [];
    data.library = { ...data.library, files: list }; data.moments ??= {};
    const called = (f: any) => f.name ?? f.id, listed = path.posix.dirname(main.sounds);
    const forget = (f: any) => { list.splice(list.indexOf(f), 1); delete data.moments[f.id]; main.materials = (main.materials ?? []).filter((m: any) => m.path !== path.posix.join(listed, f.path)); };
    for (const s of c.sounds ?? []) {
      const f = list.find(f => f.id === short(s?.id)); if (!f) throw new Error("This style has no sound called " + s?.id + ".");
      if (s.remove) { forget(f); removed.push(called(f)); gone.push(f.id); continue; }
      if (s.name !== undefined) f.name = words(s.name, 100, "A sound name");
      if (s.when !== undefined) { data.moments[f.id] = words(s.when, 160, "When to use a sound"); }
      changed.push("sound " + called(f));
    }
    for (const s of c.addSounds ?? []) {
      const name = words(s.name, 100, "A sound name"), when = words(s.when, 160, "When to use a sound"), old = list.find(f => called(f) === name);
      if (old) forget(old);
      let n = 1; while (list.some(f => f.id === "sound-" + n) || b.files.has(`sound-${n}${s.extension}`)) n++;
      const id = "sound-" + n, own = id + s.extension;
      b.files.set(at(b.main, own), s.data);
      list.push({ id, path: path.posix.relative(listed, own), name, group: s.music ? "music" : when, seconds: s.seconds }); data.moments[id] = when;
      main.materials = [...(main.materials ?? []), { role: "audio", path: own }]; changed.push("sound " + name);
    }
    if (list.length > 50) throw new Error("A style can contain up to 50 sounds.");
    if (new Set(list.map(called)).size !== list.length) throw new Error("Give each sound a unique name.");
    if (c.mix !== undefined) { if (c.mix.trim()) data.mix = portable("the song note", words(c.mix, 5000, "The song note")); else delete data.mix; changed.push("the song"); }
    write(b, file, data);
  }
  for (const [key, label] of [["menu", "scene menu"], ["kit", "colours and layout"]] as const) {
    const parts = c[key]; if (parts === undefined) continue;
    if (!parts || typeof parts !== "object" || Array.isArray(parts) || !Object.keys(parts).length) throw new Error(`Give the parts of the ${key} to change, by name.`);
    main[key] ??= key + ".json";
    const file = at(b.main, main[key]), now = new Map(Object.entries(b.files.has(file) ? read(b, file) : {}));
    for (const [name, value] of Object.entries(parts)) if (value === null) now.delete(name); else now.set(name, value);
    const text = portable("the " + key, JSON.stringify(Object.fromEntries(now), null, 2));
    if (text.length > 200_000) throw new Error(`The ${key} is too long.`);
    write(b, file, text); changed.push(label);
  }
  if (c.sample) {
    if (c.sample.length > 24_000_000) throw new Error("The sample exceeds the 24 MB limit.");
    main.preview = "preview.mp4"; b.files.set(at(b.main, "preview.mp4"), c.sample); changed.push("sample");
  }
  if (c.cover) {
    let data: Buffer, extension: string;
    if ("sceneId" in c.cover) {
      const poster = graphics.get(short(c.cover.sceneId))?.poster;
      if (!poster) throw new Error("This scene has no saved picture. Use a time in the sample instead.");
      data = b.files.get(poster)!; extension = path.posix.extname(poster);
    } else ({ data, extension } = c.cover);
    if (data.length > 8_000_000) throw new Error("The cover exceeds 8 MB.");
    entry.poster = "cover-" + hash(data).slice(0, 12) + extension; b.files.set(entry.poster, data); changed.push("cover");
  }
  write(b, b.main, main);
  // The words still name something that is gone. The author decides what to say instead.
  const mentions = [["How to edit", steps], ["The look", guide], ...(main.menu ? [["The scene menu", at(b.main, main.menu)]] : [])]
    .filter(([, f]) => gone.some(g => new RegExp("(^|[^\\w-])" + g.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "($|[^\\w-])", "i").test(b.files.get(f)?.toString("utf8") ?? ""))).map(([label]) => label);
  // The film was made before this change, so it still shows and plays the old way.
  const old = main.preview && !c.sample && (c.look !== undefined || c.kit || c.addScenes?.length || c.addSounds?.length || [...c.scenes ?? [], ...c.sounds ?? []].some(s => s.remove));
  return { changed, removed, mentions, ...(old ? { video: "old" as const } : {}) };
}

function indexOf(b: Bundle, key: string) {
  return { schema: "namicut.collection/1", id: key, version: b.version, name: b.name, ...(b.provenance ? { provenance: b.provenance } : {}),
    items: b.entries.map(e => ({ id: e.id, kind: e.kind, manifest: e.manifest, version: e.version, ...(e.poster ? { poster: e.poster } : {}) })) };
}
/** The index at the top points into the folder of the version in use. */
/** `gone`: versions taken back by Undo. The next save may clear them away. */
const live = (index: any, history: string[], last: string, gone: string[] = []) => ({ ...index, versions: true, history, last, ...(gone.length ? { gone } : {}), items: index.items.map((i: any) => ({ ...i, manifest: `versions/${index.version}/${i.manifest}` })) });
const inside = (v: string) => { if (!/^\d+\.\d+\.\d+$/.test(v)) throw new Error("Invalid saved version"); return v; };

async function publish(workspace: string, key: string, b: Bundle, previous?: Bundle) {
  tidy(b);
  let bytes = 0; for (const d of b.files.values()) { bytes += d.length; if (d.length > 64_000_000) throw new Error("Keep each file under 64 MB."); }
  if (bytes > archiveLimits.decoded || b.files.size > 1000) throw new Error("This exceeds the portable size limit. Use fewer or smaller files.");
  const packs = await privatePackDirectory(workspace, true), folder = path.join(packs, key), index = previous && JSON.parse(await fs.readFile(path.join(folder, "collection.json"), "utf8"));
  const stage = await fs.mkdtemp(path.join(packs, ".namicut-stage-"));
  async function lay(home: string, x: Bundle) {
    await fs.mkdir(home, { recursive: true });
    for (const [name, data] of x.files) {
      if (name.split("/").some(s => !s || s === "." || s === "..") || /[\\:\x00-\x1f]/.test(name)) throw new Error("Invalid item path.");
      const out = path.join(home, name); await fs.mkdir(path.dirname(out), { recursive: true }); await fs.writeFile(out, data, { flag: "wx" });
    }
    await fs.writeFile(path.join(home, "collection.json"), JSON.stringify(indexOf(x, key), null, 2), { flag: "wx" });
  }
  try {
    const fresh = path.join(stage, "versions", inside(b.version));
    await lay(fresh, b);
    const [found] = await discoverCollections({ id: "check", name: b.name, path: await fs.realpath(fresh) });
    if (found.issues.length || !b.entries.every(e => found.items.some(i => i.itemId === e.id))) throw new Error("This could not be saved: " + found.issues.join("; "));
    checkOperation();
    if (!previous) {
      await fs.writeFile(path.join(stage, "collection.json"), JSON.stringify(live(indexOf(b, key), [], b.version), null, 2), { flag: "wx" });
      await publishNewDirectory(stage, folder);
      return;
    }
    const home = path.join(folder, "versions"), history: string[] = (index.history ?? []).map(inside);
    await fs.mkdir(home, { recursive: true });
    await confined(folder, home);
    // A folder that already has the name was not made by this save. It moves aside, never away.
    const put = async (from: string, version: string) => {
      const to = path.join(home, inside(version));
      if (await fs.lstat(to).then(() => true, () => false)) await moveFile(to, `${to}-kept-${randomUUID()}`);
      await moveFile(from, to);
    };
    // An item from before versions keeps its first state too, so it can be undone.
    if (!index.versions) { await lay(path.join(stage, "first"), previous); await put(path.join(stage, "first"), previous.version); }
    await put(fresh, b.version);
    const kept = [...history, previous.version].slice(-KEEP);
    await atomic(path.join(folder, "collection.json"), live(indexOf(b, key), kept, b.version));
    // Only versions this item is known to have had.
    for (const old of new Set([...history, ...(index.gone ?? []).map(inside)])) if (old !== b.version && !kept.includes(old)) await fs.rm(path.join(home, old), { recursive: true, force: true }).catch(() => {});
  } finally { await fs.rm(stage, { recursive: true, force: true }); }
}
const keyOf = (item: LibraryItem) => item.collectionId.slice(item.rootId.length + 1);
const newId = (key: string, b: Bundle) => `private:${key}:${b.entries[0].id}`;

const EMPTY = { look: "Describe the look.", workflow: "Describe how to edit." };
function blank(kind: "style" | "instruction", name: string): Bundle {
  const version = "1.0.0", files = new Map<string, Buffer>(), direction = { schema: "namicut.instruction/1", id: "direction", version, name: name + " editing", description: "Choose scenes by purpose and replace the example content.", entry: "SKILL.md" };
  const b: Bundle = { kind, name, version, files, main: "", entries: [] };
  if (kind === "instruction") {
    b.entries = [{ id: "skill", kind, version, manifest: "instruction.json" }];
    write(b, "instruction.json", { ...direction, id: "skill", name, description: "" });
  } else {
    b.entries = [{ id: "look", kind, version, manifest: "style.json" }, { id: "direction", kind: "instruction", version, manifest: "instruction.json" }];
    write(b, "style.json", { schema: "namicut.style/1", id: "look", version, name, guide: "STYLE.md", instructions: ["direction"], entryInstruction: "direction", graphics: [] });
    write(b, "STYLE.md", EMPTY.look); write(b, "instruction.json", direction);
  }
  write(b, "SKILL.md", EMPTY.workflow); b.main = b.entries[0].manifest;
  return b;
}
export type EditRequest = { id?: string; digest?: string; kind?: "style" | "skill"; changes: Changes; /** From the draft that was shown. The app itself saves what the person typed. */ review?: string };
export type EditResult = { id?: string; kind: string; name: string; version: string; digest?: string; previousVersion?: string; changed: string[]; removed: string[]; mentions: string[]; /** The style's film no longer matches it. */ video?: "old"; files: { path: string; bytes: number }[]; bytes: number; review: string; saved: boolean };

/** `checked`: the caller must name the draft it showed. `key`: folder of a new item. `describe`: read more from the finished item. */
export function editItem<T extends object = {}>(workspace: string, r: EditRequest, save: boolean, options: { checked?: boolean; key?: string; describe?: (read: (file: string) => any, entries: { id: string; kind: string; manifest: string }[]) => T } = {}): Promise<EditResult & T> {
  const { checked = true, key: fresh, describe } = options;
  return inTurn(workspace, async () => {
    if (!r.changes || typeof r.changes !== "object" || !Object.values(r.changes).some(v => v !== undefined)) throw new Error("Say what to change.");
    const old = r.id === undefined ? undefined : await load(workspace, r.id);
    if (old) {
      if (!old.item.editable) throw new Error("This is not yours to change. Make a copy first, then edit the copy.");
      if (r.digest !== old.digest) throw new Error("This item changed since you read it. Read it again, then retry.");
    } else if (r.kind !== "skill" && r.kind !== "style") throw new Error("Give an id to change something, or kind:\"skill\" for a new skill.");
    const b = old?.bundle ?? blank(r.kind === "style" ? "style" : "instruction", words(r.changes.name, 100, "The name"));
    const before: Bundle | undefined = old && { ...b, entries: b.entries.map(e => ({ ...e })), files: new Map(b.files) };
    if (!old && r.kind === "skill") words(r.changes.text, 500_000, "The text");
    const key = old && keyOf(old.item), last = key && JSON.parse(await fs.readFile(path.join(await privatePackDirectory(workspace), key, "collection.json"), "utf8")).last;
    if (before) setVersion(b, next(last ? later(last, before.version) : before.version));
    const result = apply(b, r.changes);
    tidy(b);
    const files = [...b.files].map(([path, data]) => ({ path, bytes: data.length })).sort((x, y) => x.path < y.path ? -1 : 1);
    const review = hash(JSON.stringify([r.id, old?.digest, ...[...b.files].map(([n, d]) => [n, hash(d)]).sort((x, y) => x[0] < y[0] ? -1 : 1), b.entries]));
    const info = { kind: b.kind === "instruction" ? "skill" : b.kind, name: b.name, version: b.version, ...(before ? { previousVersion: before.version } : {}), ...result, files, bytes: files.reduce((n, f) => n + f.bytes, 0), review, ...(describe?.(file => read(b, file), b.entries) ?? {} as T) };
    const target = key ?? fresh ?? (r.kind === "skill" ? "skill-" : "style-") + randomUUID(), id = r.id ?? newId(target, b);
    if (!save) return { ...(r.id || fresh ? { id } : {}), ...info, saved: false };
    if (checked && r.review !== review) throw new Error("Draft changed. Show a fresh draft before saving.");
    await publish(workspace, target, b, before);
    return { ...info, id, digest: await itemDigest(workspace, id), saved: true };
  });
}

/** Your own copy of a style, a graphic or a skill. It starts at version 1. */
export async function copyItem(workspace: string, id: string, expectedDigest: string | undefined, name: string, builtin?: LibraryRoot) {
  const { item } = await source(workspace, id, builtin);
  if (item.kind === "instruction" && !item.path.endsWith(".json")) {
    // A plain skill file in a connected folder. The copy holds its words.
    const skill = await readLibraryInstruction(workspace, id, builtin);
    if (expectedDigest !== undefined && skill.digest !== expectedDigest) throw new Error("This item changed. Open it again before making a copy.");
    const made = await editItem(workspace, { kind: "skill", changes: { name, text: skill.text, ...(item.description ? { description: item.description } : {}) } }, true, { checked: false });
    return { id: made.id!, digest: made.digest!, name: made.name, version: made.version };
  }
  return inTurn(workspace, async () => {
    const title = words(name, 100, "The name"), { digest, bundle } = await load(workspace, id, builtin);
    if (expectedDigest !== undefined && digest !== expectedDigest) throw new Error("This item changed. Open it again before making a copy.");
    setVersion(bundle, "1.0.0"); apply(bundle, { name: title });
    const key = "copy-" + randomUUID();
    await publish(workspace, key, bundle);
    const copy = newId(key, bundle);
    return { id: copy, digest: await itemDigest(workspace, copy), name: title, version: "1.0.0" };
  });
}

/** Go back to the version before the last save. `digest`: only if that save is still the newest. */
export function undoEdit(workspace: string, id: string, digest?: string) {
  return inTurn(workspace, async () => {
    const { item } = await source(workspace, id);
    if (!item.editable) throw new Error("This item has no earlier version.");
    const folder = path.join(await privatePackDirectory(workspace), keyOf(item)), index = JSON.parse(await fs.readFile(path.join(folder, "collection.json"), "utf8"));
    const history: string[] = (index.history ?? []).map(inside), before = history.pop();
    if (!before) throw new Error("This item has no earlier version.");
    const old = JSON.parse(await fs.readFile(await confined(folder, path.join(folder, "versions", before, "collection.json")), "utf8"));
    if (digest !== undefined && await itemDigest(workspace, id) !== digest) throw new Error("This was changed again since. Nothing was undone.");
    checkOperation();
    await atomic(path.join(folder, "collection.json"), live(old, history, index.last ?? index.version, [...(index.gone ?? []), inside(index.version)]));
    return { id, name: old.name as string, version: before, digest: await itemDigest(workspace, id) };
  });
}

const MOVING = "moving.json", there = (file: string) => fs.lstat(file).then(() => true, () => false);
/** All or none. The note stays only when NamiCut stopped halfway, and then `settle` puts everything back in the library. */
async function moveAll(keys: string[], from: string, to: string, away: string) {
  const note = path.join(away, MOVING), done: string[] = [];
  await atomic(note, { keys });
  try { for (const k of keys) { await moveFile(path.join(from, k), path.join(to, k)); done.push(k); } }
  catch (e) {
    for (const k of done) await moveFile(path.join(to, k), path.join(from, k));
    await fs.rm(note, { force: true });
    throw e;
  }
  await fs.rm(note, { force: true });
}
/** False while something newer sits in a place in the library. Then the original and the note stay here until that place is free. */
async function settle(packs: string, away: string) {
  const note = path.join(away, MOVING);
  if (!await there(note)) return true;
  for (const k of await parked(away)) if (!await there(path.join(packs, k))) await moveFile(path.join(away, k), path.join(packs, k));
  if ((await parked(away)).length) return false;
  await fs.rm(note, { force: true });
  return true;
}
const parked = async (away: string) => (await fs.readdir(away)).filter(k => k !== MOVING);
const removedFolder = async (workspace: string) => confined(workspace, path.join(workspace, ".nami-editor", "removed"));
/** Take it out of My Library. Videos keep their own copies. The receipt brings it back. */
export function removeItem(workspace: string, id: string) {
  return inTurn(workspace, async () => {
    const { item } = await source(workspace, id);
    if (item.rootId !== "private") throw new Error(item.rootId === "builtin" ? "This came with NamiCut and stays." : "This is in a connected folder. Disconnect the folder instead.");
    if (item.styles.length && item.kind !== "style") throw new Error("This is part of a style. Edit the style instead.");
    const packs = await privatePackDirectory(workspace), key = keyOf(item), series = olderSeries(key)?.[1];
    const keys = series ? (await fs.readdir(packs)).filter(k => olderSeries(k)?.[1] === series) : [key];
    const receipt = `${Date.now()}-${randomUUID()}`, away = path.join(workspace, ".nami-editor", "removed", receipt);
    checkOperation();
    await fs.mkdir(away, { recursive: true });
    await removedFolder(workspace);
    await moveAll(keys, packs, away, away);
    return { id, name: item.name, receipt };
  });
}
export function restoreItem(workspace: string, receipt: string) {
  return inTurn(workspace, async () => {
    if (typeof receipt !== "string" || !/^\d{13}-[a-f0-9-]{36}$/.test(receipt)) throw new Error("Use the receipt from the removal.");
    const packs = await privatePackDirectory(workspace, true), away = path.join(await removedFolder(workspace).catch(() => { throw new Error("This can no longer be brought back."); }), receipt);
    const keys = await parked(away).catch(() => { throw new Error("This can no longer be brought back."); });
    for (const k of keys) if (await there(path.join(packs, k))) throw new Error("It is already in your library.");
    checkOperation();
    await moveAll(keys, away, packs, away);
    await fs.rm(away, { recursive: true, force: true });
    return { restored: true };
  });
}
/** When a workspace opens: finish what a sudden stop left halfway. Removed items can be brought back for a week. */
export function clearRemoved(workspace: string, now = Date.now()) {
  return inTurn(workspace, async () => {
    const folder = await removedFolder(workspace).catch(() => null);
    if (!folder) return;
    const packs = await privatePackDirectory(workspace, true);
    for (const name of await fs.readdir(folder).catch(() => [])) if (/^\d{13}-/.test(name)) {
      const settled = await settle(packs, path.join(folder, name)).catch(e => { console.warn("[library] removed items", e); return false; });
      if (settled && Number(name.slice(0, 13)) < now - 7 * 864e5) await fs.rm(path.join(folder, name), { recursive: true, force: true }).catch(() => {});
    }
  });
}
