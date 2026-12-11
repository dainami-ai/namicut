import test from "node:test";
import assert from "node:assert/strict";
import { apply, createProject, ticks, type Asset, type Command, type Project } from "../packages/project-core/index";
import { touches, type Receipt } from "../packages/project-core/change-touch";
import { changedTargets, jumpFocus, readingTargets } from "../apps/desktop/agent-activity";

const edit = (p: Project, c: Command) => apply(p, c, p.revision);
function built() {
  const screen: Asset = { id: "screen", name: "screen.mov", path: "media/screen.mov", kind: "video", duration: ticks(20), hasAudio: false, takeId: "t1", width: 1920, height: 1080 };
  let p = edit(createProject("Light"), { type: "import", takeId: "t1", assets: [screen] });
  for (const s of [5, 10, 15]) {
    const c = p.clips.find((c) => c.start < ticks(s) && c.start + c.duration > ticks(s))!;
    p = edit(p, { type: "split", id: c.id, at: ticks(s) });
  }
  return p;
}
const receipt = (before: Project, after: Project, id: string): Receipt =>
  ({ id, revision: after.revision, kind: "commit", at: "", owner: { kind: "user" }, summary: "", touches: touches(before, after) });

test("agent light marks only the objects in the call's own receipts, with a ghost for deleted ones", () => {
  const p0 = built();
  const [a, b, c] = [...p0.clips].sort((x, y) => x.start - y.start);
  // Agent 1 lowers clip a; agent 2 (another call) changes clip b at the same time.
  const p1 = edit(p0, { type: "patch", id: a.id, value: { rect: { x: 0.1, y: 0, width: 0.5, height: 0.5 } } });
  const mine = receipt(p0, p1, "c_1");
  const p2 = edit(p1, { type: "patch", id: b.id, value: { rect: { x: 0.2, y: 0, width: 0.5, height: 0.5 } } });
  const t = changedTargets([mine], p0, p2);
  assert.deepEqual(t.filter((x) => x.kind === "clip").map((x) => x.id), [a.id]);
  assert.deepEqual(t.find((x) => x.kind === "range"), { kind: "range", start: a.start, end: a.start + a.duration });
  assert.deepEqual(jumpFocus(t), { clipIds: [a.id], start: a.start });
  // Deleting clip c leaves a ghost where it was, on its lane.
  const p3 = edit(p2, { type: "remove", id: c.id } as Command);
  const gone = changedTargets([receipt(p2, p3, "c_2")], p2, p3).find((x) => x.id === c.id)!;
  assert.equal(gone.gone, true);
  assert.equal(gone.start, c.start);
  assert.equal(gone.end, c.start + c.duration);
  assert.equal(gone.trackId, c.trackId);
  assert.deepEqual(jumpFocus([gone]).clipIds, []);
});

test("agent light reading targets: a frame's time, a graphic, a source's clips, a span; nothing otherwise", () => {
  const p = built();
  assert.deepEqual(readingTargets("inspectFrame", { time: ticks(2), revision: 1 }, p), [{ kind: "range", start: ticks(2), end: ticks(2) + Math.round(1e6 / p.canvas.fps) }]);
  assert.equal(readingTargets("sourceFrames", { assetId: "screen" }, p).length, p.clips.length);
  assert.deepEqual(readingTargets("motionSource", { id: "nope" }, p), []);
  assert.deepEqual(readingTargets("preview", { start: 0, end: ticks(10) }, p), [{ kind: "range", start: 0, end: ticks(10) }]);
  assert.deepEqual(readingTargets("state", {}, p), []);
});
