import { resolveAssetFile } from "./linked-media";
import type { AssetRoot } from "./asset-roots";
import { promises as fs } from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { atomic, confined } from "./store";
import type { Project } from "./index";
import { STAGES, emptyDraft, type PublishDraft } from "./home-types";
export { STAGES, emptyDraft, type PublishDraft } from "./home-types";
export async function readDraft(dir: string): Promise<PublishDraft> {
  try {
    const v = JSON.parse(
      await fs.readFile(
        await confined(dir, path.join(dir, "publish.nami.json")),
        "utf8",
      ),
    );
    if (
      !Number.isSafeInteger(v.version) ||
      v.version < 0 ||
      !STAGES.includes(v.stage) ||
      [
        "title",
        "description",
        "caption",
        "tags",
        "brief",
        "copyFolder",
        "updatedAt",
      ].some((k) => typeof v[k] !== "string") ||
      !Array.isArray(v.checklist) ||
      v.checklist.some((s: unknown) => typeof s !== "string")
    )
      throw new Error("Invalid publishing draft");
    return v;
  } catch (e: any) {
    if (e.code === "ENOENT") return emptyDraft();
    throw e;
  }
}
export async function saveDraft(
  dir: string,
  changes: Partial<PublishDraft>,
  version: number,
) {
  const before = await readDraft(dir);
  if (version !== before.version)
    throw new Error("Publishing draft changed. Refresh before saving.");
  const next = {
    ...before,
    ...changes,
    version: before.version + 1,
    updatedAt: new Date().toISOString(),
  };
  if (
    !STAGES.includes(next.stage) ||
    [
      next.title,
      next.description,
      next.caption,
      next.tags,
      next.brief,
      next.copyFolder,
    ].some((v) => typeof v !== "string" || v.length > 100000) ||
    !Array.isArray(next.checklist) ||
    next.checklist.some((v) => typeof v !== "string")
  )
    throw new Error("Invalid publishing draft");
  await atomic(path.join(dir, "publish.nami.json"), next);
  return next;
}
export function renderIdentity(p: Project) {
  const {
    name,
    revision,
    updatedAt,
    createdAt,
    comments,
    scenes,
    takes,
    ...content
  } = p;
  return createHash("sha256").update(JSON.stringify(content)).digest("hex");
}
export async function projectFiles(dir: string, p: Project, roots:AssetRoot[]=[]) {
  const rows: {
    id: string;
    name: string;
    path: string;
    bytes: number;
    group: string;
    used: boolean;
    original?: string;
    missing?: boolean;
  }[] = [];
  for (const asset of p.assets) {
    try {
      const file = await resolveAssetFile(dir,asset,roots);
      rows.push({
        id: asset.id,
        name: asset.name,
        path: asset.path,
        bytes: (await fs.stat(file)).size,
        group: asset.path.startsWith("recordings/")
          ? "Recordings"
          : "Imported media",
        used:
          p.clips.some((c) => c.assetId === asset.id) ||
          p.canvas.backgroundAssetId === asset.id ||
          Object.values(p.canvas.wallpaperSet?.assets || {}).includes(
            asset.id,
          ) ||
          !!p.layouts?.some((l) =>
            Object.values(l.wallpaperSet?.assets || {}).includes(asset.id),
          ) ||
          !!p.layouts?.some((l) => l.backgroundAssetId === asset.id),
        original: asset.originalPath,
      });
    } catch {
      rows.push({
        id: asset.id,
        name: asset.name,
        path: asset.path,
        bytes: 0,
        group: "Missing media",
        used: p.clips.some((c) => c.assetId === asset.id),
        missing: true,
      });
    }
  }
  for (const group of ["motion", "exports"]) {
    async function walk(folder: string, depth = 0) {
      if (depth > 4) return;
      let entries;
      try {
        entries = await fs.readdir(await confined(dir, folder), {
          withFileTypes: true,
        });
      } catch (e: any) {
        if (e.code === "ENOENT") return;
        throw e;
      }
      for (const e of entries) {
        if (e.isSymbolicLink()) continue;
        const file = path.join(folder, e.name);
        if (e.isDirectory()) await walk(file, depth + 1);
        else if (e.isFile() && !e.name.includes(".partial"))
          rows.push({
            id: path.relative(dir, file),
            name: e.name,
            path: path.relative(dir, file),
            bytes: (await fs.stat(file)).size,
            group: group === "motion" ? "Motion" : "Exports",
            used: true,
          });
      }
    }
    await walk(path.join(dir, group));
  }
  return rows;
}
