import { promises as fs } from "node:fs";
import path from "node:path";
import { Motion, ticks, uid } from "../project-core/index";
import { loadGraphic, readGraphic } from "./portable-graphic";
import { atomic, confined } from "../project-core/store";
import { connectRoot, libraryRoots } from "./catalogue";
export type LibraryTemplate = {
  id: string;
  name: string;
  description: string;
  directory: string;
  version: string;
  format?: "graphic";
};
export type Library = {
  path: string;
  issue?: string;
  templates: LibraryTemplate[];
  guides: { name: string; text: string }[];
};
const mime: Record<string, string> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".svg": "image/svg+xml",
  ".woff2": "font/woff2",
  ".woff": "font/woff",
  ".ttf": "font/ttf",
};
export async function scanLibrary(folder: string): Promise<Library> {
  const root = await fs.realpath(folder);
  const entries = await fs.readdir(root, { withFileTypes: true });
  const dirs = [
    root,
    ...entries
      .filter((e) => e.isDirectory() && !e.name.startsWith("."))
      .slice(0, 100)
      .map((e) => path.join(root, e.name)),
  ];
  const templates: LibraryTemplate[] = [];
  const guides: Library["guides"] = [];
  for (const d of dirs) {
    try {
      if (await fs.stat(path.join(d, "graphic.json")).then(() => true, () => false)) {
        const m = await readGraphic(d);
        templates.push({ id: `folder:${Buffer.from(d).toString("base64url")}`, name: m.name,
          description: "Editable graphic", directory: d, version: m.version, format: "graphic" });
        continue;
      }
      const file = await confined(root, path.join(d, "template.json"));
      const m = JSON.parse(await fs.readFile(file, "utf8"));
      if (m.engine !== "hyperframes/1") continue;
      await confined(d, path.resolve(d, m.entry || "index.html"));
      templates.push({
        id: `folder:${Buffer.from(d).toString("base64url")}`,
        name: String(m.name || path.basename(d)),
        description: String(m.description || "Connected workspace template"),
        directory: d,
        version: String(m.version || "1.0.0"),
      });
    } catch {
      /* Other folders are not motion templates. */
    }
  }
  for (const name of [
    "brand.md",
    "BRAND.md",
    "frame.md",
    "design.md",
    "usage.md",
  ]) {
    try {
      const file = await confined(root, path.join(root, name));
      const stat = await fs.stat(file);
      if (stat.size <= 100000)
        guides.push({ name, text: await fs.readFile(file, "utf8") });
    } catch {
      /* Optional guidance. */
    }
  }
  return { path: root, templates, guides };
}
async function replaceAsync(
  text: string,
  re: RegExp,
  fn: (...args: any[]) => Promise<string>,
) {
  const matches = [...text.matchAll(re)];
  const values = await Promise.all(matches.map((m) => fn(...m)));
  for (let i = matches.length - 1; i >= 0; i--) {
    const m = matches[i];
    text =
      text.slice(0, m.index) + values[i] + text.slice(m.index! + m[0].length);
  }
  return text;
}
export async function loadTemplate(t: LibraryTemplate, destination?: string): Promise<Motion> {
  if (t.format === "graphic") {
    if (!destination) throw new Error("Choose a project or preview destination for this graphic");
    return loadGraphic(t.directory, destination);
  }
  const raw = JSON.parse(
    await fs.readFile(
      await confined(t.directory, path.join(t.directory, "template.json")),
      "utf8",
    ),
  );
  let bytes = 0;
  async function local(reference: string) {
    if (/^(data:|https?:|\/\/)/i.test(reference))
      throw new Error("Template dependencies must be local relative files");
    const file = await confined(
      t.directory,
      path.resolve(t.directory, reference),
    );
    const data = await fs.readFile(file);
    bytes += data.length;
    if (bytes > 8_000_000)
      throw new Error("Template exceeds the 8 MB development limit");
    return { file, data };
  }
  async function inlineCSS(css: string) {
    return replaceAsync(
      css,
      /url\(\s*['"]?([^)'"\s]+)['"]?\s*\)/g,
      async (full, ref) => {
        if (ref.startsWith("data:")) return full;
        const { file, data } = await local(ref);
        const type = mime[path.extname(file).toLowerCase()];
        if (!type) throw new Error("Unsupported template asset");
        return `url("data:${type};base64,${data.toString("base64")}")`;
      },
    );
  }
  let source = (await local(raw.entry || "index.html")).data.toString("utf8");
  source = await replaceAsync(
    source,
    /<script\b[^>]*\bsrc=["']([^"']+)["'][^>]*>\s*<\/script>/gi,
    async (_full, ref) =>
      `<script>${(await local(ref)).data.toString("utf8").replace(/<\/script/gi, "<\\/script")}</script>`,
  );
  source = await replaceAsync(
    source,
    /<link\b[^>]*\bhref=["']([^"']+\.css)["'][^>]*>/gi,
    async (_full, ref) =>
      `<style>${await inlineCSS((await local(ref)).data.toString("utf8"))}</style>`,
  );
  source = await replaceAsync(
    source,
    /<img\b([^>]*?)\bsrc=["']([^"']+)["']([^>]*)>/gi,
    async (full, before, ref, after) => {
      if (ref.startsWith("data:")) return full;
      const { file, data } = await local(ref);
      const type = mime[path.extname(file).toLowerCase()];
      if (!type) throw new Error("Unsupported image type");
      return `<img ${before}src="data:${type};base64,${data.toString("base64")}"${after}>`;
    },
  );
  source = await inlineCSS(source);
  return {
    id: uid(),
    name: t.name,
    engine: "hyperframes/1",
    revision: 1,
    source,
    templateId: t.id,
    templateVersion: t.version,
    parameters: raw.parameters || {},
    duration: ticks(raw.durationSeconds || 5),
  };
}
export async function connectLibrary(root: string, folder: string) {
  const lib = await scanLibrary(folder);
  await connectRoot(root, folder);
  return lib;
}
export async function readLibraries(root: string) {
  if (!root) return [];
  try {
    return await Promise.all((await libraryRoots(root)).filter(r => !r.hidden).map(async r => {
      try {
        if (await fs.realpath(r.path) !== r.path) throw new Error("Folder changed");
        return await scanLibrary(r.path);
      } catch { return {path:r.path, templates:[], guides:[], issue:"Folder unavailable. Locate it in My Library."}; }
    }));
  } catch {
    return [];
  }
}

