import test from "node:test";
import assert from "node:assert/strict";
import { fitLaneSize, LANE_HEIGHTS, lanesHeight, showWordLine, speedBadge, WORDS_ZOOM } from "../apps/desktop/renderer/timeline-look";
import { rulerLayout } from "../apps/desktop/renderer/agent-light";

test("speed badge: one decimal place, none at normal speed", () => {
  assert.equal(speedBadge(1.2004731182795698), "1.2×");
  assert.equal(speedBadge(0.75), "0.8×");
  assert.equal(speedBadge(2), "2.0×");
  assert.equal(speedBadge(1), null);
  assert.equal(speedBadge(1.04), "1.04×");
  assert.equal(speedBadge(undefined), null);
  assert.equal(speedBadge(Number.NaN), null);
});

test("lane heights: speech lane is 64 px at normal size; sizes only grow", () => {
  assert.equal(LANE_HEIGHTS.normal.speech, 64);
  for (const kind of ["speech", "picture", "graphic", "sound", "caption"] as const) {
    assert.ok(LANE_HEIGHTS.small[kind] < LANE_HEIGHTS.normal[kind] && LANE_HEIGHTS.normal[kind] < LANE_HEIGHTS.large[kind], kind);
  }
});

test("fit all lanes picks the biggest size that fits, else small", () => {
  const lanes = ["picture", "speech", "graphic", "sound"] as const;
  assert.equal(fitLaneSize([...lanes], lanesHeight([...lanes], "large")), "large");
  assert.equal(fitLaneSize([...lanes], lanesHeight([...lanes], "large") - 1), "normal");
  assert.equal(fitLaneSize([...lanes], lanesHeight([...lanes], "normal") - 1), "small");
  assert.equal(fitLaneSize([...lanes], 10), "small");
});

test("word line shows at normal height and up, or zoomed in on small lanes", () => {
  assert.equal(showWordLine("normal", 10), true);
  assert.equal(showWordLine("large", 10), true);
  assert.equal(showWordLine("small", WORDS_ZOOM - 1), false);
  assert.equal(showWordLine("small", WORDS_ZOOM), true);
});

test("agent ruler: one thin line per area, shared areas share a line", () => {
  const lines = rulerLayout([
    { id: "a", color: "red", start: 0, end: 2_000_000 },
    { id: "b", color: "blue", start: 0, end: 2_000_000 },
    { id: "c", color: "green", start: 1_000_000, end: 3_000_000 },
  ], 50);
  assert.equal(lines.length, 2);
  assert.deepEqual(lines[0].colors, ["red", "blue"]);
  assert.equal(lines[1].lane, 1);
});
