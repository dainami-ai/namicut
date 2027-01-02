import { promises as fs } from "node:fs";
import path from "node:path";
import { atomic } from "./store";
import { uid } from "./index";
export type Catalog = {
  generation?: number;
  requests?: {key:string;signature:string;created:string[]}[];
  folders: { id: string; name: string; parentId: string | null }[];
  projects: Record<string, string | null>;
};
export async function readCatalog(root: string): Promise<Catalog> {
  try {
    const v = JSON.parse(
      await fs.readFile(
        path.join(root, ".nami-editor", "catalog.json"),
        "utf8",
      ),
    );
    if (!Array.isArray(v.folders) || !v.projects) throw Error();
    return v;
  } catch (e: any) {
    if (e.code !== "ENOENT")
      throw new Error("Project folders could not be read");
    return { folders: [], projects: {} };
  }
}
export function updateCatalog(
  catalog: Catalog,
  command: any,
  projectIds: string[],
): Catalog {
  const c = structuredClone(catalog);
  const parent = command.parentId || null;
  if (parent && !c.folders.some((f) => f.id === parent))
    throw new Error("Folder not found");
  if (command.type === "folder") {
    const name = String(command.name || "").trim();
    if (!name || name.length > 120) throw new Error("Enter a folder name");
    if (command.id) {
      const f = c.folders.find((f) => f.id === command.id);
      if (!f) throw new Error("Folder not found");
      let ancestor = parent;
      const visited = new Set<string>();
      while (ancestor) {
        if (ancestor === f.id || visited.has(ancestor))
          throw new Error("A folder cannot contain itself");
        visited.add(ancestor);
        ancestor = c.folders.find((f) => f.id === ancestor)?.parentId || null;
      }
      Object.assign(f, { name, parentId: parent });
    } else c.folders.push({ id: uid(), name, parentId: parent });
  } else if (command.type === "moveProject") {
    if (!projectIds.includes(command.id)) throw new Error("Project not found");
    c.projects[command.id] = parent;
  } else if (command.type === "deleteFolder") {
    const f = c.folders.find((f) => f.id === command.id);
    if (!f) throw new Error("Folder not found");
    for (const child of c.folders)
      if (child.parentId === f.id) child.parentId = f.parentId;
    for (const id of Object.keys(c.projects))
      if (c.projects[id] === f.id) c.projects[id] = f.parentId;
    c.folders = c.folders.filter((v) => v !== f);
  } else throw new Error("Unknown folder command");
  return c;
}
export async function saveCatalog(root: string, c: Catalog, check?: () => void) {
  await atomic(path.join(root, ".nami-editor", "catalog.json"), c, check);
}
