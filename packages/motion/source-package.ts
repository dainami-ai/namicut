import { promises as fs, createReadStream, constants } from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { parseHTML } from "linkedom";
import { approvedFile, type AssetRoot } from "../project-core/asset-roots";
import { atomic, confined } from "../project-core/store";
import { ticks, uid, type Motion } from "../project-core/index";

export type Variable = { id: string; type: string; label?: string; default?: string | number | boolean; options?: { value: string; label?: string }[] };
export type SourcePackage = {
  provenance?: {author?:string;source?:string;license?:string};
  id: string; sourceId?:string; entry: string; originalEntry: string; originalRoot: string;
  targetId?: string; variables: Variable[];
  files: { path: string; hash: string; bytes: number }[];
  scripts: Record<string, string>;
  /** Names that only appeared as script strings and matched no file; kept so authors can see what was skipped. */
  skipped?: string[];
};
const extensions = /\.(?:html|css|js|png|jpe?g|webp|svg|woff2?|ttf|otf|mp4|webm|mov|mp3|wav|m4a|ogg|json)$/i;
const textFile = /\.(?:html|css|js|json)$/i;
const encode = (s: string) => s.split("/").map(encodeURIComponent).join("/");
const json = (v: unknown) => JSON.stringify(v).replace(/</g, "\\u003c");
/** Hard-link our own immutable copy when the disk allows it; otherwise copy it (network and cloud drives such as Nami Cloud
 * cannot hard-link). An existing target (EEXIST) still reaches the caller. */
