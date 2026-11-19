import { build } from "esbuild";
import { spawnSync } from "node:child_process";
await build({
  entryPoints: ["tests/core.test.ts"],
  bundle: true,
  platform: "node",
  external: ["electron", "@hyperframes/engine", "sharp", "@hyperframes/core/compiler", "linkedom"],
  format: "esm",
  outfile: "dist/core.test.mjs",
});
process.exit(
  spawnSync(process.execPath, ["--test", "dist/core.test.mjs"], {
    stdio: "inherit",
  }).status ?? 1,
);
