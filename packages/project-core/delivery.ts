import { promises as fs } from "node:fs";
import path from "node:path";
import { atomic, confined } from "./store";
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
};
export type DeliveryManifest = {
  schemaVersion: 1;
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
  if (manifest?.schemaVersion !== 1 || !Array.isArray(manifest.exports))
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
      !Number.isInteger(item.width) ||
      item.width < 16 ||
      item.width > 7680 ||
      !Number.isInteger(item.height) ||
      item.height < 16 ||
      item.height > 7680 ||
      !Number.isInteger(item.fps) ||
      item.fps < 1 ||
      item.fps > 60 ||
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
      ? path.relative(dir, await confined(dir, record.path))
      : record.path;
    await existingExport(dir, relative);
    const manifest = await readDelivery(dir);
    if (manifest.exports.some((item) => item.path === relative))
      throw new Error("This export is already recorded; export to a new file");
    manifest.exports.push({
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
      await existingExport(dir, record.path);
    }
    manifest.finalExportId = id;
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
