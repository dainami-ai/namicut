import test from "node:test";
import assert from "node:assert/strict";
import { apply, createProject, ticks, type Asset } from "../packages/project-core/index";
import { TOOLS } from "../packages/mcp/tools";

const video = (id: string): Asset => ({ id, kind: "video", name: id + ".mp4", path: id + ".mp4", duration: ticks(4), width: 1080, height: 1920, hasAudio: true });

test("importing media without a place adds the asset only, never a clip past the end", () => {
  let p = createProject("Import");
  p = apply(p, { type: "import", assets: [video("a")] }, p.revision);
  assert.equal(p.clips.length, 1, "the user's own import still lays the first file on the timeline");
  const before = p.clips.length;
  p = apply(p, { type: "import", assets: [video("b")], insert: false }, p.revision);
  assert.equal(p.clips.length, before);
  assert.ok(p.assets.some((a) => a.id === "b"));
});

test("importing with a start places exactly one clip per file there", () => {
  let p = createProject("Import");
  p = apply(p, { type: "import", assets: [video("a")] }, p.revision);
  p = apply(p, { type: "import", assets: [video("b")], start: ticks(1) }, p.revision);
  const placed = p.clips.filter((c) => c.assetId === "b");
  assert.equal(placed.length, 1);
  assert.equal(placed[0].start, ticks(1));
  assert.throws(() => apply(p, { type: "import", assets: [video("c")], start: -1 }, p.revision), /microseconds/);
});

test("the first video sizes an empty project's canvas even when only added to media", () => {
  let p = createProject("Import");
  p = apply(p, { type: "import", assets: [video("a")], insert: false }, p.revision);
  assert.deepEqual([p.canvas.width, p.canvas.height], [1080, 1920]);
  assert.equal(p.clips.length, 0);
});

test("editor_import tells agents a clip is placed only at start", () => {
  const tool = TOOLS.find((t) => t.name === "editor_import")!;
  assert.match(tool.description, /Without start it adds no clip/);
  assert.ok((tool.inputSchema.properties as any).start);
});
