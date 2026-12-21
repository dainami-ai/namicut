import { build } from "esbuild";
import { runTest } from "./scratch.cjs";
await build({ entryPoints: ["tests/custom-effect.electron.ts"], bundle: true, platform: "node", format: "esm", packages: "external", outfile: "dist/custom-effect-electron.mjs" });
await runTest(["dist/custom-effect-electron.mjs"], { electron: true });
