import test from "node:test";
import assert from "node:assert/strict";
import { apply, createProject, ticks, validate, type Project } from "../packages/project-core/index";
import { canvasFade, evaluatedClip, layoutBoundaries, layoutPieces, unusedBoxes } from "../packages/project-core/layouts";
import {
  computeLayout,
  glideProgress,
  glideStarts,
  layoutStateAt,
  snapBubble,
  bubbleSpots,
  GLIDE_SECONDS,
  paddingOf,
  type LayoutKind,
  sectionMove,
} from "../packages/project-core/layout-kinds";
import golden from "./layout-golden.json";
import { makeLayoutPreset } from "../packages/project-core/layout-presets";
import { frameGeometry, frameSVG } from "../packages/project-core/visuals";

const SA = 1920 / 1200, CA = 16 / 9;
function inside(b: { x: number; y: number; w: number; h: number }, W: number, H: number) {
  return b.x >= -0.5 && b.y >= -0.5 && b.x + b.w <= W + 0.5 && b.y + b.h <= H + 0.5;
}
const near = (a: number, b: number, eps = 0.01) => Math.abs(a - b) < eps;

test("every layout kind fits the canvas, landscape and portrait, padded and edge to edge", () => {
  for (const [W, H] of [[1920, 1080], [1080, 1920], [1080, 1080]])
    for (const padded of [true, false])
      for (const kind of ["screen", "bubble", "side", "camera"] as LayoutKind[]) {
        const f = computeLayout(kind, {}, { padded }, W, H, { screen: SA, camera: CA });
        for (const b of [f.screen, f.camera]) {
          assert(inside(b, W, H), `${kind} ${W}x${H} padded=${padded} ${JSON.stringify(b)}`);
          assert(b.w > 0 && b.h > 0 && b.r >= 0 && b.r <= Math.min(b.w, b.h) / 2 + 1e-9);
        }
        // Shown pictures keep their true shape when padded: nothing is cropped off a screen.
        if (padded && f.screen.o === 1) assert(near(f.screen.w / f.screen.h, SA), `${kind} screen aspect`);
      }
});

test("golden geometry at 1920×1080: padded screen, bubble over the screen edge, aligned side by side", () => {
  const W = 1920, H = 1080, a = { screen: SA, camera: CA };
  const screen = computeLayout("screen", {}, {}, W, H, a).screen;
  assert(near(screen.h, 1080 - 2 * 70) && near(screen.y, 70), "6.5% vertical margin");
  assert(near(screen.r, 18.24), "0.95% of the long edge");
  const bubble = computeLayout("bubble", {}, {}, W, H, a);
  const cam = bubble.camera, scr = bubble.screen;
  assert(near(cam.w, 291.6) && near(cam.h, 291.6), "27% of the height, square");
  assert(near(cam.r, 0.22 * 291.6), "rounded square");
  assert(near(cam.x + cam.w, W - 0.022 * W) && near(cam.y + cam.h, H - 0.022 * W), "inset from the canvas corner");
  assert(cam.x < scr.x + scr.w && cam.x + cam.w > scr.x + scr.w, "bubble straddles the screen's right edge");
  const side = computeLayout("side", {}, {}, W, H, a);
  assert.equal(side.screen.y, side.camera.y);
  assert.equal(side.screen.h, side.camera.h);
  assert(near(side.camera.w / side.camera.h, 0.78), "camera tile ≈ 0.78");
  assert(side.camera.x > side.screen.x, "camera on the right by default");
  const left = computeLayout("side", { cameraFirst: true }, {}, W, H, a);
  assert(left.camera.x < left.screen.x);
  const wider = computeLayout("side", { split: 0.45 }, {}, W, H, a);
  assert(near(wider.camera.w / (wider.camera.w + wider.screen.w), 0.45));
  assert(near(wider.screen.w / wider.screen.h, SA), "screen keeps its aspect when the split moves");
  const edge = computeLayout("side", {}, { padded: false }, W, H, a);
  assert(near(edge.screen.w + edge.camera.w, W) && edge.screen.r === 0 && edge.camera.r === 0 && edge.screen.h === H, "no gaps edge to edge");
  const circle = computeLayout("bubble", {}, { cameraShape: "circle", cameraSize: 1.3 }, W, H, a).camera;
  assert(near(circle.r, circle.w / 2) && near(circle.w, 291.6 * 1.3));
});

