import sharp from "sharp";
import { mkdir } from "node:fs/promises";
import { spawnSync } from "node:child_process";
await mkdir("build/icon.iconset", { recursive: true });
for (const size of [16, 32, 128, 256, 512])
  for (const scale of [1, 2])
    await sharp("build/icon.svg")
      .resize(size * scale)
      .png()
      .toFile(
        `build/icon.iconset/icon_${size}x${size}${scale === 2 ? "@2x" : ""}.png`,
      );
await sharp("build/icon.svg").resize(1024).png().toFile("build/icon.png");
const r = spawnSync(
  "iconutil",
  ["-c", "icns", "build/icon.iconset", "-o", "build/icon.icns"],
  { stdio: "inherit" },
);
process.exit(r.status ?? 1);
