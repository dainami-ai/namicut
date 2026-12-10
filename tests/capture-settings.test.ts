import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { resolve } from "node:path";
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

test("camera and microphone discovery finishes when the screen service never responds", t => {
  const helper = resolve("native/capture-macos/bin/nami-capture");
  if (process.platform !== "darwin" || !existsSync(helper)) return t.skip("Requires the macOS capture helper");
  const permissions = JSON.parse(execFileSync(helper, ["permissions"], { encoding: "utf8", timeout: 8000 }));
  if (!permissions.screen) return t.skip("Passive discovery already skips desktop queries without screen access");
  const sources = JSON.parse(execFileSync(helper, ["sources"], {
    env: { ...process.env, NAMI_CAPTURE_TEST_HANG_DISCOVERY: "1" },
    encoding: "utf8", timeout: 12000,
  }));
  assert.match(sources.desktopError, /macOS did not return the screen sources/);
  assert.deepEqual(sources.displays, []);
  assert.ok(Array.isArray(sources.cameras) && Array.isArray(sources.microphones));
});
