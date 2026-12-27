import { moveFile } from "../../packages/project-core/files";
import { words } from "../../packages/project-core/platform-words";
import { promises as fs } from "node:fs";
import path from "node:path";
import { createHash, randomUUID } from "node:crypto";
import sharp from "sharp";
import { run } from "../../packages/project-core/store";
const mac = process.platform === "darwin";
const root = mac ? "/System/Library/Desktop Pictures"
  : process.platform === "win32" ? path.join(process.env.SystemRoot || "C:\\Windows", "Web", "Wallpaper") : "";
type Entry = { id: string; name: string; file: string };
let entries: Entry[] = [];
// Remote Apple catalogue entries are deliberately excluded. Existing project copies remain valid.
export async function installedWallpapers() {
  // Windows keeps its wallpapers one folder down (Windows, ThemeA…).
  entries = (root ? await fs.readdir(root, { recursive: !mac }).catch(() => []) : [])
    .filter((n) => (mac ? /\.(heic|png|jpe?g)$/i : /\.(png|jpe?g)$/i).test(n))
    .map((name) => ({
      id: createHash("sha256").update(name).digest("hex").slice(0, 20),
      name: path.basename(name).replace(/\.[^.]+$/, ""),
      file: path.join(root, name),
    }));
  entries.sort((a, b) => a.name.localeCompare(b.name));
  return entries.map(({ id, name }) => ({
    id,
    name,
    download: false,
    thumbnailAvailable: true,
  }));
}
const pending = new Map<string, Promise<string>>();
async function validImage(file: string) {
  try {
    const m = await sharp(file).metadata();
    return !!m.width && !!m.height;
  } catch {
    return false;
  }
}
export async function wallpaperFile(
  id: string,
  cache: string,
  thumbnail = false,
): Promise<string> {
  if (!entries.length) await installedWallpapers();
  const entry = entries.find((e) => e.id === id);
  if (!entry)
    throw new Error(
      `This wallpaper is not installed on this ${words.computer}. Choose an image from your files.`,
    );
  const key = path.join(cache, id + (thumbnail ? "-thumb" : "")),
    dest = key + ".png";
  if (pending.has(key)) return pending.get(key)!;
  const task = (async () => {
    await fs.mkdir(cache, { recursive: true });
    if (await validImage(dest)) return dest;
    const temp = key + "-" + randomUUID() + ".png";
    try {
      if (!mac) await sharp(entry.file).resize(thumbnail ? { width: 320, height: 320, fit: "inside" } : undefined).png().toFile(temp);
      else await run("/usr/bin/sips", [
        ...(thumbnail ? ["-Z", "320"] : []),
        "-s",
        "format",
        "png",
        entry.file,
        "--out",
        temp,
      ]);
      if (!(await validImage(temp)))
        throw new Error(
          `This ${words.computer} wallpaper could not be decoded. Choose another image.`,
        );
      await moveFile(temp, dest);
      return dest;
    } finally {
      await fs.rm(temp, { force: true });
    }
  })();
  pending.set(key, task);
  try {
    return await task;
  } finally {
    pending.delete(key);
  }
}
export async function prepareImage(file: string, cache: string) {
  if (!/\.heic$/i.test(file)) {
    if (!(await validImage(file)))
      throw new Error("Choose a valid still image");
    return file;
  }
  if (!mac) throw new Error("HEIC pictures need a Mac. Choose a PNG, JPEG or WebP image.");
  await fs.mkdir(cache, { recursive: true });
  const dest = path.join(cache, "background-" + randomUUID() + ".png");
  try {
    await run("/usr/bin/sips", ["-s", "format", "png", file, "--out", dest]);
    if (!(await validImage(dest)))
      throw new Error("Could not decode this HEIC image");
    return dest;
  } catch (e) {
    await fs.rm(dest, { force: true });
    throw e;
  }
}