test("portrait: side by side stacks with aligned edges; bubble sits under the screen", () => {
  const W = 1080, H = 1920, a = { screen: SA, camera: CA };
  const s = computeLayout("side", {}, {}, W, H, a);
  assert.equal(s.screen.x, s.camera.x);
  assert.equal(s.screen.w, s.camera.w);
  assert(s.screen.y < s.camera.y, "screen on top by default");
  assert(computeLayout("side", { cameraFirst: true }, {}, W, H, a).camera.y < s.screen.y + 1);
  const b = computeLayout("bubble", {}, {}, W, H, a);
  assert(b.screen.y + b.screen.h / 2 < H / 2, "screen in the upper part");
  assert(b.camera.y < b.screen.y + b.screen.h && b.camera.y + b.camera.h > b.screen.y + b.screen.h, "bubble overlaps the screen's bottom edge");
  assert(bubbleSpots(true).some((p) => p.x === 0.5 && p.y === 0.55));
  assert.equal(bubbleSpots(false).length, 8);
});

function project(): Project {
  let p = createProject("Kinds");
  p = apply(p, {
    type: "import",
    assets: [
      { id: "screen", name: "screen.mp4", kind: "video", path: "media/screen.mp4", duration: ticks(12), width: 1920, height: 1200, hasAudio: false },
      { id: "camera", name: "camera.mp4", kind: "video", path: "media/camera.mp4", duration: ticks(12), width: 1280, height: 720, hasAudio: true },
    ],
  }, 0);
  p = apply(p, { type: "canvas", value: { width: 1920, height: 1080 } }, p.revision);
  p = apply(p, { type: "layoutAdd", layout: { id: "a", start: 0, duration: ticks(4), kind: "bubble" } }, p.revision);
  p = apply(p, { type: "layoutAdd", layout: { id: "b", start: ticks(4), duration: ticks(4), kind: "side" } }, p.revision);
  p = apply(p, { type: "layoutAdd", layout: { id: "c", start: ticks(8), duration: ticks(4), kind: "camera", transitionIn: "cut" } }, p.revision);
  return p;
}

test("glides move from the previous layout with a settling spring; Cut is instant", () => {
  const p = project();
  assert.equal(glideProgress(0), 0);
  assert.equal(glideProgress(ticks(GLIDE_SECONDS)), 1);
  let last = 0;
  for (let t = 0; t <= GLIDE_SECONDS; t += 0.05) {
    const v = glideProgress(ticks(t));
    assert(v >= last && v <= 1);
    last = v;
  }
  assert(glideProgress(ticks(0.3)) > 0.8, "most of the move happens early");
  const before = layoutStateAt(p, ticks(4) - 1)!, at = layoutStateAt(p, ticks(4))!, mid = layoutStateAt(p, ticks(4.15))!,
    settled = layoutStateAt(p, ticks(5))!;
  assert.deepEqual(at.frame, before.frame, "a glide starts exactly where the previous layout was");
  assert(mid.gliding && !settled.gliding);
  assert(mid.frame.camera.x < before.frame.camera.x && mid.frame.camera.x > settled.frame.camera.x);
  const cut = layoutStateAt(p, ticks(8))!;
  assert(!cut.gliding);
  assert.deepEqual(cut.frame, layoutStateAt(p, ticks(9))!.frame);
  assert.deepEqual(glideStarts(p, ticks(12)), [ticks(4)]);
  // The camera grows from the bubble into the side tile; the screen of "camera" fades out at a cut.
  const cam = evaluatedClip(p, p.clips.find((c) => c.trackId === "camera")!, ticks(4.1));
  assert(cam.rect.width > 291.6 / 1920 && (cam as any).layoutOpacity === 1);
  assert.equal(evaluatedClip(p, p.clips.find((c) => c.trackId === "video")!, ticks(9)).layoutVisible, false);
});

