import { promises as fs } from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { confined } from "../project-core/store";

export const styleParts = ["Sample", "Look", "Scenes", "Sounds", "Instructions", "What you need"] as const;
export type StylePart = typeof styleParts[number];
export type StyleCheck = { id: string; name: string; parts: { part: StylePart; detail: string; problems: string[] }[]; ok: boolean };
const reserved = ["menu", "kit", "sounds", "collection"];

/** The six things a starter style needs before it can be offered. Reads files only, never runs them. */
export async function checkStyles(folder: string): Promise<StyleCheck[]> {
  const root = await fs.realpath(folder);
  const read = async (name: unknown) => {
    if (typeof name !== "string" || !name || path.isAbsolute(name) || name.split(/[\\/]/).includes("..")) throw new Error("A file name is missing or points outside the pack");
    const file = await confined(root, path.join(root, name)).catch(() => { throw new Error(`${name} is missing`); });
    const data = await fs.readFile(file).catch(() => { throw new Error(`${name} is missing`); });
    if (!data.length) throw new Error(`${name} is empty`);
    return data;
  };
  const json = async (name: unknown) => {
    const data = await read(name);
    try { return JSON.parse(data.toString("utf8")); } catch { throw new Error(`${name} is not valid JSON`); }
  };
  const index = await json("collection.json");
  const rows: any[] = Array.isArray(index.items) ? index.items : [];
  const item = async (id: string, kind: string) => {
    const row = rows.find(r => r?.id === id && r.kind === kind);
    if (!row) throw new Error(`${id} is not listed in collection.json`);
    const data = await json(row.manifest);
    if (data.id !== id || data.version !== row.version || data.schema !== `namicut.${kind}/1`) throw new Error(`${row.manifest} does not match collection.json. Two files may share one name`);
    return { row, data, at: (file: unknown) => typeof file === "string" ? path.posix.join(path.posix.dirname(row.manifest), file) : file };
  };
  const results: StyleCheck[] = [];
  for (const { id } of rows.filter(r => r?.kind === "style")) {
    const { row, data: style, at } = await item(id, "style");
    const parts: StyleCheck["parts"] = [];
    const part = async (name: StylePart, run: (problems: string[]) => Promise<string>) => {
      const problems: string[] = [];
      let detail = "";
      try { detail = await run(problems); } catch (error) { problems.push(error instanceof Error ? error.message : String(error)); }
      parts.push({ part: name, detail, problems });
    };
    await part("Sample", async problems => {
      const film = await read(at(style.preview));
      if (film.toString("latin1", 4, 8) !== "ftyp") problems.push("The sample is not an MP4");
      if (!film.includes("vide")) problems.push("The sample has no picture");
      if (!film.includes("soun")) problems.push("The sample has no sound");
      if (film.length > 24_000_000) problems.push("The sample is over 24 MB");
      if (!row.poster) problems.push("The style has no cover picture"); else await read(row.poster);
      return `${(film.length / 1e6).toFixed(1)} MB`;
    });
    await part("Look", async () => { await read(at(style.guide)); return String(style.guide); });
    await part("Scenes", async problems => {
      const ids: string[] = Array.isArray(style.graphics) ? style.graphics : [];
      if (!ids.length) problems.push("Add at least one scene");
      for (const g of ids) try {
        if (reserved.includes(g)) problems.push(`Rename the scene ${g}. The pack uses that file name`);
        const { data, at } = await item(g, "graphic");
        if (!data.variables?.length) problems.push(`${g} has nothing to edit`);
        const files: any[] = Array.isArray(data.files) ? data.files : [];
        for (const f of files) {
          const bytes = await read(at(f.path));
          if (bytes.length !== f.bytes || createHash("sha256").update(bytes).digest("hex") !== f.hash) problems.push(`${g}: ${f.path} changed after the file list was made`);
        }
        const source = (await read(at(data.entry))).toString("utf8");
        // Every field also becomes a CSS slot named --id, so a text field can wipe out a colour of the same name.
        const code = [source, ...await Promise.all(files.filter(f => /\.(css|js)$/.test(f.path)).map(async f => (await read(at(f.path))).toString("utf8")))].join("\n");
        for (const v of data.variables ?? []) if (v.type !== "color" && new RegExp(`--${String(v.id).replace(/[^\w-]/g, "")}(?![\\w-])`).test(code)) problems.push(`${g}: rename the field ${v.id}. The look already uses --${v.id}`);
        // Chrome loads any neighbouring picture. NamiCut only loads listed ones.
        for (const [picture] of source.matchAll(/[\w./-]+\.(?:png|jpe?g|webp|svg|woff2)\b/gi))
          if (!files.some(f => f.path === picture) && await fs.access(path.join(root, String(at(picture)))).then(() => true, () => false)) problems.push(`${g}: add ${picture} to its file list`);
      } catch (error) { problems.push(error instanceof Error ? error.message : String(error)); }
      return `${ids.length}`;
    });
    await part("Sounds", async problems => {
      const file = at(style.sounds), files: any[] = (await json(file)).library?.files ?? [];
      if (!files.length) problems.push("Add at least one sound");
      for (const f of files) await read(path.posix.join(path.posix.dirname(String(file)), String(f.path)));
      if (!files.some(f => f.group === "music")) problems.push("Add a song");
      return `${files.length}`;
    });
    let needs: any[] | undefined;
    await part("Instructions", async problems => {
      if (!style.instructions?.includes(style.entryInstruction)) problems.push("The starting instruction is not part of the style");
      const { data, at } = await item(style.entryInstruction, "instruction");
      needs = data.requirements; await read(at(data.entry));
      return data.name;
    });
    await part("What you need", async problems => {
      if (!Array.isArray(needs) || !needs.length) problems.push("Say what a person must bring");
      else if (needs.some(r => r?.kind !== "external" || typeof r.label !== "string" || !r.label.trim() || typeof r.required !== "boolean")) problems.push("Each need has a label and says if it is required");
      return `${needs?.filter(r => r?.required).length ?? 0} required, ${needs?.filter(r => !r?.required).length ?? 0} optional`;
    });
    results.push({ id, name: String(style.name), parts, ok: parts.every(p => !p.problems.length) });
  }
  return results;
}
export function describeCheck(result: StyleCheck) {
  return [`${result.name}: ${result.ok ? "ready" : "not ready"}`, ...result.parts.flatMap(p => [`  ${p.problems.length ? "✗" : "✓"} ${p.part}${p.detail ? ` (${p.detail})` : ""}`, ...p.problems.map(x => `      ${x}`)])].join("\n");
}
