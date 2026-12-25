import test from "node:test";
import assert from "node:assert/strict";
import { createProject, fullRect, type Clip } from "../packages/project-core";
import { blockCutFrame, exportFrameCount, frameTime } from "../packages/project-core/frames";
import { layoutBoundaries } from "../packages/project-core/layouts";
import { compositionBlocks } from "../packages/export/composition-blocks";

const range = { start: 133333, end: 26341324 };
function project() {
  const p = createProject();
  p.canvas.width = 3840;
  p.canvas.height = 2160;
  p.layoutStyle = { auto: true };
  const camera: Clip = {
    id: "camera", trackId: "camera", assetId: "a", name: "Camera",
    start: 0, in: 0, duration: 30e6, rect: fullRect(), fit: "cover", volume: 1, muted: false,
    effects: [{ id: "punch", type: "zoom", from: 2e6, to: 30e6, params: { scale: 1.15 } }],
  };
  p.clips = [camera];
  return p;
}

test("4K camera holds a continuous zoom across restarts and keeps off-grid insert cuts", () => {
  const p = project();
  p.clips.push({ ...p.clips[0], id: "demo", trackId: "video", effects: [], start: 3311223, duration: 9000000 });
  const spans = [...compositionBlocks(p, range, 30)];
  assert.equal(spans[0].frames, 480);
  assert.deepEqual(layoutBoundaries(p, spans[0].start, spans[0].end).slice(1, -1)
    .map(t => blockCutFrame(t, range.start, 0, 30)), [96, 366]);
  assert.equal(spans.at(-1)?.end, range.end);
});

test("complex overlays only occupy their original four-second windows", () => {
  const p = project();
  const overlay = { ...p.clips[0], id: "title", trackId: "motion", motionId: "m", start: range.start + 7999999, duration: 2 };
  p.clips.push(overlay);
  assert.deepEqual([...compositionBlocks(p, range, 30)].map(b => b.frame), [0, 120, 240, 360]);
  overlay.start = range.start + 8e6;
  assert.deepEqual([...compositionBlocks(p, range, 30)].map(b => b.frame), [0, 240, 360]);
});

test("all blocks preserve the absolute frame grid and final partial frame", () => {
  const p = project();
  for (const fps of [23.976, 24, 29.97, 30, 50, 60]) {
    let cursor = 0;
    for (const b of compositionBlocks(p, range, fps)) {
      assert.equal(b.frame, cursor);
      assert.equal(b.start, frameTime(range, fps, cursor));
      cursor += b.frames;
      assert.equal(b.end, Math.min(range.end, frameTime(range, fps, cursor)));
      assert.ok(b.frames > 0 && b.frames <= 480);
      if (!Number.isInteger(fps)) assert.ok(b.frames <= Math.round(fps * 4));
    }
    assert.equal(cursor, exportFrameCount(range, fps));
  }
  p.canvas.width = 1920;
  assert.equal([...compositionBlocks(p, range, 30)][0].frames, 120);
});

test("preserve zoom onset and release at their original clock, including trimmed sources", () => {
  const p = project(), c = p.clips[0];
  c.in = 16e6;
  c.effects = [{ id: "zoom", type: "zoom", from: 40e6, to: 48.3e6,
    params: { scale: 1.13, rampOut: 220000 } }];
  c.duration = 40e6;
  const starts = () => [...compositionBlocks(p, { start: 20e6, end: 36e6 }, 30)].map(b => b.start);
  assert.deepEqual(starts(), [20e6, 24e6, 32e6]);
  c.effects[0].params.rampIn = 4500000;
  assert.deepEqual(starts(), [20e6, 24e6, 28e6, 32e6]);
});
