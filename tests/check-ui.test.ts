import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { copyFile, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";

test("the colour check finds the renderer in a checkout with spaces", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "editor checkout "));
  try {
    const scripts = path.join(root, "scripts");
    const renderer = path.join(root, "apps/desktop/renderer");
    await mkdir(scripts);
    await mkdir(renderer, { recursive: true });
    const checker = path.join(scripts, "check-ui.mjs");
    await copyFile("scripts/check-ui.mjs", checker);
    await writeFile(path.join(scripts, "ui-colors-baseline.json"), "{}");
    const check = () => spawnSync(process.execPath, [checker], { encoding: "utf8" });
    const clean = check();
    assert.equal(clean.status, 0, clean.stderr);
    await writeFile(path.join(renderer, "sample.css"), "body { color: #abcdef }");
    const violation = check();
    assert.equal(violation.status, 1);
    assert.match(violation.stderr, /sample\.css: #abcdef/);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