async function linkOrCopy(from: string, to: string) {
  try { await fs.link(from, to); }
  catch (error: any) { if (error.code === "EEXIST") throw error; await fs.copyFile(from, to, constants.COPYFILE_EXCL); }
}
const imageFile = /\.(?:png|jpe?g|webp|svg)$/i;
const VARIABLE_TYPES = ["string", "number", "boolean", "color", "enum", "image"];
/** An image a graphic can show: a relative path inside the graphic, or (before pinning) a project image `asset:<id>`. */
function validImage(key: string, value: string, assetRefs: boolean) {
  if (assetRefs && /^asset:[A-Za-z0-9_-]{1,100}$/.test(value)) return;
  if (!value || value.length > 1000 || path.posix.isAbsolute(value) || /^[a-z][a-z0-9+.-]*:/i.test(value) || value.includes("\\") || value.split("/").some(p => !p || p === "." || p === ".."))
    throw new Error(`${key} must be an image inside the graphic`);
  if (!imageFile.test(value)) throw new Error(`${key} must be an image (png, jpg, webp or svg)`);
}
export function validateVariables(declarations: Variable[], values: Motion["parameters"], options: { assetRefs?: boolean } = {}) {
  for (const [key, value] of Object.entries(values)) {
    const d = declarations.find(d => d.id === key);
    if (!d) throw new Error(`Unknown component variable: ${key}`);
    if ((d.type === "number" && (typeof value !== "number" || !Number.isFinite(value))) ||
        (d.type === "boolean" && typeof value !== "boolean") ||
        (!["number", "boolean"].includes(d.type) && typeof value !== "string"))
      throw new Error(`Variable ${key} must be ${d.type}`);
    if (d.type === "enum" && !d.options?.some(o => o.value === value)) throw new Error(`Invalid option for ${key}`);
    if (d.type === "color" && !/^#(?:[\da-f]{3}|[\da-f]{4}|[\da-f]{6}|[\da-f]{8})$/i.test(String(value))) throw new Error(`Invalid colour for ${key}`);
    if (d.type === "image") validImage(key, String(value), !!options.assetRefs);
  }
}

/** Copy chosen project images (`asset:<id>`) into the graphic's own pinned files, so it keeps rendering without the original. */
export async function pinProjectImages(m: Motion, parameters: Motion["parameters"], destination: string,
  assetFile: (id: string) => Promise<{ file: string; kind: string }>): Promise<{ motion: Motion; parameters: Motion["parameters"] }> {
  const refs = Object.entries(parameters).filter(([key, v]) => typeof v === "string" && v.startsWith("asset:") && m.package?.variables.some(d => d.id === key && d.type === "image"));
  if (!refs.length || !m.package) return { motion: m, parameters };
  validateVariables(m.package.variables, parameters, { assetRefs: true });
  const pkg = structuredClone(m.package), out = { ...parameters };
  const directory = await confined(destination, path.join(destination, "motion-sources", pkg.id));
  for (const [key, value] of refs) {
    const id = String(value).slice(6), asset = await assetFile(id);
    const ext = path.extname(asset.file).toLowerCase();
    if (asset.kind !== "image" || !imageFile.test(ext)) throw new Error(`${key} must be an image (png, jpg, webp or svg)`);
    const relative = `materials/${id}${ext === ".jpeg" ? ".jpg" : ext}`;
    if (!pkg.files.some(f => f.path === relative)) {
      const stat = await fs.stat(asset.file);
      if (!stat.isFile() || stat.size > 200_000_000) throw new Error(`${key}: image is missing or larger than 200 MB`);
      const target = path.join(directory, relative), temp = `${target}.${uid()}.tmp`;
      await fs.mkdir(path.dirname(target), { recursive: true });
      try {
        await fs.copyFile(asset.file, temp, constants.COPYFILE_EXCL | constants.COPYFILE_FICLONE);
        const digest = createHash("sha256"); for await (const chunk of createReadStream(temp)) digest.update(chunk);
        try { await linkOrCopy(temp, target); } catch (error: any) { if (error.code !== "EEXIST") throw error; }
        pkg.files.push({ path: relative, hash: digest.digest("hex"), bytes: (await fs.stat(temp)).size });
      } finally { await fs.rm(temp, { force: true }); }
    }
    out[key] = relative;
  }
  return { motion: { ...m, package: pkg }, parameters: out };
}

/** The length a source file declares (index.html mount, else component root, else 5 s), read without pinning.
 * Template components can be baked at any length; a plain root fixes its own. */
export async function declaredDuration(options: { entry: string; projectRoot: string; roots: AssetRoot[] }) {
  const origin = await fs.realpath(path.resolve(options.projectRoot));
  const entryFile = await approvedFile(options.roots, options.entry);
  const entry = path.relative(origin, entryFile).split(path.sep).join("/");
  const doc = parseHTML(await fs.readFile(entryFile, "utf8")).document;
  const template = doc.querySelector("template");
  const root = template?.content.querySelector("[data-composition-id]") || doc.querySelector("[data-composition-id]");
  if (!root) throw new Error("Component needs a data-composition-id root");
  let mount: Element | undefined;
  if (entry !== "index.html") {
    try {
      const index = parseHTML(await fs.readFile(await approvedFile(options.roots, path.join(origin, "index.html")), "utf8")).document;
      mount = [...index.querySelectorAll("[data-composition-src]")].find(el => el.getAttribute("data-composition-src") === entry);
    } catch (error) { if (String(error).includes("Folder access required")) throw error; }
  }
  const duration = ticks(Number(mount?.getAttribute("data-duration") || root.getAttribute("data-duration") || 5));
  if (!Number.isSafeInteger(duration) || duration <= 0) throw new Error("Invalid component duration");
  return { duration, adjustable: !!template };
}

/** Snapshot first; the compiler only sees the project-owned snapshot, never arbitrary source paths.
 * Local scripts remain editable project content, not bundled product dependencies.
 */
export async function loadSourcePackage(options: {
  entry: string; projectRoot: string; destination: string; roots: AssetRoot[];
  variables?: Motion["parameters"]; duration?: number; scripts?: Record<string, string>;
}): Promise<Motion> {
  const requestedRoot=path.resolve(options.projectRoot), origin = await fs.realpath(requestedRoot);
  const logical=path.relative(requestedRoot,path.resolve(options.entry));
  const entry = (logical.startsWith("../") || path.isAbsolute(logical) ? path.relative(origin,await approvedFile(options.roots,options.entry)) : logical).split(path.sep).join("/");
  if (entry.startsWith("../") || path.isAbsolute(entry)) throw new Error("Entry must be inside the declared project root");
  const entryFile=await approvedFile(options.roots, options.entry);
  if((await fs.stat(entryFile)).size>8_000_000)throw new Error("Composition entry exceeds 8 MB");
  const source = await fs.readFile(entryFile, "utf8");
  const doc = parseHTML(source).document;
  const declarations: Variable[] = JSON.parse(doc.documentElement.getAttribute("data-composition-variables") || "[]");
  if(!Array.isArray(declarations)||declarations.length>200||declarations.some(d=>!d||typeof d.id!=="string"||!VARIABLE_TYPES.includes(d.type)))throw new Error("Unsupported component variable declarations");
  const params = Object.fromEntries(declarations.filter(v => v.default !== undefined).map(v => [v.id, v.default!])) as Motion["parameters"];
  let sharedHead="", mount:Element | undefined;
  if(entry!=="index.html") {
    try {
      const index=await approvedFile(options.roots,path.join(origin,"index.html"));
      if((await fs.stat(index)).size>8_000_000)throw new Error("Composition index exceeds 8 MB");
      const parent=parseHTML(await fs.readFile(index,"utf8")).document;
      sharedHead=parent.head?.innerHTML || "";
      mount=[...parent.querySelectorAll("[data-composition-src]")].find(el=>el.getAttribute("data-composition-src")===entry);
      const values=JSON.parse(mount?.getAttribute("data-variable-values") || "{}");
      Object.assign(params,Object.fromEntries(Object.entries(values).filter(([key])=>declarations.some(d=>d.id===key))));
    } catch(error) {if(String(error).includes("Folder access required")||String(error).includes("exceeds 8 MB"))throw error;}
  }
  Object.assign(params, options.variables || {});
  validateVariables(declarations, params);
  const template = doc.querySelector("template");
  const root = template?.content.querySelector("[data-composition-id]") || doc.querySelector("[data-composition-id]");
  if (!root) throw new Error("Component needs a data-composition-id root");
  const duration = options.duration ?? ticks(Number(mount?.getAttribute("data-duration") || root.getAttribute("data-duration") || 5));
  if (!Number.isSafeInteger(duration) || duration <= 0) throw new Error("Invalid component duration");
  const id = uid(), dir = path.join(options.destination, "motion-sources", id);
  await fs.mkdir(dir, { recursive: true });
  const files = new Map<string, SourcePackage["files"][number]>();
  const pending = new Set<string>();
  const urlMap = new Map<string, string>();
  const scripts = options.scripts || {};
  const skipped = new Set<string>();
  let total = 0;
  const exists = async (relative: string) => {
    if (relative.startsWith("../") || path.isAbsolute(relative)) return false;
    try { return (await fs.stat(path.join(origin, relative))).isFile(); } catch { return false; }
  };
  let index: string[] | undefined;
  /** Media files in the composition folder whose path ends with `name` (bounded walk, no hidden or dependency folders). */
  async function namedFiles(name: string) {
    if (!index) {
      index = [];
      const walk = async (folder: string, depth: number) => {
        if (depth > 6 || index!.length > 5000) return;
        for (const entry of await fs.readdir(path.join(origin, folder), { withFileTypes: true }).catch(() => [])) {
          if (entry.name.startsWith(".") || entry.name === "node_modules") continue;
          const child = folder ? `${folder}/${entry.name}` : entry.name;
          if (entry.isDirectory()) await walk(child, depth + 1);
          else if (entry.isFile() && extensions.test(entry.name) && !textFile.test(entry.name)) index!.push(child);
        }
      };
      await walk("", 0);
    }
    const suffix = "/" + name.replace(/^\.\//, "");
    return index.filter(file => ("/" + file).endsWith(suffix)).slice(0, 50);
  }
  async function pin(relative: string, actual?: string, provided?:string): Promise<void> {
    relative = path.normalize(relative).split(path.sep).join("/");
    if (relative.startsWith("../") || path.isAbsolute(relative) || /(^|\/)(\.|\.git|\.env)(\/|$)/.test(relative))
      throw new Error(`Dependency escapes project root: ${relative}`);
    if (pending.has(relative)) return;
    pending.add(relative);
    if (pending.size > 1500) throw new Error("Composition exceeds 1500 dependencies");
    const real = await approvedFile(options.roots, actual || path.resolve(origin, relative));
    const stat = await fs.stat(real);
    if (stat.size > 2_000_000_000 || (textFile.test(relative) && stat.size > 8_000_000)) throw new Error(`Dependency too large: ${relative}`);
    total += stat.size;
    if (total > 5_000_000_000) throw new Error("Composition dependencies exceed 5 GB");
    const target = path.join(dir, relative);
    await fs.mkdir(path.dirname(target), { recursive: true });
    if (!textFile.test(relative)) {
      const blobs=path.join(options.destination,"motion-assets");
      await fs.mkdir(blobs,{recursive:true});
      const temporary=path.join(blobs,uid()+".tmp");
      try {
        await fs.copyFile(real,temporary,constants.COPYFILE_EXCL | constants.COPYFILE_FICLONE);
        const after=await fs.stat(real);
        if(after.size!==stat.size||after.mtimeMs!==stat.mtimeMs||after.ino!==stat.ino)throw new Error(`Source changed while importing: ${relative}. Retry once it finishes updating.`);
        const digest=createHash("sha256");for await(const chunk of createReadStream(temporary))digest.update(chunk);
        const hash=digest.digest("hex"),blob=path.join(blobs,hash);
        try {await linkOrCopy(temporary,blob);}catch(error:any){if(error.code!=="EEXIST")throw error;}
        // Link only to our own immutable copy, never to original media.
        await linkOrCopy(blob,target);
        files.set(relative,{path:relative,bytes:stat.size,hash});
      } finally {await fs.rm(temporary,{force:true});}
      return;
    }
    let data = provided===undefined ? await fs.readFile(real) : Buffer.from(provided);
    if (textFile.test(relative)) {
      let text = data.toString("utf8");
      for (const [url, local] of Object.entries(scripts)) {
        if (!/^https:\/\//.test(url)) throw new Error("Script mappings require exact HTTPS URLs");
        if (text.includes(url)) {
          const alias = `vendor/${createHash("sha256").update(url).digest("hex")}.js`;
          await pin(alias, local);
          text = text.split(url).join(path.posix.relative(path.posix.dirname(relative), alias));
        }
      }
      // Include literal JS-selected assets as well as HTML/CSS dependencies. Markup attributes, url() and
      // declared variable values must exist; any other quoted "name.ext" may just be a label or a name the
      // script joins onto a folder at runtime, so a missing one is skipped with a warning instead of failing.
      const quoted = [...text.matchAll(/(["'])([a-zA-Z0-9_./:@%+~ -]+\.(?:html|css|js|png|jpe?g|webp|svg|woff2?|ttf|otf|mp4|webm|mov|mp3|wav|m4a|ogg|json))\1/gi)].map(m => m[2]);
      const required = new Set([...text.matchAll(/url\(\s*(["']?)([^"'()\s]+)\1\s*\)/gi)].map(m => m[2]));
      if (/\.css$/i.test(relative)) for (const ref of quoted) required.add(ref);
      if(/\.html$/i.test(relative)) {
        const parsed=parseHTML(text).document;
        for(const node of parsed.querySelectorAll('*')) for (const attr of [...node.attributes]) {
          const value = attr.value.trim();
          if (["src", "href", "xlink:href", "poster", "data-composition-src"].includes(attr.name) && extensions.test(value)) required.add(value);
        }
        for(const node of parsed.querySelectorAll('[data-variable-values]')){
          for(const v of Object.values(JSON.parse(node.getAttribute('data-variable-values') || '{}')))if(typeof v==='string'&&extensions.test(v))required.add(v);
        }
      }
      const refs = new Set([...quoted, ...required]);
      for (const ref of refs) {
        if (/^(data:|#)/.test(ref)) continue;
        if (/^(?:[a-z]+:|\/\/)/i.test(ref)) throw new Error(`Remote dependency blocked: ${ref}. Supply an exact local script mapping or a local asset.`);
        const sibling = path.posix.normalize(path.posix.join(path.posix.dirname(relative), ref));
        let resolved = sibling;
        // HTML templates commonly use project-root assets. CSS always resolves relative to its own file.
        if (!/\.css$/i.test(relative)) {
          try { await fs.access(path.join(origin, sibling)); }
          catch { resolved = ref; }
        }
        if (!required.has(ref) && !pending.has(resolved) && !(await exists(resolved))) {
          // A bare name the script joins onto a folder ("assets/" + name): pin the files it names so the
          // runtime resolver can serve them. Nothing to pin means it was only a label.
          const matches = textFile.test(ref) ? [] : await namedFiles(ref);
          for (const match of matches) if (!pending.has(match)) await pin(match);
          if (!matches.length) skipped.add(ref);
          continue;
        }
        // Mapped vendor references already have a pinned target.
        if (!pending.has(resolved)) await pin(resolved);
        urlMap.set(ref, resolved);
        if(!textFile.test(resolved)) {
          const escaped=ref.replace(/[.*+?^${}()|[\]\\]/g,"\\$&");
          text=text.replace(new RegExp(`(["'(])${escaped}(?=["')])`,"g"),`$1nami-motion://asset/${id}/${encode(resolved)}`);
        }
      }
      data = Buffer.from(text);
    }
    await fs.writeFile(target, data, { flag: "wx" });
    files.set(relative, { path: relative, bytes: data.length, hash: createHash("sha256").update(data).digest("hex") });
  }
  try {
    await pin(entry);
    // Variable-selected assets are not necessarily literal attributes in the source.
    for (const value of Object.values(params)) if (typeof value === "string" && extensions.test(value)) await pin(value);
    let compilerEntry = entry;
    const targetId = template ? root.getAttribute("data-composition-id")! : undefined;
    if (template) {
      compilerEntry = "__namicut_entry.html";
      const scriptTags = Object.entries(scripts).filter(([url])=>!sharedHead.includes(url)).map(([url]) => `<script src="vendor/${createHash("sha256").update(url).digest("hex")}.js"></script>`).join("");
      for (const [url, local] of Object.entries(scripts)) await pin(`vendor/${createHash("sha256").update(url).digest("hex")}.js`, local);
      const shell = `<!doctype html><html><head>${sharedHead}${scriptTags}</head><body><div data-composition-id="namicut-root" data-width="${Number(root.getAttribute("data-width") || 1920)}" data-height="${Number(root.getAttribute("data-height") || 1080)}" data-duration="${duration / 1e6}"><div data-composition-id="${targetId!.replace(/["<>]/g, "")}" data-composition-src="${entry}" data-start="0" data-duration="${duration / 1e6}" data-variable-values='${json(params).replace(/&/g,"&amp;").replace(/'/g,"&#39;")}'></div></div></body></html>`;
      await pin(compilerEntry,options.entry,shell);
    }
    const { bundleToSingleHtml } = await import("@hyperframes/core/compiler");
    let compiled = await bundleToSingleHtml(dir, { entryFile: compilerEntry, runtime: "placeholder", inlineAssets: false, staticGuard: false });
    // Rebase pinned resources including JS-created image/media URLs. Compiler owns sub-composition scoping.
    const resourcePaths = [...files.keys()].filter(f => !/\.(html|css|js|json)$/i.test(f));
    for (const ref of [...resourcePaths, ...urlMap.keys()].sort((a,b) => b.length-a.length)) {
      const target = files.has(ref) ? ref : urlMap.get(ref)!;
      if (!resourcePaths.includes(target)) continue;
      const escaped = ref.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      compiled = compiled.replace(new RegExp(`(["'(])${escaped}(?=["')])`, "g"), `$1nami-motion://asset/${id}/${encode(target)}`);
    }
    // Keep the shared engine out of saved clip source. Inject it at the compiler's original bootstrap position.
    compiled=compiled.replace(/<script\b[^>]*data-hyperframes-preview-runtime[^>]*>[\s\S]*?<\/script>/gi,"<!--namicut-runtime-->");
    const assembled = parseHTML(compiled).document;
    if ([...assembled.querySelectorAll("script[src],link[href]")].some(e => e.getAttribute("src") || e.getAttribute("href")))
      throw new Error("Unresolved script/stylesheet dependency. Use local classic scripts and stylesheets.");
    const sourceId=createHash("sha256").update(JSON.stringify([origin,entry])).digest("hex");
    const manifest: SourcePackage = { id, sourceId, entry, originalEntry: options.entry, originalRoot: origin, targetId, variables: declarations, files: [...files.values()], scripts, ...(skipped.size ? { skipped: [...skipped].sort() } : {}) };
    if (skipped.size) console.warn(`Composition ${entry}: skipped names that match no file: ${[...skipped].join(", ")}`);
    await atomic(path.join(dir, "manifest.json"), manifest);
    return { id: uid(), name: path.basename(entry, ".html"), engine: "hyperframes/1", revision: 1, source: compiled, parameters: params, duration, package: manifest };
  } catch (error) { await fs.rm(dir, { recursive: true, force: true }); throw error; }
}

export async function packageAsset(projectRoot: string, packages: SourcePackage[], id: string, relative: string) {
  const pkg = packages.find(p => p.id === id);
  if (!pkg?.files.some(f => f.path === relative)) throw new Error("Resource is not in the pinned composition manifest");
  if (!/^[a-zA-Z0-9-]+$/.test(id)) throw new Error("Invalid package identity");
  const directory=await confined(projectRoot,path.join(projectRoot,"motion-sources",id));
  return confined(directory, path.join(directory, relative));
}

/** Add explicitly selected media without rereading or silently updating existing source files.
 * Old manifests and undo states keep their original dependency set. */
export async function pinVariableAssets(m:Motion, parameters:Motion["parameters"], destination:string, roots:AssetRoot[]):Promise<Motion> {
  if(!m.package)return {...m,parameters};
  const pkg=structuredClone(m.package);
  for(const value of Object.values(parameters)) {
    if(typeof value!=="string"||!extensions.test(value)||pkg.files.some(f=>f.path===value))continue;
    if(textFile.test(value))throw new Error("Variable-selected code/JSON files must be declared in the component source");
    if(path.isAbsolute(value)||value.split(/[\\/]/).includes("..")||/^[a-z]+:/i.test(value))throw new Error("Media variables must use a relative path inside the approved component project");
    const original=await approvedFile(roots,path.join(pkg.originalRoot,value));
    const directory=await confined(destination,path.join(destination,"motion-sources",pkg.id));
    const target=path.join(directory,value);
    await fs.mkdir(path.dirname(target),{recursive:true});
    await confined(directory,path.dirname(target));
    const stat=await fs.stat(original);if(stat.size>2_000_000_000)throw new Error("Variable media exceeds 2 GB");
    const temp=target+"."+uid()+".tmp";
    try {
      await fs.copyFile(original,temp,constants.COPYFILE_EXCL|constants.COPYFILE_FICLONE);
      const digest=createHash("sha256");for await(const chunk of createReadStream(temp))digest.update(chunk);
      const hash=digest.digest("hex");
      try {await linkOrCopy(temp,target);}catch(error:any){
        if(error.code!=="EEXIST")throw error;
        const existing=createHash("sha256");for await(const chunk of createReadStream(await confined(directory,target)))existing.update(chunk);
        if(existing.digest("hex")!==hash)throw new Error(`Pinned media already has a different version: ${value}. Update the component source explicitly.`);
      }
      pkg.files.push({path:value,hash,bytes:(await fs.stat(temp)).size});
    } finally {await fs.rm(temp,{force:true});}
  }
  return {...m,parameters,package:pkg};
}
