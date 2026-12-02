import test from "node:test";
import assert from "node:assert/strict";
import { apply, createProject, ticks, upgradeProject, validate, type Project, type Asset } from "../packages/project-core/index";
import { SPRINGS, springResponse, springTo } from "../packages/project-core/spring";
import { buildTrack, parseCursorFile, cursorAt, cleanPath, DEFAULT_CURSOR_STYLE, type CursorFileV2 } from "../packages/project-core/cursor-data";
import {
  autoZoomCandidates, followTargets, setCursorTrack, zoomStateAt, zoomedCrop, zoomPieces, applyAutoZooms, zoomBadge,
  type Zoom,
} from "../packages/project-core/zooms";
import { evaluatedClip, layoutPieces } from "../packages/project-core/layouts";
import { layoutStateAt } from "../packages/project-core/layout-kinds";

const us = (s: number) => Math.round(s * 1e6);
/** A synthetic cursor.json v2: area 1440×900 pt, a 2880×1800 screen. */
function cursorFile(o: { moves?: [number, number, number][]; clicks?: [number, number, number][]; keys?: number[]; ignore?: CursorFileV2["ignoreRects"] } = {}): CursorFileV2 {
  return parseCursorFile({
    version: 2, baked: false, area: { x: 0, y: 0, width: 1440, height: 900 },
    moves: (o.moves || [[0, 0.5, 0.5]]).map(([t, x, y]) => ({ t: us(t), x, y })),
    clicks: (o.clicks || []).flatMap(([t, x, y]) => [{ t: us(t), x, y, button: "left", type: "down" }, { t: us(t + 0.08), x, y, button: "left", type: "up" }]),
    keys: (o.keys || []).map((t) => ({ t: us(t) })),
    cursors: [{ id: 1, type: "arrow" }], cursorChanges: [{ t: 0, id: 1 }],
    ...(o.ignore ? { ignoreRects: o.ignore } : {}),
  });
}
const track = (file: CursorFileV2, duration = 20, assetId = "screen") =>
  buildTrack(file, { assetId, startOffset: 0, duration: us(duration), width: 2880, height: 1800 });
function project(duration = 20): Project {
  const p = createProject("zoom");
  const screen: Asset = { id: "screen", name: "screen.mov", path: "screen.mov", kind: "video", duration: us(duration), width: 2880, height: 1800, hasAudio: false };
  return apply(p, { type: "import", assets: [screen] }, p.revision);
}

test("spring: no overshoot, 90% ≈ 0.31 s, settled ≈ 0.57 s, same result in any seek order", () => {
  let last = 0, t90 = 0, settle = 0;
  for (let t = 0; t <= 1.5; t += 0.001) {
    const v = springResponse(t);
    assert(v <= 1 + 1e-12 && v >= last - 1e-12, "monotonic, never past the target");
    if (!t90 && v >= 0.9) t90 = t;
    if (!settle && v >= 0.995) settle = t;
    last = v;
  }
  assert(Math.abs(t90 - 0.31) < 0.02, `90% at ${t90}`);
  assert(Math.abs(settle - 0.57) < 0.04, `settled at ${settle}`);
  const target = (t: number) => [t < 1 ? 0 : 1];
  const a = springTo(0.5, 2, [0], target, SPRINGS.balanced)[0], b = springTo(0.5, 2, [0], target, SPRINGS.balanced)[0];
  assert.equal(a, b);
  for (const s of Object.values(SPRINGS)) {
    let max = 0;
    for (let t = 0; t < 3; t += 0.01) max = Math.max(max, springTo(0, t, [0], () => [1], s)[0]);
    assert(max <= 1 + 1e-9, "no style overshoots");
  }
});

test("click cleaning: outside the area, NamiCut's own windows, the stop click, double-clicks and shakes", () => {
  const file = cursorFile({
    moves: [[0, 0.5, 0.5], [3.9, 0.5, 0.5], [3.97, 0.9, 0.9], [4, 0.2, 0.2]],
    clicks: [[1, 0.3, 0.3], [1.2, 0.3, 0.301], [2, 1.4, 0.5], [3, 0.6, 0.6], [4, 0.2, 0.2], [19.5, 0.5, 0.5]],
    ignore: [{ t: us(3), x: 0.55, y: 0.55, width: 0.1, height: 0.1 }],
  });
  const t = track(file);
  assert.deepEqual(t.clicks.map((c) => c.t), [1, 1.2, 4, 19.5], "outside the area and on NamiCut's bar are dropped");
  const z = autoZoomCandidates(t);
  // 1.0 (1.2 is the same double-click); 4.0 jumped > 500 px in the 50 ms before; 19.5 is the stop click.
  assert.equal(z.length, 1);
  assert.equal(z[0].why!.clicks, 1);
  assert.equal(z[0].start, us(0.7));
  assert.equal(z[0].end, us(3.5));
});

