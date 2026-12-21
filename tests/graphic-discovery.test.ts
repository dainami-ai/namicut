import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import os from "node:os";
import { apply } from "../packages/project-core";
import { ProjectStore } from "../packages/project-core/store";
import { connectRoot, listLibrary, resolveLibraryGraphicId } from "../packages/motion/catalogue";
import { checkGraphic, describeGraphic, loadLibraryGraphic } from "../packages/motion/library-items";
import { planSnapshot } from "../packages/export/snapshot";
import { PROJECT_METHODS, TOOL_METHODS, TOOLS, WRITE_METHODS } from "../packages/mcp/tools";

test("graphic inspection and draft preview are reads, placement is a project write", () => {
  const method = TOOL_METHODS.editor_graphic_add;
  assert.ok(PROJECT_METHODS.has(method) && WRITE_METHODS.has(method));
  assert.ok(!WRITE_METHODS.has(TOOL_METHODS.editor_library_get) && !WRITE_METHODS.has(TOOL_METHODS.editor_preview));
  const schema = (name: string) => TOOLS.find(t => t.name === name)!.inputSchema;
  assert.deepEqual(schema("editor_graphic_add").required, ["id", "digest", "start", "revision"]);
  assert.deepEqual(schema("editor_preview").properties.graphic.required, ["id", "digest", "start"]);
});

test("two packs, duplicate names, a second page and an indexed manifest beside a different graphic.json", async t => {
  const base = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "graphic-discovery-")));
  t.after(() => fs.rm(base, { recursive: true, force: true }));
  const source = path.join(base, "packs"), workspace = path.join(base, "studio"), draft = path.join(base, "draft");
  await fs.mkdir(workspace);
  const store = new ProjectStore();
  await store.setWorkspace(workspace);
  await store.create("Compare");
  const version = "1.0.0";
  const variables = [{ id: "title", type: "string", default: "Savings" }];
  for (const pack of ["a", "b"]) {
    const folder = path.join(source, pack);
    await fs.mkdir(folder, { recursive: true });
    const write = (file: string, data: unknown) => fs.writeFile(path.join(folder, file), JSON.stringify(data));
    const items: object[] = [];
    const add = async (kind: string, id: string, data: object) => {
      const manifest = id + ".json";
      items.push({ id, version, kind, manifest });
      await write(manifest, { id, version, schema: "namicut." + kind + "/1", ...data });
    };
    const html = `<html data-composition-variables='${JSON.stringify(variables)}'><body><main data-composition-id="main" data-duration="2" data-width="640" data-height="360">${pack}</main><script>window.__timelines={main:{seek(){}}};</script></body></html>`;
    await fs.writeFile(path.join(folder, "index.html"), html);
    await write("graphic.json", { unexpected: true });
    await add("style", "style-" + pack, { graphics: ["title"] });
    await add("graphic", "title", { name: "Result", engine: "hyperframes/1", width: 640, height: 360,
      variables, parameters: { title: "Savings" }, duration: 2000000, entry: "index.html",
      files: [{ path: "index.html", hash: createHash("sha256").update(html).digest("hex"), bytes: Buffer.byteLength(html) }] });
    if (pack === "b") for (let i = 0; i < 200; i++) await add("graphic", "entry-" + i, { name: "Example " + i });
    await write("collection.json", { schema: "namicut.collection/1", id: pack, items });
  }
  await connectRoot(workspace, source);
  const listing = await listLibrary(workspace, { kind: "graphic", limit: 200 });
  const id = listing.roots[0].id + ":b:title";
  assert.equal(listing.nextCursor, 200);
  assert.ok(!listing.items.some(i => i.id === id));
  assert.equal(await resolveLibraryGraphicId(workspace, id), id);
  assert.equal(await resolveLibraryGraphicId(workspace, "title", "style-b"), id);
  assert.equal(await resolveLibraryGraphicId(workspace, "Result", "style-b", "b"), id);
  await assert.rejects(resolveLibraryGraphicId(workspace, "title"), /Ambiguous.*full ID/);
  await assert.rejects(resolveLibraryGraphicId(workspace, "title", "style-a", "b"), /No matching/);
  const loaded = await loadLibraryGraphic(workspace, id, draft);
  const info = describeGraphic(loaded);
  assert.equal(info.item.version, version);
  assert.equal(info.controls[0].id, "title");
  assert.equal(info.dependencies[0].path, "index.html");
  assert.ok(!JSON.stringify(info).includes(base));
  const canvas = store.project!.canvas;
  const request = { digest: info.digest, version, parameters: { title: "Smaller" } };
  assert.throws(() => checkGraphic(loaded, { ...request, digest: "stale" }, canvas), /changed since preview/);
  assert.throws(() => checkGraphic(loaded, { ...request, version: "2.0.0" }, canvas), /changed since preview/);
  assert.throws(() => checkGraphic(loaded, { parameters: { typo: "wrong" } }, canvas), /Available controls: title/);
  assert.throws(() => checkGraphic(loaded, request, { ...canvas, width: 360, height: 640 }), /fitToCanvas/);
  const motion = checkGraphic(loaded, request, canvas);
  assert.equal(motion.templateId, id);
  assert.equal(motion.parameters.title, "Smaller");
  const project = store.project!;
  const proposed = apply(project, { type: "motion", motion, start: 0 }, project.revision);
  const plan = await planSnapshot(proposed, store.directory, [], { start: 0, end: 2000000 }, { motionIds: [motion.id], directory: draft });
  assert.ok(plan.files.length && plan.files.every(f => f.source.startsWith(draft + path.sep)));
  assert.equal(store.project!.clips.length, 0);
  await fs.unlink(path.join(source, "b", "index.html"));
  await assert.rejects(loadLibraryGraphic(workspace, id, draft), /index.html.*Locate/);
});
