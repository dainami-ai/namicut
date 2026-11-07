import { promises as fs, createWriteStream } from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { spawn } from "node:child_process";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { run } from "../../packages/project-core/store";
const root = "/System/Library/Desktop Pictures";
type Entry = {
  id: string;
  name: string;
  file?: string;
  url?: string;
  thumbnail?: string;
};
let entries: Entry[] = [];
export async function installedWallpapers() {
  if (!entries.length) {
    entries = (await fs.readdir(root).catch(() => []))
      .filter((n) => /\.(heic|png|jpe?g)$/i.test(n))
      .map((name) => ({
        id: createHash("sha256").update(name).digest("hex").slice(0, 20),
        name: name.replace(/\.[^.]+$/, ""),
        file: path.join(root, name),
      }));
    try {
      const xml = await fs.readFile(
        "/System/Library/AssetsV2/com_apple_MobileAsset_DesktopPicture/com_apple_MobileAsset_DesktopPicture.xml",
        "utf8",
      );
      const catalog = {
        Assets: [
          ...xml.matchAll(/<dict>((?:(?!<dict>)[\s\S])*?)<\/dict>/g),
        ].map((m) =>
          Object.fromEntries(
            [
              ...m[1].matchAll(
                /<key>([^<]+)<\/key>\s*<string>([^<]*)<\/string>/g,
              ),
            ].map((v) => [v[1], v[2].replace(/&amp;/g, "&")]),
          ),
        ),
      };
      for (const a of catalog.Assets || []) {
        const name = String(a.DesktopPictureID || "");
        if (
          !name ||
          entries.some((e) => e.name === name) ||
          !a.__BaseURL ||
          !a.__RelativePath
        )
          continue;
        const url = new URL(a.__RelativePath, a.__BaseURL);
        if (
          url.protocol !== "https:" ||
          url.hostname !== "updates.cdn-apple.com"
        )
          continue;
        const thumb = path.join(root, ".thumbnails", name + ".heic");
        entries.push({
          id: createHash("sha256").update(name).digest("hex").slice(0, 20),
          name,
          url: url.href,
          thumbnail: await fs.stat(thumb).then(
            () => thumb,
            () => undefined,
          ),
        });
      }
    } catch {}
    entries.sort((a, b) => a.name.localeCompare(b.name));
  }
  return entries.map(({ id, name, file, thumbnail }) => ({
    id,
    name,
    download: !file,
    thumbnailAvailable: !!(file || thumbnail),
  }));
}
const pending = new Map<string, Promise<string>>();
async function download(entry: Entry, cache: string) {
  const archive = path.join(cache, entry.id + ".zip");
  if (!(await fs.stat(archive).catch(() => null))) {
    const response = await fetch(entry.url!, {
      signal: AbortSignal.timeout(120000),
      redirect: "error",
    });
    if (!response.ok || !response.body)
      throw new Error("Apple wallpaper download failed");
    const temp = archive + ".partial";
    try {
      await pipeline(
        Readable.fromWeb(response.body as any),
        createWriteStream(temp),
      );
      await fs.rename(temp, archive);
    } catch (e) {
      await fs.rm(temp, { force: true });
      throw e;
    }
  }
  const files = (await run("/usr/bin/unzip", ["-Z1", archive]))
    .trim()
    .split("\n");
  const image = files
    .filter(
      (n) =>
        /\.(heic|png|jpe?g)$/i.test(n) &&
        !n.includes("__MACOSX") &&
        !/thumbnail/i.test(n),
    )
    .sort((a, b) => Number(/\.heic$/i.test(b)) - Number(/\.heic$/i.test(a)))[0];
  if (!image) throw new Error("No still wallpaper in this Apple asset");
  const dest = path.join(cache, entry.id + "-source" + path.extname(image));
  const child = spawn("/usr/bin/unzip", ["-p", archive, image], {
    stdio: ["ignore", "pipe", "pipe"],
  });
  const status = new Promise<void>((resolve, reject) => {
    child.on("error", reject);
    child.on("close", (code) =>
      code === 0
        ? resolve()
        : reject(new Error("Could not read Apple wallpaper")),
    );
    child.stderr.resume();
  });
  await Promise.all([pipeline(child.stdout, createWriteStream(dest)), status]);
  return dest;
}
export async function wallpaperFile(
  id: string,
  cache: string,
  thumbnail = false,
) {
  if (!entries.length) await installedWallpapers();
  const entry = entries.find((e) => e.id === id);
  if (!entry) throw new Error("Wallpaper not available");
  const key = id + (thumbnail ? "-thumb" : "");
  if (pending.has(key)) return pending.get(key)!;
  const task = (async () => {
    await fs.mkdir(cache, { recursive: true });
    const dest = path.join(cache, key + ".png");
    if (await fs.stat(dest).catch(() => null)) return dest;
    const source = thumbnail ? entry.thumbnail || entry.file : entry.file;
    if (thumbnail && !source) throw new Error("No local thumbnail");
    const file = source || (await download(entry, cache));
    await run("/usr/bin/sips", [
      ...(thumbnail ? ["-Z", "320"] : []),
      "-s",
      "format",
      "png",
      file,
      "--out",
      dest,
    ]);
    return dest;
  })();
  pending.set(key, task);
  try {
    return await task;
  } catch (e) {
    pending.delete(key);
    throw e;
  }
}
export async function prepareImage(file: string, cache: string) {
  if (!/\.heic$/i.test(file)) return file;
  const dest = path.join(cache, "background-" + Date.now() + ".png");
  await fs.mkdir(cache, { recursive: true });
  await run("/usr/bin/sips", ["-s", "format", "png", file, "--out", dest]);
  return dest;
}
