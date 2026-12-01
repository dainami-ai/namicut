// Tastes learnt from review notes, saved into a style pack's prefs.json. Only into a library folder the user made
// writable in NamiCut, only with the digest the writer last read, never through the project's pinned copy.
import { promises as fs } from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { atomic, confined } from "../project-core/store";
import { listLibrary, resolveLibraryItem } from "./catalogue";
import type { GuidancePin } from "../project-core/library-context";

export type StylePref = { note: string; date: string; source: string; project?: string | null };
const hash = (v: Buffer) => createHash("sha256").update(v).digest("hex");
const writing = new Map<string, Promise<unknown>>();

async function prefsFile(workspace: string, styleId: string) {
  const { item, root, file } = await resolveLibraryItem(workspace, styleId);
  if (item.kind !== "style" || !file.endsWith(".json")) throw new Error("Choose a style pack");
  const manifest = JSON.parse(await fs.readFile(file, "utf8"));
  if (typeof manifest.prefs !== "string") throw new Error("This style has no tastes file");
  const name = path.posix.join(path.posix.dirname(item.path), manifest.prefs);
  return { root, name, file: await confined(root.path, path.join(root.path, name)) };
}
/** The style's tastes and the digest a writer must send back. */
export async function readStylePrefs(workspace: string, styleId: string) {
  const { file } = await prefsFile(workspace, styleId);
  const bytes = await fs.readFile(file);
  if (bytes.length > 1_000_000) throw new Error("Tastes file exceeds 1 MB");
  const data = JSON.parse(bytes.toString("utf8"));
  return { styleId, prefs: (Array.isArray(data.prefs) ? data.prefs : []) as StylePref[], digest: hash(bytes) };
}
/** The connected library style a project's pinned style came from. */
export async function styleIdForPin(workspace: string, pin: GuidancePin) {
  const listing = await listLibrary(workspace, { kind: "style", limit: 200 });
  const match = listing.items.find(i => i.kind === "style" && i.itemId === pin.ref.itemId && i.collectionId.slice(i.rootId.length + 1) === pin.ref.collectionId);
  if (!match) throw new Error("Connect the library folder this style came from");
  return match.id;
}
export async function addStylePref(workspace: string, r: { styleId: string; note: string; project?: string; expectedDigest: string }) {
  const note = typeof r.note === "string" ? r.note.trim() : "";
  if (!note || note.length > 500) throw new Error("A taste is 1 to 500 characters");
  const { root, file } = await prefsFile(workspace, r.styleId);
  const config = JSON.parse(await fs.readFile(await confined(workspace, path.join(workspace, ".nami-editor/workspace.json")), "utf8"));
  if (!config.libraryWriteRoots?.includes(root.id)) throw new Error("Make this library folder writable in NamiCut first (Library → choose a save folder)");
  const run = async () => {
    const bytes = await fs.readFile(file);
    if (hash(bytes) !== r.expectedDigest) throw new Error("Tastes changed. Read them again, then retry.");
    const data = JSON.parse(bytes.toString("utf8"));
    const prefs: StylePref[] = Array.isArray(data.prefs) ? data.prefs : [];
    if (prefs.length >= 500) throw new Error("This style has 500 tastes. Remove some first.");
    prefs.push({ note, date: new Date().toISOString().slice(0, 10), source: "review", ...(r.project ? { project: String(r.project).slice(0, 200) } : {}) });
    await atomic(file, { ...data, schema: data.schema || "namicut.style-prefs/1", prefs });
    return { styleId: r.styleId, prefs, digest: hash(await fs.readFile(file)) };
  };
  const previous = writing.get(file) || Promise.resolve();
  const next = previous.catch(() => {}).then(run);
  writing.set(file, next);
  try { return await next; } finally { if (writing.get(file) === next) writing.delete(file); }
}
