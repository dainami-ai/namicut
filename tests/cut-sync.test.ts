import test from "node:test";
import assert from "node:assert/strict";
import { createProject, fullRect, ticks, type Clip } from "../packages/project-core/index";
import { visualRunKeys } from "../packages/project-core/visual-runs";
import { cutTimes, cutAhead, preroll, runEnds, lastFrameBeforeOut, switchLead } from "../apps/desktop/renderer/cut-sync";
import { PREROLL, ROLL_STALL } from "../apps/desktop/renderer/playback-transport";

// A cut in the preview lands on the exact frame: the next clip already runs (hidden) when its cut arrives, the
// picture switches on the animation frame before the cut, and the outgoing video stops on its last frame.

const clip = (id: string, start: number, source: number, length: number, more: Partial<Clip> = {}): Clip => ({
  id, trackId: "video", assetId: "talk", name: id, start: ticks(start), in: ticks(source), duration: ticks(length),
  rect: fullRect(), fit: "contain", volume: 1, muted: false, ...more,
});

test("cut times are every clip start and end, once, in order", () => {
  const p = createProject("Cuts");
  p.clips = [clip("b", 20, 21, 19), clip("a", 0, 0, 20), clip("c", 39, 41, 19)];
  assert.deepEqual(cutTimes(p), [0, 20, 39, 58].map(ticks));
});

test("a cut is painted on the frame before the position reaches it, and only once", () => {
  const cuts = [20, 39].map(ticks), frame = 16_667;
  assert.equal(cutAhead(cuts, ticks(19.9), ticks(19.95), frame), null, "50 ms before: not yet");
  assert.equal(cutAhead(cuts, ticks(19.95), ticks(19.99), frame), ticks(20), "inside the next frame: now");
  assert.equal(cutAhead(cuts, ticks(19.95), ticks(20.01), frame), ticks(20), "a late frame still paints the cut itself first");
  assert.equal(cutAhead(cuts, ticks(20), ticks(19.99), frame), null, "already painted: the next cut is far away");
  assert.equal(cutAhead(cuts, ticks(39), ticks(60), frame), null, "nothing after the last cut");
  assert.equal(cutAhead([], 0, ticks(5), frame), null);
});

test("an upcoming video waits on its first frame when paused, and rolls in before the cut when playing", () => {
  const next = { start: ticks(20), in: ticks(21) };
  assert.deepEqual(preroll(next, ticks(18), 1, false), { time: ticks(21), rolling: false }, "paused: first frame, ready to show");
  // A started video needs a moment to really move, so it waits a little ahead of where the clock will ask for it.
  const wait = ticks(21 - PREROLL + ROLL_STALL);
  assert.deepEqual(preroll(next, ticks(18), 1, true), { time: wait, rolling: false }, "playing, far away: parked before the in-point");
  assert.deepEqual(preroll(next, ticks(20 - PREROLL - 0.01), 1, true), { time: wait, rolling: false });
  assert.deepEqual(preroll(next, ticks(20 - PREROLL), 1, true), { time: wait, rolling: true }, "PREROLL before the cut it starts, from where it waited (no seek)");
  assert.deepEqual(preroll(next, ticks(19.5), 1, true), { time: ticks(20.5), rolling: true }, "0.5 s before the cut: 0.5 s before the in-point");
  assert.deepEqual(preroll(next, ticks(20), 1, true), { time: ticks(21), rolling: true }, "on its in-point exactly at the cut");
  // Preview at 1.5x covers the same wall time; a 2x clip runs through twice the source.
  assert.equal(preroll(next, ticks(18), 1.5, true).time, ticks(21 - (PREROLL - ROLL_STALL) * 1.5));
  assert.deepEqual(preroll({ ...next, speed: 2 }, ticks(19.75), 1, true), { time: ticks(20.5), rolling: true });
  // Nothing before the in-point to run through: it starts at the cut, as before.
  assert.deepEqual(preroll({ start: ticks(20), in: 0 }, ticks(19.9), 1, true), { time: 0, rolling: false });
  // Only 0.3 s of file before the in-point: a shorter roll.
  assert.deepEqual(preroll({ start: ticks(20), in: ticks(0.3) }, ticks(19.5), 1, true), { time: 0, rolling: false });
  assert.deepEqual(preroll({ start: ticks(20), in: ticks(0.3) }, ticks(19.8), 1, true), { time: ticks(0.1), rolling: true });
});

test("a run of back-to-back splits ends where its last piece ends; a real cut ends the run", () => {
  const p = createProject("Runs");
  p.clips = [clip("a", 0, 0, 10), clip("a2", 10, 10, 10), clip("b", 20, 21, 19)];
  const ends = runEnds(p, visualRunKeys(p));
  assert.equal(ends.get("a"), ticks(20), "the split at 10 s is not a cut: the video plays through it");
  assert.equal(ends.get("b"), ticks(39));
});

test("the outgoing video stops on its last frame before the out-point", () => {
  const frame = 0.04; // 25 fps
  assert.equal(lastFrameBeforeOut(19.92, frame, 20), false);
  assert.equal(lastFrameBeforeOut(19.96, frame, 20), true, "the next frame (20.00) belongs to what was cut away");
  // Out-point inside a frame: that frame is still part of the clip.
  assert.equal(lastFrameBeforeOut(19.96, frame, 20.02), false);
  assert.equal(lastFrameBeforeOut(20.0, frame, 20.02), true);
  // 60 fps
  assert.equal(lastFrameBeforeOut(19.9667, 1 / 60, 20), false);
  assert.equal(lastFrameBeforeOut(19.9834, 1 / 60, 20), true);
  // A frame from far past the out-point (the element was reused after a seek) is not "the last frame".
  assert.equal(lastFrameBeforeOut(25, frame, 20), false);
});

test("a hidden video runs where its first frame is the one on screen at the switch", () => {
  // The switch reaches the screen 1 to 2 screen frames after the cut. Where the video is then, from its in-point (ms):
  const span = (fps: number, hz: number, rate = 1) => {
    const lead = switchLead(1 / fps, 1 / hz, rate);
    return [(lead + rate / hz) * 1000, (lead + 2 * rate / hz) * 1000, 1000 / fps];
  };
  // 25 fps on a 60 Hz screen: 5 ms behind the clock, the measured middle (20 ms behind showed the frame before the
  // in-point, 10 ms ahead skipped the first frame).
  assert.ok(Math.abs(switchLead(0.04, 1 / 60, 1) - -0.005) < 1e-9);
  for (const [fps, hz, rate] of [[25, 60, 1], [24, 60, 1], [30, 60, 1], [25, 120, 1], [30, 120, 1]]) {
    const [from, to, frame] = span(fps, hz, rate);
    assert.ok(from >= 5 && to <= frame - 5, `${fps} fps, ${hz} Hz, ${rate}x: inside the first frame with room both sides (${from.toFixed(1)} to ${to.toFixed(1)} of ${frame.toFixed(1)} ms)`);
    assert.ok(Math.abs(from - (frame - to)) < 1e-6, "in the middle");
  }
  // A video frame no longer than a screen frame cannot hold the whole span: never the frame before the in-point.
  for (const [fps, hz, rate] of [[60, 60, 1], [50, 60, 1], [25, 60, 1.5], [30, 60, 1.5], [60, 120, 1]]) {
    const [from] = span(fps, hz, rate);
    assert.ok(Math.abs(from - 6 * rate) < 1e-6, `${fps} fps, ${hz} Hz, ${rate}x starts 6 ms into the first frame`);
  }
});
