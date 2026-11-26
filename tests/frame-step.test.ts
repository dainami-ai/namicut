import test from "node:test";
import assert from "node:assert/strict";
import { frameIndexAt, frameTime, stepFrame } from "../packages/project-core/frames";

// Arrow keys move the playhead by whole frames on the project's grid: frame n sits at round(n × 1e6 / fps),
// the same time the export renders frame n at. Adding a rounded frame length per press drifts (30 fps: 1/3 µs
// early per press), so the preview showed the previous frame while the time label looked right.
const grid = { start: 0, end: Number.MAX_SAFE_INTEGER };
for (const fps of [24, 25, 30, 50, 60])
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
