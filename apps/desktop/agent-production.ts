import path from "node:path";
import { promises as fs } from "node:fs";
import { captionGaps, captionSize, type Project } from "../../packages/project-core/index";
import { denoisePercent } from "../../packages/project-core/sound";
import type { ExportJob } from "../../packages/export/types";
import type { AssetRoot } from "../../packages/project-core/asset-roots";
import type { GuidancePin } from "../../packages/project-core/library-context";
import { sampleFiles, samplePhotos } from "./agent-sample";
import type { Approval } from "./agent-pairing";
import { ToolFailure } from "../../packages/mcp/failures";

function denied(): never { throw new ToolFailure("denied", "Select a source folder in Manage access."); }
function within(root: string, candidate: string) {
  const rel = path.relative(root, candidate);
  return !path.isAbsolute(rel) && rel !== ".." && !rel.startsWith(".." + path.sep);
}

// The media probe needs ordinary files outside app.asar. Only these three
// individual photos are available, never their parent directory.
export function sampleInputs(directory: string, files: readonly unknown[]): AssetRoot[] {
  return samplePhotos.flatMap((name, i) => files.includes(sampleFiles[i])
    ? [{ kind: "file", id: sampleFiles[i], name, path: path.join(directory, name) }]
    : []);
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

/** `style` adds the sounds and pictures its saved copy in this project lists, one file at a time. */
export async function inputRoots(directory: string, row: Approval, workspace: string, profile: string, style?: GuidancePin) {
  const roots: AssetRoot[] = [];
  const real = await fs.realpath(directory);
  for (const sub of ["media", "page-files", "exports"]) {
    const expected = path.join(real, sub);
    if (await fs.realpath(expected).catch(() => "") === expected)
      roots.push({ id: sub, name: sub, path: expected });
  }
  if (style && row.library) for (const f of style.files) {
    if (!["audio", "image", "video"].includes(f.role)) continue;
    const id = `${style.path}/${f.path}`, expected = path.join(real, ...id.split("/"));
    if (await fs.realpath(expected).catch(() => "") === expected) roots.push({ id, name: path.basename(f.path), path: expected, kind: "file" });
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
      ...(job.result.exportId && { exportId: job.result.exportId }),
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

export function ownsExport(jobs: readonly ExportJob[], approvalId: string, projectId: string, id: unknown) {
  return typeof id === "string" && !!id && jobs.some(job => job.approvalId === approvalId &&
    job.projectId === projectId && job.stage === "completed" && job.result?.exportId === id);
}

// Build a projection from scratch. Project records may contain custom code, paths and private notes.
export function editDetails(p: Project, query: {
  revision: number; clipIds?: string[]; gradeOffset?: number; captionOffset?: number;
}) {
  if (!query || query.revision !== p.revision) throw Error("Refresh the project revision before reading details");
  const ids = query.clipIds ?? [];
  if (query.clipIds !== undefined && (!Array.isArray(query.clipIds) || !ids.length || ids.length > 8 ||
      ids.some(id => typeof id !== "string") || new Set(ids).size !== ids.length))
    throw Error("Select one to eight different clips");
  const page = <T>(items: T[], offset: number) => {
    if (!Number.isSafeInteger(offset) || offset < 0) throw Error("Choose a nonnegative page offset");
    return { items: items.slice(offset, offset + 50), next: offset + 50 < items.length ? offset + 50 : null };
  };
  const clips = ids.map(id => {
    const c = p.clips.find(clip => clip.id === id);
    if (!c) throw Error("Select clips in the current project");
    const linked = c.linkId ? p.clips.filter(other => other.id !== id && other.linkId === c.linkId &&
      p.tracks.some(t => t.id === other.trackId && t.kind === "audio")) : [];
    return {
      id, assetId: c.assetId, in: c.in, start: c.start, duration: c.duration, speed: c.speed ?? 1,
      volume: c.volume, denoise: denoisePercent(c), denoiseAgent: c.denoise?.agent,
      muted: !!c.muted, linkId: c.linkId, linkedAudio: linked.map(({ id, assetId }) => ({ id, assetId })),
      effects: c.effects?.map(({ id, type, from, to, gradeId, params, masks, keys }) => ({
        id, type, from, to, gradeId,
        masks: masks?.map(({ id, mode, softness, grow }) => ({ id, mode, softness, grow })),
        params: Object.fromEntries(Object.entries(params ?? {}).filter(([, value]) => Number.isFinite(value))),
        keys: keys?.slice(0, 50).map(({ at, ease, params }) => ({ at, ease, params })),
      })),
      masks: c.masks?.map(({ id, mode, softness, grow }) => ({ id, mode, softness, grow })),
      // Only the Screen lane draws zoom blocks. Listing them on a camera clip made unseen zooms look saved.
      zooms: c.trackId !== "video" ? undefined : p.zooms?.filter(z => z.assetId === c.assetId && z.start < c.in + c.duration * (c.speed ?? 1) && z.end > c.in)
        .map(({ id, start, end, level, origin }) => ({ id, start, end, level, origin })),
    };
  });
  const captions = query.captionOffset === undefined ? undefined : page(p.captions ?? [], query.captionOffset);
  const grades = query.gradeOffset === undefined ? undefined : page(p.grades ?? [], query.gradeOffset);
  const result = { clips,
    ...(captions && { captions: {
      enabled: !!p.captions?.length && p.captionsEnabled !== false,
      wordsPerCaption: captionSize(p), gaps: page(captionGaps(p), query.captionOffset ?? 0),
      next: captions.next, items: captions.items.map(({ id, text, start, duration }) => ({ id, text, start, duration })) } }),
    ...(grades && { grades: { next: grades.next, items: grades.items.map(({ id, name }) => ({ id, name })) } }),
  };
  if (Buffer.byteLength(JSON.stringify(result)) > 128 * 1024) throw Error("Request fewer clip details at once");
  return result;
}
