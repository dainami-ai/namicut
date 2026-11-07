import test from "node:test";
import assert from "node:assert/strict";
import {
  apply,
  createProject,
  ticks,
  validate,
  type Project,
  type LayoutSegment,
} from "../packages/project-core/index";
import {
  evaluateLayout,
  evaluatedCanvas,
  evaluatedClip,
  layoutBoundaries,
} from "../packages/project-core/layouts";
import { frameGeometry, frameSVG } from "../packages/project-core/visuals";
const rect = { x: 0.1, y: 0.1, width: 0.8, height: 0.8 };
function project() {
  return apply(
    createProject("Layouts"),
    {
      type: "import",
      assets: [
        {
          id: "screen",
          name: "screen.mp4",
          kind: "video",
          path: "media/screen.mp4",
          duration: ticks(12),
          width: 640,
          height: 360,
          hasAudio: true,
        },
      ],
    },
    0,
  );
}
function add(p: Project, start = 2, duration = 4) {
  return apply(
    p,
    {
      type: "layoutAdd",
      layout: {
        id: "layout",
        start: ticks(start),
        duration: ticks(duration),
        screen: { rect, visible: true, appearance: { frame: "browser" } },
        background: "#123456",
        backdrop: "solid",
        wallpaperId: null,
        backgroundAssetId: null,
      },
    },
    p.revision,
  );
}
test("timed layouts preserve legacy clips and evaluate half-open boundaries with base gaps", () => {
  const old = project(),
    p = add(old),
    clip = p.clips[0];
  assert.equal(evaluatedClip(old, old.clips[0], 0), old.clips[0]);
  assert.equal(evaluateLayout(p, ticks(2))?.id, "layout");
  assert.equal(evaluateLayout(p, ticks(6)), undefined);
  assert.equal(evaluatedClip(p, clip, ticks(1)), clip);
  assert.deepEqual(evaluatedClip(p, clip, ticks(3)).rect, rect);
  assert.equal(evaluatedCanvas(p, ticks(3)).background, "#123456");
  assert.equal(evaluatedCanvas(p, ticks(6)).background, p.canvas.background);
  assert.deepEqual(layoutBoundaries(p, 0, ticks(12)), [
    0,
    ticks(2),
    ticks(6),
    ticks(12),
  ]);
  assert.deepEqual(
    evaluatedClip(p, { ...clip, trackId: "overlays" }, ticks(3)).rect,
    clip.rect,
  );
});
test("layouts split, update, duplicate and remove through validated commands", () => {
  let p = add(project());
  p = apply(p, { type: "layoutSplit", id: "layout", at: ticks(4) }, p.revision);
  assert.deepEqual(
    p.layouts!.map((l) => [l.start, l.duration]),
    [
      [ticks(2), ticks(2)],
      [ticks(4), ticks(2)],
    ],
  );
  assert.notEqual(p.layouts![0].id, p.layouts![1].id);
  assert.throws(
    () => apply(p, { type: "layoutDuplicate", id: "layout" }, p.revision),
    /overlap/,
  );
  p = apply(
    p,
    { type: "layoutDuplicate", id: "layout", start: ticks(8) },
    p.revision,
  );
  assert.equal(p.layouts!.length, 3);
  p = apply(
    p,
    {
      type: "layoutUpdate",
      id: "layout",
      value: { screen: { rect, visible: false } },
    },
    p.revision,
  );
  assert.equal(evaluatedClip(p, p.clips[0], ticks(3)).layoutVisible, false);
  p = apply(p, { type: "layoutRemove", id: "layout" }, p.revision);
  assert.equal(evaluateLayout(p, ticks(3)), undefined);
});
test("ripple and non-ripple cuts split layout spans consistently with source edits", () => {
  for (const ripple of [true, false]) {
    const p = apply(
      add(project(), 1, 8),
      { type: "cutRange", start: ticks(3), end: ticks(5), ripple },
      2,
    );
    assert.deepEqual(
      p.layouts!.map((l) => [l.start, l.duration]),
      [
        [ticks(1), ticks(2)],
        [ticks(ripple ? 3 : 5), ticks(4)],
      ],
    );
    assert.equal(new Set(p.layouts!.map((l) => l.id)).size, 2);
    validate(p);
  }
});
test("background pool imports do not add clips or resize canvas; explicit theme resets stay null", () => {
  let p = project();
  const old = p.canvas;
  p = apply(
    p,
    {
      type: "import",
      insert: false,
      assets: [
        {
          id: "wall",
          name: "wall.png",
          path: "media/wall.png",
          kind: "image",
          duration: ticks(5),
          width: 3840,
          height: 2160,
          hasAudio: false,
        },
      ],
    },
    p.revision,
  );
  assert.equal(p.clips.length, 1);
  assert.deepEqual(p.canvas, old);
  p.canvas.backgroundAssetId = "wall";
  p = add(p);
  assert.equal(evaluatedCanvas(p, ticks(3)).backgroundAssetId, null);
  assert.equal(evaluatedCanvas(p, 0).backgroundAssetId, "wall");
});
test("layout validation rejects overlaps, bad images, invalid frame parameters and unsafe time", () => {
  const p = add(project());
  for (const value of [
    { start: NaN },
    { duration: 0 },
    { backgroundAssetId: "missing" },
    { screen: { rect, appearance: { shadow: 2 } } },
  ] as Partial<LayoutSegment>[])
    assert.throws(() =>
      apply(p, { type: "layoutUpdate", id: "layout", value }, p.revision),
    );
  assert.throws(
    () =>
      apply(
        p,
        { type: "layoutAdd", layout: { start: ticks(5), duration: ticks(2) } },
        p.revision,
      ),
    /overlap/,
  );
});
test("all frame geometries retain positive source area and original SVG chrome", () => {
  const clip = project().clips[0];
  for (const frame of [
    "none",
    "window",
    "browser",
    "macbook",
    "iphone",
    "ipad",
    "android",
  ] as const) {
    const c = { ...clip, appearance: { frame, shadow: 0.5, padding: 0.02 } };
    const g = frameGeometry(c, 400, 240);
    assert(g.content.width > 0 && g.content.height > 0);
    assert(g.margin > 0);
    assert(frameSVG(c, 400, 240).startsWith("<svg"));
  }
});
