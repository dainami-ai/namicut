// Optional authoring tool. Normal builds use the committed distribution assets.
import sharp from "sharp";
import { promises as fs } from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
const source = process.argv[2];
if (!source)
  throw new Error(
    "Usage: node scripts/prepare-wallpapers.mjs <reviewed-library-directory>",
  );
const catalogue = JSON.parse(
  await fs.readFile(path.join(source, "catalogue.json"), "utf8"),
);
const assets = JSON.parse(
  await fs.readFile(path.join(source, "asset-manifest.json"), "utf8"),
).assets;
const root = "assets/wallpapers";
await fs.mkdir(root, { recursive: true });
const rows = new Map(
  catalogue.designs.map((d) => [
    d.id,
    { id: d.id, name: d.name, family: d.family, version: 1, variants: {} },
  ]),
);
let index = 0;
async function worker() {
  while (index < assets.length) {
    const a = assets[index++],
      format = a.id.split("-").at(-1),
      file = `${a.design_id}/${format}.webp`,
      thumbnail = `${a.design_id}/${format}-thumb.webp`;
    await fs.mkdir(path.join(root, a.design_id), { recursive: true });
    const original = path.join(source, a.delivery.file),
      dest = path.join(root, file);
    const bytes = await sharp(original)
      .webp({ quality: 95, effort: 5 })
      .toBuffer();
    await fs.writeFile(dest, bytes);
    const info = await sharp(bytes).metadata();
    if (
      info.width !== a.delivery.dimensions[0] ||
      info.height !== a.delivery.dimensions[1]
    )
      throw new Error("Unexpected resize");
    await sharp(bytes)
      .resize(128, 128, { fit: "cover" })
      .webp({ quality: 90 })
      .toFile(path.join(root, thumbnail));
    rows.get(a.design_id).variants[format] = {
      file,
      thumbnail,
      width: info.width,
      height: info.height,
      sha256: createHash("sha256").update(bytes).digest("hex"),
      bytes: bytes.length,
    };
    if (index % 60 === 0) console.log(`Prepared ${index}/${assets.length}`);
  }
}
await Promise.all([worker(), worker(), worker()]);
await fs.writeFile(
  path.join(root, "catalogue.json"),
  JSON.stringify({ version: 1, designs: [...rows.values()] }, null, 2) + "\n",
);
console.log("Prepared 180 designs / 720 full-resolution distribution images");
