import test from "node:test";
import assert from "node:assert/strict";
import { captureFrameRate } from "../packages/project-core/capture-selection";

test("capture FPS keeps the legacy default and accepts independent screen rates", () => {
  assert.equal(captureFrameRate(undefined), 30);
  for (const fps of [24, 30, 60]) assert.equal(captureFrameRate(fps), fps);
});

test("capture rejects malformed or unsupported rates instead of silently recording at 30", () => {
  for (const value of [
    null,
    true,
    "60",
    0,
    -30,
    29.97,
    60.5,
    120,
    NaN,
    Infinity,
    {},
    [],
  ])
    assert.throws(() => captureFrameRate(value), /frame rate/);
});
