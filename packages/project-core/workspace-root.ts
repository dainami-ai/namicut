import { promises as fs } from "node:fs";
import path from "node:path";

async function exists(file: string) {
  try { await fs.stat(file); return true; }
  catch (e: any) { if (e.code === "ENOENT") return false; throw e; }
}

// Inspect the nearest existing ancestor before creating any folders, following aliases.
export async function workspaceParent(folder: string) {
  let here = path.resolve(folder);
  while (!await exists(here)) {
    const parent = path.dirname(here);
    if (parent === here) throw Error("Reconnect the workspace drive.");
    here = parent;
  }
  here = await fs.realpath(here);
  while (path.dirname(here) !== here) {
    const parent = path.dirname(here);
    if ([".nami-editor","namicut projects","nami editor projects"].includes(path.basename(here).toLowerCase())
      && await exists(path.join(parent, ".nami-editor", "workspace.json"))) return parent;
    if (await exists(path.join(here,"project.nami.json"))) {
      if (await exists(path.join(parent,"project.nami.json"))) throw Error("Choose a workspace outside the project.");
      if (!["namicut projects","nami editor projects"].includes(path.basename(parent).toLowerCase()) ||
          !await exists(path.join(path.dirname(parent), ".nami-editor", "workspace.json")))
        throw Error("Choose the workspace containing this project.");
    }
    here = parent;
  }
  return null;
}
