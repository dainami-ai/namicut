import path from "node:path";
import { createHash } from "node:crypto";
import { promises as fs } from "node:fs";
import type { Project } from "../project-core/index";
import { matchingStyles, libraryResolver, type LibraryItem, type LibraryRoot } from "./catalogue";
import { instructionBody, joinInstructions } from "./instructions-text";
import { readLibraryInstruction } from "./instruction-source";
import { readLibraryStyle, readPinnedStyle } from "./library-items";
import { itemDigest } from "./own-items";
import { packInstruction } from "./style-pack";

/** `picture` is the name this scene's picture has on the community shelf, so the film made for it can be found. */
export type PageScene = { item: LibraryItem; note?: string; picture?: string };
export type PageSound = { id: string; name: string; note?: string; music?: boolean; path: string };
export type LibraryPage = {
  item: LibraryItem; digest?: string; text: string; look?: string; mix?: string;
  scenes: PageScene[]; sounds: PageSound[];
  /** Complete enough to become the user's own. */ copyable: boolean;
};
const spoken = (s: string) => s.replace(/\.(wav|mp3|m4a)$/i, "").replace(/[-_]+/g, " ").replace(/^./, c => c.toUpperCase());
const sentence = (s?: string) => s?.trim() ? s.trim().replace(/^./, c => c.toUpperCase()) : undefined;

/** One item as its page shows it: the same words an agent reads, in the order a person needs them. */
export async function libraryPage(workspace: string, id: string, builtin?: LibraryRoot): Promise<LibraryPage> {
  const resolve = await libraryResolver(workspace, id, builtin), { item, root, file } = await resolve(id);
  const page: LibraryPage = { item, text: "", scenes: [], sounds: [], copyable: false };
  if (item.kind === "instruction") {
    const skill = await readLibraryInstruction(workspace, id, builtin);
    return { ...page, digest: skill.digest, text: instructionBody(skill.text), copyable: true };
  }
  if (item.kind === "graphic" && item.native) {
    const digest = await itemDigest(workspace, id, builtin).catch(() => undefined);
    return { ...page, digest, text: item.guide ?? "", copyable: !!digest };
  }
  if (item.kind === "material") return { ...page, digest: createHash("sha256").update(await fs.readFile(file)).digest("hex") };
  if (item.kind !== "style") return page;
  const style = await readLibraryStyle(workspace, id), pack = style.pack;
  if (!pack) return { ...page, digest: style.digest, text: instructionBody(style.text) };
  const steps = await readLibraryInstruction(workspace, pack.entry, builtin), { mix, moments = {}, library } = style.parts.sounds ?? {};
  const scenes = await Promise.all(pack.members.filter(m => m.kind === "graphic").map(async m => {
    const scene = (await resolve(m.id)).item;
    const picture = scene.posterPath && await fs.readFile(path.join(root.path, scene.posterPath)).then(b => createHash("sha256").update(b).digest("hex") + path.extname(scene.posterPath!), () => undefined);
    return { item: scene, ...(sentence(scene.description) ? { note: sentence(scene.description) } : {}), ...(picture ? { picture } : {}) };
  }));
  const sounds = style.sounds.map(s => {
    const music = s.group === "music", note = sentence(moments[s.id]) ?? (music ? "The song" : undefined), named = library?.files?.find((f: any) => f.id === s.id)?.name;
    return { id: s.id, name: named || spoken(path.posix.basename(s.path)), path: s.path, ...(note ? { note } : {}), ...(music ? { music } : {}) };
  }).sort((a, b) => Number(!!b.music) - Number(!!a.music));
  return { ...page, digest: style.digest, look: style.text, mix, text: joinInstructions(style.text, steps.text, mix), scenes, sounds,
    copyable: !!item.version && item.path.endsWith(".json") && pack.members.every(m => m.kind !== "scene" && m.id.startsWith(item.collectionId + ":")) };
}

/** The copy a video keeps, for a style that is no longer in the Library. */
export async function pinnedPage(project: Project, directory: string) {
  const pin = project.library?.style;
  if (!pin) throw new Error("This video has no style.");
  const style = await readPinnedStyle(directory, pin), steps = pin.pack && await packInstruction(directory, pin, pin.pack.entry);
  return { name: pin.name, version: pin.ref.version, digest: pin.ref.digest, text: steps ? joinInstructions(style.text, steps.text, style.parts.sounds?.mix) : instructionBody(style.text) };
}

// Project pins do not carry the machine-specific root ID. A matching name or
// collection alone cannot establish that this is the version the user chose.
export async function selectedStylePage(workspace:string, project:Project, directory:string, builtin?:LibraryRoot) {
  const pin=project.library?.style;
  if (!pin) throw Error("This video has no style.");
  let reason="missing";
  try {
    const {items,unavailable}=await matchingStyles(workspace,pin.ref);
    reason=unavailable?"offline":items.length?"changed":"missing";
    for (const item of items) {
      if ((item.version||"0.0.0")!==pin.ref.version) continue;
      try {
        const page=await libraryPage(workspace,item.id,builtin);
        if (page.digest===pin.ref.digest) return {page};
      } catch { reason="error"; }
    }
  } catch { reason="error"; }
  const copy=await pinnedPage(project,directory);
  const scenes=pin.pack?.members.filter(m=>m.kind==="graphic").map(({name,id})=>({name,id}))??[];
  return {copy:{...copy,scenes,reason}};
}
