import { promises as fs } from "node:fs";
import { managedParents } from "./folder-names";
import { readTrashed } from "./project-trash";
import path from "node:path";
import { atomic, confined, projectRelative } from "./store";
export type Locations = Record<string, string>;
export async function readLocations(root: string, registry: "projects.json" | "dismissed.json" = "projects.json"): Promise<Locations> {
  const file = path.join(root, ".nami-editor", registry);
  try {
    const value = JSON.parse(
      await fs.readFile(await confined(root, file), "utf8"),
    );
    if (
      value.schemaVersion !== 1 ||
      !value.projects ||
      typeof value.projects !== "object" ||
      Array.isArray(value.projects)
    )
      throw new Error("Invalid project registry");
    for (const [id, relative] of Object.entries(value.projects)) {
      if (
        !/^[a-zA-Z0-9-]+$/.test(id) ||
        typeof relative !== "string" ||
        path.isAbsolute(relative) ||
        relative.split(/[\\/]/).some((p) => !p || p === "." || p === "..")
      )
        throw new Error("Invalid project location");
      value.projects[id] = relative.split(path.sep).join("/");
    }
    return value.projects;
  } catch (e: any) {
    if (e.code === "ENOENT") return {};
    throw e;
  }
}
// Keep mounted directory reads bounded. Preserve directory order even when
// a remote file takes longer than the next one.
export async function readProjectBatches<T, R>(items: T[], read: (item: T) => Promise<R>) {
  const rows: R[] = [];
  for (let i = 0; i < items.length; i += 4)
    rows.push(...await Promise.all(items.slice(i, i + 4).map(read)));
  return rows;
}

// Retain only identity between scans. Always enumerate both folders and check
// file identity so external moves, replacements and duplicate IDs stay visible.
export type LocationCache = Map<string, { stamp: string; id: string; until: number }>;
export async function discoverLocations(root: string, cache?: LocationCache, listing?: Map<string, unknown>,
  scan: { moves?: Map<string,string>; conflicts?: Set<string>; target?: string } = {}) {
  const candidates = new Map<string,string[]>();
  const locations = await readLocations(root);
  // Discover old projects in place; only create the new branded default folder.
  for (const folder of managedParents) {
    const base = path.join(root, folder);
    if (folder === "NamiCut Projects") await fs.mkdir(base).catch((e:any)=>{if(e.code!=="EEXIST") throw e;});
    else {
      try { await fs.lstat(base); }
      catch (e: any) { if (e.code === "ENOENT") continue; throw e; }
    }
    await confined(root, base);
    const entries = await fs.readdir(base, { withFileTypes: true });
    const found = await readProjectBatches(entries, async entry => {
      if (!entry.isDirectory()) return;
      try {
        const file = await confined(
          root,
          path.join(base, entry.name, "project.nami.json"),
        );
        const st = cache && await fs.stat(file, { bigint: true });
        const stamp = st ? [st.dev, st.ino, st.size, st.mtimeNs, st.ctimeNs].join(":") : "";
        const hit = cache?.get(file);
        const p = !listing && hit && hit.stamp === stamp && hit.until > Date.now()
          ? hit : JSON.parse(await fs.readFile(file, "utf8"));
        if (typeof p.id !== "string" || !/^[a-zA-Z0-9-]+$/.test(p.id)) return;
        if (p !== hit && cache) {
          if (cache.size >= 1024) cache.delete(cache.keys().next().value!);
          cache.set(file, { stamp, id: p.id, until: Date.now() + 60_000 });
        }
        listing?.set(file, p);
        return { id: p.id as string, relative: projectRelative(root, path.dirname(file)) };
      } catch { return; }
    });
    for (const item of found) {
      if (!item) continue;
      const { id, relative } = item;
      const group = candidates.get(id) ?? [];
      group.push(relative);
      candidates.set(id, group);
    }
  }
  // System Trash can release a name for immediate reuse. Its old registry
  // entry is for recovery only, and must never claim the replacement folder.
  const occupants = new Map<string,string>();
  const key = (relative:string) => relative.normalize().toLowerCase();
  for (const [id, group] of candidates)
    for (const relative of group) occupants.set(key(relative),id);
  let trashed: Record<string,string> | undefined;
  const reused = new Set<string>();
  for (const [id, old] of Object.entries(locations)) {
    const occupant = occupants.get(key(old));
    if (!occupant || occupant === id) continue;
    trashed ??= await readTrashed(root);
    if (trashed[id] !== old) continue;
    if (!candidates.has(id)) delete locations[id];
    else reused.add(id);
  }
  for (const [id, group] of candidates) {
    const old = Object.hasOwn(locations, id) ? locations[id] : undefined;
    const next = group[0];
    if (group.length === 1) {
      if (!old || old === next) {
        locations[id] = next;
        continue;
      }
      // Only a unique sibling with the same identity can replace a missing path.
      // Offline drives, unreadable folders and real copies need a decision.
      if (path.posix.dirname(old) === path.posix.dirname(next)) {
        const prior = await fs.lstat(path.join(root,old)).catch(e => e.code === "ENOENT" ? null : undefined);
        const sameCase = old.normalize().toLowerCase() === next.normalize().toLowerCase();
        const current = prior && sameCase ? await fs.lstat(path.join(root,next)) : undefined;
        if (prior === null || reused.has(id) || (prior?.ino && current?.ino === prior.ino && current.dev === prior.dev)) {
          scan.moves?.set(id,old);
          locations[id] = next;
          continue;
        }
      }
    }
    if (scan.target === id || (!scan.conflicts && !scan.target))
      throw new Error("Duplicate project ID: " + id + ". Move the extra copy outside the projects folder.");
    scan.conflicts?.add(id);
    if (!old) locations[id] = next;
  }
  return locations;
}
export async function registerLocation(
  root: string,
  id: string,
  directory: string,
  relocateMissing = false,
) {
  const dir = await confined(root, directory);
  const locations = await discoverLocations(root,undefined,undefined,{target:id});
  const relative = projectRelative(root, dir);
  if (locations[id] && locations[id] !== relative) {
    if (!relocateMissing)
      throw new Error("Project ID is already registered at another location");
    try {
      await fs.access(path.join(root, locations[id], "project.nami.json"));
      throw new Error(
        "This project ID already exists. Import a duplicate explicitly instead of replacing it.",
      );
    } catch (e: any) {
      if (e.code !== "ENOENT") throw e;
    }
  }
  await saveLocation(root,id,relative);
}

// Never persist an unrelated scan result, especially while another project is moving.
export async function saveLocation(root:string,id:string,relative:string) {
  return updateRegistry(root,id,relative);
}

const registryWrites=new Map<string,Promise<void>>();
export async function updateRegistry(root:string,id:string,relative:string | null,previous?:string) {
  const work=(registryWrites.get(root) ?? Promise.resolve()).then(async()=>{
    const locations=await readLocations(root);
    if (previous && locations[id]!==previous) throw Error("Project folder changed. Refresh the workspace.");
    if(relative===null) delete locations[id];
    else locations[id]=relative;
    await writeRegistry(root,locations);
  });
  const tail=work.catch(()=>{});
  registryWrites.set(root,tail);
  try { await work; }
  finally { if(registryWrites.get(root)===tail)registryWrites.delete(root); }
}
async function writeRegistry(root:string,locations:Locations) {
  const parent = path.join(root, ".nami-editor");
  await confined(root, parent);
  const target = path.join(parent, "projects.json");
  try {
    await confined(root, target);
  } catch (e: any) {
    if (e.code !== "ENOENT") throw e;
  }
  await atomic(target, { schemaVersion: 1, projects: locations });
}