test("export pieces: one per frame while gliding, each evaluated at its own frame time", () => {
  const p = project(), fps = 30, step = 1e6 / fps;
  const pieces = layoutPieces(p, 0, ticks(12), { origin: 0, fps });
  for (let i = 1; i < pieces.length; i++) assert.equal(pieces[i].start, pieces[i - 1].end, "contiguous");
  const glide = pieces.filter((x) => x.start >= ticks(4) && x.end <= ticks(4 + GLIDE_SECONDS));
  assert(Math.abs(glide.length - GLIDE_SECONDS * fps) <= 1, `${glide.length} pieces`);
  for (const x of glide.filter((x) => Math.ceil(x.start / step - 1e-6) * step < x.end)) {
    assert(x.at >= x.start && x.at < x.end, "frame inside its piece");
    assert(Math.abs((x.at / step) - Math.round(x.at / step)) < 0.02, "on the frame grid");
  }
  // A block starting off the 30 fps grid uses its own frame times.
  const block = layoutPieces(p, ticks(4.01), ticks(4.5), { origin: ticks(4.01), fps });
  assert(block.every((x) => (x.at - ticks(4.01)) % 1 === 0));
  assert(block.some((x) => x.at === ticks(4.01) + Math.round(step)));
});

test("older projects keep rendering exactly as before", () => {
  let p = createProject("Old");
  p = apply(p, { type: "import", assets: [{ id: "s", name: "screen.mp4", kind: "video", path: "media/s.mp4", duration: ticks(6), width: 640, height: 360, hasAudio: false }] }, 0);
  const rect = { x: 0.1, y: 0.1, width: 0.5, height: 0.5 };
  p = apply(p, { type: "layoutAdd", layout: { id: "custom", start: ticks(2), duration: ticks(2), screen: { rect, fit: "contain" } } }, p.revision);
  const clip = p.clips[0];
  assert.equal(layoutStateAt(p, ticks(1)), undefined);
  assert.equal(evaluatedClip(p, clip, ticks(1)), clip, "uncovered time uses the clip's own rectangle");
  assert.deepEqual(evaluatedClip(p, clip, ticks(3)).rect, rect, "Custom sections keep their rectangles");
  assert.deepEqual(
    layoutPieces(p, 0, ticks(6), { origin: 0, fps: 30 }).map((x) => x.start),
    layoutBoundaries(p, 0, ticks(6)).slice(0, -1),
    "no extra export pieces",
  );
  // Projects with the automatic default lay out uncovered time too.
  const auto = { ...p, layoutStyle: { auto: true } };
  assert.equal(layoutStateAt(auto, ticks(1))?.kind, "screen");
});

test("layout commands validate, round-trip and copy options to sections of the same kind", () => {
  let p = project();
  assert.throws(() => apply(p, { type: "layoutUpdate", id: "a", value: { split: 0.95 } }, p.revision), /split/);
  assert.throws(() => apply(p, { type: "layoutUpdate", id: "a", value: { kind: "grid" as any } }, p.revision), /kind/);
  assert.throws(() => apply(p, { type: "layoutStyle", value: { cameraSize: 9 } }, p.revision), /style/);
  p = apply(p, { type: "layoutUpdate", id: "a", value: { position: { x: 0, y: 0 } } }, p.revision);
  p = apply(p, { type: "layoutAdd", layout: { id: "d", start: ticks(12), duration: ticks(1), kind: "bubble" } }, p.revision);
  p = apply(p, { type: "layoutApplyAll", id: "a" }, p.revision);
  assert.deepEqual(p.layouts!.find((l) => l.id === "d")!.position, { x: 0, y: 0 });
  p = apply(p, { type: "layoutUpdate", id: "a", value: { position: null as any } }, p.revision);
  assert(!("position" in p.layouts!.find((l) => l.id === "a")!), "null resets an option");
  p = apply(p, { type: "layoutStyle", value: { padded: false, cameraShape: "circle" } }, p.revision);
  const copy = JSON.parse(JSON.stringify(p));
  validate(copy);
  assert.deepEqual(copy.layoutStyle, { padded: false, cameraShape: "circle" });
  // Choosing a kind for a Custom section drops its rectangles.
  p = apply(p, { type: "layoutUpdate", id: "b", value: { screen: { rect: { x: 0, y: 0, width: 1, height: 1 } } } }, p.revision);
  p = apply(p, { type: "layoutUpdate", id: "b", value: { kind: "screen", screen: undefined } }, p.revision);
  assert(!("screen" in p.layouts!.find((l) => l.id === "b")!));
});

