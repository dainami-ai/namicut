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
import {
  makeLayoutPreset,
  layoutGaps,
  bladeTime,
  timelineToolShortcut,
  hasBackgroundOverride,
} from "../packages/project-core/layout-presets";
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
test("splitting a default layout preserves per-clip framing and edits only the chosen half", () => {
  const original = project();
  original.clips[0].duration = ticks(5);
  original.clips.push({...original.clips[0], id: "second", start: ticks(5), in: ticks(5), duration: ticks(7), rect});
  original.canvas.background = "#234567";
  const before = structuredClone(original);
  let p = apply(original, {type: "layoutSplit", at: ticks(4)}, original.revision);
  assert.equal(p.revision, original.revision + 1);
  assert.deepEqual(original, before);
  assert.deepEqual(p.clips, original.clips);
  assert.deepEqual(p.layouts!.map(l => [l.start, l.duration]), [[0, ticks(4)], [ticks(4), ticks(8)]]);
  assert.notEqual(p.layouts![0].id, p.layouts![1].id);
  for (const t of [0, ticks(4)-1, ticks(4), ticks(5), ticks(12)-1]) {
    assert.deepEqual(evaluatedCanvas(p,t), evaluatedCanvas(original,t));
    for (const c of original.clips) assert.deepEqual(evaluatedClip(p,c,t), evaluatedClip(original,c,t));
  }
  p = apply(p, {type: "layoutUpdate", id: p.layouts![1].id, value: {background: "#abcdef", screen: {rect}}}, p.revision);
  assert.deepEqual(evaluatedCanvas(p,ticks(3)), original.canvas);
  assert.equal(evaluatedCanvas(p,ticks(4)).background,"#abcdef");
  assert.deepEqual(evaluatedClip(p,p.clips[0],ticks(3)),original.clips[0]);
  assert.deepEqual(evaluatedClip(p,p.clips[0],ticks(4)).rect,rect);
  assert.deepEqual(p.clips, original.clips);
});
test("default layout splits respect gap bounds, revision checks and invalid times", () => {
  const p = add(project());
  const before = structuredClone(p);
  for (const at of [0, ticks(2), ticks(3), ticks(6), ticks(12), ticks(13), -1, NaN, Infinity, 0.5]) {
    assert.throws(() => apply(p, {type: "layoutSplit", at}, p.revision), /default layout range/);
    assert.deepEqual(p,before);
  }
  assert.throws(() => apply(p, {type: "layoutSplit", at: ticks(8)}, p.revision-1), /Project changed/);
  assert.throws(() => apply(p, {type: "layoutSplit", id: "missing", at: ticks(8)}, p.revision), /Layout not found/);
  for (const at of [ticks(1), ticks(8)]) {
    const q = apply(p, {type: "layoutSplit", at}, p.revision);
    assert.deepEqual(q.layouts![0],p.layouts![0]);
    assert.equal(q.layouts!.length,3);
    assert.deepEqual(layoutGaps(q,ticks(12)),at===ticks(1)?[{start:ticks(6),duration:ticks(6)}]:[{start:0,duration:ticks(2)}]);
    validate(q);
  }
});

