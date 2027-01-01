import { stageWallpapers, wallpaperOrigin } from "./stage-wallpapers.mjs";
const origin = wallpaperOrigin(process.env.NAMI_WALLPAPER_ORIGIN);
import { execFileSync } from "node:child_process";
import path from "node:path";
import { build } from "esbuild";
import { buildClaudeExtension } from "./claude-extension.mjs";
import { changelogEntry } from "./changelog.cjs";
import { mkdir, copyFile, cp, rm, readFile } from "node:fs/promises";
const { version, build: packaging } = JSON.parse(await readFile("package.json", "utf8"));
const define = {
  "__NAMI_WALLPAPER_ORIGIN__": JSON.stringify(origin),
  // The one place the app version comes from: package.json.
  "__NAMI_VERSION__": JSON.stringify(version),
  // The update feed: package.json build.publish is the one place it is configured.
  "__NAMI_UPDATE_FEED__": JSON.stringify(packaging?.publish ?? null),
  // The card after an update: the first three changes of this version's CHANGELOG.md entry.
  "__NAMI_NEWS__": JSON.stringify(changelogEntry(await readFile("CHANGELOG.md", "utf8"), version)?.items.slice(0, 3) ?? []),
  "process.env.NAMI_MOTION_PLAYER": JSON.stringify(process.env.NAMI_MOTION_PLAYER || "hyperframes"),
};
// Package only this build's product outputs, never old diagnostic/test bundles.
await rm("dist",{recursive:true,force:true});
await mkdir("dist", { recursive: true });
if (process.platform === "win32") {
  const csc = path.join(process.env.SystemRoot, "Microsoft.NET", "Framework64", "v4.0.30319", "csc.exe");
  // The .NET Framework compiler interprets forward slashes as option separators.
  const output = path.resolve("dist", "nami-geometry.exe");
  const source = path.resolve("native", "capture-windows", "Geometry.cs");
  execFileSync(csc, ["/nologo", "/optimize+", "/out:" + output, source], {stdio:"inherit"});
  await copyFile("apps/desktop/windows-media.cjs", "dist/windows-media.cjs");
  await copyFile("apps/desktop/windows-media.html", "dist/windows-media.html");
}
await Promise.all([
  build({entryPoints:["apps/desktop/bootstrap.ts"],platform:"node",format:"cjs",outfile:"dist/main.cjs"}),
  build({entryPoints:["apps/desktop/export-worker.ts"],bundle:true,platform:"node",format:"cjs",outfile:"dist/export-worker.cjs",external:["electron"],packages:"external"}),
  build({entryPoints:["apps/desktop/cutout-worker.ts"],bundle:true,platform:"node",format:"cjs",outfile:"dist/cutout-worker.cjs",external:["electron"],packages:"external"}),
  build({entryPoints:["apps/desktop/frame-worker.ts"],bundle:true,platform:"node",format:"cjs",outfile:"dist/frame-worker.cjs",external:["electron"],packages:"external"}),
  build({entryPoints:["apps/desktop/reference-worker.ts"],bundle:true,platform:"node",format:"cjs",outfile:"dist/reference-worker.cjs",external:["electron"],packages:"external"}),
  build({entryPoints:["packages/motion/media-runtime.ts"],bundle:true,platform:"browser",format:"iife",outfile:"dist/motion-media.js"}),
  // The new preview player: engine worker and audio worklet (see apps/desktop/renderer/engine).
  build({entryPoints:["apps/desktop/renderer/engine/engine-worker.ts"],bundle:true,platform:"browser",format:"iife",outfile:"dist/engine-worker.js",sourcemap:true}),
  build({entryPoints:["apps/desktop/renderer/engine/audio-mixer.worklet.ts"],bundle:true,platform:"browser",format:"iife",outfile:"dist/audio-mixer.js"}),
  build({entryPoints:["apps/desktop/renderer/review-mic.worklet.ts"],bundle:true,platform:"browser",format:"iife",outfile:"dist/review-mic.js"}),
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
    outfile: "dist/desktop.cjs",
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
    metafile: true,
    entryPoints: ["packages/mcp/stdio.ts"],
    bundle: true,
    platform: "node",
    format: "cjs",
    outfile: "dist/mcp.cjs",
  }).then(result => buildClaudeExtension(version, result.metafile.inputs)),
  build({ define, entryPoints: ["packages/mcp/cli.ts"], bundle: true, platform: "node", format: "cjs", outfile: "dist/cli.cjs" }),
  build({
    define: {...define, "process.env.NODE_ENV": JSON.stringify(process.env.NAMI_REACT_DEV === "1" ? "development" : "production")},
    entryPoints: ["apps/desktop/renderer/main.tsx"],
    bundle: true,
    platform: "browser",
    format: "esm",
    outfile: "dist/ui.js",
    sourcemap: true,
  }),
]);
await copyFile("apps/desktop/renderer/index.html", "dist/index.html");
await copyFile("apps/desktop/camera-box.html", "dist/camera-box.html");
await copyFile("build/icon.svg", "dist/icon.svg");
await copyFile("build/brand-mark.svg", "dist/brand-mark.svg");

await copyFile("scripts/transcribe.py", "dist/transcribe.py");

await stageWallpapers(origin);
await cp("assets/agents", "dist/agents", { recursive: true });
await cp("assets/start", "dist/start", { recursive: true });
await copyFile("node_modules/@hyperframes/core/dist/hyperframe.runtime.iife.js", "dist/hyperframes.runtime.js");
await mkdir("dist/licenses", { recursive: true });
await copyFile("node_modules/@hyperframes/player/LICENSE", "dist/licenses/hyperframes-player.txt");
await copyFile("node_modules/@hyperframes/core/LICENSE", "dist/licenses/hyperframes-core.txt");

await copyFile("node_modules/@hyperframes/parsers/LICENSE", "dist/licenses/hyperframes-parsers.txt");

await copyFile('node_modules/@hyperframes/engine/LICENSE','dist/licenses/hyperframes-engine.txt');

await cp("assets/skills", "dist/skills", { recursive: true });
