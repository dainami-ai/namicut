import test from "node:test";
import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import path from "node:path";
import os from "node:os";
import vm from "node:vm";
import { parseHTML } from "linkedom";
import { loadSourcePackage } from "../packages/motion/source-package";
import { template, frameDocument } from "../packages/motion/index";

function packaged(entry = "index.html") {
  const m = template("clear-title");
  m.package = { id: "pkg", entry, originalEntry: "/" + entry, originalRoot: "/", variables: [], scripts: {},
    files: [{ path: "assets/slide-01.png", hash: "h", bytes: 1 }, { path: "compositions/local.png", hash: "h", bytes: 1 }, { path: "index.html", hash: "h", bytes: 1 }] };
  return m;
}
function boot(m: ReturnType<typeof packaged>) {
  const { document, window } = parseHTML('<html><body><div id="root"></div></body></html>');
  const bootstrap = frameDocument(m).match(/<script>([\s\S]*?)<\/script>/)![1];
  vm.runInNewContext(bootstrap, { window, document });
  return { document, window: window as any };
}

test("packaged compositions resolve runtime-built asset paths to pinned files", () => {
  const { document, window } = boot(packaged());
  const url = "nami-motion://asset/pkg/assets/slide-01.png";
  assert.equal(window.__namiAsset("assets/" + "slide-01.png"), url);
  assert.equal(window.__namiAsset("./assets/slide-01.png"), url);
  assert.equal(window.__namiAsset("/assets/slide-01.png"), url);
  assert.equal(window.__namiAsset("assets/missing.png"), "assets/missing.png");
  assert.equal(window.__namiAsset("https://example.com/assets/slide-01.png"), "https://example.com/assets/slide-01.png");
  assert.equal(window.__namiAsset("index.html"), "index.html", "only media files are served");
  const img = document.createElement("img");
  img.setAttribute("src", "assets/slide-01.png");
  assert.equal(img.getAttribute("src"), url);
  const div = document.createElement("div");
  div.setAttribute("style", "background-image:url('assets/slide-01.png')");
  assert.equal(div.getAttribute("style"), `background-image:url("${url}")`);
  const link = document.createElement("a");
  link.setAttribute("href", "assets/slide-01.png");
  assert.equal(link.getAttribute("href"), "assets/slide-01.png", "anchors keep their href");
});

test("runtime paths resolve from the entry's folder first, then the composition root", () => {
  const { window } = boot(packaged("compositions/card.html"));
  assert.equal(window.__namiAsset("local.png"), "nami-motion://asset/pkg/compositions/local.png");
  assert.equal(window.__namiAsset("../assets/slide-01.png"), "nami-motion://asset/pkg/assets/slide-01.png");
  assert.equal(window.__namiAsset("assets/slide-01.png"), "nami-motion://asset/pkg/assets/slide-01.png");
});

test("punctuation in a nested composition and title survives player startup", () => {
  const m = packaged("cards <demo>/index.html");
  const target = "Scene <one>";
  const title = 'Title <one> & "two" – 東京';
  m.package!.targetId = target;
  m.package!.files.push({ path: "cards <demo>/local.png", hash: "h", bytes: 1 });
  m.parameters = { title };
  const { window } = boot(m);
  window.__hfVariablesByComp = {};
  assert.equal(window.__hfVariablesByComp[target].title, title);
  assert.equal(window.__namiAsset("local.png"), "nami-motion://asset/pkg/cards%20%3Cdemo%3E/local.png");
});

test("compositions without pinned media get no resolver", () => {
  assert.ok(!frameDocument(template("clear-title")).includes("__namiAsset"));
});

test("seeking skips empty image sources and logs undecodable images instead of failing the frame", () => {
  const doc = frameDocument(packaged());
  assert.match(doc, /filter\(img=>\(img\.getAttribute\('src'\)\|\|''\)\.trim\(\)&&decoded\.get\(img\)!==img\.getAttribute\('src'\)\)/, "empty sources are skipped and each source is decoded once");
  assert.match(doc, /img\.decode\(\)\.catch\(/);
  assert.match(doc, /decoded\.set\(img,src\)/);
});

test("packer skips script strings that name no file, pins names a script joins onto a folder, and still rejects missing markup files", async () => {
  const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "namicut-runtime-assets-")));
  try {
    const src = path.join(root, "source"), dest = path.join(root, "project");
    await fs.mkdir(path.join(src, "assets"), { recursive: true }); await fs.mkdir(dest);
    const png = Buffer.from("89504e470d0a1a0a", "hex");
    await fs.writeFile(path.join(src, "assets", "slide-02.png"), png);
    await fs.writeFile(path.join(src, "assets", "logo.png"), png);
    const html = (body: string) => `<!doctype html><html><body><div data-composition-id="main" data-width="100" data-height="100" data-duration="2">${body}</div>` +
      `<script>const label="slide-01.png";const slides=["slide-02.png"];const img=new Image();img.src="assets/"+slides[0];window.__timelines={main:{seek(){},time(){return 0}}};</script></body></html>`;
    await fs.writeFile(path.join(src, "index.html"), html('<img src="assets/logo.png">'));
    const roots = [{ id: "s", name: "S", path: src }];
    const m = await loadSourcePackage({ entry: path.join(src, "index.html"), projectRoot: src, destination: dest, roots });
    assert.deepEqual(m.package!.skipped, ["slide-01.png"]);
    assert.ok(m.package!.files.some(f => f.path === "assets/slide-02.png"), "a name joined onto a folder is pinned");
    assert.ok(m.source.includes('"slide-02.png"'), "the bare name stays as written so the script can still join it");
    assert.ok(frameDocument(m).includes(`nami-motion://asset/${m.package!.id}/assets/slide-02.png`));
    await fs.writeFile(path.join(src, "index.html"), html('<img src="assets/gone.png">'));
    await assert.rejects(loadSourcePackage({ entry: path.join(src, "index.html"), projectRoot: src, destination: dest, roots }), /File unavailable/);
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

import { TOOLS } from "../packages/mcp/tools";
test("editor_review_report documents the note fields an agent must send", () => {
  const tool = TOOLS.find(t => t.name === "editor_review_report")!;
  assert.match(tool.description, /noteId/);
  assert.match(tool.description, /outcome/);
  assert.match(tool.description, /"addressed" \| "blocked" \| "open"/);
  const item = (tool.inputSchema.properties as any).notes.items;
  assert.deepEqual(item.required, ["noteId", "outcome"]);
  assert.ok(item.properties.noteId.description && item.properties.outcome.description && item.properties.reason.description);
});