test("a ripple cut shrinks a layout section to one piece; a non-ripple cut leaves the gap", () => {
  const rippled = apply(add(project(), 1, 8), { type: "cutRange", start: ticks(3), end: ticks(5), ripple: true }, 2);
  assert.deepEqual(rippled.layouts!.map((l) => [l.start, l.duration]), [[ticks(1), ticks(6)]]);
  validate(rippled);
  const restored = apply(rippled, { type: "restoreMedia", id: rippled.removedMedia![0].id }, rippled.revision);
  assert.deepEqual(restored.layouts!.map((l) => [l.start, l.duration]), [[ticks(1), ticks(8)]]);
  const lifted = apply(add(project(), 1, 8), { type: "cutRange", start: ticks(3), end: ticks(5), ripple: false }, 2);
  assert.deepEqual(lifted.layouts!.map((l) => [l.start, l.duration]), [[ticks(1), ticks(2)], [ticks(5), ticks(4)]]);
  assert.equal(new Set(lifted.layouts!.map((l) => l.id)).size, 2);
  validate(lifted);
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

test("top corners only: the export's shadow shape keeps the bottom corners square", () => {
  const c = { ...project().clips[0], appearance: { shape: "rounded" as const, cornerRadius: 0.1, corners: "top" as const, shadow: 0.6 } };
  const { margin: m } = frameGeometry(c, 400, 240);
  const svg = frameSVG(c, 400, 240);
  // The shadow, its outside mask and the clip all use one path: square bottom corners at (m, m+h) and (m+w, m+h).
  const path = svg.match(/<path d="([^"]+)"/)?.[1] ?? "";
  assert.match(path, new RegExp(`V ${m + 240} H ${m} V`));
  assert.equal((svg.match(/<path d=/g) || []).length, 3);
});

test("background reset removes overrides atomically and follows later canvas edits", () => {
  let p = add(project());
  assert(hasBackgroundOverride(p.layouts![0]));
  p = apply(p, { type: "layoutBackgroundReset", id: "layout" }, p.revision);
  assert(!hasBackgroundOverride(p.layouts![0]));
  p = apply(
    p,
    { type: "canvas", value: { background: "#abcdef", backdrop: "forest" } },
    p.revision,
  );
  assert.equal(evaluatedCanvas(p, ticks(3)).background, "#abcdef");
  assert.equal(evaluatedCanvas(p, ticks(3)).backdrop, "forest");
  assert.throws(
    () =>
      apply(p, { type: "layoutBackgroundReset", id: "missing" }, p.revision),
    /not found/,
  );
});
test("layout gaps remain explicit around sections and after appending media", () => {
  const p = add(project(), 2, 4);
  assert.deepEqual(layoutGaps(p, ticks(14)), [
    { start: 0, duration: ticks(2) },
    { start: ticks(6), duration: ticks(8) },
  ]);
  assert.deepEqual(layoutGaps(p, ticks(1)), [{ start: 0, duration: ticks(1) }]);
});
test("blade uses clip-local pixels at all zooms, frame boundaries, and rejects edges", () => {
  for (const zoom of [15, 55, 150]) {
    assert.equal(bladeTime(ticks(5), ticks(8), zoom * 3, zoom, 30), ticks(8));
    assert.equal(bladeTime(ticks(5), ticks(8), 0, zoom, 30), null);
    assert.equal(bladeTime(ticks(5), ticks(8), zoom * 8, zoom, 30), null);
  }
  assert.equal(bladeTime(0, ticks(1), 55 * 0.106, 55, 30), 100000);
  assert.equal(bladeTime(0, ticks(1), 55 * 0.106, 55, 60), 100000);
  assert.equal(bladeTime(0, ticks(1), NaN, 55, 30), null);
});
test("V or Ctrl+A selects and B or Ctrl+S splits from anywhere; Cmd+A and ⌘B are not tool keys", () => {
  const key = { key: "a", ctrlKey: true, metaKey: false, shiftKey: false, altKey: false };
  assert.equal(timelineToolShortcut(key), "select");
  assert.equal(timelineToolShortcut({ ...key, key: "s" }), "blade");
  assert.equal(timelineToolShortcut({ ...key, key: "Escape", ctrlKey: false }), "select");
  assert.equal(timelineToolShortcut({ ...key, ctrlKey: false, metaKey: true }), null);
  assert.equal(timelineToolShortcut({ ...key, key: "b", ctrlKey: false, metaKey: true }), null);
  assert.equal(timelineToolShortcut({ ...key, key: "s", shiftKey: true }), null);
  assert.equal(timelineToolShortcut({ ...key, key: "s", ctrlKey: false }), null);
  assert.equal(timelineToolShortcut({ ...key, key: "v", ctrlKey: false }), "select");
  assert.equal(timelineToolShortcut({ ...key, key: "b", ctrlKey: false }), "blade");
  assert.equal(timelineToolShortcut({ ...key, key: "b" }), null);
  // Windows: Ctrl+A and Ctrl+S mean Select all and Save there, so they never pick a tool.
  assert.equal(timelineToolShortcut(key, false), null);
  assert.equal(timelineToolShortcut({ ...key, key: "s" }, false), null);
  assert.equal(timelineToolShortcut({ ...key, key: "v", ctrlKey: false }, false), "select");
  assert.equal(timelineToolShortcut({ ...key, key: "b", ctrlKey: false }, false), "blade");
  assert.equal(timelineToolShortcut({ ...key, key: "b" }, false), null);
});

test("applying a saved style resets background intent in one revision", () => {
  const before = add(project());
  const after = apply(
    before,
    {
      type: "layoutUpdate",
      id: "layout",
      resetBackground: true,
      value: {
        name: "Saved inheriting layout",
        ...makeLayoutPreset(before, "screen", 0, ticks(12)),
      },
    },
    before.revision,
  );
  assert.equal(after.revision, before.revision + 1);
  assert(!hasBackgroundOverride(after.layouts![0]));
  assert(hasBackgroundOverride(before.layouts![0]));
  assert.equal(
    evaluatedCanvas(after, ticks(3)).background,
    before.canvas.background,
  );
});
