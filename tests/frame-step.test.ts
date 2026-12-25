import { FrameSteps } from "../apps/desktop/renderer/frame-steps";
import test from "node:test";
import assert from "node:assert/strict";
import { exportFrameCount, blockCutFrame, frameIndexAt, frameTime, stepFrame } from "../packages/project-core/frames";

// Arrow keys move the playhead by whole frames on the project's grid: frame n sits at round(n × 1e6 / fps),
// the same time the export renders frame n at. Adding a rounded frame length per press drifts (30 fps: 1/3 µs
// early per press), so the preview showed the previous frame while the time label looked right.
const grid = { start: 0, end: Number.MAX_SAFE_INTEGER };
for (const fps of [24000 / 1001, 24, 25, 30000 / 1001, 30, 50, 60])
  test(`Arrow steps land exactly on frame n after 1, 100 and 1000 presses (${fps} fps)`, () => {
    let t = 0;
    for (let n = 1; n <= 1000; n++) {
      t = stepFrame(t, fps, 1);
      if (n === 1 || n === 100 || n === 1000 || n % 7 === 0) {
        assert.equal(t, frameTime(grid, fps, n), `right ×${n}`);
        assert.equal(frameIndexAt(t, fps), n);
      }
    }
    for (let n = 999; n >= 0; n--) t = stepFrame(t, fps, -1);
    assert.equal(t, 0, "1000 presses left come back to 0 exactly");
  });

test("Every frame start maps back to its own frame index", () => {
  for (const fps of [1, 24, 25, 30, 48, 50, 60])
    for (let n = 0; n <= 5000; n++) {
      const t = frameTime(grid, fps, n);
      assert.equal(frameIndexAt(t, fps), n);
      assert.equal(frameIndexAt(t - 1, fps), Math.max(0, n - 1));
    }
});

test("From between two frames, Right goes to the next frame and Left to the start of this one", () => {
  assert.equal(stepFrame(20_000, 30, 1), 33_333);
  assert.equal(stepFrame(20_000, 30, -1), 0);
  assert.equal(stepFrame(40_000, 30, -1), 33_333);
  assert.equal(stepFrame(40_000, 30, 1), 66_667);
  assert.equal(stepFrame(5_999_940, 30, 1), 6_000_000, "the old drifted time snaps onto the cut frame");
  assert.equal(stepFrame(0, 30, -1), 0, "never before 0");
});

test("Every fast press counts, even when the editor redraws far less often than keys repeat", () => {
  for (const fps of [24, 30, 60]) {
    let flushes: (() => void)[] = [], shown = 0, commits = 0;
    const steps = new FrameSteps((f) => flushes.push(f), (t) => { shown = t; commits++; });
    const redraw = () => { const f = flushes; flushes = []; f.forEach((x) => x()); steps.sync(shown); };
    for (let i = 1; i <= 1000; i++) {
      steps.step(fps, 1, 60e6);
      steps.sync(shown); // a render in between still shows an older playhead
      if (i % 9 === 0) redraw(); // one screen frame per 9 presses
    }
    redraw();
    assert.equal(shown, frameTime(grid, fps, 1000), `${fps} fps: 1000 presses, 1000 frames`);
    assert.ok(commits <= 112, "the editor redraws once per screen frame, not once per press");
    for (let i = 0; i < 1000; i++) { steps.step(fps, -1, 60e6); if (i % 5 === 0) redraw(); }
    redraw();
    assert.equal(shown, 0);
  }
  let last = 0;
  const clamp = new FrameSteps((f) => f(), (t) => (last = t));
  clamp.sync(990_000);
  clamp.step(30, 1, 1_000_000);
  clamp.step(30, 1, 1_000_000);
  assert.equal(last, 1_000_000, "never past the end");
});

test("a range ending on a rounded frame line excludes that frame on every delivery grid", () => {
  const start = 1_000_017;
  for (const fps of [23.976, 24000 / 1001, 24, 25, 29.97, 30000 / 1001, 30, 50, 60]) {
    for (const n of [1, 2, 13, 29, 60, 121, 18007]) {
      const end = frameTime({ start, end: Infinity }, fps, n);
      assert.equal(exportFrameCount({ start, end }, fps), n, `${fps} fps, ${n} frames`);
      assert.equal(exportFrameCount({ start, end: end + 1 }, fps), n + 1);
      assert.equal(blockCutFrame(end, start, n - 1, fps), 1);
    }
  }
});

test("frame repeats coalesce and releasing before the next paint commits an exact frame", () => {
  const paints: (() => void)[] = [];
  const calls: [number, boolean][] = [];
  const steps = new FrameSteps(f => paints.push(f), (t, repeat) => calls.push([t, repeat]));
  steps.step(25, 1, 1e6);
  paints.shift()!();
  steps.step(25, 1, 1e6, true);
  steps.step(25, 1, 1e6, true);
  paints.shift()!();
  steps.step(25, -1, 1e6, true);
  steps.release();
  paints.shift()!();
  assert.deepEqual(calls, [[40000, false], [120000, true], [80000, false]]);
});

test("a timeline click wins over a queued repeat, even if another step follows", () => {
  const paints: (() => void)[] = [];
  const calls: number[] = [];
  const steps = new FrameSteps(f => paints.push(f), t => calls.push(t));
  steps.step(25, 1, 5e6, true);
  steps.release();
  steps.reset(2e6);
  steps.step(25, -1, 5e6);
  paints.shift()!();
  assert.deepEqual(calls, []);
  paints.shift()!();
  assert.deepEqual(calls, [1960000]);
});
