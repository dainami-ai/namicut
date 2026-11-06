import { promises as fs } from "node:fs";
import path from "node:path";
import { Motion, ticks, uid } from "../project-core/index";
import { atomic, confined } from "../project-core/store";
export type LibraryTemplate = {
  id: string;
  name: string;
  description: string;
  directory: string;
  version: string;
};
export type Library = {
  path: string;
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
export async function loadTemplate(t: LibraryTemplate): Promise<Motion> {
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
  const lib = await scanLibrary(folder),
    file = path.join(root, ".nami-editor", "workspace.json");
  const cfg = JSON.parse(await fs.readFile(file, "utf8"));
  cfg.libraryFolders = [...new Set([...(cfg.libraryFolders || []), lib.path])];
  await atomic(file, cfg);
  return lib;
}
export async function readLibraries(root: string) {
  if (!root) return [];
  try {
    const cfg = JSON.parse(
      await fs.readFile(
        path.join(root, ".nami-editor", "workspace.json"),
        "utf8",
      ),
    );
    const results = await Promise.allSettled(
      (cfg.libraryFolders || []).map(scanLibrary),
    );
    return results
      .filter(
        (r): r is PromiseFulfilledResult<Library> => r.status === "fulfilled",
      )
      .map((r) => r.value);
  } catch {
    return [];
  }
}
