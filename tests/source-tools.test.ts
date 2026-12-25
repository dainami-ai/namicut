import test from "node:test";
import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import path from "node:path";
import os from "node:os";
import { execFileSync } from "node:child_process";
import sharp from "sharp";
import { inspectReference, levelRises, referenceWindow } from "../apps/desktop/reference";
import { binary, type ProjectStore } from "../packages/project-core/store";
import { checkFramesArgs, sourceFrames, sourceTimeLabel } from "../apps/desktop/source-frames";
import { TOOLS, TOOL_METHODS, PROJECT_METHODS, WRITE_METHODS } from "../packages/mcp/tools";
import { AGENT_GUIDE } from "../packages/mcp/guide";
import { savePictures } from "../packages/mcp/cli-pictures";

const S = 1_000_000;

test("source tools: frames and search are read-only project tools (no edit lock)", () => {
  assert.equal(TOOL_METHODS.editor_reference, "reference");
  assert.equal(TOOL_METHODS.editor_source_frames, "sourceFrames");
  assert.equal(TOOL_METHODS.editor_source_search, "sourceSearch");
  for (const m of ["sourceFrames", "sourceSearch", "reference"]) {
    assert.ok(PROJECT_METHODS.has(m), m);
    assert.ok(!WRITE_METHODS.has(m), m + " must not take the edit lock");
  }
  for (const name of ["editor_source_frames", "editor_source_search", "editor_reference"]) {
    const tool = TOOLS.find((t) => t.name === name)!;
    assert.ok(tool, name);
    const props = (tool.inputSchema as any).properties;
    assert.ok(props.projectId, "takes a projectId");
    assert.ok(!props.summary, "no summary: it changes nothing");
    assert.match(tool.description, /read-only/i);
  }
  const frames = TOOLS.find((t) => t.name === "editor_source_frames")!;
  assert.match(frames.description, /microseconds/);
  assert.match(frames.description, /contact sheet/);
  assert.match(TOOLS.find((t) => t.name === "editor_source_search")!.description, /on-screen text and speech/);
  assert.match(AGENT_GUIDE, /Filmed video and Materials/);
  assert.match(AGENT_GUIDE, /editor_source_search/);
  assert.match(AGENT_GUIDE, /editor_source_frames/);
});

test("source tools: frame requests are checked with plain reasons", () => {
  const ok = checkFramesArgs({ times: [0, 2 * S] }, 10 * S);
  assert.deepEqual(ok, { times: [0, 2 * S], crop: undefined, sheet: false, maxEdge: 1280 });
  assert.equal(checkFramesArgs({ range: { start: 0, end: 4 * S, count: 4 }, sheet: true }, 10 * S).maxEdge, 1600);
  assert.throws(() => checkFramesArgs({ times: [0], crop: { x: 0.5, y: 0, w: 0.6, h: 1 } }, 10 * S), /crop/);
  assert.throws(() => checkFramesArgs({ times: [0], crop: { x: 0, y: 0, w: 0, h: 1 } }, 10 * S), /crop/);
  assert.throws(() => checkFramesArgs({ times: [0], range: { start: 0, end: 1, count: 1 } }, 10 * S), /either/);
  assert.throws(() => checkFramesArgs({ times: Array(25).fill(0) }, 10 * S), /24/);
  assert.throws(() => checkFramesArgs({ times: [0], maxEdge: 5000 }, 10 * S), /maxEdge/);
});

