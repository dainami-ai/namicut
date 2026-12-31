import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { createRequire } from "node:module";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

const load = createRequire(path.resolve("package.json"));
const from = (name: string) => createRequire(path.resolve("node_modules", name, "package.json"));
function scratch(t: test.TestContext) {
  const dir = mkdtempSync(path.join(os.tmpdir(), "namicut-release-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test("the installed DOM, feed and updater dependencies still read content and versions", () => {
  const { document } = load("linkedom").parseHTML("<main><p class='caption'>A &amp; B</p></main>");
  assert.equal(document.querySelector("main > .caption").textContent, "A & B");
  const parser = from("linkedom")("htmlparser2");
  const feed = parser.parseFeed("<rss><channel><item><title>One</title></item></channel></rss>");
  assert.equal(feed.items[0].title, "One");
  const semver = from("electron-updater")("semver");
  assert.equal(semver.gt("1.0.0", "1.0.0-beta.1"), true);
  assert.equal(semver.satisfies("1.2.3", ">=1.2.0 <2"), true);
});

test("builder archives round trip through the native toolchain's extractor", async t => {
  const dir = scratch(t);
  mkdirSync(path.join(dir, "headers"));
  writeFileSync(path.join(dir, "headers", "sample.h"), "sample");
  const file = path.join(dir, "headers.tar.gz");
  await from("app-builder-lib")("tar").create({ cwd: dir, file, gzip: true, portable: true }, ["headers"]);
  await from("node-gyp")("tar").extract({ cwd: dir, file, strip: 1 });
  assert.equal(readFileSync(path.join(dir, "sample.h"), "utf8"), "sample");
});

test("both builders ship readable notices and keep maps and test bundles out of app.asar", async t => {
  const out = scratch(t);
  const mac = load("./package.json").build;
  const win = load("./scripts/windows-builder.cjs");
  const { FileMatcher } = load("app-builder-lib/out/fileMatcher");
  for (const config of [mac, win]) {
    assert.equal(config.beforePack, "./scripts/redistribution.cjs");
    assert.equal(typeof load(config.beforePack).beforePack, "function");
    assert.ok(config.extraResources.some((v: { from: string; to: string }) => v.from === "dist/redistribution" && v.to === "licenses"));
    const filter = new FileMatcher(process.cwd(), out, (s: string) => s, config.files).createFilter();
    const included = (file: string) => filter(path.resolve(file), { isDirectory: () => false });
    assert.equal(included("dist/main.cjs"), true);
    assert.equal(included("dist/assets/icons/title.png"), true);
    for (const file of ["dist/main.cjs.map", "dist/core.test.mjs", "dist/redistribution/LICENSE",
      "dist/assets/player.js.map", "dist/assets/player.test.js", "dist/NamiCut.mcpb"])
      assert.equal(included(file), false);
  }
  load(mac.beforePack).stageNotices(out);
  const read = (file: string) => readFileSync(path.join(out, file), "utf8");
  for (const name of ["LICENSE", "NOTICE", "TRADEMARK.md"]) assert.equal(read(name), readFileSync(name, "utf8"));
  const icons = read("agent-icons.txt");
  assert.ok(icons.includes("Copyright (c) 2025 thesvg.org"));
  assert.ok(icons.includes("Permission is hereby granted, free of charge"));
  assert.match(read("ONNX-Runtime-MIT.txt"), /Microsoft Corporation/);
  assert.equal(createHash("sha256").update(read("ONNX-Runtime-ThirdPartyNotices.txt")).digest("hex"),
    "143764b952fdb1a7c69ce653bfba74a7744d6a8a573bfb73e235fba356c83de3", "match the full upstream ONNX Runtime 1.31.1 notice");
  assert.match(read("LGPL-3.0.txt"), /GNU LESSER GENERAL PUBLIC LICENSE/);
  assert.match(read("GPL-3.0.txt"), /GNU GENERAL PUBLIC LICENSE/);
  const versions = JSON.parse(read("libvips-versions.json"));
  assert.ok(read("SOURCES.md").includes("libvips " + versions.vips));
  assert.equal(versions.ffi, "3.8.0", "Review the libffi notice when updating libvips");
  assert.equal(createHash("sha256").update(read("libffi-MIT.txt").replace(/\r\n/g, "\n")).digest("hex"),
    "17b64dc60f3b6897a60f971e288b973f655c2edcdf08b25f3c3dd5549857881c", "match the full upstream libffi 3.8.0 licence");
  assert.match(read("libvips-package.md"), /libvips/);
  const notices = read("npm.txt");
  for (const name of ["domutils", "electron-updater", "onnxruntime-node", "mediabunny", "@hyperframes/core", "react"])
    assert.ok(notices.includes("=== " + name + "@"), name);
  assert.ok(!notices.includes(process.cwd()));
});
