import { build } from "esbuild";
import { readFile } from "node:fs/promises";

await build({
  entryPoints: ["apps/accounts/worker.ts"],
  outfile: "release/accounts/worker.mjs",
  platform: "neutral", format: "esm", target: "es2022", bundle: true,
  minifySyntax: true,
  external: ["node:crypto"],
  define: {
    __NAMI_WORKER__: "true",
    NAMI_ACCOUNT_TOKENS: JSON.stringify(await readFile("apps/desktop/renderer/tokens.css", "utf8")),
    NAMI_GOOGLE_MARK: JSON.stringify((await readFile("apps/accounts/google.png")).toString("base64")),
    NAMI_ACCOUNT_MARK: JSON.stringify(await readFile("build/brand-mark.svg", "utf8")),
  },
});
