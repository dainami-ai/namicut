import { inside } from "./files";
import { operationScope } from "./operation-scope";
import { promises as fs } from "node:fs";
import path from "node:path";
import { atomic, confined, refuseOtherServers } from "./store";

export type AssetRoot = { id: string; name: string; path: string; kind?:"file" };
/** Grants are stored in workspace settings, never accepted from an agent command. */
export async function assetRoots(workspace: string): Promise<AssetRoot[]> {
  const scope = operationScope.getStore();
  scope?.check();
  if (scope?.inputs) return scope.inputs;
  const root = await fs.realpath(workspace);
  const file = await confined(root, path.join(root, ".nami-editor", "workspace.json"));
  const config = JSON.parse(await fs.readFile(file, "utf8"));
  return [{ id: "workspace", name: "Workspace", path: root }, ...(config.assetRoots || [])];
}
export async function grantAssetRoot(workspace: string, folder: string, fileOnly=false): Promise<AssetRoot> {
  const resolved = await fs.realpath(folder);
  if (!(fileOnly ? (await fs.stat(resolved)).isFile() : (await fs.stat(resolved)).isDirectory())) throw new Error("Choose a folder");
  const file = await confined(workspace, path.join(workspace, ".nami-editor", "workspace.json"));
  const config = JSON.parse(await fs.readFile(file, "utf8"));
  const roots: AssetRoot[] = config.assetRoots || [];
  const grant = roots.find(r => r.path === resolved) || { id: crypto.randomUUID(), name: path.basename(resolved), path: resolved, ...(fileOnly ? {kind:"file" as const} : {}) };
  config.assetRoots = [...roots.filter(r => r.id !== grant.id), grant];
  await atomic(file, config);
  return grant;
}
export async function approvedFile(roots: AssetRoot[], file: string): Promise<string> {
  const scope = operationScope.getStore();
  scope?.check();
  if (scope?.inputs && !path.isAbsolute(file)) {
    const single = scope.inputs.find(r => r.kind === "file" && r.id === file);
    const [id, ...parts] = file.split("/");
    const root = scope.inputs.find(r => !r.kind && r.id === id);
    if (single) file = single.path;
    else if (!root || !parts.length || parts.some(p => !p || p.startsWith(".") || p.includes("\\")))
      throw new Error("Use a file in a shared source folder.");
    else file = path.join(root.path, ...parts);
  }
  refuseOtherServers(file, roots.map(r => r.path));
  let real: string;
  try { real = await fs.realpath(file); }
  catch { throw new Error(`File unavailable: ${file}. Locate it or download it from cloud storage, then retry.`); }
  // Grants name resolved locations. Never follow a replaced grant path to a different root.
  if (!roots.some(r => real === r.path || (!r.kind && inside(r.path, real))))
    throw new Error(`Folder access required for ${real}. Connect its asset folder in NamiCut; agents cannot grant access.`);
  if (scope?.inputs && !scope.inputs.some(r => {
    if (r.kind) return real === r.path;
    const relative = path.relative(r.path, real);
    return relative && !path.isAbsolute(relative) && relative.split(path.sep).every(part => !part.startsWith("."));
  })) throw new Error("Use a visible file in a shared source folder.");
  if (!(await fs.stat(real)).isFile()) throw new Error(`Expected a file: ${file}`);
  return real;
}
