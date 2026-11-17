import { build } from "esbuild";
import { mkdir, copyFile, cp } from "node:fs/promises";
await mkdir("dist", { recursive: true });
await Promise.all([
  build({
    entryPoints: ["apps/desktop/capture-preload.ts"],
    bundle: true,
    platform: "node",
    format: "cjs",
    outfile: "dist/capture-preload.cjs",
    external: ["electron"],
  }),
  build({
    entryPoints: ["apps/desktop/main.ts"],
    bundle: true,
    platform: "node",
    format: "cjs",
    outfile: "dist/main.cjs",
    external: ["electron"],
    packages: "external",
    sourcemap: true,
  }),
  build({
    entryPoints: ["apps/desktop/preload.ts"],
    bundle: true,
    platform: "node",
    format: "cjs",
    outfile: "dist/preload.cjs",
    external: ["electron"],
  }),
  build({
    entryPoints: ["packages/mcp/stdio.ts"],
    bundle: true,
    platform: "node",
    format: "cjs",
    outfile: "dist/mcp.cjs",
  }),
  build({
    entryPoints: ["apps/desktop/renderer/main.tsx"],
    bundle: true,
    platform: "browser",
    format: "esm",
    outfile: "dist/ui.js",
    sourcemap: true,
  }),
]);
await copyFile("apps/desktop/renderer/index.html", "dist/index.html");
await copyFile("build/icon.svg", "dist/icon.svg");

await copyFile("scripts/transcribe.py", "dist/transcribe.py");

await cp("assets/wallpapers", "dist/wallpapers", { recursive: true });
