import path from "node:path";
import { promises as fs } from "node:fs";
import type { ExportJob } from "../../packages/export/types";
import type { AssetRoot } from "../../packages/project-core/asset-roots";
import type { Approval } from "./agent-pairing";
import { ToolFailure } from "../../packages/mcp/failures";

function denied(): never { throw new ToolFailure("denied", "Select a source folder in Manage access."); }
function within(root: string, candidate: string) {
  const rel = path.relative(root, candidate);
  return !path.isAbsolute(rel) && rel !== ".." && !rel.startsWith(".." + path.sep);
}

// Folder grants are per connection. Never add them to the workspace's shared asset roots.
export async function sourceFolder(folder: string, workspace: string, profile: string) {
  const real = await fs.realpath(folder);
  const root = await fs.realpath(workspace);
  const data = await fs.realpath(profile);
  if (!(await fs.stat(real)).isDirectory() || within(real, root) || within(real, data) ||
      within(data, real) || within(root, real)) denied();
  return real;
}

export async function inputRoots(directory: string, row: Approval, workspace: string, profile: string) {
  const roots: AssetRoot[] = [];
  const real = await fs.realpath(directory);
  for (const sub of ["media", "page-files", "exports"]) {
    const expected = path.join(real, sub);
    if (await fs.realpath(expected).catch(() => "") === expected)
      roots.push({ id: sub, name: sub, path: expected });
  }
  if (row.folder) {
    if (await sourceFolder(row.folder, workspace, profile) !== row.folder) denied();
    roots.push({ id: "source", name: "Shared source", path: row.folder });
  }
  return roots;
}

// The export queue is workspace-wide. Its private paths and delivery history
// are never part of the MCP job receipt.
export function jobReceipt(job: ExportJob) {
  const { id, projectId, revision, stage, completed, total } = job;
  return { id, projectId, revision, stage, completed, total,
    ...(job.result && stage === "completed" ? { result: {
      file: path.basename(job.result.file), bytes: job.result.bytes,
    } } : {}) };
}

export function projectResult(value: unknown) {
  // Only use on project-local service results, never on desktop state or job lists.
  if (value == null) return {};
  return JSON.parse(JSON.stringify(value, (key, v) => {
    if (/^(?:workspace|workspaceId|originalRoot|originalEntry|projectDirectory|directory|rootPath|token|secret|authorization|apiKey|credentials|sessionId|grantId)$/i.test(key))
      return undefined;
    if (typeof v === "string" && path.isAbsolute(v) && !["text","source","caption"].includes(key)) return undefined;
    return v;
  }));
}