test("older preset IDs map to the four kinds", () => {
  const p = project();
  for (const [id, kind] of [["auto", "bubble"], ["circle", "bubble"], ["rounded", "bubble"], ["rectangle", "bubble"], ["inset", "screen"], ["screen", "screen"], ["side", "side"], ["camera", "camera"]] as const)
    assert.equal(makeLayoutPreset(p, id, 0, ticks(4)).kind, kind);
  const screenOnly = { ...p, clips: p.clips.filter((c) => c.trackId !== "camera") };
  assert.throws(() => makeLayoutPreset(screenOnly, "side", 0, ticks(4)), /needs/);
  assert.equal(makeLayoutPreset(screenOnly, "auto", 0, ticks(4)).kind, "screen");
});

test("computed pictures carry rounded corners, a soft two-layer shadow and an inner stroke", () => {
  const p = project();
  const cam = evaluatedClip(p, p.clips.find((c) => c.trackId === "camera")!, ticks(1));
  const w = cam.rect.width * 1920, h = cam.rect.height * 1080;
  const g = frameGeometry(cam, w, h);
  assert(near(g.radius, 0.22 * 291.6, 0.1));
  assert.equal(g.margin, 150);
  const svg = frameSVG(cam, w, h);
  assert(svg.includes('id="soft"') && svg.includes('id="near"') && svg.includes('stroke-opacity="0.14"'));
  // The camera is cover-cropped to the box with the face (upper middle) kept in frame.
  assert(near(cam.crop!.width * 1280 / (cam.crop!.height * 720), 1, 0.001));
  // Edge to edge: no shadow.
  const full = apply(p, { type: "layoutStyle", value: { padded: false } }, p.revision);
  const c = evaluatedClip(full, full.clips.find((c) => c.trackId === "camera")!, ticks(10));
  assert.equal(c.appearance?.elevation, undefined);
});

test("dragging the bubble snaps to the nearest spot and resizing changes the project-wide size", () => {
  const p = project(), state = layoutStateAt(p, ticks(1))!;
  const s = 291.6 / 1920, sh = 291.6 / 1080;
  const top = snapBubble(p, state, { x: 0.05, y: 0.02, width: s, height: sh });
  assert.deepEqual(top.position, { x: 0, y: 0 });
  assert.equal(top.size, undefined);
  const bigger = snapBubble(p, state, { x: 0.4, y: 0.7, width: s * 1.4, height: sh * 1.4 });
  assert.deepEqual(bigger.position, { x: 0.5, y: 1 });
  assert.equal(bigger.size, 1.4);
});

test("the camera face point decides the crop, and stays valid", () => {
  let p = project();
  const camera = () => evaluatedClip(p, p.clips.find((c) => c.trackId === "camera")!, ticks(1)).crop!;
  const centred = camera();
  assert(near(centred.x + centred.width / 2, 0.5, 0.001), "default keeps the upper middle");
  p = apply(p, { type: "layoutStyle", value: { cameraFocus: { x: 0.6, y: 0.3 } } }, p.revision);
  const face = camera();
  assert(near(face.x + face.width / 2, 0.6, 0.001), "crop centres on the face");
  assert.throws(() => apply(p, { type: "layoutStyle", value: { cameraFocus: { x: 2, y: 0 } } }, p.revision), /style/);
});