test("ranges, merge under 2.5 s, minimum 1.2 s and typing holds the zoom", () => {
  const t = track(cursorFile({ clicks: [[2, 0.4, 0.4], [5, 0.45, 0.42], [12, 0.5, 0.5]], keys: [12.5, 13, 14, 15.5, 17.9, 18.5] }), 20);
  const z = autoZoomCandidates(t);
  assert.equal(z.length, 2);
  assert.deepEqual([z[0].start, z[0].end], [us(1.7), us(7.5)], "2 s and 5 s merge (gap 0.5 s)");
  assert.equal(z[0].why!.clicks, 2);
  // Typing from 12.5 to 15.5 holds it to 16.5; 17.9 is 2.4 s after 15.5 so it still holds; 18.5 → 19.2 (take end − 0.8).
  assert.deepEqual([z[1].start, z[1].end], [us(11.7), us(19.2)]);
  assert.equal(z[1].why!.typing, true);
  assert.equal(zoomBadge({ ...z[1], id: "x" }), "Auto · click + typing");
  const short = track(cursorFile({ clicks: [[1.0, 0.5, 0.5]] }), 2.5);
  assert.equal(autoZoomCandidates(short).length, 0, "a 1.0 s zoom (clamped by the take end) is dropped");
  assert.equal(autoZoomCandidates(track(cursorFile({ keys: [1, 2, 3] }))).length, 0, "typing alone never starts a zoom");
});

test("adaptive level: lowered so every click fits with a 10% margin, floor 1.4×, cap 2.5×", () => {
  const near = track(cursorFile({ clicks: [[1, 0.4, 0.4], [1.5, 0.45, 0.42]] }));
  assert.equal(autoZoomCandidates(near)[0].level, 2);
  const apart = track(cursorFile({ clicks: [[1, 0.2, 0.3], [1.5, 0.72, 0.3]] }));
  const z = autoZoomCandidates(apart)[0];
  assert(Math.abs(z.level - 1.54) < 0.01, `0.8 / 0.52 → ${z.level}`);
  assert.equal(z.why!.adaptedFrom, 2);
  const far = track(cursorFile({ clicks: [[1, 0.05, 0.3], [1.5, 0.95, 0.3]] }));
  assert.equal(autoZoomCandidates(far)[0].level, 1.4, "floor");
  assert.equal(autoZoomCandidates(near, 3)[0].level, 2.5, "cap");
});

test("click groups: the view holds while work stays in one area and pans to a new one; tighter for Snappy", () => {
  const moves: [number, number, number][] = [];
  for (let i = 0; i <= 120; i++) moves.push([i / 60, 0.3 + 0.02 * Math.sin(i / 7), 0.3]);
  for (let i = 0; i <= 60; i++) moves.push([2 + i / 60, 0.3 + 0.4 * (i / 60), 0.3 + 0.3 * (i / 60)]);
  for (let i = 0; i <= 120; i++) moves.push([3 + i / 60, 0.7, 0.6 + 0.01 * Math.sin(i / 5)]);
  const t = track(cursorFile({ moves, clicks: [[0.5, 0.3, 0.3]] }));
  setCursorTrack("screen", t);
  const z: Zoom = { id: "z", assetId: "screen", start: us(0.2), end: us(5), level: 2, focus: { kind: "cursor" }, animation: "smooth", origin: "auto" };
  const balanced = followTargets(z, t, "balanced"), snappy = followTargets(z, t, "snappy");
  // Every point of a group stays inside the zoomed view (half the picture at 2×) around its target.
  assert(Math.abs(balanced[0].x - 0.3) < 0.25 && Math.abs(balanced[0].y - 0.3) < 0.25, "the first click is in view");
  const lastB = balanced.at(-1)!;
  assert(Math.abs(lastB.x - 0.7) < 0.13 && Math.abs(lastB.y - 0.6) < 0.13, "ends over the new area");
  assert(balanced.length <= 12, `few pans: ${balanced.length}`);
  const still = balanced.filter((g) => g.t > 3.3);
  assert(still.length <= 1, "holds still while working in one area");
  assert(snappy.length >= balanced.length, "Snappy pans at least as often");
  assert.deepEqual(followTargets({ ...z, focus: { kind: "point", x: 0.2, y: 0.8 } }, t, "balanced"), [{ t: 0.2, x: 0.2, y: 0.8 }]);
  setCursorTrack("screen", undefined);
});

