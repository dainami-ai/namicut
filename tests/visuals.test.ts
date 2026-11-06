import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createProject, Clip, ticks } from "../packages/project-core/index";
import {
  backdropStyle,
  frameHeightPx,
  shapeStyle,
  transitionProgress,
  transitionStyle,
} from "../packages/project-core/visuals";
import {
  backdropFile,
  overlayPosition,
} from "../packages/motion/export-visuals";
const clip: Clip = {
  id: "visual",
  trackId: "video",
  name: "Visual",
  assetId: "asset",
  start: ticks(2),
  in: 0,
  duration: ticks(1),
  rect: { x: 0.2, y: 0.25, width: 0.5, height: 0.5 },
  fit: "cover",
  volume: 1,
  muted: false,
};
test("entrances use project time, cap at clip end and preserve directional travel", () => {
  const c: Clip = {
    ...clip,
    transition: { kind: "slide-left", duration: ticks(2) },
  };
  assert.equal(transitionProgress(c, ticks(2)), 0);
  assert.equal(transitionProgress(c, ticks(2.5)), 0.5);
  assert.equal(transitionProgress(c, ticks(3)), 1);
  assert.deepEqual(transitionStyle(c, ticks(2.5)), {
    transform: "translateX(50%)",
  });
  assert.deepEqual(transitionStyle(c, ticks(3)), {});
  assert.equal(
    overlayPosition(c, 320, 240, 160, 120).x,
    "64+160*(1-min(1,max(0,(t-2)/1)))",
  );
  assert.deepEqual(
    transitionStyle(
      { ...c, transition: { kind: "wipe-left", duration: ticks(1) } },
      ticks(2.5),
    ),
    { clipPath: "inset(0 0 0 50%)" },
  );
});
test("appearance preserves a true circle and reserves window chrome inside the object", () => {
  assert.deepEqual(
    shapeStyle({ ...clip, appearance: { shape: "circle" } }, 300, 200),
    { clipPath: "circle(closest-side at 50% 50%)" },
  );
  assert.equal(
    frameHeightPx({ ...clip, appearance: { frame: "window" } }, 300, 200),
    24,
  );
  assert.equal(
    frameHeightPx(
      { ...clip, appearance: { frame: "window", shape: "circle" } },
      300,
      200,
    ),
    0,
  );
});
test("gradient export shares preview stops and pixel-centre direction", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "nami-background-"));
  try {
    const canvas = {
      ...createProject("Background").canvas,
      width: 2,
      height: 1,
      backdrop: "graphite" as const,
    };
    assert.equal(
      backdropStyle(canvas),
      "linear-gradient(90deg, #171a20, #535964)",
    );
    const file = await backdropFile(canvas, dir);
    assert(file);
    const bytes = await readFile(file);
    assert.deepEqual([...bytes.subarray(-6)], [38, 42, 49, 68, 73, 83]);
    assert.equal(
      await backdropFile({ ...canvas, backdrop: "solid" }, dir),
      null,
    );
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
