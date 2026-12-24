import { promises as fs, createReadStream, constants } from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { parseHTML } from "linkedom";
import { type Motion, uid } from "../project-core/index";
import { atomic, confined } from "../project-core/store";
import { loadSourcePackage, packageAsset, validateVariables, type Variable } from "./source-package";

export type GraphicManifest = {
  schema: "namicut.graphic/1"; id: string; version: string; name: string;
  engine: "hyperframes/1"; entry: string; width: number; height: number; duration: number;
  provenance?: {author?:string;source?:string;license?:string};
  parameters: Motion["parameters"]; variables: Variable[];
  files: { path: string; hash: string; bytes: number }[];
};
const textFile = /\.(html|css|js|json)$/i;
const hash = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");
function relative(value: unknown): asserts value is string {
  if (typeof value !== "string" || !value || value.length > 1000 || value.startsWith("/") || /[\\\x00-\x1f:?#]/.test(value) || value.split("/").some(p => !p || p === "." || p === ".." || p.startsWith(".")))
    throw new Error("Invalid portable graphic path");
}
async function fileHash(file: string) {
  const h = createHash("sha256");
  for await (const chunk of createReadStream(file)) h.update(chunk);
  return h.digest("hex");
}
function aborted(signal?: AbortSignal) { if (signal?.aborted) throw new Error("Save cancelled"); }
function validateManifest(m: GraphicManifest) {
  if (!m || m.schema !== "namicut.graphic/1" || m.engine !== "hyperframes/1") throw new Error("Unsupported graphic format or runtime");
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(m.id) || !/^\d+\.\d+\.\d+$/.test(m.version) || typeof m.name !== "string" || !m.name.trim()) throw new Error("Invalid graphic identity");
  relative(m.entry);
  if (![m.width, m.height, m.duration].every(n => Number.isSafeInteger(n) && n > 0)) throw new Error("Invalid graphic dimensions or duration");
  if (!Array.isArray(m.files) || !m.files.length || m.files.length > 1500) throw new Error("Invalid graphic dependency list");
  const names = new Set<string>(); let bytes = 0;
  for (const f of m.files) {
    relative(f.path);
    if (names.has(f.path) || f.path === "graphic.json" || !/^[a-f0-9]{64}$/.test(f.hash) || !Number.isSafeInteger(f.bytes) || f.bytes < 0 || f.bytes > (textFile.test(f.path) ? 8_000_000 : 2_000_000_000)) throw new Error("Invalid graphic dependency");
    names.add(f.path); bytes += f.bytes;
  }
  if (bytes > 5_000_000_000 || !names.has(m.entry)) throw new Error("Graphic entry missing or dependencies exceed 5 GB");
  if (!Array.isArray(m.variables) || m.variables.length > 200 || m.variables.some(v => !v || typeof v.id !== "string" || !["string", "number", "boolean", "color", "enum", "image"].includes(v.type)) || new Set(m.variables.map(v => v.id)).size !== m.variables.length) throw new Error("Invalid graphic variables");
  if (!m.parameters || typeof m.parameters !== "object" || Array.isArray(m.parameters)) throw new Error("Invalid graphic values");
  validateVariables(m.variables, m.parameters);
}

/** Validate every enumerated dependency before compilation. Missing files never publish a partial item. */
export async function readGraphic(folder: string, filename = "graphic.json"): Promise<GraphicManifest> {
  const file = await confined(folder, path.join(folder, filename));
  if ((await fs.stat(file)).size > 1_000_000) throw new Error("Graphic manifest exceeds 1 MB");
  const m: GraphicManifest = JSON.parse(await fs.readFile(file, "utf8"));
  validateManifest(m);
  for (const f of m.files) {
    let actual: string;
    try { actual = await confined(folder, path.join(folder, f.path)); }
    catch { throw new Error(`Missing or inaccessible graphic dependency: ${f.path}. Locate it, then retry.`); }
    if (!(await fs.stat(actual)).isFile() || (await fs.stat(actual)).size !== f.bytes || await fileHash(actual) !== f.hash) throw new Error(`Graphic dependency changed: ${f.path}. Save a new version instead of modifying a published package.`);
  }
  return m;
}

export async function loadGraphic(folder: string, destination: string, filename = "graphic.json"): Promise<Motion> {
  const directory = await fs.realpath(folder), manifest = await readGraphic(directory, filename);
  // Compile only a verified copy of the enumerated files. Siblings in the library
  // are never visible to recursive dependency discovery.
  await fs.mkdir(destination, { recursive: true });
  const input = await fs.mkdtemp(path.join(destination, ".graphic-import-"));
  let motion: Motion | undefined;
  try {
    for (const f of manifest.files) {
      const target = path.join(input, f.path);
      await fs.mkdir(path.dirname(target), { recursive: true });
      await fs.copyFile(await confined(directory, path.join(directory, f.path)), target, constants.COPYFILE_EXCL);
      if ((await fs.stat(target)).size !== f.bytes || await fileHash(target) !== f.hash) throw new Error(`Graphic dependency changed during import: ${f.path}`);
    }
    motion = await loadSourcePackage({ entry: path.join(input, manifest.entry), projectRoot: input, destination,
      roots: [{ id: "graphic", name: manifest.name, path: input }], variables: manifest.parameters, duration: manifest.duration });
    if (JSON.stringify(motion.package!.variables) !== JSON.stringify(manifest.variables)) throw new Error("Graphic variable declarations differ from its manifest");
    // Pinning rewrites relative URLs to include this import's unique package ID.
    // Keep the verified library identity for matching, never for checking stored bytes.
    const originals = new Map(manifest.files.map(f => [f.path, f.hash]));
    const files = motion.package!.files.map(file => {
      const libraryHash = originals.get(file.path);
      return libraryHash && libraryHash !== file.hash ? { ...file, libraryHash } : file;
    });
    const pkg = { ...motion.package!, files, ...(manifest.provenance?{provenance:manifest.provenance}:{}), originalRoot: directory, originalEntry: path.join(directory, manifest.entry),
      sourceId: createHash("sha256").update(JSON.stringify([directory, manifest.entry])).digest("hex") };
    await atomic(path.join(destination, "motion-sources", pkg.id, "manifest.json"), pkg);
    return { ...motion, name: manifest.name, templateId: manifest.id, templateVersion: manifest.version, package: pkg };
  } catch (error) {
    if (motion) await fs.rm(path.join(destination, "motion-sources", motion.package!.id), { recursive: true, force: true });
    throw error;
  } finally {
    await fs.rm(input, { recursive: true, force: true });
  }
}

/** Save from the pinned snapshot, never from the mutable original folder or compiled project URLs. */
export async function saveGraphic(options: {
  motion: Motion; projectRoot: string; parent: string; values?: "current" | "source"; signal?: AbortSignal; beforePublish?: () => void;
}): Promise<{ directory: string; manifest: GraphicManifest }> {
  const { motion, signal } = options, pkg = motion.package;
  if (!pkg) throw new Error("A portable graphic needs editable file-backed source");
  if (motion.engine !== "hyperframes/1") throw new Error("Unsupported graphic runtime");
  if (pkg.files.some(f => /\.(mp4|webm|mov)$/i.test(f.path))) throw new Error("This graphic contains footage. Use replacement-media slots in a scene template; footage is not bundled into a reusable graphic.");
  aborted(signal);
  const parent = await fs.realpath(options.parent);
  const id = `graphic-${uid()}`, directory = path.join(parent, id), stage = await fs.mkdtemp(path.join(parent, ".namicut-save-"));
  let claimed = false, published = false;
  try {
    const wrapper = pkg.targetId ? "__namicut_entry.html" : undefined;
    const sourceFiles = pkg.files.filter(f => f.path !== wrapper);
    const alreadyRooted = sourceFiles.every(f => f.path.startsWith("source/"));
    const paths = new Map(pkg.files.map(f => { relative(f.path); return [f.path, f.path === wrapper ? "index.html" : `source/${alreadyRooted ? f.path.slice(7) : f.path}`]; }));
    if (new Set(paths.values()).size !== paths.size) throw new Error("Graphic dependency paths conflict");
    function resolve(ref: string, from: string) {
      const uri = ref.match(/^nami-motion:\/\/asset\/([^/]+)\/(.+)$/);
      if (uri) {
        if (uri[1] !== pkg!.id) throw new Error("Graphic references another project's resource");
        ref = uri[2].split("/").map(decodeURIComponent).join("/");
        if (!paths.has(ref)) throw new Error(`Missing pinned dependency: ${ref}`);
        return ref;
      }
      const sibling = path.posix.normalize(path.posix.join(path.posix.dirname(from), ref));
      return paths.has(sibling) ? sibling : paths.has(ref) ? ref : undefined;
    }
    function value(v: string | number | boolean, from = pkg!.entry) {
      if (typeof v !== "string") return v;
      const resolved = resolve(v, from);
      return resolved ? paths.get(resolved)! : v;
    }
    const variables = pkg.variables.map(v => ({ ...v, ...(v.default === undefined ? {} : { default: value(v.default) }) }));
    const parameters = options.values === "source"
      ? Object.fromEntries(variables.filter(v => v.default !== undefined).map(v => [v.id, v.default!]))
      : Object.fromEntries(Object.entries(motion.parameters).map(([k, v]) => [k, value(v)]));
    validateVariables(variables, parameters);
    const files: GraphicManifest["files"] = [];
    let width = 0, height = 0;
    for (const f of pkg.files) {
      aborted(signal);
      const original = await packageAsset(options.projectRoot, [pkg], pkg.id, f.path), out = paths.get(f.path)!;
      const target = path.join(stage, out); await fs.mkdir(path.dirname(target), { recursive: true });
      if (textFile.test(f.path)) {
        const bytes = await fs.readFile(original);
        if (bytes.length !== f.bytes || hash(bytes) !== f.hash) throw new Error(`Pinned source changed: ${f.path}. Update the project source, then retry saving.`);
        let text = bytes.toString("utf8");
        const doc = /\.html$/i.test(f.path) ? parseHTML(text).document : undefined;
        const declarations = doc?.documentElement.getAttribute("data-composition-variables");
        if (f.path === pkg.entry) {
          const root = doc?.querySelector("template")?.content.querySelector("[data-composition-id]") || doc?.querySelector("[data-composition-id]");
          width = Number(root?.getAttribute("data-width") || 1920); height = Number(root?.getAttribute("data-height") || 1080);
        }
        // Literal references follow the same conventions as the source-package loader.
        text = text.replace(/(["'(])([^"'()\s]+)(?=["')])/g, (whole, quote: string, ref: string) => {
          const resolved = resolve(ref, f.path);
          return resolved ? quote + path.posix.relative(path.posix.dirname(out), paths.get(resolved)!) : whole;
        });
        if (doc) {
          const rewritten = parseHTML(text).document;
          if (declarations) rewritten.documentElement.setAttribute("data-composition-variables", JSON.stringify(JSON.parse(declarations).map((v: Variable) => ({ ...v, ...(v.default === undefined ? {} : { default: value(v.default, f.path) }) }))));
          for (const mount of rewritten.querySelectorAll("[data-variable-values]")) {
            const oldValues = JSON.parse(mount.getAttribute("data-variable-values") || "{}");
            mount.setAttribute("data-variable-values", JSON.stringify(Object.fromEntries(Object.entries(oldValues).map(([k, v]) => [k, value(v as string, f.path)]))));
          }
          text = rewritten.toString();
        }
        if (/nami-(?:motion|media):|file:\/\//i.test(text)) throw new Error(`Unresolved project-local resource in ${f.path}`);
        await fs.writeFile(target, text, { flag: "wx" });
      } else {
        await fs.copyFile(original, target, constants.COPYFILE_EXCL | constants.COPYFILE_FICLONE);
        if ((await fs.stat(target)).size !== f.bytes || await fileHash(target) !== f.hash) throw new Error(`Pinned dependency changed: ${f.path}`);
      }
      files.push({ path: out, hash: await fileHash(target), bytes: (await fs.stat(target)).size });
    }
    const manifest: GraphicManifest = { ...(pkg.provenance?{provenance:pkg.provenance}:{}), schema: "namicut.graphic/1", id, version: "1.0.0", name: motion.name,
      engine: "hyperframes/1", entry: paths.get(pkg.entry)!, width, height, duration: motion.duration, parameters, variables, files };
    validateManifest(manifest);
    await fs.writeFile(path.join(stage, "graphic.json"), JSON.stringify(manifest, null, 2), { flag: "wx" });
    // Load back before publication. Validation cache never becomes part of the reusable package.
    const validation = path.join(stage, ".validate");
    await loadGraphic(stage, validation);
    await fs.rm(validation, { recursive: true, force: true });
    aborted(signal);
    options.beforePublish?.();
    await fs.mkdir(directory); claimed = true; // Exclusive reservation: never replace another folder.
    await fs.rename(stage, directory); published = true;
    return { directory, manifest };
  } finally {
    if (!published) {
      await fs.rm(stage, { recursive: true, force: true });
      if (claimed) await fs.rm(directory, { recursive: true, force: true });
    }
  }
}
