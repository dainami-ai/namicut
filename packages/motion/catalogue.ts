import { AsyncLocalStorage } from "node:async_hooks";
import { audioFile, browseMatch, type BrowseFilters } from "./library-browse";
import { promises as fs } from "node:fs";
import path from "node:path";
import { createHash, randomUUID } from "node:crypto";
import { atomic, confined } from "../project-core/store";
import { samePath } from "../project-core/files";

export type LibraryRoot = { id: string; path: string; name: string; hidden?: boolean };
export type ItemKind = "style" | "graphic" | "scene" | "instruction" | "material";
export type LibraryItem = {
  provenance?: {author?:string;source?:string;license?:string};
  id: string; rootId: string; collectionId: string; itemId: string; name: string;
  kind: ItemKind; version?: string; description: string; tags: string[]; path: string;
  capabilities?: string[];
  inputs?: { label: string; required: boolean }[];
  styles: string[]; aspect?: string; width?: number; height?: number;
  sceneId?: string;
  /** Optional local example export. Never an input to an edit or project pin. */
  previewPath?: string;
  /** Optional still relative to the collection. It does not enter the project. */
  posterPath?: string;
  compatibility: string; native: boolean; contentPath?: string;
  /** Saved in this workspace: made here, or downloaded from the community. Connected folders have neither. */
  home?: "own" | "downloaded";
  /** Made here and complete, so the app and agents may save a new version. */
  editable?: boolean;
  /** Markdown that explains an editable graphic. */
  guide?: string;
};
export type LibraryCollection = { community?: boolean; /** Folder of the version in use. */ basePath?: string; id: string; rootId: string; name: string; description: string; path: string; tags: string[]; issues: string[]; items: LibraryItem[] };
export type LibraryListing = {
  roots: (LibraryRoot & { available: boolean; issue?: string })[];
  collections: (Omit<LibraryCollection, "items"> & { kinds: ItemKind[] })[];
  items: LibraryItem[]; total: number; nextCursor?: number;
  styles: { id: string; name: string }[];
};
export type LibraryFile = { path: string; name: string; directory: boolean; bytes: number; issue?: string };
export type LibraryFileResult = { path: string; files?: LibraryFile[]; text?: string; media?: string; mediaKind?: "image" | "audio" | "video"; issue?: string };
const slug = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const kinds: ItemKind[] = ["style", "graphic", "scene", "instruction", "material"];
const digest = (s: string) => createHash("sha256").update(s).digest("hex");
const soundDigests = new Map<string, { stamp: string; hash: string }>();
async function soundDigest(file: string, stamp: string) {
  const known = soundDigests.get(file);
  if (known?.stamp === stamp) return known.hash;
  const hash = createHash("sha256").update(await fs.readFile(file)).digest("hex");
  if (soundDigests.size > 2000) soundDigests.clear();
  soundDigests.set(file, { stamp, hash });
  return hash;
}
const configFile = (workspace: string) => path.join(workspace, ".nami-editor", "workspace.json");
const list = (v: unknown, limit = 100): string[] => Array.isArray(v) ? v.filter((x): x is string => typeof x === "string").slice(0, limit) : [];
function relative(value: string, allowEmpty = false) {
  if (typeof value !== "string" || (!value && !allowEmpty) || value.length > 4000 || value.startsWith("/") || /[\\\x00-\x1f:]/.test(value) || value.split("/").some(p => p === ".." || p === ".")) throw new Error("Choose a file inside the connected folder");
  return value;
}
async function config(workspace: string) {
  return JSON.parse(await fs.readFile(await confined(workspace, configFile(workspace)), "utf8"));
}
function rootsFrom(c: any): LibraryRoot[] {
  const known: LibraryRoot[] = c.libraryConnections || [];
  const roots = [...known];
  for (const p of c.libraryFolders || []) if (!roots.some(r => r.path === p)) roots.push({ id: digest(p), path: p, name: path.basename(p) });
  return roots;
}
export async function libraryRoots(workspace: string): Promise<LibraryRoot[]> { return rootsFrom(await config(workspace)); }
async function writeRoots(workspace: string, roots: LibraryRoot[]) {
  const c = await config(workspace);
  c.libraryConnections = roots;
  c.libraryFolders = roots.filter(r => !r.hidden).map(r => r.path);
  await atomic(configFile(workspace), c);
}
/** Only called after a UI folder choice. A relink keeps root identity and never moves source files. */
export async function connectRoot(workspace: string, folder: string, replaceId?: string) {
  const resolved = await fs.realpath(folder);
  if (!(await fs.stat(resolved)).isDirectory()) throw new Error("Choose a folder");
  const roots = await libraryRoots(workspace);
  const previous = replaceId ? roots.find(r => r.id === replaceId) : undefined;
  if (replaceId && !previous) throw new Error("Connected folder no longer exists. Refresh the library.");
  const duplicate = roots.find(r => r.path === resolved && r.id !== replaceId);
  if (previous && duplicate) throw new Error("That folder is already connected. Choose its existing entry instead.");
  const root = { id: previous?.id || duplicate?.id || randomUUID(), path: resolved, name: path.basename(resolved), hidden: false };
  await writeRoots(workspace, [...roots.filter(r => r.id !== root.id), root]);
  return root;
}
export async function updateRoot(workspace: string, id: string, action: "hide" | "show" | "disconnect") {
  const roots = await libraryRoots(workspace);
  if (!roots.some(r => r.id === id)) throw new Error("Connected folder no longer exists. Refresh the library.");
  await writeRoots(workspace, action === "disconnect" ? roots.filter(r => r.id !== id) : roots.map(r => r.id === id ? { ...r, hidden: action === "hide" } : r));
}
async function available(root: LibraryRoot) {
  if (!samePath(await fs.realpath(root.path), root.path) || !(await fs.stat(root.path)).isDirectory()) throw new Error("Folder moved or changed. Locate the folder to reconnect it.");
}
async function safe(root: LibraryRoot, name: string) {
  await available(root);
  return confined(root.path, path.join(root.path, relative(name, true)));
}
async function json(root: LibraryRoot, name: string, limit = 1_000_000): Promise<any> {
  const f = await safe(root, name), stat = await fs.stat(f);
  if (!stat.isFile() || stat.size > limit) throw new Error(`File exceeds the ${limit / 1_000_000} MB limit: ${name}`);
  return JSON.parse(await fs.readFile(f, "utf8"));
}
async function exists(root: LibraryRoot, name: string) { try { await safe(root, name); return true; } catch { return false; } }
async function children(root: LibraryRoot, name: string) {
  const result = await fs.readdir(await safe(root, name), { withFileTypes: true });
  if (result.length > 10000) throw new Error("Folder exceeds 10,000 entries. Connect a smaller folder.");
  return result.sort((a,b) => a.name.localeCompare(b.name));
}
const join = (...parts: string[]) => parts.filter(Boolean).join("/");
const attribution=(value:any)=>Object.fromEntries(["author","source","license"].flatMap(k=>typeof value?.[k]==="string"?[[k,value[k].slice(0,4000)]]:[]));
function item(c: LibraryCollection, kind: ItemKind, itemPath: string, m: any = {}, itemId = itemPath): LibraryItem {
  const native = kind === "graphic" && m.engine === "hyperframes/1" && (m.schema === "namicut.graphic/1" || path.basename(itemPath) === "template.json");
  const width = Number.isSafeInteger(m.width) && m.width > 0 ? m.width : undefined;
  const height = Number.isSafeInteger(m.height) && m.height > 0 ? m.height : undefined;
  return { ...(Object.keys(attribution(m.provenance)).length?{provenance:attribution(m.provenance)}:{}), id: `${c.id}:${itemId}`, rootId: c.rootId, collectionId: c.id, itemId, kind, path: itemPath,
    name: typeof m.name === "string" ? m.name : path.basename(path.dirname(itemPath)) || path.basename(itemPath),
    description: typeof m.description === "string" ? m.description : "", tags: list(m.tags), version: m.version,
    styles: [], width, height, aspect: width && height ? width === height ? "square" : width > height ? "landscape" : "portrait" : undefined,
    native, compatibility: native ? "Editable graphic" : kind === "graphic" ? "Source only · import or adapt before adding" : kind === "scene" ? "Scene source" : kind === "instruction" ? "Instructions for your agent" : "Readable source" };
}
/** Discovery reads metadata only. HTML, scripts and instructions are never executed. */
export async function discoverCollections(root: LibraryRoot, options?: { instructionsOnly: true; signal: AbortSignal }): Promise<LibraryCollection[]> {
  await available(root);
  const collections: LibraryCollection[] = [];
  async function discover(directory: string, output = collections) {
    options?.signal.throwIfAborted();
    const c: LibraryCollection = { id: `${root.id}:${directory || "root"}`, rootId: root.id, path: directory, name: directory ? path.basename(directory) : root.name, description: "", tags: [], issues: [], items: [] };
    const indexPath = join(directory, "collection.json");
    if (await exists(root, indexPath)) {
      try {
        const index = await json(root, indexPath, 4_000_000);
        if (index.schema !== "namicut.collection/1" || typeof index.id !== "string" || !slug.test(index.id) || !Array.isArray(index.items) || index.items.length > 10000) throw new Error("Unsupported or invalid collection index");
        if (/^[a-f0-9]{64}$/.test(index.community?.archiveHash)) c.community = true;
        // Items that are saved again and again keep each version in its own folder.
        c.basePath = c.community || index.versions === true ? join(directory, `versions/${index.version}`) : directory;
        c.id = `${root.id}:${index.id}`; c.name = String(index.name || index.id); c.description = String(index.description || ""); c.tags = list(index.tags);
        const ids = new Set<string>(), styles: { id: string; members: string[]; entry?: string }[] = [];
        const inputs = new Map<string, LibraryItem["inputs"]>();
        for (const entry of index.items) {
          options?.signal.throwIfAborted();
          try {
            if (!entry || typeof entry.id !== "string" || entry.id.length > 100 || !slug.test(entry.id) || ids.has(entry.id) || !kinds.includes(entry.kind) || typeof entry.version !== "string" || !/^\d+\.\d+\.\d+$/.test(entry.version)) throw new Error("Duplicate or invalid collection item");
            ids.add(entry.id);
            if (options?.instructionsOnly && entry.kind !== "instruction") continue;
            const manifestPath = join(directory, relative(entry.manifest));
            const m = await json(root, manifestPath);
            if (m.id !== entry.id || m.version !== entry.version) throw new Error(`Item identity differs from index: ${entry.id}`);
            if (options?.instructionsOnly && (m.schema !== "namicut.instruction/1" || typeof m.entry !== "string"))
              throw new Error("Unsupported instruction manifest");
            const i = item(c, entry.kind, manifestPath, m, entry.id);
            if (entry.kind === "material" && m.schema === "namicut.material/1") {
              // A sound or picture on its own. The item is the file, its manifest only describes it.
              i.path = join(path.posix.dirname(manifestPath) === "." ? "" : path.posix.dirname(manifestPath), relative(m.file));
              if (m.role === "music") i.tags.push("music");
            }
            if (m.schema !== `namicut.${entry.kind}/1`) { i.native = false; i.compatibility = "Unsupported format · files remain readable"; }
            if (c.items.length >= 10000) throw new Error("Collection exceeds 10,000 items including materials");
            if (i.kind === "graphic" && typeof m.guide === "string") i.guide = m.guide.slice(0, 100_000);
            c.items.push(i);
            if ((i.kind==="style" || i.kind==="graphic") && typeof entry.poster==="string" &&
                /^[a-z0-9][a-z0-9_.-]{0,160}\.(png|jpe?g|webp)$/i.test(entry.poster))
              i.posterPath=join(c.basePath,entry.poster);
            if (m.schema==="namicut.style/1" && entry.kind==="style" && typeof m.preview==="string" && /\.mp4$/i.test(m.preview)) {
              // Only accept a sibling file. libraryGet still checks the connected root and media size.
              if (!/[\\/\x00-\x1f:]/.test(m.preview) && !m.preview.startsWith("."))
                i.previewPath=path.posix.join(path.posix.dirname(manifestPath),m.preview);
            }
            const content = entry.kind === "instruction" ? m.entry : entry.kind === "style" ? m.guide : undefined;
            if (typeof content === "string") i.contentPath = join(path.posix.dirname(manifestPath) === "." ? "" : path.posix.dirname(manifestPath), relative(content));
            if (options?.instructionsOnly) continue;
            if (entry.kind === "instruction" && Array.isArray(m.requirements)) {
              inputs.set(i.id, m.requirements.slice(0,100).filter((r:any)=>r?.kind==="external" && typeof r.label==="string")
                .map((r:any)=>({label:r.label.slice(0,1000), required:r.required===true})));
            }
            if (entry.kind === "style" && typeof m.category === "string") i.tags.push(m.category.slice(0,100));
            const music = new Set<string>();
            if (entry.kind==="style" && typeof m.sounds==="string") {
              try {
                const sounds=path.posix.join(path.posix.dirname(manifestPath),relative(m.sounds));
                const files=(await json(root,sounds)).library?.files;
                if(Array.isArray(files))for(const f of files.slice(0,500))if(f?.group==="music")
                  music.add(path.posix.join(path.posix.dirname(sounds),relative(f.path)));
              } catch { /* Full validation runs when opening the style. */ }
            }
            for (const material of Array.isArray(m.materials) ? m.materials.slice(0,1000) : []) {
              if (!material || typeof material.path !== "string") continue;
              const materialPath = join(path.posix.dirname(manifestPath) === "." ? "" : path.posix.dirname(manifestPath),relative(material.path));
              const existing = c.items.find(x=>x.kind==="material" && x.path===materialPath);
              if (existing) { if (entry.kind === "style" && !existing.styles.includes(i.id)) existing.styles.push(i.id); continue; }
              if (c.items.length >= 10000) throw new Error("Collection exceeds 10,000 items including materials");
              const asset = item(c,"material",materialPath,{name:path.posix.basename(materialPath),description:material.role || "Supporting material"});
              if (entry.kind === "style") asset.styles=[i.id];
              if (music.has(materialPath) || material.role==="music" || material.group==="music" || /(^|\/)(music|songs)\//i.test(materialPath)) asset.tags.push("music");
              c.items.push(asset);
            }
            if (entry.kind === "style") styles.push({ id: i.id, entry:m.entryInstruction, members: [...list(m.graphics,10000), ...list(m.scenes,10000), ...list(m.instructions,10000)] });
          } catch (error) { c.issues.push(error instanceof Error ? error.message : String(error)); }
        }
        // Portable walkthroughs have one companion scene in the same immutable collection.
        // Keep the link even in the instruction-only scan, without loading graphic files.
        if (!c.issues.length && /^pack-[a-f0-9]{20}-v[1-9]\d{0,5}$/.test(index.id)) {
          const skill = c.items.find(i => i.kind === "instruction" && i.itemId === "walkthrough");
          const scenes = index.items.filter((row: any) => row.kind === "scene");
          if (skill && scenes.length === 1 && scenes[0].id === "demo" && scenes[0].version === skill.version)
            skill.sceneId = c.id + ":demo";
        }
        for (const s of styles) for (const i of c.items) {
          if (s.members.includes(i.itemId) || s.members.includes(index.id+":"+i.itemId)) i.styles.push(s.id);
          if (i.id===s.id && typeof s.entry==="string") {
            const req=inputs.get(s.entry.includes(":") ? root.id+":"+s.entry : c.id+":"+s.entry);
            if (req?.length) i.inputs=req;
          }
        }
        if (root.id === "private") {
          const styles = index.items.filter((e: any) => e?.kind === "style").length;
          const editable = !c.community && !c.issues.length && !index.items.some((e: any) => e?.kind === "scene" || e?.kind === "material") && (styles === 1 || index.items.length === 1);
          for (const i of c.items) { i.home = c.community ? "downloaded" : "own"; if (editable && (i.kind === "style" || !styles)) i.editable = true; }
        }
      } catch (error) { c.issues.push(error instanceof Error ? error.message : String(error)); }
      output.push(c); return true;
    }
    for (const [file,kind] of [["graphic.json","graphic"],["template.json","graphic"],["STYLE.md","style"],["SKILL.md","instruction"]] as const) {
      if (options?.instructionsOnly && kind !== "instruction") continue;
      const name = join(directory, file);
      if (!await exists(root, name)) continue;
      try { c.items.push(item(c, kind, name, file.endsWith(".json") ? await json(root, name) : { name:c.name })); }
      catch (error) { c.issues.push(error instanceof Error ? error.message : String(error)); }
    }
    if (c.items.some(i => i.kind === "style")) {
      const compositions = join(directory,"graphics/compositions");
      if (await exists(root, compositions)) for (const e of await children(root, compositions)) if (e.isFile() && e.name.endsWith(".html")) {
        const i = item(c,"graphic",join(compositions,e.name),{ name:e.name.replace(/\.html$/, "") });
        i.styles = c.items.filter(i=>i.kind==="style").map(i=>i.id); c.items.push(i);
      }
    }
    if (c.items.length || c.issues.length) { output.push(c); return true; }
    return false;
  }
  const indexed = await exists(root,"collection.json");
  await discover("");
  if (!indexed) {
    // Bound file pressure and preserve directory order for duplicate IDs.
    const folders=(await children(root,"")).filter(e=>e.isDirectory() && !e.name.startsWith("."));
    for (let start=0;start<folders.length;start+=8) {
      const batch=await Promise.all(folders.slice(start,start+8).map(async e=>{
        const found:LibraryCollection[]=[];
        await discover(e.name,found);
        return found;
      }));
      collections.push(...batch.flat());
    }
    for (const base of [".claude/skills", "motion-styles"]) if (await exists(root,base)) {
      for (const e of await children(root,base)) if (e.isDirectory() && !e.name.startsWith(".")) await discover(join(base,e.name));
    }
  }
  if (!collections.length) collections.push({ id:`${root.id}:root`, rootId:root.id, path:"", name:root.name, description:"", tags:[], issues:[], items:[] });
  const seen = new Set<string>();
  for (const c of collections) { if (seen.has(c.id)) { c.issues.push("Duplicate collection identity. Give each collection a unique ID."); const oldId = c.id; c.id += `:${c.path}`; for (const i of c.items) { i.collectionId=c.id; i.id=`${c.id}:${i.itemId}`; i.styles=i.styles.map(id=>id.startsWith(`${oldId}:`)?`${c.id}${id.slice(oldId.length)}`:id); } } seen.add(c.id); }
  return collections;
}
// The app supplies its own read-only skills directory, never a path from a tool request.
// Keep it out of the user's connected folders and all writable destination grants.
export function bundledSkills(directory: string): LibraryRoot {
  return { id: "builtin", name: "NamiCut Essentials", path: directory };
}

// Private packs are workspace-owned. They never grant write access to a connected folder.
export async function privatePackDirectory(workspace: string, create = false) {
  const root = await confined(workspace, path.join(workspace, ".nami-editor"));
  const directory = path.join(root, "packs");
  if (create) await fs.mkdir(directory, { recursive: true });
  if ((await fs.lstat(directory)).isSymbolicLink()) throw new Error("Private packs need a local workspace folder.");
  return confined(root, directory);
}

export async function readableRoots(workspace: string, builtin?: LibraryRoot) {
  const roots = await libraryRoots(workspace);
  const local = await privatePackDirectory(workspace).catch(() => null);
  if (local) roots.unshift({ id: "private", name: "Private packs", path: local });
  return builtin ? [builtin, ...roots.filter(root => root.id !== builtin.id)] : roots;
}

/** A save before 0.16 made one folder per version. */
export const olderSeries = (key: string) => /^((?:style|pack)-[a-f0-9]{20})-v([1-9]\d{0,5})$/.exec(key);

// Only UI browsing can share discovery. Writes, agent reads, pinning and media
// validation still resolve the current approved roots and files independently.
type Entry = { stamp?:number; pending:Promise<LibraryCollection[]>; until:number };
const browsing = new AsyncLocalStorage<{entries:Map<string,Entry>; refresh:()=>void}>();
let entries = new Map<string,Entry>();
export function invalidateBrowser() { entries = new Map(); }
export function browseLibrary<T>(refresh:()=>void, read:()=>Promise<T>) {
  return browsing.run({entries,refresh},read);
}

async function browseRoot(root:LibraryRoot) {
  const ctx = browsing.getStore();
  if (!ctx) return discoverCollections(root);
  // A pack can arrive from outside the app between two opens.
  const stamp=root.id==="private" ? (await fs.stat(root.path)).mtimeMs : undefined;
  const key = JSON.stringify(root);
  const hit = ctx.entries.get(key);
  if (hit && hit.stamp===stamp && hit.until > Date.now()) return hit.pending;
  const entry:Entry = {stamp,pending:discoverCollections(root),until:Infinity};
  ctx.entries.set(key,entry);
  entry.pending.then(()=>{entry.until=Date.now()+30_000;},()=>{
    if (ctx.entries.get(key)===entry) ctx.entries.delete(key);
  });
  return entry.pending;
}

// A sleeping network drive must not hold local cards hostage. Notify the
// browser once the same scan finishes rather than starting a second scan.
async function readRoot(root:LibraryRoot) {
  if (!root.hidden) return browseRoot(root);
  await available(root);
  return [];
}
async function scanRoot(root:LibraryRoot) {
  const ctx=browsing.getStore();
  const work=readRoot(root);
  if (!ctx || root.id==="private" || root.id==="builtin" || root.hidden) return work;
  let timer:ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([work,new Promise<never>((_,reject)=>{
      timer=setTimeout(()=>{
        reject(Error("Still loading this folder."));
        work.then(()=>{if(entries===ctx.entries)ctx.refresh();},()=>{});
      },150);
    })]);
  } finally { clearTimeout(timer); }
}

