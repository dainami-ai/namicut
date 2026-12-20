import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { windowsFeed } from "../apps/desktop/updates";

const load = createRequire(import.meta.url);
const {names, receipt, verify} = load("../scripts/desktop-candidates.cjs");

test("updates: Windows feed is absent for QA and requires HTTPS and a signing identity", async t => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "feed-"));
  t.after(() => rm(dir, {recursive: true, force: true}));
  const url = "https://example.test/windows/";
  const signed = load("../scripts/windows-signed.cjs");
  assert.equal(load("../scripts/windows-builder.cjs").publish, null);
  assert.throws(() => signed(url, ""));
  assert.throws(() => signed("http://example.test/windows/", "Example"));
  assert.equal(windowsFeed(() => JSON.stringify({provider:"generic",url})), null);
  assert.equal(windowsFeed(() => { throw Error(); }), null);
  const config = signed(url, "Example");
  await mkdir(path.join(dir, "resources"));
  await config.afterPack({appOutDir:dir});
  const text = await readFile(path.join(dir, "resources/app-update.yml"), "utf8");
  assert.deepEqual(windowsFeed(() => text), {provider: "generic", url});
  assert.equal(windowsFeed(() => text.replace("https:", "http:")), null);
});

test("desktop candidates: require identical sources, flags and intact native artifacts", async t => {
  const root = await mkdtemp(path.join(os.tmpdir(), "candidates-"));
  t.after(() => rm(root, {recursive: true, force: true}));
  const source = {commit:"a".repeat(40), version:"1.2.3", accounts:true};
  for (const os of ["mac", "windows"]) {
    const dir = path.join(root, os);
    await mkdir(dir);
    const [file, map, manifest] = names(os, source.version);
    await writeFile(path.join(dir, file), "demo");
    await writeFile(path.join(dir, map), "blockmap");
    if (os === "mac") await writeFile(path.join(dir, manifest),
      `version: 1.2.3\nfiles:\n  - url: ${file}\n    sha512: ${createHash("sha512").update("demo").digest("base64")}\n    size: 4\n`);
    await receipt(dir, os, source);
  }
  await verify(root, source);
  await assert.rejects(verify(root, {...source, accounts:false}), /Mismatched/);
  await assert.rejects(verify(root, {...source, commit:"b".repeat(40)}), /Mismatched/);
  await writeFile(path.join(root, "windows", "latest.yml"), "changed");
  await assert.rejects(verify(root, source), /Changed artifact/);
});