/** Preserve the legacy inline format while publishing only a validated, complete item. */
export async function saveInlineTemplate(motion: Motion, parent: string, beforePublish: () => void) {
  if (motion.engine !== "hyperframes/1" || /nami-(?:motion|media):|file:\/\//i.test(motion.source))
    throw new Error("This graphic has unresolved project resources. Import its editable source and retry.");
  parent = await fs.realpath(parent);
  const stage = await fs.mkdtemp(path.join(parent, ".namicut-save-"));
  const directory = path.join(parent, `graphic-${uid()}`);
  let claimed = false, published = false;
  try {
    await fs.writeFile(path.join(stage, "index.html"), motion.source);
    await fs.writeFile(path.join(stage, "template.json"), JSON.stringify({name:motion.name,engine:motion.engine,version:"1.0.0",entry:"index.html",parameters:motion.parameters,durationSeconds:motion.duration/1e6}));
    await loadTemplate({id:"validation",name:motion.name,description:"",directory:stage,version:"1.0.0"});
    beforePublish();
    await fs.mkdir(directory); claimed = true;
    await fs.rename(stage,directory); published = true;
    return directory;
  } finally {
    if (!published) {
      await fs.rm(stage,{recursive:true,force:true});
      if (claimed) await fs.rm(directory,{recursive:true,force:true});
    }
  }
}