async function catalogue(workspace: string, builtin?: LibraryRoot) {
  const roots: LibraryListing["roots"] = [], collections: LibraryCollection[] = [];
  const sources = await readableRoots(workspace,builtin);
  const scans = await Promise.allSettled(sources.map(scanRoot));
  scans.forEach((result,i)=>{
    const root = sources[i];
    if (result.status==="fulfilled") {
      collections.push(...result.value);
      if (root!==builtin && root.id!=="private") roots.push({...root,available:true});
    } else {
      if (root===builtin) throw result.reason;
      const error=result.reason;
      roots.push({...root,available:false,issue:`Folder unavailable. Locate it or download its files from cloud storage, then retry. ${error instanceof Error ? error.message : ""}`});
    }
  });
  // Earlier apps saved every version as its own folder. Only the newest is shown.
  const newest = new Map<string, number>(), series = (c: LibraryCollection) => c.rootId === "private" ? olderSeries(c.id.slice("private:".length)) : null;
  for (const c of collections) { const s = series(c); if (s) newest.set(s[1], Math.max(newest.get(s[1]) ?? 0, Number(s[2]))); }
  const all = collections.filter(c => { const s = series(c); return !s || Number(s[2]) === newest.get(s[1]); }).flatMap(c=>c.items).sort((a,b)=>kinds.indexOf(a.kind)-kinds.indexOf(b.kind)||a.name.localeCompare(b.name,undefined,{numeric:true}));
  return { roots, collections, all };
}