test("the view never shows outside the recording edges; instant zooms snap; hard cuts snap", () => {
  let p = project();
  p = apply(p, { type: "zoomAdd", zoom: { assetId: "screen", start: us(2), end: us(6), level: 2, focus: { kind: "point", x: 0.98, y: 0.02 }, animation: "smooth" } }, p.revision);
  const crop = evaluatedClip(p, p.clips[0], us(4)).crop!;
  assert(Math.abs(crop.width - 0.5) < 1e-3 && crop.x + crop.width <= 1 + 1e-9 && crop.y >= -1e-9, JSON.stringify(crop));
  assert.deepEqual(zoomedCrop({ x: 0, y: 0, width: 1, height: 1 }, { level: 1, x: 0.9, y: 0.9, zoomed: 0 }), { x: 0, y: 0, width: 1, height: 1 });
  // Smooth: ~90% in 0.31 s after the start.
  const s = zoomStateAt(p, us(2.31));
  assert(s.level > 1.85 && s.level < 1.95, `level ${s.level}`);
  p = apply(p, { type: "zoomUpdate", id: p.zooms![0].id, value: { animation: "instant" } }, p.revision);
  assert.equal(zoomStateAt(p, us(2.001)).level, 2, "instant snaps in");
  assert.equal(zoomStateAt(p, us(6.001)).level, 1, "and out");
  assert.equal(zoomStateAt(p, us(1.999)).level, 1);
  // Seek order does not matter.
  const order = [5.5, 2.2, 3.1, 2.2, 5.5].map((t) => zoomStateAt(p, us(t)).level);
  assert.equal(order[0], order[4]);
  assert.equal(order[1], order[3]);
  // Hard cut: remove 3–4 s of the clip; the view at the cut is already settled on the target.
  let q = apply(project(), { type: "zoomAdd", zoom: { assetId: "screen", start: us(3.5), end: us(9), level: 2, focus: { kind: "point", x: 0.3, y: 0.3 }, animation: "smooth" } }, 1);
  q = apply(q, { type: "cutRange", start: us(3), end: us(4), ripple: true }, q.revision);
  assert.equal(zoomStateAt(q, us(3)).level, 2, "a cut into a zoom shows it already zoomed");
  assert(zoomStateAt(q, us(2.99)).level < 1.01);
});

test("cuts, trims, speed changes and take reorder keep zooms on the same recording moment", () => {
  let p = project(20);
  p = apply(p, { type: "zoomAdd", zoom: { assetId: "screen", start: us(8), end: us(11), level: 2, focus: { kind: "point", x: 0.5, y: 0.5 }, animation: "smooth" } }, p.revision);
  const piece = () => zoomPieces(p).map((v) => [v.start, v.end]);
  assert.deepEqual(piece(), [[us(8), us(11)]]);
  p = apply(p, { type: "cutRange", start: us(2), end: us(4), ripple: true }, p.revision);
  assert.deepEqual(piece(), [[us(6), us(9)]], "ripple cut before it moves it with the recording");
  p = apply(p, { type: "speed", id: p.clips.find((c) => c.start === us(2))!.id, speed: 2 }, p.revision);
  const pieces = zoomPieces(p);
  assert.equal(pieces.length, 1);
  assert.equal(pieces[0].start, us(2) + (us(8) - us(4)) / 2, "2× speed: half the distance from the clip start");
  assert.equal(pieces[0].end - pieces[0].start, us(1.5));
  p = apply(p, { type: "cutRange", start: pieces[0].start + us(0.5), end: pieces[0].start + us(1), ripple: true }, p.revision);
  assert.equal(zoomPieces(p).length, 2, "a cut inside a zoom shows it as two pieces");
  assert.equal(p.zooms!.length, 1, "the zoom itself is unchanged");
  assert.deepEqual([p.zooms![0].start, p.zooms![0].end], [us(8), us(11)]);
});

