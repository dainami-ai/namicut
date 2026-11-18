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
  layoutSourceClip,
  layoutGaps,
  bladeTime,
  timelineToolShortcut,
  hasBackgroundOverride,
  squareSource,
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

test("fullscreen resets all inherited decoration and hides the other source", () => {
  const p = project();
  p.clips[0].appearance = {
    shape: "circle",
    frame: "macbook",
    padding: 0.15,
    shadow: 0.8,
    cornerRadius: 0.2,
  };
  p.clips.push({ ...p.clips[0], id: "camera", trackId: "camera" });
  for (const id of ["screen", "camera"] as const) {
    const preset = makeLayoutPreset(p, id, 0, ticks(12));
    const q = apply(
      p,
      {
        type: "layoutAdd",
        layout: { id: "full", start: 0, duration: ticks(12), ...preset },
      },
      p.revision,
    );
    const c = evaluatedClip(q, q.clips[id === "screen" ? 0 : 1], 0);
    assert.equal(c.fit, "cover");
    assert.deepEqual(c.rect, { x: 0, y: 0, width: 1, height: 1 });
    const g = frameGeometry(c, 640, 360);
    assert.equal(g.margin, 0);
    assert.equal(g.radius, 0);
    assert.equal(c.appearance?.frame, "none");
    assert.equal(c.appearance?.padding, 0);
    assert.equal(
      evaluatedClip(q, q.clips[id === "screen" ? 1 : 0], 0).layoutVisible,
      false,
    );
  }
});
test("section presets resolve the active occurrence and retain its source crop", () => {
  const p = project(),
    first = p.clips[0];
  first.duration = ticks(4);
  const crop = { x: 0.2, y: 0.1, width: 0.6, height: 0.7 };
  p.clips.push({
    ...first,
    id: "later",
    start: ticks(4),
    duration: ticks(8),
    crop,
  });
  assert.equal(layoutSourceClip(p, "screen", ticks(6), ticks(10))?.id, "later");
  assert.deepEqual(
    makeLayoutPreset(p, "screen", ticks(6), ticks(10)).screen?.crop,
    crop,
  );
  assert.throws(() => makeLayoutPreset(p, "circle", 0, ticks(4)), /needs/);
  assert.equal(makeLayoutPreset(p, "auto", 0, ticks(4)).camera?.visible, false);
});
test("camera circle is physically square for portrait, square and landscape canvases", () => {
  for (const [width, height] of [
    [1920, 1080],
    [1080, 1920],
    [1080, 1080],
  ]) {
    const p = project();
    p.canvas = { ...p.canvas, width, height };
    p.clips.push({ ...p.clips[0], id: "cam", trackId: "camera" });
    const r = makeLayoutPreset(p, "circle", 0, ticks(12)).camera!.rect;
    assert(Math.abs(r.width * width - r.height * height) < 1e-9);
    assert(r.x >= 0 && r.y >= 0 && r.x + r.width <= 1 && r.y + r.height <= 1);
    const sq = squareSource(
      { rect: { x: 0.2, y: 0.3, width: 0.5, height: 0.4 } },
      width / height,
    ).rect;
    assert(Math.abs(sq.width * width - sq.height * height) < 1e-9);
    assert(Math.abs(sq.x + sq.width / 2 - 0.45) < 1e-9);
  }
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
test("tool shortcuts are timeline-scoped and preserve Cmd+A", () => {
  const key = {
    key: "b",
    ctrlKey: true,
    metaKey: false,
    shiftKey: false,
    altKey: false,
  };
  assert.equal(timelineToolShortcut(key, true), "blade");
  assert.equal(timelineToolShortcut(key, false), null);
  assert.equal(timelineToolShortcut({ ...key, key: "a" }, true), "select");
  assert.equal(
    timelineToolShortcut(
      { ...key, key: "a", ctrlKey: false, metaKey: true },
      true,
    ),
    null,
  );
  assert.equal(timelineToolShortcut({ ...key, shiftKey: true }, true), null);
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