export async function matchingStyles(workspace:string, ref:{itemId:string;collectionId:string}) {
  const {collections,roots}=await catalogue(workspace);
  const items=collections.flatMap(c=>c.items.filter(i=>i.kind==="style" && i.itemId===ref.itemId &&
    i.collectionId.slice(i.rootId.length+1)===ref.collectionId));
  return {items,unavailable:roots.some(r=>!r.available)||collections.some(c=>c.issues.length)};
}

/** Parts may use a short name. A pinned style stores collection/item IDs without a local root. */
export async function resolveLibraryGraphicId(workspace: string, ref: string, styleId?: string, collectionId?: string) {
  if (typeof ref !== "string" || !ref.trim()) throw new Error("Choose a graphic ID from editor_library_list.");
  if (ref.includes(":")) {
    const { item } = await resolveLibraryItem(workspace, ref);
    if (item.kind !== "graphic") throw new Error("Choose a graphic, not a style or scene.");
    return item.id;
  }
  const { all } = await catalogue(workspace);
  const matches = all.filter(i => i.kind === "graphic" &&
    (i.itemId === ref || i.name.toLowerCase() === ref.toLowerCase()) &&
    (!collectionId || i.collectionId === `${i.rootId}:${collectionId}`) &&
    (!styleId || i.styles.some(id => id === styleId || id === `${i.collectionId}:${styleId}`)));
  if (!matches.length) throw new Error(`No matching graphic "${ref}" in this selection. Choose a full ID from editor_library_list with kind "graphic".`);
  if (matches.length > 1) throw new Error(`Ambiguous graphic "${ref}". Choose a full ID from editor_library_list, such as ${matches.slice(0, 4).map(i => i.id).join(", ")}.`);
  return matches[0].id;
}

