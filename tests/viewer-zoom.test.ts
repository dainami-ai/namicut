import test from "node:test";
import assert from "node:assert/strict";
import { FIT, ZOOM_MAX, ZOOM_MIN, clampPan, dragPan, fitScale, panBy, percent, pinchScale, stageTransform, zoomAround } from "../apps/desktop/renderer/viewer-zoom";

const view = { width: 960, height: 540 }, canvas = { width: 1920, height: 1080 };

test("Viewer zoom: fit is the stage size, no transform, 50%", () => {
  assert.equal(fitScale(view, canvas), 0.5);
  assert.equal(stageTransform(FIT, view, canvas), "");
  assert.equal(percent(FIT, view, canvas), 50);
});

test("Viewer zoom: pinch follows ChatCut's log curve and stays in 5%–1000%", () => {
  assert.equal(pinchScale(1, 0), 1);
  assert.ok(pinchScale(1, -10) > 1 && pinchScale(1, 10) < 1, "pinch out zooms in, pinch in zooms out");
  // 100 delta at 100% ≈ −25% (ln(1.1)/ln(e/4) + 1).
  assert.ok(Math.abs(pinchScale(1, 100) - (Math.log(1.1) / Math.log(Math.E / 4) + 1)) < 1e-9);
  assert.equal(pinchScale(1, 100000), ZOOM_MIN);
  assert.equal(pinchScale(5, -100000), ZOOM_MAX);
  // The same delta adds more percent when zoomed further in.
  assert.ok(pinchScale(4, -20) - 4 > pinchScale(1, -20) - 1);
});

test("Viewer zoom: the picture point under the pointer stays under it", () => {
  const anchor = { x: 200, y: -100 };
  const z = zoomAround(FIT, 1.6, anchor, view, canvas);
  // Canvas point under the anchor before: (anchor + 0) / 0.5; after: (anchor + t) / 1.6.
  assert.ok(Math.abs((anchor.x + z.x) / 1.6 - anchor.x / 0.5) < 1e-9);
  assert.ok(Math.abs((anchor.y + z.y) / 1.6 - anchor.y / 0.5) < 1e-9);
  assert.equal(stageTransform(z, view, canvas), `translate(${-z.x}px, ${-z.y}px) scale(3.2)`);
  assert.equal(percent(z, view, canvas), 160);
});

test("Viewer zoom: keys zoom around the centre; pan is clamped so 50 px of picture stays in view", () => {
  const z = zoomAround({ size: 2, x: 100, y: 40 }, 4, { x: 0, y: 0 }, view, canvas);
  assert.deepEqual(z, { size: 4, x: 200, y: 80 });
  const far = panBy(z, 1e6, -1e6, view, canvas);
  assert.equal(far.x, 960 / 2 + 4 * 1920 / 2 - 50);
  assert.equal(far.y, -(540 / 2 + 4 * 1080 / 2 - 50));
  assert.deepEqual(panBy(FIT, 100, 100, view, canvas), FIT, "two-finger scroll does nothing at fit");
  assert.deepEqual(clampPan(FIT, view, canvas), FIT);
});

test("Viewer hand drag: the picture follows the pointer, at fit too, and stays findable", () => {
  // From fit: drag 100 right, 40 down → picture centre moves the same way; scale stays the fit scale.
  assert.deepEqual(dragPan(FIT, 100, 40, view, canvas), { size: 0.5, x: -100, y: -40 });
  // Zoomed in and off-centre: the drag is added to where it was.
  assert.deepEqual(dragPan({ size: 2, x: 300, y: -200 }, -50, 25, view, canvas), { size: 2, x: 350, y: -225 });
  // Clamp: 50 px of picture stays in view however far it is dragged.
  const far = dragPan({ size: 0.25, x: 0, y: 0 }, 1e6, -1e6, view, canvas);
  assert.equal(far.x, -(960 / 2 + 0.25 * 1920 / 2 - 50));
  assert.equal(far.y, 540 / 2 + 0.25 * 1080 / 2 - 50);
});

test("Viewer hand drag: dropped near the centre it snaps there; at fit size it is fit again", () => {
  // Zoomed out below fit and off-centre: dragging back by about the offset lands exactly on the centre.
  assert.deepEqual(dragPan({ size: 0.2, x: 150, y: -90 }, 155, -86, view, canvas), { size: 0.2, x: 0, y: 0 });
  // At fit size, back to the centre means fit (no pill).
  assert.deepEqual(dragPan(FIT, 5, -3, view, canvas), FIT);
  assert.deepEqual(dragPan({ size: 0.5, x: 120, y: 0 }, 118, 0, view, canvas), FIT);
  // Outside the snap distance it stays where it was dropped.
  assert.deepEqual(dragPan({ size: 0.2, x: 150, y: 0 }, 100, 0, view, canvas), { size: 0.2, x: 50, y: 0 });
});