test("Auto zoom replaces only untouched Auto zooms and never overlaps Manual ones; one undo step", () => {
  let p = project(30);
  const t = track(cursorFile({ clicks: [[2, 0.4, 0.4], [10, 0.5, 0.5], [20, 0.6, 0.6]] }), 30);
  const candidates = autoZoomCandidates(t);
  p = apply(p, { type: "zoomAuto", candidates }, p.revision);
  assert.equal(p.zooms!.length, 3);
  assert(p.zooms!.every((z) => z.origin === "auto"));
  const edited = p.zooms![1];
  p = apply(p, { type: "zoomUpdate", id: edited.id, value: { level: 3, end: edited.end + us(2) } }, p.revision);
  const manual = structuredClone(p.zooms!.find((z) => z.id === edited.id)!);
  assert.equal(manual.origin, "manual");
  const before = p.revision;
  p = apply(p, { type: "zoomAuto", candidates }, p.revision);
  assert.equal(p.revision, before + 1, "one revision");
  assert.deepEqual(p.zooms!.find((z) => z.id === edited.id), manual, "Manual zoom byte-identical");
  assert.equal(p.zooms!.length, 3);
  const ids = p.zooms!.filter((z) => z.origin === "auto").map((z) => z.id);
  // A range only replaces Auto zooms in that range.
  p = apply(p, { type: "zoomAuto", range: { start: us(15), end: us(30) }, candidates }, p.revision);
  assert(p.zooms!.some((z) => z.id === ids[0]), "the first Auto zoom (outside the range) is kept");
  assert(!p.zooms!.some((z) => z.id === ids[1]), "the one in the range is replaced");
  // New zooms are trimmed around Manual ones.
  const overlap = [{ ...candidates[1], start: manual.start - us(2), end: manual.end + us(2) }];
  p = apply(p, { type: "zoomAuto", candidates: overlap }, p.revision);
  validate(p);
  assert.deepEqual(p.zooms!.find((z) => z.id === edited.id), manual);
  assert.equal(p.zooms!.filter((z) => z.origin === "auto").length, 2, "both sides of the manual zoom");
  assert.throws(() => apply(p, { type: "zoomAdd", zoom: { assetId: "screen", start: manual.start, end: manual.end, level: 2, focus: { kind: "cursor" }, animation: "smooth" } }, p.revision), /overlap/);
});

test("import with Auto zoom new recordings: zooms land with the take and undo with it", () => {
  const p = createProject("zoom");
  const screen: Asset = { id: "screen", name: "screen.mov", path: "screen.mov", kind: "video", duration: us(20), width: 2880, height: 1800, hasAudio: false };
  const candidates = autoZoomCandidates(track(cursorFile({ clicks: [[2, 0.4, 0.4]] })));
  const q = apply(p, { type: "import", assets: [screen], zooms: candidates }, p.revision);
  assert.equal(q.revision, p.revision + 1);
  assert.equal(q.zooms!.length, 1);
  const fresh = apply(p, { type: "import", assets: [screen] }, p.revision);
  assert.equal(fresh.zooms, undefined, "default: no zooms");
});

test("old projects: screen Punch in becomes a Manual zoom with the same settled framing", () => {
  const p = project(10);
  const old = structuredClone(p);
  old.clips[0].punch = { at: us(2), duration: us(0.28), scale: 1.5, originX: 0.2, originY: 0.7, easing: "power3.out", returnAt: us(5) };
  const up = upgradeProject(old);
  validate(up);
  assert.equal(up.clips[0].punch, undefined);
  const z = up.zooms![0];
  assert.deepEqual([z.start, z.end, z.level, z.origin], [us(2), us(5.28), 1.5, "manual"]);
  // Settled framing: the punch showed [o(1 − 1/s), +1/s] of the picture.
  const crop = zoomedCrop({ x: 0, y: 0, width: 1, height: 1 }, { level: 1.5, x: (z.focus as any).x, y: (z.focus as any).y, zoomed: 1 });
  assert(Math.abs(crop.x - 0.2 * (1 - 1 / 1.5)) < 1e-9 && Math.abs(crop.y - 0.7 * (1 - 1 / 1.5)) < 1e-9);
  const again = upgradeProject(up);
  assert.deepEqual(again.zooms, up.zooms, "migration runs once");
  // Undo/redo and save/reopen keep it: the project round-trips through JSON.
  assert.deepEqual(upgradeProject(JSON.parse(JSON.stringify(up))).zooms, up.zooms);
  assert.throws(() => apply(up, { type: "patch", id: up.clips[0].id, value: { punch: { at: 0, duration: 1, scale: 1.2, originX: 0.5, originY: 0.5 } } }, up.revision), /zoom/);
});