// Only suggest instructions after a literal miss. Treat connected tags as data.
function taskMatcher(search: string) {
  const words = (s: string): string[] => s.normalize("NFKC").toLowerCase().replace(/[’']/g, "").match(/[\p{L}\p{N}]+/gu) ?? [];
  const requests = search.split(/[.,;!?\n]|\b(?:but|instead)\b/i).map(words)
    .filter(tokens => !tokens.some(t => /^(no|not|dont|wont|never|without|skip|avoid|preserve|leave|disable|exclude)$/.test(t)))
    .filter(tokens => !tokens.includes("keep") || tokens.at(-1) === "visible")
    .map(tokens => " " + tokens.join(" ") + " ");
  return (label: string) => {
    const phrase = words(label).join(" ");
    if (!phrase || phrase === "skill" || phrase === "style") return false;
    return requests.some(request => request.includes(" " + phrase + " ") ||
      (/[a-z]{4}$/.test(phrase) && !phrase.endsWith("s") && request.includes(" " + phrase + "s ")));
  };
}

// Enrich the listing only. A linked graphic can explain a style even if an older
// manifest has no description. Never read a guide, project file or HTML for search.
function describeStyles(all: LibraryItem[]) {
  const members = new Map<string, LibraryItem[]>();
  for (const item of all) {
    if (item.kind !== "scene" && item.kind !== "graphic") continue;
    for (const id of item.styles) {
      if (!members.has(id)) members.set(id, []);
      members.get(id)!.push(item);
    }
  }
  const index = new Map<LibraryItem, string>();
  for (const style of all) {
    if (style.kind !== "style") continue;
    const parts = members.get(style.id) || [];
    const formats = new Set(parts.map(part => part.aspect).filter(Boolean));
    if (!style.aspect && formats.size === 1) style.aspect = [...formats][0];
    const text = [style, ...parts].map(i => [i.name, i.description, ...i.tags].join(" ")).join(" ").toLowerCase();
    const capabilities: string[] = [];
    if (/\b(screen recordings?|screencasts?|screen capture)\b/.test(text)) capabilities.push("screen recording");
    if (/\b(apps?|software|product|interface|signup|dashboard)\b/.test(text) &&
        /\b(flows?|steps?|walkthroughs?|interactions?|demos?|tutorials?)\b/.test(text))
      capabilities.push("product walkthrough", "app demo", "software tutorial");
    if (/\b(transitions?|wipes?)\b/.test(text)) capabilities.push("transitions");
    if (/\b(mockups?|mock-ups?)\b/.test(text)) capabilities.push("mockups");
    if (style.aspect) capabilities.push(style.aspect);
    if (style.aspect === "portrait") capabilities.push("vertical");
    if (style.aspect === "landscape") capabilities.push("horizontal", "widescreen");
    if (capabilities.length) style.capabilities = capabilities;
    index.set(style, [text, ...capabilities].join(" "));
  }
  return index;
}

export async function listLibrary(workspace: string, query: BrowseFilters & { query?: string; kind?: string; itemIds?: string[]; audio?: boolean; styleId?: string; aspect?: string; collectionId?: string; cursor?: number; limit?: number } = {}, builtin?: LibraryRoot): Promise<LibraryListing> {
  const { roots, collections, all } = await catalogue(workspace, builtin);
  const search = String(query.query || "").trim().toLocaleLowerCase();
  const styleText = search && (!query.kind || query.kind === "style") ? describeStyles(all) : new Map<LibraryItem, string>();
  const included = Array.isArray(query.itemIds) ? new Set(query.itemIds) : undefined;
  const scoped = all.filter(i => browseMatch(i,query) && (!included || included.has(i.id)) &&
    (query.audio === undefined || (i.kind === "material" && audioFile(i) === query.audio)) && (!query.kind || i.kind === query.kind) &&
    (!query.styleId || i.id === query.styleId || i.styles.includes(query.styleId)) &&
    (!query.aspect || i.aspect === query.aspect) && (!query.collectionId || i.collectionId === query.collectionId));
  let matches = scoped.filter(i => !search || `${i.name} ${i.description} ${i.tags.join(" ")}`.toLocaleLowerCase().includes(search));
  if (!matches.length && search && search.length <= 1000 && (!query.kind || query.kind === "style")) {
    const words = search.match(/[\p{L}\p{N}]+/gu) || [];
    const mentions = taskMatcher(search);
    matches = scoped.filter(i => {
      const text = styleText.get(i);
      if (!text) return false;
      return text.includes(search) || i.capabilities?.some(mentions) ||
        (words.length > 1 && words.every(word => word.length > 1 && text.includes(word)));
    });
  }
  if (!matches.length && search && search.length <= 1000 && (!query.kind || query.kind === "instruction")) {
    const mentions = taskMatcher(search);
    matches = scoped.filter(i => i.kind === "instruction" && (mentions(i.name) || i.tags.some(mentions)));
  }
  // Styles carry their own copy of a shared sound. List it once, from its own pack when there is one.
  if (query.section === "assets" && !query.includeParts && !query.styleId && !query.collectionId) {
    const copies = new Set<LibraryItem>(), folders = await readableRoots(workspace, builtin), alike = new Map<string, { i: LibraryItem; file: string; stamp: string }[]>();
    for (const i of matches.filter(audioFile)) {
      const file = path.join(folders.find(r => r.id === i.rootId)!.path, i.path), stat = await fs.stat(file).catch(() => null);
      if (!stat) continue;
      const key = `${path.posix.basename(i.path)}:${stat.size}`;
      alike.set(key, [...(alike.get(key) ?? []), { i, file, stamp: `${stat.size}:${stat.mtimeMs}` }]);
    }
    // Only files with the same name and size are read, to be sure they are the same sound.
    for (const group of alike.values()) if (group.length > 1) {
      const first = new Map<string, LibraryItem>();
      for (const { i, file, stamp } of group) {
        const key = await soundDigest(file, stamp).catch(() => i.id), known = first.get(key);
        if (!known || known.styles.length && !i.styles.length) { if (known) copies.add(known); first.set(key, i); }
        else copies.add(i);
      }
    }
    matches = matches.filter(i => !copies.has(i));
  }
  const cursor = Number.isSafeInteger(query.cursor) && query.cursor! >= 0 ? query.cursor! : 0;
  const limit = Number.isSafeInteger(query.limit) ? Math.min(200,Math.max(1,query.limit!)) : 50;
  return { roots, collections:collections.map(({items,...c})=>({...c,kinds:[...new Set(items.map(i=>i.kind))]})), items:matches.slice(cursor,cursor+limit), total:matches.length, nextCursor:cursor+limit<matches.length?cursor+limit:undefined, styles:all.filter(i=>i.kind==="style").map(i=>({id:i.id,name:i.name})) };
}
export async function readLibraryFile(workspace: string, rootId: string, name = "", builtin?: LibraryRoot): Promise<LibraryFileResult> {
  const root = (await readableRoots(workspace, builtin)).find(r=>r.id===rootId);
  if (!root) throw new Error("Connect this folder before opening its files");
  const file = await safe(root,name), stat = await fs.stat(file);
  if (stat.isDirectory()) {
    const entries = await children(root,name), files: LibraryFile[] = [];
    for (const e of entries) {
      if ([".git", ".nami-editor", "node_modules"].includes(e.name) || e.name.startsWith(".namicut-")) continue;
      const relativePath=join(name,e.name);
      try { const s=await fs.stat(await safe(root,relativePath)); files.push({path:relativePath,name:e.name,directory:s.isDirectory(),bytes:s.size}); }
      catch { files.push({path:relativePath,name:e.name,directory:false,bytes:0,issue:"Unavailable or outside this connected folder"}); }
    }
    return {path:name,files};
  }
  if (!stat.isFile()) throw new Error("Only regular files can be opened");
  const ext = path.extname(file).toLowerCase();
  if (/\.(md|txt|json|html|css|js|ts|jsx|tsx|svg|csv|yaml|yml)$/i.test(ext) || !ext) {
    if (stat.size > 1_000_000) return {path:name,issue:"Text exceeds the 1 MB preview limit. Open it in your own editor."};
    return {path:name,text:await fs.readFile(file,"utf8")};
  }
  const media: Record<string,[string,"image"|"audio"|"video"]>={".png":["image/png","image"],".jpg":["image/jpeg","image"],".jpeg":["image/jpeg","image"],".webp":["image/webp","image"],".wav":["audio/wav","audio"],".m4a":["audio/mp4","audio"],".mp3":["audio/mpeg","audio"],".mp4":["video/mp4","video"]};
  // Only a declared local style sample can exceed the ordinary preview cap.
  const film = ext === ".mp4" && stat.size > 8_000_000 && stat.size <= 24_000_000 &&
    (await discoverCollections(root)).some(c=>c.items.some(i=>i.kind==="style" && i.previewPath===name));
  if (media[ext] && (stat.size <= 8_000_000 || film)) return {path:name,media:`data:${media[ext][0]};base64,${(await fs.readFile(file)).toString("base64")}`,mediaKind:media[ext][1]};
  return {path:name,issue:"This file has no built-in preview. It remains in your connected folder."};
}

/** Resolve against today's approved connections; a renderer item ID is not a path grant. */
export async function resolveLibraryItem(workspace: string, id: string, builtin?: LibraryRoot) {
  const {item,root,file,provenance}=await (await libraryResolver(workspace, id, builtin))(id);
  return {item,root,file,provenance};
}

// Resolve a complete style against a single discovery of the approved root.
export async function libraryResolver(workspace: string, id: string, builtin?: LibraryRoot) {
  if (typeof id !== "string") throw new Error("Choose a library item");
  const root=(await readableRoots(workspace, builtin)).find(r=>id.startsWith(`${r.id}:`) && !r.hidden);
  if (!root) throw new Error("Reconnect this folder to use its items");
  const collections = await browseRoot(root);
  return async (id: string) => {
    const collection = collections.find(c => c.items.some(i => i.id === id));
    const item = collection?.items.find(i => i.id === id);
    if (!collection || !item) throw new Error("Library item changed or is no longer available. Refresh the library.");
    const file = join(collection.path, "collection.json");
    const index = await exists(root, file) ? await json(root, file, 4_000_000) : null;
    const provenance = { ...attribution(index?.provenance), ...item.provenance };
    return { collectionPath:collection.path, basePath:collection.basePath ?? collection.path, item: Object.keys(provenance).length ? { ...item, provenance } : item, root, file: await safe(root, item.path), provenance };
  };
}
