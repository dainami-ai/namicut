import { promises as fs } from "node:fs";
import path from "node:path";
import { atomic, confined } from "./store";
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
    }
    return value.projects;
  } catch (e: any) {
    if (e.code === "ENOENT") return {};
    throw e;
  }
}
export async function discoverLocations(root: string) {
  const locations = await readLocations(root);
  // Discover old projects in place; only create the new branded default folder.
  for (const folder of ["NamiCut Projects", "Nami Editor Projects"]) {
    const base = path.join(root, folder);
    if (folder === "NamiCut Projects") await fs.mkdir(base, { recursive: true });
    else {
      try { await fs.lstat(base); }
      catch (e: any) { if (e.code === "ENOENT") continue; throw e; }
    }
    await confined(root, base);
    for (const entry of await fs.readdir(base, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      try {
        const file = await confined(
          root,
          path.join(base, entry.name, "project.nami.json"),
        );
        const p = JSON.parse(await fs.readFile(file, "utf8"));
        if (typeof p.id !== "string" || !/^[a-zA-Z0-9-]+$/.test(p.id)) continue;
        const relative = path.relative(root, path.dirname(file));
        if (locations[p.id] && locations[p.id] !== relative)
          throw new Error(
            `Duplicate project ID: ${p.id}. Import a duplicate explicitly.`,
          );
        locations[p.id] = relative;
      } catch (e: any) {
        if (e.message?.startsWith("Duplicate project ID")) throw e;
      }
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
  const relative = path.relative(root, dir);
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
