import { promises as fs } from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { confined } from "../project-core/store";
import { validateLibraryContext, type GuidancePin, type PackMember } from "../project-core/library-context";
import { libraryResolver, type resolveLibraryItem, type LibraryItem } from "./catalogue";
import { readResolvedInstruction } from "./instruction-source";
import { readGraphic } from "./portable-graphic";
import { readPrivatePack } from "./private-pack";

type Source = Awaited<ReturnType<typeof resolveLibraryItem>>;
type File = GuidancePin["files"][number] & { source: string };
const hash = (bytes: Buffer | string) => createHash("sha256").update(bytes).digest("hex");

// Generic legacy membership lists are browsing hints. NamiCut's own immutable
// walkthroughs already have a single well-defined entry, verified by readPrivatePack.
export async function collectPack(workspace: string, style: LibraryItem, manifest: any) {
  let start = manifest?.entryInstruction;
  if (start === undefined) {
    if (!/^[a-z0-9-]+:pack-[a-f0-9]{20}-v[1-9]\d{0,5}:look$/.test(style.id)) return;
    await readPrivatePack(workspace, style.collectionId + ":demo");
    start = "walkthrough";
  }
  const qualify = (ref: unknown) => {
    if (typeof ref !== "string" || !/^[a-z0-9-]+(:[a-z0-9-]+)?$/.test(ref))
      throw new Error("Use an item ID or collection:item in this same library.");
    return (ref.includes(":") ? style.rootId : style.collectionId) + ":" + ref;
  };
  const entry = qualify(start);
  const wanted = new Map<string, PackMember["kind"]>();
  const add = (id: string, kind: PackMember["kind"]) => {
    if (wanted.has(id) && wanted.get(id) !== kind) throw new Error("Conflicting pack item: " + id);
    wanted.set(id, kind);
    if (wanted.size > 100) throw new Error("Select up to 100 pack members.");
  };
  for (const kind of ["instruction", "graphic", "scene"] as const) {
    const list = manifest[kind + "s"] ?? [];
    if (!Array.isArray(list) || list.length > 100) throw new Error("Invalid pack " + kind + " list.");
    for (const ref of list) add(qualify(ref), kind);
  }
  if (wanted.get(entry) !== "instruction") throw new Error("List the pack entry in instructions.");
  const resolve = await libraryResolver(workspace, style.id);
  const members: PackMember[] = [];
  const files = new Map<string, File>();
  let total = 0;
  for (const [id, kind] of wanted) {
    const resolved = await resolve(id);
    const { item, root, file } = resolved;
    if (item.kind !== kind || !item.version || item.rootId !== style.rootId || item.collectionId.split(":").length !== 2)
      throw new Error("Invalid pack " + kind + ": " + id);
    const member: PackMember = { id, kind, name: item.name, version: item.version, path: item.path,
      description: item.description.slice(0, 240), files: [], ...(item.provenance ? { provenance: item.provenance } : {}) };
    function include(name: string, source: string, bytes: number, digest: string) {
      const existing = files.get(name);
      if (existing && existing.hash !== digest) throw new Error("Pack changed while reading. Retry.");
      if (!existing) {
        if (bytes > 64_000_000 || (total += bytes) > 512_000_000 || files.size >= 1000)
          throw new Error("Pack exceeds its project copy limit. Reduce the number or size of examples.");
        files.set(name, { path: "pack-items/" + name, source, role: "pack", bytes, hash: digest });
      }
      member.files.push(name);
    }
    if (kind === "instruction") {
      const skill = await readResolvedInstruction(resolved);
      for (const f of skill.files) include(f.path, f.source, f.bytes, f.hash);
    } else if (kind === "graphic") {
      const data = await fs.readFile(file);
      const graphic = await readGraphic(path.dirname(file), path.basename(file));
      if (graphic.id !== item.itemId || graphic.version !== item.version || !data.equals(await fs.readFile(file)))
        throw new Error("Graphic changed while reading the pack.");
      include(item.path, file, data.length, hash(data));
      for (const f of graphic.files) {
        const name = path.posix.join(path.posix.dirname(item.path), f.path);
        include(name, await confined(root.path, path.join(root.path, name)), f.bytes, f.hash);
      }
    } else {
      const { files: sceneFiles } = await readPrivatePack(workspace, id, resolved);
      const folder = path.posix.dirname(item.path);
      for (const { path: name, data } of sceneFiles) {
        const relative = path.posix.join(folder, name);
        const source = await confined(root.path, path.join(root.path, relative));
        include(relative, source, data.length, hash(data));
      }
      for (const role of ["heading", "result"]) add(item.collectionId + ":" + role, "graphic");
    }
    members.push(member);
  }
  return { pack: { entry, members }, files: [...files.values()] };
}

