import test from "node:test";
import assert from "node:assert/strict";
import {
  MIN_TIMELINE_ZOOM,
  MAX_TIMELINE_ZOOM,
  ZOOM_SLIDER_STEPS,
  anchoredZoom,
  zoomToSlider,
  sliderToZoom,
  fitTimelineZoom,
  rulerStep,
  formatRulerTime,
  visibleRulerTicks,
} from "../apps/desktop/renderer/timeline-viewport";
import { waveformVisibleSlice } from "../apps/desktop/renderer/workspace-ui";

test("logarithmic zoom slider round-trips cleanly across full 8..1000 px/s range", () => {
  assert.equal(MIN_TIMELINE_ZOOM, 8);
  assert.equal(MAX_TIMELINE_ZOOM, 1000);
  assert.equal(zoomToSlider(MIN_TIMELINE_ZOOM), 0);
  assert.equal(zoomToSlider(MAX_TIMELINE_ZOOM), ZOOM_SLIDER_STEPS);
  for (const z of [8, 15, 55, 150, 350, 650, 1000]) {
    const round = sliderToZoom(zoomToSlider(z));
    assert.ok(Math.abs(round - z) / z < 0.01, `expected ${round} near ${z}`);
  }
  // Midpoint of log slider sits at geometric mean (~89 px/s), not linear 504 px/s.
  const mid = sliderToZoom(ZOOM_SLIDER_STEPS / 2);
  assert.ok(mid > 80 && mid < 100, `midpoint ${mid} should be near geometric mean`);
});

test("fitTimelineZoom fits long and short timelines within clamped bounds", () => {
  const fit30s = fitTimelineZoom(30_000_000, 1200);
  assert.ok(fit30s > 25 && fit30s < 40);
  assert.equal(fitTimelineZoom(3600_000_000, 1200), MIN_TIMELINE_ZOOM);
  assert.equal(fitTimelineZoom(100_000, 1200), MAX_TIMELINE_ZOOM);
  assert.equal(anchoredZoom(55, 800, 400, 500).zoom, 800);
});

test("rulerStep and formatRulerTime produce sub-second labels and bounded virtualized ticks at 1000 px/s", () => {
  assert.equal(rulerStep(10).major, 10);
  assert.equal(rulerStep(55).major, 2);
  assert.equal(rulerStep(120).major, 1);
  assert.equal(rulerStep(200).major, 0.5);
  assert.equal(rulerStep(400).major, 0.2);
  assert.equal(rulerStep(800).major, 0.1);
  assert.equal(rulerStep(800).frames, true);

  assert.equal(formatRulerTime(65, 1), "01:05");
  assert.equal(formatRulerTime(1.2, 0.2), "00:01.2");
  assert.equal(formatRulerTime(3661.5, 0.5), "1:01:01.5");

  // 60-minute timeline at 1000 px/s = 3,600,000 px wide; virtualized ticks must stay tiny.
  const ticks = visibleRulerTicks({
    zoom: 1000,
    scrollLeft: 500_000,
    viewportWidth: 1200,
    timelineWidth: 3_600_500,
    fps: 30,
  });
  assert.ok(ticks.major.length > 8 && ticks.major.length < 30, `major count ${ticks.major.length}`);
  assert.ok(ticks.frames.length > 20 && ticks.frames.length < 70, `frame count ${ticks.frames.length}`);
  assert.ok(ticks.major[0].label?.includes("."));
});

test("waveformVisibleSlice caps canvas width below Retina limits and skips offscreen clips", () => {
  // 20 s clip at 1000 px/s = 20,000 px wide; visible slice inside 1200 px viewport stays small.
  const mid = waveformVisibleSlice(0, 20_000, 5_000, 1200, 160);
  assert.equal(mid.offset, 4840);
  assert.equal(mid.width, 1520);

  // Completely off-screen clip produces width 0 (no wasted canvas allocation).
  const off = waveformVisibleSlice(10_000, 2_000, 0, 1200, 160);
  assert.equal(off.width, 0);

  // Even without scroll info, canvas CSS width never exceeds safe cap.
  const capped = waveformVisibleSlice(0, 30_000);
  assert.ok(capped.width <= 4096);
});
