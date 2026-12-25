import { createHash } from "node:crypto";
import { copyFile, cp, mkdir, readFile, stat } from "node:fs/promises";
import path from "node:path";
import sharp from "sharp";

// No origin configured = the existing fully offline distribution. Never publish
// a reduced build without a pinned catalogue and a provisioned original store.
export function wallpaperOrigin(value) {
  if (!value) return "";
  const url = new URL(value);
  if (url.protocol !== "https:" || url.origin !== value) throw Error("Expected an HTTPS wallpaper origin");
  return url.origin;
}

export async function stageWallpapers(origin) {
  const root = "assets/wallpapers", dest = "dist/wallpapers";
  if (!origin) return cp(root, dest, { recursive: true });
  const { designs } = JSON.parse(await readFile(path.join(root, "catalogue.json"), "utf8"));
  const defaults = designs.filter(d => d.id === "graphite-06");
  if (defaults.length !== 1) throw Error("Default wallpaper missing");
  let total = 0;
  await mkdir(dest, { recursive: true });
  for (const file of ["catalogue.json", "PROVENANCE.json"])
    await copyFile(path.join(root, file), path.join(dest, file));
  for (const design of designs) {
    await mkdir(path.join(dest, design.id), { recursive: true });
    for (const v of Object.values(design.variants)) {
      const file = path.join(root, v.file);
      const data = await readFile(file);
      if (data.length !== v.bytes || createHash("sha256").update(data).digest("hex") !== v.sha256)
        throw Error("Wallpaper does not match the catalogue: " + v.file);
      if (design === defaults[0]) {
        await copyFile(file, path.join(dest, v.file));
        total += v.bytes;
      }
      // Keep the 180-tile gallery inexpensive to decode.
      await copyFile(path.join(root, v.thumbnail), path.join(dest, v.thumbnail));
      const preview = await sharp(data).resize(960, 960, { fit: "inside" })
        .webp({ quality: 86, effort: 3 }).toFile(path.join(dest, v.file.replace(".webp", "-preview.webp")));
      total += preview.size + (await stat(path.join(root, v.thumbnail))).size;
    }
  }
  console.log("Bundled wallpaper images:", total, "bytes");
  if (total > 20_000_000) throw Error("Review wallpaper image budget before packaging");
}
