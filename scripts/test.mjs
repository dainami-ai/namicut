import { build } from "esbuild";
import { runTest } from "./scratch.cjs";
await build({
  entryPoints: ["tests/core.test.ts"],
  bundle: true,
  platform: "node",
  external: ["electron", "@hyperframes/engine", "sharp", "@hyperframes/core/compiler", "linkedom"],
  format: "esm",
  outfile: "dist/core.test.mjs",
});
await runTest(["--test", "dist/core.test.mjs", "tests/scratch.test.cjs"]);