test("source tools: frames at source times, cropped, and as one contact sheet", async (t) => {
  const dir = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "nami-frames-")));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const file = path.join(dir, "c.mp4");
  // Red for 2 s, then blue.
  execFileSync(binary("ffmpeg"), ["-v", "error", "-y", "-f", "lavfi", "-i", "color=c=red:s=640x360:r=30:d=2", "-f", "lavfi", "-i", "color=c=blue:s=640x360:r=30:d=3",
    "-filter_complex", "[0:v][1:v]concat=n=2:v=1,format=yuv420p", "-c:v", "libx264", file]);
  const view = { project: { assets: [{ kind: "video", id: "test", duration: 5*S }] }, assetPath: async () => file } as unknown as ProjectStore;
  await assert.rejects(inspectReference(view, { assetId: file, mode: "style" }), /assetId/);
  const scan = await inspectReference(view, { assetId: "test", mode: "scene", start: S, end: 3*S });
  assert.equal(scan.audio, null);
  assert.equal(scan.visual.frames, 60);
  assert.deepEqual(scan.visual.candidates[0].inspect, [1966667, 2000000, 2033333]);
  const [a, b] = await sourceFrames(binary("ffmpeg"), file, checkFramesArgs({ times: [1 * S, 3.5 * S] }, 5 * S));
  const px = async (png: Buffer) => [...(await sharp(png).resize(1, 1).raw().toBuffer())];
  assert.ok((await px(a))[0] > 200 && (await px(a))[2] < 60, "red at 1 s");
  assert.ok((await px(b))[2] > 200 && (await px(b))[0] < 60, "blue at 3.5 s");
  assert.deepEqual([(await sharp(a).metadata()).width, (await sharp(a).metadata()).height], [640, 360]);
  const [half] = await sourceFrames(binary("ffmpeg"), file, checkFramesArgs({ times: [0], crop: { x: 0.5, y: 0, w: 0.5, h: 1 }, maxEdge: 160 }, 5 * S));
  const m = await sharp(half).metadata();
  assert.deepEqual([m.width, m.height], [142, 160], "right half (320×360), longest edge 160");
  const sheet = await sourceFrames(binary("ffmpeg"), file, checkFramesArgs({ range: { start: 0, end: 4 * S, count: 4 }, sheet: true, maxEdge: 800 }, 5 * S));
  assert.equal(sheet.length, 1);
  const sm = await sharp(sheet[0]).metadata();
  assert.ok(sm.width! <= 800 && sm.height! <= 800 && sm.width! > 600, `sheet ${sm.width}×${sm.height}`);
  await assert.rejects(sourceFrames(binary("ffmpeg"), path.join(dir, "missing.mp4"), checkFramesArgs({ times: [0] }, 5 * S)), /Could not read a frame/);
});

test("source tools: the CLI saves every picture and prints their paths", async (t) => {
  const dir = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "nami-cli-")));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const png = (await sharp({ create: { width: 4, height: 4, channels: 3, background: "#f00" } }).png().toBuffer()).toString("base64");
  const value: any = { results: [1], images: [{ type: "image", mimeType: "image/png", data: png }, { type: "image", mimeType: "image/jpeg", data: png }], image: { type: "image", mimeType: "image/png", data: png } };
  await savePictures(value, dir);
  assert.equal(value.images.length, 2);
  assert.match(value.images[0].file, /picture-1\.png$/);
  assert.match(value.images[1].file, /picture-2\.jpg$/);
  assert.match(value.image.file, /frame\.png$/);
  for (const f of [value.images[0].file, value.images[1].file, value.image.file]) assert.ok((await fs.stat(f)).size > 0);
});


test("reference: analysis is bounded and transient times are relative to the requested source window", () => {
  assert.deepEqual([3766667, 3800000, 3833333, 59999999].map(sourceTimeLabel), ["0:03.767", "0:03.800", "0:03.833", "1:00.000"]);
  const settings = { mode: "style", start: S };
  assert.equal(referenceWindow(settings, 25*S).end, 16*S);
  for (const extra of [{ mode: "clone" }, { fps: 0 }, { fps: 61 }, { start: -1 }, { end: 17*S }, { crop: {} }])
    assert.throws(() => referenceWindow({ ...settings, ...extra }, 25*S));
  const pcm = Buffer.alloc(32000);
  pcm.fill(64, 3200, 3520);
  assert.equal(levelRises(pcm, S)[0].at, 1100000);
  assert.deepEqual(levelRises(Buffer.alloc(3200), 0), []);
});