export function packDirectory(pack: NonNullable<GuidancePin["pack"]>) {
  return { entry: pack.entry, members: pack.members.map(({ id, name, version, kind, description }) =>
    ({ id, name, version, kind, description })) };
}

export async function verifiedFile(folder: string, f: GuidancePin["files"][number]) {
  const file = await confined(folder, path.join(folder, f.path)).catch(() => {
    throw new Error("Missing or inaccessible pinned style file: " + f.path + ". Restore the project copy.");
  });
  if ((await fs.stat(file)).size !== f.bytes || f.bytes > 64_000_000) throw new Error("Pinned style file changed: " + f.path);
  const data = await fs.readFile(file);
  if (data.length !== f.bytes || hash(data) !== f.hash) throw new Error("Pinned style file changed: " + f.path);
  return data;
}

export function pinMetadata(pin: Pick<GuidancePin, "name" | "guide" | "files" | "requirements" | "provenance" | "pack">) {
  const { name, guide, files, requirements, provenance, pack } = pin;
  return JSON.stringify({ name, guide, files, requirements, provenance, pack });
}

export async function verifiedFolder(projectRoot: string, pin: GuidancePin) {
  validateLibraryContext({ style: pin });
  try {
    const folder = await confined(projectRoot, path.join(projectRoot, pin.path));
    const metadata = await fs.readFile(await confined(folder, path.join(folder, "pin.json")), "utf8");
    if (hash(metadata) !== pin.manifestHash || metadata !== pinMetadata(pin)) throw new Error("Pinned style metadata changed");
    return folder;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    throw Object.assign(new Error("Missing saved style or instruction. Restore pin.json and its project folder."), { code: "ENOENT" });
  }
}

// No workspace fallback for a damaged member. Check only the requested files.
export async function packSource(projectRoot: string, pin: GuidancePin | undefined, id: string): Promise<Source | undefined> {
  const member = pin?.pack?.members.find(m => m.id === id);
  if (!pin || !member) return;
  const folder = await verifiedFolder(projectRoot, pin);
  const base = await confined(folder, path.join(folder, "pack-items"));
  const [rootId, collection, itemId] = id.split(":");
  const root = { id: rootId, path: base, name: pin.name };
  for (const name of member.files) {
    const descriptor = pin.files.find(f => f.path === "pack-items/" + name && f.role === "pack");
    if (!descriptor) throw new Error("Missing pinned pack file: " + name);
    await verifiedFile(folder, descriptor);
  }
  const { name, kind, description, version, provenance } = member;
  const item: LibraryItem = { id, name, kind, description, version, provenance, rootId, itemId,
    path: member.path, collectionId: rootId + ":" + collection, native: kind === "graphic",
    compatibility: "Project pack", styles: [rootId + ":" + pin.ref.collectionId + ":" + pin.ref.itemId], tags: [] };
  return { item, root, file: await confined(base, path.join(base, item.path)), provenance: provenance ?? {} };
}

export async function packInstruction(projectRoot: string, pin: GuidancePin, id: string) {
  const source = await packSource(projectRoot, pin, id);
  if (!source || source.item.kind !== "instruction") throw new Error("Choose a skill from this project pack.");
  const { files, ...skill } = await readResolvedInstruction(source);
  const member = pin.pack!.members.find(m => m.id === id)!;
  if (files.length !== member.files.length || files.some(f => !member.files.includes(f.path)))
    throw new Error("Saved instruction dependencies changed. Restore the selected pack.");
  return { ...skill, files: files.map(({ source: _, ...f }) => ({ ...f, path: pin.path + "/pack-items/" + f.path })) };
}
