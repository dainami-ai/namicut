import { promises as fs } from "node:fs";
import path from "node:path";
import { fileHash } from "../project-core/linked-media";
import { atomic } from "../project-core/store";
import type { ExportRequest, SnapshotFile } from "./types";

async function optionalStat(file: string) {
  try { return await fs.lstat(file); }
  catch (e: any) { if (e.code !== "ENOENT") throw e; }
}

async function jobDirectory(root: string, id: string) {
  const dir = path.join(root, id);
  if (!/^[a-f0-9-]{36}$/.test(id) || !(await fs.lstat(dir)).isDirectory())
    throw new Error("Invalid export job folder");
  return dir;
}

// Only called after the runner has stopped. Never crawl projects, follow links,
// or infer ownership from the directory recorded in a request.
export async function retireCancelled(root: string, id: string) {
  const dir = await jobDirectory(root, id);
  for (const receipt of ["published.json", "completed.json"])
    if (await optionalStat(path.join(dir, receipt))) return;
  const partial = path.join(dir, "result.partial");
  if ((await optionalStat(partial))?.isFile()) await fs.unlink(partial);

  const snapshot = path.join(dir, "snapshot");
  if (!(await optionalStat(snapshot))?.isDirectory()) return;
  const requestFile = path.join(dir, "request.json");
  const request: ExportRequest = JSON.parse(await fs.readFile(requestFile, "utf8"));
  if (request.job.id !== id || request.directory !== dir) return;
  const manifest = path.join(dir, "snapshot-manifest.json");
  const complete = await optionalStat(manifest);
  const files: SnapshotFile[] = complete
    ? JSON.parse(await fs.readFile(manifest, "utf8")) : request.files;
  if (files.length !== request.files.length) return;
  const entries = await fs.readdir(snapshot, { recursive: true, withFileTypes: true });
  const remaining = new Set(entries.filter(e => !e.isDirectory()).map(e => path.join(e.parentPath, e.name)));
  remaining.delete(path.join(snapshot, "project.nami.json"));
  for (const [i, f] of files.entries()) {
    const original = request.files[i];
    const target = path.resolve(snapshot, f.target);
    if (f.target !== original.target || f.source !== original.source ||
        f.size !== original.size || f.mtimeMs !== original.mtimeMs ||
        !target.startsWith(snapshot + path.sep)) return;
    // No matching leaf under this tree (including paths through symlinks).
    if (!remaining.delete(target)) {
      if (complete) return;
      continue;
    }
    const copy = await fs.lstat(target);
    const source = await fs.lstat(f.source);
    if (!source.isFile() || source.size !== f.size || source.mtimeMs !== f.mtimeMs) return;
    if (copy.isSymbolicLink()) {
      if (await fs.readlink(target) !== f.source) return;
      continue; // Do not download a remote linked file to release a symlink.
    }
    if (!copy.isFile() || copy.size !== f.size || f.linked) return;
    const hash = complete ? f.hash : await fileHash(target);
    if (!hash || (original.hash && hash !== original.hash) || await fileHash(f.source) !== hash) return;
    f.hash = hash;
  }
  if (remaining.size) return;
  // Re-check identities after potentially slow reads. Save any hashes discovered
  // before preparation stopped so even a crash mid-cleanup leaves a safe retry.
  for (const f of files) {
    const st = await fs.lstat(f.source);
    if (!st.isFile() || st.size !== f.size || st.mtimeMs !== f.mtimeMs) return;
  }
  if (!complete) await atomic(requestFile, request);
  const retired = path.join(dir, "retired-snapshot");
  if (await optionalStat(retired)) return;
  await fs.rename(snapshot, retired);
  await fs.rm(retired, { recursive: true, force: true });
}

// Only a completed publication with a verified receipt or a committed retirement
// can be reclaimed after a crash. Leave all ambiguous interrupted work alone.
export async function finishRetirement(root: string, id: string, published: boolean) {
  const dir = await jobDirectory(root, id);
  if (!published && !(await optionalStat(path.join(dir, "retired-snapshot")))?.isDirectory()) return;
  const request: ExportRequest = JSON.parse(await fs.readFile(path.join(dir, "request.json"), "utf8"));
  if (request.job.id !== id || request.directory !== dir) return;
  const names = published ? ["result.partial", "snapshot", "worker-profile"] : ["retired-snapshot"];
  for (const name of names)
    await fs.rm(path.join(dir, name), { recursive: name !== "result.partial", force: true });
}
