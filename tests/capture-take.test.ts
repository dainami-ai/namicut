import test from "node:test";
import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import { execFileSync } from "node:child_process";
import os from "node:os";
import path from "node:path";
import { apply, createProject, ticks, type Asset } from "../packages/project-core/index";
import { alignTakeEnds, captureImport } from "../packages/project-core/capture-take";
import { exportFrameCount, frameTime } from "../packages/project-core/frames";
import { ProjectStore, binary } from "../packages/project-core/store";

const video = (id: string, name: string, width: number, height: number): Asset => ({
  id, name, path: `recordings/r/${name}`, kind: "video", duration: ticks(2), width, height, hasAudio: false, takeId: "take",
});
// The helper reports files in hash order; record-24 really listed camera first.
const helperFiles = [
  { name: "camera.mov", frames: 60, offset: 51_000, startOffset: 81_000 },
  { name: "microphone.m4a", frames: 90, offset: 12_000, startOffset: 42_000, audioRate: 48_000, audioSamples: 96_000 },
  { name: "screen.mov", frames: 120, offset: 0, startOffset: 30_000 },
  { name: "system-audio.m4a", frames: 0, offset: 0, startOffset: 30_000 },
];

test("capture import puts the screen first and syncs sources from start offsets on the shared clock", () => {
  const take = captureImport(helperFiles, 60);
  assert.deepEqual(take.names, ["screen.mov", "camera.mov", "microphone.m4a"], "empty sources are skipped");
  assert.deepEqual(take.startOffsets, { "screen.mov": 30_000, "camera.mov": 81_000, "microphone.m4a": 42_000 });
  assert.deepEqual(take.offsets, { "screen.mov": 0, "camera.mov": 51_000, "microphone.m4a": 12_000 });
  assert.equal(take.roles["camera.mov"], "camera");
  assert.equal(take.durations["microphone.m4a"], ticks(2));
  assert.equal(take.fps, 60);
  assert.equal(captureImport(helperFiles, "60").fps, undefined, "malformed fps is ignored, not guessed");
  // An older helper without startOffset still aligns from its relative offset.
  assert.deepEqual(captureImport([{ name: "camera.mov", frames: 1, offset: 40 }, { name: "screen.mov", frames: 1, offset: 0 }]).offsets,
    { "screen.mov": 0, "camera.mov": 40 });
});

test("canvas size comes from the screen recording, never the camera, regardless of file order", () => {
  const camera = video("cam", "camera.mov", 1920, 1080), screen = video("scr", "screen.mov", 2880, 1800);
  const capture = { clock: "host" as const, fps: 60, sources: [
    { assetId: "cam", role: "camera" as const, startOffset: 81_000 },
    { assetId: "scr", role: "screen" as const, startOffset: 30_000 },
  ] };
  let p = createProject();
  p = apply(p, { type: "import", assets: [camera, screen], takeId: "take", capture }, p.revision);
  assert.deepEqual([p.canvas.width, p.canvas.height], [2880, 1800]);
  // Plain imports with the camera listed first prefer the non-camera video too.
  let q = createProject();
  q = apply(q, { type: "import", assets: [video("c2", "camera.mov", 1280, 720), video("s2", "screen.mov", 1920, 1144)] }, q.revision);
  assert.deepEqual([q.canvas.width, q.canvas.height], [1920, 1144]);
});

test("project fps copies the capture fps: a 60 fps recording makes a 60 fps project", () => {
  let p = createProject();
  assert.equal(p.canvas.fps, 30);
  p = apply(p, { type: "import", assets: [video("scr", "screen.mov", 1920, 1080)], takeId: "take",
    capture: { clock: "host", fps: 60, sources: [{ assetId: "scr", role: "screen", startOffset: 0 }] } }, p.revision);
  assert.equal(p.canvas.fps, 60);
  assert.equal(p.takes[0].capture?.fps, 60);
  // A second take never changes an edited project's canvas.
  p = apply(p, { type: "canvas", value: { fps: 30 } }, p.revision);
  p = apply(p, { type: "import", assets: [video("scr2", "screen.mov", 1280, 720)], takeId: "take2",
    capture: { clock: "host", fps: 24, sources: [{ assetId: "scr2", role: "screen", startOffset: 0 }] } }, p.revision);
  assert.deepEqual([p.canvas.width, p.canvas.height, p.canvas.fps], [1920, 1080, 30]);
});

