import { promises as fs } from "node:fs";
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
export async function discoverLocations(root: string, cache?: LocationCache, listing?: Map<string, unknown>) {
  const locations = await readLocations(root);
  // Discover old projects in place; only create the new branded default folder.
  for (const folder of ["NamiCut Projects", "Nami Editor Projects"]) {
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
      if (locations[id] && locations[id] !== relative)
        throw new Error(`Duplicate project ID: ${id}. Import a duplicate explicitly.`);
      locations[id] = relative;
    }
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
  const locations = await discoverLocations(root);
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
  locations[id] = relative;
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