test("cursor: exactly on every click, smooth glide between, rings, hide when still, shake removal", () => {
  const moves: [number, number, number][] = [];
  for (let i = 0; i <= 300; i++) moves.push([i / 60, 0.2 + 0.5 * (i / 300), 0.3]);
  moves.splice(150, 0, [2.505, 0.95, 0.95]); // one teleport sample that comes back
  const t = track(cursorFile({ moves, clicks: [[1, 0.3, 0.3], [3, 0.5, 0.31]] }), 10);
  const style = DEFAULT_CURSOR_STYLE;
  for (const c of t.clicks) {
    const f = cursorAt(t, style, c.t)!;
    assert.deepEqual([f.x, f.y], [c.x, c.y], "on the click");
    assert.equal(f.scale, 0.86);
    assert(f.rings.length === 1 && f.rings[0].u === 0);
  }
  const mid = cursorAt(t, style, 2)!;
  assert(Math.abs(mid.x - (0.2 + 0.5 * (2 / 5))) < 0.02, "smooth stays close to the path (look-ahead cancels the lag)");
  assert.equal(cursorAt(t, style, 1.5)!.rings.length, 0, "ring lasts 0.45 s");
  assert(!cleanPath(t, true).x.some((x) => x > 0.9), "the teleport sample is removed");
  assert(cleanPath(t, false).x.some((x) => x > 0.9));
  const still = cursorAt(t, { ...style, hideWhenStill: true }, 8);
  assert.equal(still, null, "hidden 1.5 s after the last move");
  assert(cursorAt(t, { ...style, hideWhenStill: true }, 5.5), "not yet");
  assert.equal(cursorAt({ ...t, baked: true }, style, 2), null, "baked cursor is never redrawn");
});

test("Screen + camera: the bubble shrinks to 80% while zoomed, anchored at its corner, with the spring", () => {
  let p = createProject("bubble");
  const screen: Asset = { id: "screen", name: "screen.mov", path: "screen.mov", kind: "video", duration: us(10), width: 2880, height: 1800, hasAudio: false, takeId: "t" };
  const camera: Asset = { id: "camera", name: "camera.mov", path: "camera.mov", kind: "video", duration: us(10), width: 1920, height: 1080, hasAudio: false, takeId: "t" };
  p = apply(p, { type: "import", assets: [screen, camera], takeId: "t" }, p.revision);
  p = apply(p, { type: "layoutStyle", value: { auto: true } }, p.revision);
  const full = layoutStateAt(p, us(1))!.frame.camera;
  p = apply(p, { type: "zoomAdd", zoom: { assetId: "screen", start: us(3), end: us(7), level: 2, focus: { kind: "point", x: 0.5, y: 0.5 }, animation: "smooth" } }, p.revision);
  const zoomed = layoutStateAt(p, us(5))!.frame.camera;
  assert(Math.abs(zoomed.w / full.w - 0.8) < 0.01, `${zoomed.w / full.w}`);
  assert(Math.abs(zoomed.x + zoomed.w - (full.x + full.w)) < 0.5, "anchored at the outer corner");
  // Export draws the bubble once and scales it per frame: no per-frame pieces for the shrink.
  const pieces = layoutPieces(p, 0, us(10), { origin: 0, fps: 30 });
  assert(!pieces.some((v) => v.glide), "no per-frame pieces");
  const mid = layoutStateAt(p, us(3.15))!.frame.camera.w / full.w;
  assert(mid < 0.99 && mid > 0.8, `shrinking with the spring: ${mid}`);
  assert.equal(layoutStateAt(p, us(5), 0, false)!.frame.camera.w, full.w, "the unshrunk layout is still there for export");
});

test("camera clips take a new Punch in (slow push-in on the speaker); screen clips still use zooms", () => {
  const p = structuredClone(project(10));
  p.clips[0].trackId = "camera";
  validate(p);
  const punch = { at: p.clips[0].in, duration: us(6), scale: 1.12, originX: 0.5, originY: 0.4, easing: "linear" as const };
  const q = apply(p, { type: "patch", id: p.clips[0].id, value: { punch } }, p.revision);
  assert.deepEqual(q.clips[0].punch, punch);
});