test("new projects get the default premium wallpaper copied in", async () => {
  const { addDefaultWallpaper } = await import("../apps/desktop/background-library");
  const { DEFAULT_WALLPAPER, premiumWallpapers } = await import("../packages/project-core/wallpaper-library");
  const { mkdtemp, mkdir, stat, rm } = await import("node:fs/promises");
  const { tmpdir } = await import("node:os");
  const path = await import("node:path");
  assert(premiumWallpapers.some((w) => w.id === DEFAULT_WALLPAPER), "the constant names a library design");
  const dir = await mkdtemp(path.join(tmpdir(), "namicut-wallpaper-"));
  try {
    await mkdir(path.join(dir, "media"));
    const p = createProject("New");
    await addDefaultWallpaper(path.resolve("assets/wallpapers"), dir, p);
    validate(p);
    assert.equal(p.canvas.wallpaperSet?.id, DEFAULT_WALLPAPER);
    assert.equal(p.assets.length, 4);
    for (const a of p.assets) assert((await stat(path.join(dir, a.path))).size > 0);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("exports take premium wallpaper images along", async () => {
  const { planSnapshot } = await import("../packages/export/snapshot");
  const { addDefaultWallpaper } = await import("../apps/desktop/background-library");
  const { mkdtemp, mkdir, rm } = await import("node:fs/promises");
  const { tmpdir } = await import("node:os");
  const path = await import("node:path");
  const dir = await mkdtemp(path.join(tmpdir(), "namicut-snapshot-"));
  try {
    await mkdir(path.join(dir, "media"));
    const p = createProject("Snapshot");
    await addDefaultWallpaper(path.resolve("assets/wallpapers"), dir, p);
    const { files } = await planSnapshot(p, dir, [], { start: 0, end: ticks(1) });
    for (const id of Object.values(p.canvas.wallpaperSet!.assets))
      assert(files.some((f) => f.target.startsWith(`media/${id}.`)), "wallpaper " + id);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

// Golden boxes were computed with the code before the padding slider (base aa1467e): today's Padded and
// Edge to edge must stay pixel-exact at 6.5 % and 0 % for every kind, canvas shape and option.
test("padding 6.5 % is today's Padded and 0 is today's Edge to edge, pixel for pixel", () => {
  const canvases: Record<string, [number, number]> = { "1920x1080": [1920, 1080], "1080x1920": [1080, 1920], "1080x1080": [1080, 1080] };
  const aspects = [{ screen: 16 / 10, camera: 16 / 9 }, { screen: 16 / 9, camera: 9 / 16 }, { screen: 1.4 }];
  const extra: Record<string, [object, object]> = { plain: [{}, {}], split: [{ split: 0.45 }, {}], first: [{ cameraFirst: true }, {}], corner: [{ position: { x: 0, y: 0 } }, { cameraSize: 1.4, cameraShape: "circle" }] };
  const r = (b: Record<string, number>) => Object.fromEntries(["x", "y", "w", "h", "r", "o"].map((k) => [k, Math.round(b[k] * 1e4) / 1e4]));
  let n = 0;
  for (const [key, want] of Object.entries(golden as Record<string, { screen: any; camera: any }>)) {
    const [canvas, kind, padded, a, name] = key.split("|");
    const [W, H] = canvases[canvas], [o, style] = extra[name];
    for (const variant of [{ padded: padded === "true" }, { padding: padded === "true" ? 0.065 : 0 }, padded === "true" ? {} : { padded: false }]) {
      const f = computeLayout(kind as LayoutKind, o, { ...style, ...variant }, W, H, aspects[+a.slice(1)]);
      assert.deepEqual({ screen: r(f.screen), camera: r(f.camera) }, { screen: r(want.screen), camera: r(want.camera) }, `${key} ${JSON.stringify(variant)}`);
      n++;
    }
  }
  assert(n > 200);
});

test("padding grows the frame smoothly; corners and shadow fade in over the first 2 %", () => {
  const a = { screen: SA, camera: CA };
  const at = (padding: number, kind: LayoutKind = "screen") => computeLayout(kind, {}, { padding }, 1920, 1080, a);
  const widths = [0.005, 0.03, 0.065, 0.12, 0.25].map((p) => at(p).screen.w);
  for (let i = 1; i < widths.length; i++) assert(widths[i] < widths[i - 1], "more padding, smaller screen");
  assert.equal(at(0).screen.r, 0);
  assert(near(at(0.01).screen.r, 18.24 / 2), "half the corner at 1 %");
  assert(near(at(0.02).screen.r, 18.24) && near(at(0.25).screen.r, 18.24), "full corner from 2 %");
  assert.equal(at(0.01).screen.e, 0.5);
  // 25 %: vertical margin 270, horizontal margin round(0.25·1920·12/13) = 443.
  const big = at(0.25).screen;
  assert(near(big.h, 1080 - 540) || near(big.w, 1920 - 886));
  // Camera layout ignores padding (always edge to edge); side by side margins scale with padding.
  assert.deepEqual(at(0.12, "camera").camera, { x: 0, y: 0, w: 1920, h: 1080, r: 0, o: 1 });
  const side = at(0.13, "side"), side65 = at(0.065, "side");
  assert(side.screen.x > side65.screen.x, "bigger outer margin");
  // The bubble keeps its own edge margin whatever the padding.
  assert.deepEqual(at(0.25, "bubble").camera, at(0.065, "bubble").camera);
});

test("camera layout always fills the canvas edge to edge at any padding value", () => {
  const a = { screen: SA, camera: CA };
  for (const [W, H] of [[1920, 1080], [1080, 1920], [1080, 1080]]) {
    for (const padding of [0, 0.022, 0.065, 0.25]) {
      const cam = computeLayout("camera", {}, { padding }, W, H, a).camera;
      assert.deepEqual({ x: cam.x, y: cam.y, w: cam.w, h: cam.h }, { x: 0, y: 0, w: W, h: H });
      assert.equal(cam.r, 0);
      assert.equal(cam.e, undefined);
    }
  }
  // Explicit camera section and automatic camera-only span both stay edge to edge with no shadow.
  const base = project();
  const padded = apply(base, { type: "layoutStyle", value: { auto: true, padding: 0.022 } }, base.revision);
  const camClip = padded.clips.find((c) => c.trackId === "camera")!;
  const explicit = evaluatedClip(padded, camClip, ticks(10));
  assert.deepEqual(explicit.rect, { x: 0, y: 0, width: 1, height: 1 });
  assert.equal(explicit.appearance?.cornerRadius, 0);
  assert.equal(explicit.appearance?.elevation, undefined);
  const autoOnly: Project = { ...padded, layouts: [], clips: [camClip] };
  assert.equal(layoutStateAt(autoOnly, ticks(1))?.kind, "camera");
  const autoClip = evaluatedClip(autoOnly, camClip, ticks(1));
  assert.deepEqual(autoClip.rect, { x: 0, y: 0, width: 1, height: 1 });
  assert.equal(autoClip.appearance?.cornerRadius, 0);
  assert.equal(autoClip.appearance?.elevation, undefined);
});

test("older projects read padded as 6.5 % or 0; a padding edit writes both fields; padded alone still works", () => {
  assert.equal(paddingOf({}), 0.065);
  assert.equal(paddingOf({ padded: true }), 0.065);
  assert.equal(paddingOf({ padded: false }), 0);
  assert.equal(paddingOf({ padded: false, padding: 0.12 }), 0.12);
  assert.equal(paddingOf({ padding: 0.004 }), 0);
  let p = project();
  const before = JSON.stringify(p.layoutStyle);
  validate(JSON.parse(JSON.stringify(p)));
  assert.equal(JSON.stringify(p.layoutStyle), before, "opening does not rewrite the style");
  p = apply(p, { type: "layoutStyle", value: { padding: 0.12 } }, p.revision);
  assert.deepEqual({ padding: p.layoutStyle!.padding, padded: p.layoutStyle!.padded }, { padding: 0.12, padded: true });
  p = apply(p, { type: "layoutStyle", value: { padding: 0.003 } }, p.revision);
  assert.deepEqual({ padding: p.layoutStyle!.padding, padded: p.layoutStyle!.padded }, { padding: 0, padded: false });
  p = apply(p, { type: "layoutStyle", value: { padded: true } }, p.revision);
  assert.equal(p.layoutStyle!.padding, undefined);
  assert.equal(paddingOf(p.layoutStyle), 0.065);
  assert.throws(() => apply(p, { type: "layoutStyle", value: { padding: 0.3 } }, p.revision), /Padding/);
  assert.throws(() => apply(p, { type: "layoutStyle", value: { padding: -0.1 } }, p.revision), /Padding/);
  validate(JSON.parse(JSON.stringify(apply(p, { type: "layoutStyle", value: { padding: 0.25 } }, p.revision))));
});

/** Sections placed by their own rectangles: a full camera, then a small rounded box, then a computed layout. */
function rects(transitionIn?: "glide" | "cut"): Project {
  const base = { ...project(), layouts: [] } as Project;
  const full = { x: 0, y: 0, width: 1, height: 1 }, small = { x: 0.6, y: 0.2, width: 0.3, height: 0.6 };
  return { ...base, layouts: [
    { id: "a", start: 0, duration: ticks(4), camera: { rect: full, fit: "cover" }, screen: { rect: full, visible: false } },
    { id: "b", start: ticks(4), duration: ticks(4), transitionIn, camera: { rect: small, fit: "cover", appearance: { shape: "rounded", cornerRadius: 0.1 } },
      screen: { rect: { x: 0.05, y: 0.2, width: 0.5, height: 0.6 }, fit: "contain" } },
    { id: "c", start: ticks(8), duration: ticks(4), kind: "side", transitionIn },
  ] };
}

test("a section with its own rectangles glides when asked, in preview and export alike", () => {
  const p = rects("glide"), fps = 30;
  const lane = (id: string) => p.clips.find((c) => c.trackId === id)!;
  const cam = (t: number) => evaluatedClip(p, lane("camera"), ticks(t)), screen = (t: number) => evaluatedClip(p, lane("video"), ticks(t));
  assert.deepEqual(cam(4).rect, { x: 0, y: 0, width: 1, height: 1 }, "starts exactly where it was");
  assert(near(cam(4).appearance!.cornerRadius!, 0));
  let last = 0;
  for (let t = 4; t <= 4 + GLIDE_SECONDS; t += 1 / fps) {
    const x = cam(t).rect.x;
    assert(x >= last && x - last < 0.25, "moves steadily, never jumps");
    last = x;
  }
  assert.deepEqual(cam(5).rect, { x: 0.6, y: 0.2, width: 0.3, height: 0.6 });
  const almost = cam(4 + GLIDE_SECONDS - 1e-6);
  assert(near(almost.rect.x, 0.6, 1e-3) && near(almost.appearance!.cornerRadius!, 0.1, 1e-3), "lands where the section puts it");
  // The screen was hidden: it fades in where it belongs, as the part of its box it really fills.
  assert.equal(screen(4).layoutVisible, false);
  const appearing = screen(4.1);
  assert(appearing.layoutOpacity! > 0 && appearing.layoutOpacity! < 1);
  assert(near((appearing.rect.width * 1920) / (appearing.rect.height * 1080), 1920 / 1200, 1e-6), "keeps the picture's shape");
  // On to a computed layout, from the rectangles.
  const from = cam(8).rect, mid = cam(8.1).rect, to = cam(9).rect;
  assert(near(from.x, 0.6) && mid.width !== to.width && (mid.width - from.width) * (to.width - mid.width) > 0, "on the way between them");
  assert.deepEqual(glideStarts(p, ticks(12)), [ticks(4), ticks(8)]);
  const glide = layoutPieces(p, 0, ticks(12), { origin: 0, fps }).filter((x) => x.glide);
  assert(Math.abs(glide.length - 2 * GLIDE_SECONDS * fps) <= 2, `${glide.length} pieces`);
});

test("rectangles saved without a glide, or with Cut, still change at once", () => {
  for (const kind of [undefined, "cut"] as const) {
    const p = rects(kind), cam = evaluatedClip(p, p.clips.find((c) => c.trackId === "camera")!, ticks(4));
    assert.deepEqual(cam.rect, { x: 0.6, y: 0.2, width: 0.3, height: 0.6 });
    assert.equal(layoutPieces(p, 0, ticks(8), { origin: 0, fps: 30 }).some((x) => x.glide), false);
  }
});

test("rectangles do not glide out of footage that has ended", () => {
  const p = rects("glide");
  p.clips = p.clips.map((c) => (c.trackId === "camera" ? { ...c, duration: ticks(4) } : c));
  const screen = evaluatedClip(p, p.clips.find((c) => c.trackId === "video")!, ticks(4));
  assert.equal(screen.layoutVisible, true, "the remaining picture is there at once");
  assert.equal(screen.layoutOpacity ?? 1, 1);
});

test("a recording that starts with the section fades in while the camera moves", () => {
  const p = rects("glide");
  p.clips = p.clips.map((c) => (c.trackId === "video" ? { ...c, start: ticks(4), in: ticks(4), duration: ticks(8) } : c));
  const screen = (t: number) => evaluatedClip(p, p.clips.find((c) => c.trackId === "video")!, ticks(t));
  assert.equal(screen(4).layoutVisible, false);
  assert(screen(4.1).layoutOpacity! > 0 && screen(4.1).layoutOpacity! < 1);
  assert.equal(screen(5).layoutVisible, true);
  assert.equal(screen(5).layoutOpacity ?? 1, 1);
});

test("a new background fades in while rectangles glide", () => {
  const p = rects("glide");
  p.layouts!.find((l) => l.start === ticks(4))!.background = "#ff0000";
  const fade = canvasFade(p, ticks(4.1));
  assert.equal(fade?.start, ticks(4));
  assert(fade!.progress > 0 && fade!.progress < 1);
  assert.equal(canvasFade(p, ticks(5)), null);
});

test("an agent hears when a kind makes its boxes useless", () => {
  let p = rects("glide");
  const l = p.layouts!.find((x) => x.start === ticks(4))!, camera = { rect: { x: 0.1, y: 0.1, width: 0.3, height: 0.3 } };
  const update = (value: any) => ({ type: "layoutUpdate" as const, id: l.id, value });
  assert.deepEqual(unusedBoxes(apply(p, update({ camera }), p.revision), update({ camera })), []);
  p = apply(p, update({ kind: "camera", camera }), p.revision);
  assert.match(unusedBoxes(p, { type: "batch", commands: [update({ camera })] })[0], /kind:null/);
  assert.deepEqual(unusedBoxes(p, update({ kind: "camera" })), [], "only for boxes sent now");
  p = apply(p, update({ kind: null, camera }), p.revision);
  assert.deepEqual(unusedBoxes(p, update({ camera })), []);
});

test("a box that shows glides whole: no jump in size, corners or picture at either end", () => {
  const boxes = [
    { shape: "rounded", cornerRadius: 0.08 }, { padding: 0.1 }, { frame: "window" }, { shadow: 0.5 },
  ] as const;
  for (const appearance of boxes) for (const fit of ["contain", "cover"] as const) {
    const p = rects("glide"), clip = p.clips.find((c) => c.trackId === "camera")!;
    p.layouts![1].camera = { rect: { x: 0.6, y: 0.05, width: 0.3, height: 0.9 }, fit, appearance };
    const at = (t: number) => evaluatedClip(p, clip, t), end = ticks(4) + GLIDE_SECONDS * 1e6;
    const look = (c: any) => {
      const g = frameGeometry(c, c.rect.width * 1920, c.rect.height * 1080);
      return [c.rect.x * 1920, c.rect.y * 1080, c.rect.width * 1920, c.rect.height * 1080, g.radius, g.content.width, g.content.height];
    };
    const before = look(at(end - 1)), after = look(at(end + 1));
    before.forEach((v, i) => assert(near(v, after[i], 1.5), `${JSON.stringify(appearance)} ${fit}: value ${i} goes from ${v} to ${after[i]}`));
    if (fit === "contain") assert.equal(at(end - 1).fit, "contain");
  }
});

test("a freely placed screen clip still zooms in preview", () => {
  const p = rects(), clip = p.clips.find((c) => c.trackId === "video")!;
  clip.freePlacement = true;
  p.zooms = [{ id: "z", assetId: clip.assetId!, start: 0, end: ticks(8), level: 2, focus: { x: 0.5, y: 0.5 }, animation: "instant", origin: "manual" } as any];
  assert(near(evaluatedClip(p, clip, ticks(2)).crop!.width, 0.5, 0.01));
  assert.equal(evaluatedClip(p, clip, ticks(2), { zoom: false }).crop, clip.crop);
});

test("the shown move matches what happens after a section with its own rectangles", () => {
  const p = rects(), [, b, c] = p.layouts!;
  assert.deepEqual([sectionMove(p, b), sectionMove(p, c)], ["cut", "cut"]);
  assert.deepEqual(glideStarts(p, ticks(12)), []);
  assert.equal(sectionMove(p, { ...c, transitionIn: "glide" }), "glide");
  p.layouts = [{ id: "k", start: 0, duration: ticks(8), kind: "camera" }, c];
  assert.equal(sectionMove(p, c), "glide");
});
