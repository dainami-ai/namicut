import { build } from "esbuild";
import { mkdir, copyFile, cp } from "node:fs/promises";
const define = {
  "process.env.NAMI_MOTION_PLAYER": JSON.stringify(process.env.NAMI_MOTION_PLAYER || "legacy"),
};
await mkdir("dist", { recursive: true });
await Promise.all([
  build({
    define,
    entryPoints: ["apps/desktop/capture-preload.ts"],
    bundle: true,
    platform: "node",
    format: "cjs",
    outfile: "dist/capture-preload.cjs",
    external: ["electron"],
  }),
  build({
    define,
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
    define,
    entryPoints: ["apps/desktop/preload.ts"],
    bundle: true,
    platform: "node",
    format: "cjs",
    outfile: "dist/preload.cjs",
    external: ["electron"],
  }),
  build({
    define,
    entryPoints: ["packages/mcp/stdio.ts"],
    bundle: true,
    platform: "node",
    format: "cjs",
    outfile: "dist/mcp.cjs",
  }),
  build({
    define,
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
await copyFile("build/brand-mark.svg", "dist/brand-mark.svg");

await copyFile("scripts/transcribe.py", "dist/transcribe.py");

await cp("assets/wallpapers", "dist/wallpapers", { recursive: true });
await copyFile("node_modules/@hyperframes/core/dist/hyperframe.runtime.iife.js", "dist/hyperframes.runtime.js");
await mkdir("dist/licenses", { recursive: true });
await copyFile("node_modules/@hyperframes/player/LICENSE", "dist/licenses/hyperframes-player.txt");
await copyFile("node_modules/@hyperframes/core/LICENSE", "dist/licenses/hyperframes-core.txt");