test("take capture details are validated", () => {
  const p = createProject();
  const bad = (capture: any) => assert.throws(() => apply(p, { type: "import", assets: [video("scr", "screen.mov", 64, 64)], takeId: "t", capture }, p.revision));
  bad({ clock: "host", sources: [{ assetId: "missing", role: "screen", startOffset: 0 }] });
  bad({ clock: "host", sources: [{ assetId: "scr", role: "screen", startOffset: -1 }] });
  bad({ clock: "host", sources: [{ assetId: "scr", role: "keyboard", startOffset: 0 }] });
  bad({ clock: "host", sources: [], cursor: { path: "../cursor.json", version: 2, baked: true } });
  bad({ clock: "wall", sources: [] });
});

test("a recorded take keeps per-source start offsets and cursor data through save and reopen", async (t) => {
  const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "nami-capture-take-")));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const store = new ProjectStore();
  await store.setWorkspace(root);
  await store.create("Capture take");
  const dir = path.join(store.directory, "recordings", "r1");
  await fs.mkdir(dir, { recursive: true });
  const ff = (...args: string[]) => execFileSync(binary("ffmpeg"), ["-v", "error", "-y", ...args]);
  ff("-f", "lavfi", "-i", "color=c=blue:s=320x200:r=60:d=1", "-c:v", "libx264", "-pix_fmt", "yuv420p", path.join(dir, "screen.mov"));
  ff("-f", "lavfi", "-i", "color=c=red:s=192x108:r=30:d=1", "-c:v", "libx264", "-pix_fmt", "yuv420p", path.join(dir, "camera.mov"));
  ff("-f", "lavfi", "-i", "anullsrc=r=48000:cl=stereo", "-t", "1", "-c:a", "aac", path.join(dir, "microphone.m4a"));
  await fs.writeFile(path.join(dir, "cursor.json"), JSON.stringify({ version: 2, moves: [], clicks: [], keys: [] }));
  const take = captureImport(helperFiles, 60);
  await store.importFiles(take.names.map((n) => path.join(dir, n)), store.project!.revision, {
    takeId: "take1", offsets: take.offsets, durations: take.durations, trusted: true,
    capture: { fps: take.fps, roles: take.roles, startOffsets: take.startOffsets, cursor: { path: "recordings/r1/cursor.json", version: 2, baked: true } },
  });
  const id = store.project!.id;
  const reopened = new ProjectStore();
  await reopened.setWorkspace(root);
  await reopened.open(id);
  const p = reopened.project!;
  assert.deepEqual([p.canvas.width, p.canvas.height, p.canvas.fps], [320, 200, 60]);
  const saved = p.takes.find((t) => t.id === "take1")!;
  const byRole = Object.fromEntries(saved.capture!.sources.map((s) => [s.role, s]));
  assert.deepEqual(Object.fromEntries(Object.entries(byRole).map(([r, s]) => [r, s.startOffset])),
    { screen: 30_000, camera: 81_000, microphone: 42_000 });
  assert.equal(saved.capture!.cursor?.path, "recordings/r1/cursor.json");
  // Sync uses the start offsets: each clip starts where its source began on the shared clock.
  const clipStart = (role: string) => p.clips.find((c) => c.assetId === byRole[role].assetId)!.start;
  assert.equal(clipStart("camera") - clipStart("screen"), 51_000);
  assert.equal(clipStart("microphone") - clipStart("screen"), 12_000);
});

test("a take ends with its picture, so sound a few milliseconds longer adds no empty frame", () => {
  const a = (kind: string, offset: number, duration: number) => ({ kind, offset, duration });
  // Real take: the picture stopped 6.4 ms before the microphone, across a 30 fps frame line.
  const take = alignTakeEnds([a("video", 0, 9_996_000), a("video", 22_300, 9_973_698), a("audio", 9_800, 9_992_600)]);
  const ends = take.map((x) => x.offset + x.duration);
  assert.deepEqual(ends, [9_995_998, 9_995_998, 9_995_998]);
  const lastFrame = (end: number) => { const r = { start: 0, end }; return frameTime(r, 30, exportFrameCount(r, 30) - 1); };
  assert.ok(lastFrame(10_002_400) >= 9_996_000, "before: the last frame came after the picture");
  assert.ok(lastFrame(ends[0]) < ends[0], "now the last frame shows the picture");
  // A real difference (a camera unplugged, a mic that carried on) is kept.
  const kept = [a("video", 0, 5_000_000), a("audio", 0, 9_000_000)];
  assert.deepEqual(alignTakeEnds(kept), kept);
  const early = alignTakeEnds([a("video", 0, 9_000_000), a("video", 0, 4_000_000), a("audio", 0, 9_002_000)]);
  assert.deepEqual(early.map((x) => x.duration), [9_000_000, 4_000_000, 9_000_000]);
  const sound = [a("audio", 0, 3_000_000), a("audio", 5_000, 3_001_000)];
  assert.deepEqual(alignTakeEnds(sound), sound);
});
