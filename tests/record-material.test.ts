import test from "node:test";
import assert from "node:assert/strict";
import { captureDestination } from "../packages/project-core/material-place";
import {
  CAMERA_BOX_PAD, CAMERA_BOX_SIZES, cameraBoxBounds, cameraBoxSpot, defaultCameraBox, resizeCameraBox, validCameraBox,
} from "../packages/project-core/camera-box";
import { allowCameraBoxPermission, allowPagePermission } from "../apps/desktop/permissions";

test("Record window destination: film unless asked for Materials; a Page spot only when valid", () => {
  // Top-bar Record / Film ＋ → Record…: no destination, a take on the timeline.
  assert.deepEqual(captureDestination({ kind: "display", sourceId: 1 }), { materials: false });
  assert.deepEqual(captureDestination({ destination: "film", place: { kind: "line", blockId: "e1" } }), { materials: false });
  assert.deepEqual(captureDestination(undefined), { materials: false });
  // /record on a line, a cell's Record…, the Materials panel's red dot.
  assert.deepEqual(captureDestination({ destination: "materials", place: { kind: "line", blockId: "e1" } }), { materials: true, place: { kind: "line", blockId: "e1" } });
  assert.deepEqual(captureDestination({ destination: "materials", place: { kind: "cell", blockId: "t1", r: 2, c: 3 } }), { materials: true, place: { kind: "cell", blockId: "t1", r: 2, c: 3 } });
  assert.deepEqual(captureDestination({ destination: "materials" }), { materials: true });
  // A bad spot from the renderer still records into Materials, just not onto the Page.
  assert.deepEqual(captureDestination({ destination: "materials", place: { kind: "cell", blockId: "../x", r: 0, c: 0 } }), { materials: true });
});

test("camera box prefs: shown, size and spot round-trip; junk falls back to shown M", () => {
  const saved = { shown: false, size: "L" as const, x: 1500, y: 620 };
  assert.deepEqual(validCameraBox(JSON.parse(JSON.stringify(saved))), saved);
  assert.deepEqual(validCameraBox(null), defaultCameraBox());
  assert.deepEqual(validCameraBox({ shown: "no", size: "XL", x: "1", y: 2 }), { shown: true, size: "M" });
  assert.deepEqual(validCameraBox({ size: "S", x: 10.6, y: -20.2 }), { shown: true, size: "S", x: 11, y: -20 });
  assert.deepEqual(validCameraBox({ x: 1e9, y: 0 }), { shown: true, size: "M" });
});

test("camera box spot: bottom-left of the recorded screen first, then where it was left (if still on a display)", () => {
  const main = { x: 0, y: 25, width: 1440, height: 850 }, second = { x: 1440, y: 0, width: 2560, height: 1415 };
  const side = CAMERA_BOX_SIZES.M, pad = CAMERA_BOX_PAD;
  // First time: 40 px in from the bottom-left of the recorded screen's work area.
  const first = cameraBoxBounds(defaultCameraBox(), main, [main, second]);
  assert.deepEqual(first, { x: 40 - pad, y: 25 + 850 - 40 - side - pad, width: side + 2 * pad, height: side + 2 * pad });
  assert.deepEqual(cameraBoxSpot(first), { x: 40, y: 25 + 850 - 40 - side });
  // Recording the second screen starts it there.
  assert.equal(cameraBoxSpot(cameraBoxBounds(defaultCameraBox(), second, [main, second])).x, 1480);
  // Dragged onto the second display last time: it opens there again, whatever is recorded.
  const left = { ...defaultCameraBox(), x: 3000, y: 900 };
  assert.deepEqual(cameraBoxSpot(cameraBoxBounds(left, main, [main, second])), { x: 3000, y: 900 });
  // That display is gone: back to bottom-left of the recorded screen.
  assert.deepEqual(cameraBoxSpot(cameraBoxBounds(left, main, [main])), cameraBoxSpot(first));
  // Half off the edge: pulled fully onto its display.
  assert.deepEqual(cameraBoxSpot(cameraBoxBounds({ ...left, x: 1300, y: 500 }, main, [main, second])), { x: 1440 - side, y: 500 });
});

test("camera box size change: bottom-left box grows up and right, bottom-right grows up and left, stays on screen", () => {
  const d = { x: 0, y: 0, width: 1440, height: 900 }, pad = CAMERA_BOX_PAD;
  const m = cameraBoxBounds(defaultCameraBox(), d, [d]);
  const l = resizeCameraBox(m, "L", d);
  assert.equal(l.x, m.x, "left edge kept");
  assert.equal(l.y + l.height, m.y + m.height, "bottom edge kept");
  assert.equal(l.width, CAMERA_BOX_SIZES.L + 2 * pad);
  const right = { x: 1440 - 300, y: 900 - 300, width: 252, height: 252 };
  const s = resizeCameraBox(right, "S", d);
  assert.equal(s.x + s.width, right.x + right.width, "right edge kept");
  assert.equal(s.y + s.height, right.y + right.height);
  // Top-left corner at the screen edge: an L never leaves the display (only its shadow pad may).
  const corner = resizeCameraBox({ x: -pad, y: -pad, width: 192, height: 192 }, "L", d);
  assert.deepEqual([corner.x, corner.y], [-pad, -pad]);
});

test("only the camera box may open a camera, picture only; pages still get only full screen", () => {
  assert.equal(allowCameraBoxPermission("media", ["video"]), true);
  assert.equal(allowCameraBoxPermission("media", ["audio"]), false);
  assert.equal(allowCameraBoxPermission("media", ["video", "audio"]), false);
  assert.equal(allowCameraBoxPermission("media", []), false);
  assert.equal(allowCameraBoxPermission("media", undefined), false);
  assert.equal(allowCameraBoxPermission("notifications", ["video"]), false);
  assert.equal(allowPagePermission("media"), false);
});
