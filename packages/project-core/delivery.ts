import { promises as fs } from "node:fs";
import path from "node:path";
import { atomic, confined, projectRelative } from "./store";
import { uid } from "./index";

/** Project-independent delivery state. Durations use the editor's microseconds. */
export type ExportRecord = {
  id: string;
  path: string;
  revision: number;
  createdAt: string;
  duration: number;
  width: number;
  height: number;
  fps: number;
  kind?: "video" | "audio" | "subtitles" | "text";
  format?: string;
  bytes?: number;
  contentHash?: string;
  settings?: Record<string, unknown>;
  copyPath?: string;
  copyError?: string;
};
export type DeliveryManifest = {
  schemaVersion: 1 | 2;
  exports: ExportRecord[];
  finalExportId: string | null;
};
export type NewExport = Omit<ExportRecord, "id" | "createdAt">;
const FILE = "delivery.nami.json";
const pending = new Map<string, Promise<unknown>>();
const empty = (): DeliveryManifest => ({
  schemaVersion: 1,
  exports: [],
  finalExportId: null,
});
function validPath(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.length > 0 &&
    !value.includes("\\") &&
    !value.includes("\0") &&
    !path.isAbsolute(value) &&
    value.split("/").every((p) => !!p && p !== "." && p !== "..") &&
    value.startsWith("exports/")
  );
}
function validate(manifest: DeliveryManifest) {
  if (
    ![1, 2].includes(manifest?.schemaVersion) ||
    !Array.isArray(manifest.exports)
  )
    throw new Error("Invalid delivery manifest");
  const ids = new Set<string>(),
    paths = new Set<string>();
  for (const item of manifest.exports) {
    if (
      !item ||
      !/^[a-zA-Z0-9_-]{1,128}$/.test(item.id) ||
      ids.has(item.id) ||
      !validPath(item.path) ||
      paths.has(item.path) ||
      !Number.isSafeInteger(item.revision) ||
      item.revision < 0 ||
      !Number.isSafeInteger(item.duration) ||
      item.duration <= 0 ||
      (item.kind !== undefined &&
        !["video", "audio", "subtitles", "text"].includes(item.kind)) ||
      ((!item.kind || item.kind === "video") &&
        (!Number.isInteger(item.width) ||
          item.width < 16 ||
          item.width > 7680 ||
          !Number.isInteger(item.height) ||
          item.height < 16 ||
          item.height > 7680 ||
          (item.format === "mov" ? !Number.isFinite(item.fps) : !Number.isInteger(item.fps)) ||
          item.fps < 1 ||
          item.fps > 60)) ||
      (item.contentHash !== undefined &&
        (typeof item.contentHash !== "string" ||
          !/^[a-f0-9]{64}$/.test(item.contentHash))) ||
      (item.copyPath !== undefined && typeof item.copyPath !== "string") ||
      (item.copyError !== undefined && typeof item.copyError !== "string") ||
      (item.kind !== undefined &&
        item.kind !== "video" &&
        !(
          { audio: ["wav", "m4a"], subtitles: ["srt"], text: ["txt"] }[
            item.kind
          ] as string[]
        ).includes(item.format || "")) ||
      (item.bytes !== undefined &&
        (!Number.isSafeInteger(item.bytes) || item.bytes < 0)) ||
      typeof item.createdAt !== "string" ||
      !Number.isFinite(Date.parse(item.createdAt))
    )
      throw new Error("Invalid export record");
    ids.add(item.id);
    paths.add(item.path);
  }
  if (
    manifest.finalExportId !== null &&
    (!manifest.finalExportId || !ids.has(manifest.finalExportId))
  )
    throw new Error("Final export is not in this project's history");
  const final = manifest.exports.find((r) => r.id === manifest.finalExportId);
  if (final?.kind && final.kind !== "video")
    throw new Error("Only a video export can be selected as final");
}
async function directory(projectDirectory: string) {
  const dir = await fs.realpath(projectDirectory);
  if (!(await fs.stat(dir)).isDirectory())
    throw new Error("Project folder not found");
  return dir;
}
async function serialize<T>(
  projectDirectory: string,
  action: (dir: string) => Promise<T>,
): Promise<T> {
  const dir = await directory(projectDirectory);
  const previous = pending.get(dir) || Promise.resolve();
  const work = previous.catch(() => {}).then(() => action(dir));
  pending.set(dir, work);
  try {
    return await work;
  } finally {
    if (pending.get(dir) === work) pending.delete(dir);
  }
}
export async function readDelivery(
  projectDirectory: string,
): Promise<DeliveryManifest> {
  const dir = await directory(projectDirectory),
    file = path.join(dir, FILE);
  try {
    await fs.lstat(file);
  } catch (e: any) {
    if (e.code === "ENOENT") return empty();
    throw e;
  }
  const resolved = await confined(dir, file);
  const manifest = JSON.parse(
    await fs.readFile(resolved, "utf8"),
  ) as DeliveryManifest;
  validate(manifest);
  return manifest;
}
async function existingExport(dir: string, relative: string) {
  if (!validPath(relative))
    throw new Error("Exports must be inside the project's exports folder");
  const file = await confined(dir, path.join(dir, relative));
  const exportDirectory = await confined(dir, path.join(dir, "exports"));
  await confined(exportDirectory, file);
  if (!(await fs.stat(file)).isFile()) throw new Error("Export file not found");
  return file;
}
/** Append a completed export. Existing entries and the chosen final stay unchanged. */
export async function recordExport(
  projectDirectory: string,
  record: NewExport,
): Promise<DeliveryManifest> {
  return serialize(projectDirectory, async (dir) => {
    const relative = path.isAbsolute(record.path)
      ? projectRelative(dir, await confined(dir, record.path))
      : record.path;
    await existingExport(dir, relative);
    const manifest = await readDelivery(dir);
    if (manifest.exports.some((item) => item.path === relative))
      throw new Error("This export is already recorded; export to a new file");
    manifest.schemaVersion = 2;
    manifest.exports.push({
      ...record,
      id: uid(),
      path: relative,
      revision: record.revision,
      createdAt: new Date().toISOString(),
      duration: record.duration,
      width: record.width,
      height: record.height,
      fps: record.fps,
    });
    validate(manifest);
    await atomic(path.join(dir, FILE), manifest);
    return manifest;
  });
}
/** Selecting a final changes delivery state only, never the editing revision. */
export async function setFinalExport(
  projectDirectory: string,
  id: string | null,
): Promise<DeliveryManifest> {
  return serialize(projectDirectory, async (dir) => {
    const manifest = await readDelivery(dir);
    if (id !== null) {
      const record = manifest.exports.find((item) => item.id === id);
      if (!record) throw new Error("Export not found in this project");
      if (record.kind && record.kind !== "video")
        throw new Error("Only a video export can be selected as final");
      await existingExport(dir, record.path);
    }
    manifest.finalExportId = id;
    validate(manifest);
    await atomic(path.join(dir, FILE), manifest);
    return manifest;
  });
}
/** Forgets an export (its file is moved to the Trash by the caller). If it was the Final, no export is Final. */
export async function removeExport(projectDirectory: string, id: string): Promise<DeliveryManifest> {
  return serialize(projectDirectory, async (dir) => {
    const manifest = await readDelivery(dir);
    if (!manifest.exports.some((item) => item.id === id)) throw new Error("Export not found in this project");
    manifest.exports = manifest.exports.filter((item) => item.id !== id);
    if (manifest.finalExportId === id) manifest.finalExportId = null;
    validate(manifest);
    await atomic(path.join(dir, FILE), manifest);
    return manifest;
  });
}
export async function resolveExportPath(
  projectDirectory: string,
  id: string,
): Promise<string> {
  const dir = await directory(projectDirectory),
    manifest = await readDelivery(dir);
  const record = manifest.exports.find((item) => item.id === id);
  if (!record) throw new Error("Export not found in this project");
  return existingExport(dir, record.path);
}

/** Delivery-copy metadata may change; the canonical artifact and revision never do. */
export async function recordDeliveryCopy(
  projectDirectory: string,
  id: string,
  copyPath: string,
) {
  return serialize(projectDirectory, async (dir) => {
    const manifest = await readDelivery(dir);
    const record = manifest.exports.find((r) => r.id === id);
    if (!record) throw new Error("Export not found");
    await existingExport(dir, record.path);
    record.copyPath = copyPath;
    delete record.copyError;
    manifest.schemaVersion = 2;
    validate(manifest);
    await atomic(path.join(dir, FILE), manifest);
    return manifest;
  });
}
