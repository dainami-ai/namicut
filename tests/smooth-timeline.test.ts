import test from "node:test";
import assert from "node:assert/strict";
import { apply, createProject, fullRect, ticks, validate, type Clip, type Command, type LayoutSegment, type Project } from "../packages/project-core/index";
import { canvasFade, evaluatedCanvas, layoutGaps } from "../packages/project-core/layouts";
import { glideStarts, layoutStateAt } from "../packages/project-core/layout-kinds";
import { rippleSpan, rippleSection, layoutJoint, trimGesture } from "../packages/project-core/gestures";
import { buildTrack, parseCursorFile } from "../packages/project-core/cursor-data";
import { setCursorTrack } from "../packages/project-core/zooms";
import { followLine, TIMELINE_ANCHOR_PX } from "../apps/desktop/renderer/view-time";
import { filmKey, filmTiles, forgetFilm, tileAt, wantTiles } from "../apps/desktop/renderer/film-tiles";
import { waveformRead } from "../apps/desktop/renderer/workspace-ui";

// A 60 s take (screen + camera) cut into A 0–10, B 10–20, C 20–30, reading source 5–15, 20–30 and 40–50.
// Layouts meet the cuts exactly: camera on A, bubble on B, side by side on C.
const section = (id: string, start: number, length: number, more: Partial<LayoutSegment>): LayoutSegment =>
  ({ id, start: ticks(start), duration: ticks(length), ...more }) as LayoutSegment;
function fixture(): Project {
  const p = createProject("Smooth");
  p.assets.push(
    { id: "screen", kind: "video", name: "screen.mov", path: "screen.mov", duration: ticks(60), width: 1920, height: 1080, hasAudio: false },
    { id: "cam", kind: "video", name: "camera.mov", path: "cam.mov", duration: ticks(60), width: 1920, height: 1080, hasAudio: true });
  p.clips = (["A", "B", "C"] as const).flatMap((id, i) => (["video", "camera"] as const).map((trackId): Clip => ({
    id: trackId === "camera" ? id : `${id}-screen`, trackId, assetId: trackId === "camera" ? "cam" : "screen", name: id,
    start: ticks(i * 10), in: ticks([5, 20, 40][i]), duration: ticks(10), rect: fullRect(), fit: "cover", volume: 1, muted: false, linkId: `link-${id}`,
  })));
  p.layoutStyle = { auto: true };
  p.layouts = [section("LA", 0, 10, { kind: "camera" }), section("LB", 10, 10, { kind: "bubble" }), section("LC", 20, 10, { kind: "side" })];
  p.revision = 1;
  validate(p);
  return p;
}
const run = (p: Project, c: Command) => apply(p, c, p.revision);
const spans = (p: Project) => [...p.layouts!].sort((a, b) => a.start - b.start).map((l) => [l.kind, l.start / 1e6, l.duration / 1e6]);
const drag = (p: Project, id: string, mode: "left" | "right", delta: number) => {
  const c = p.clips.find((c) => c.id === id)!, value = trimGesture(c, mode, ticks(delta), ticks(60), true);
  const span = rippleSpan(c, mode, value)!, joint = layoutJoint(p.layouts, span.at, p.canvas.fps);
  const live = [...p.layouts!].map((l) => rippleSection(span, mode, joint, l)).map((l) => [l.kind, l.start / 1e6, l.duration / 1e6]).sort((a, b) => +a[1]! - +b[1]!);
  return { live, after: run(p, { type: "patch", id, value }) };
};
const covered = (p: Project) => layoutGaps(p, Math.max(...p.clips.map((c) => c.start + c.duration)));

test("a part dragged out takes the layout of its clip, on both sides, and the drag shows the same", () => {
  const p = fixture();
  for (const [id, mode, delta, want] of [
    ["B", "left", -3, [["camera", 0, 10], ["bubble", 10, 13], ["side", 23, 10]]],
    ["A", "right", 3, [["camera", 0, 13], ["bubble", 13, 10], ["side", 23, 10]]],
    ["B", "right", 2, [["camera", 0, 10], ["bubble", 10, 12], ["side", 22, 10]]],
    ["A", "left", -4, [["camera", 0, 14], ["bubble", 14, 10], ["side", 24, 10]]],
    ["B", "left", 3, [["camera", 0, 10], ["bubble", 10, 7], ["side", 17, 10]]],
    ["A", "right", -3, [["camera", 0, 7], ["bubble", 7, 10], ["side", 17, 10]]],
  ] as const) {
    const { live, after } = drag(p, id, mode, delta);
    assert.deepEqual(spans(after), want, `${id} ${mode} ${delta}`);
    assert.deepEqual(live, want, `live ${id} ${mode} ${delta}`);
    assert.deepEqual(covered(after), [], "no hole");
    assert.equal(glideStarts(after, ticks(40)).length, glideStarts(p, ticks(40)).length, "no extra glide");
  }
});

test("a section edge a few ms off the cut still counts as the cut", () => {
  const p = fixture();
  p.layouts![0].duration -= 6000; p.layouts![1].start -= 6000; p.layouts![1].duration += 6000;
  const right = drag(p, "A", "right", 3).after, left = drag(p, "B", "left", -3).after;
  assert.deepEqual(spans(right).map((l) => l[0]), ["camera", "bubble", "side"]);
  assert.equal(layoutStateAt(right, ticks(12))!.kind, "camera");
  assert.equal(layoutStateAt(left, ticks(11))!.kind, "bubble");
  assert.deepEqual([...covered(right), ...covered(left)], []);
});

test("dragging a cut part back: the clip's layout, no hole, and the dragged clip keeps its ID", () => {
  // 16–24 removed: the end of B, the start of C and their layout change.
  const p = run(fixture(), { type: "cutRange", start: ticks(16), end: ticks(24), ripple: true });
  assert.deepEqual(spans(p), [["camera", 0, 10], ["bubble", 10, 6], ["side", 16, 6]]);
  const right = p.clips.filter((c) => c.trackId === "camera").sort((a, b) => a.start - b.start)[2];
  for (const [id, mode, delta, want] of [
    [right.id, "left", -2, [["camera", 0, 10], ["bubble", 10, 6], ["side", 16, 8]]],
    [right.id, "left", -9, [["camera", 0, 10], ["bubble", 10, 6], ["side", 16, 15]]],
    ["B", "right", 3, [["camera", 0, 10], ["bubble", 10, 9], ["side", 19, 6]]],
  ] as const) {
    const { live, after } = drag(p, id, mode, delta);
    assert.deepEqual(spans(after), want, `${id} ${mode} ${delta}`);
    assert.deepEqual(live, want);
    const c = after.clips.find((c) => c.id === id);
    assert.ok(c, "same clip");
    assert.equal(after.clips.filter((x) => x.linkId === c!.linkId).length, 2, "still linked to its screen");
    // What is still cut comes back in the same layout too.
    for (const rest of after.removedMedia ?? []) assert.deepEqual(covered(run(after, { type: "restoreMedia", id: rest.id })), [], "no hole after Bring back");
  }
});

test("full camera to bubble: the face stays on screen while it moves, and still hides under the cursor after", () => {
  const track = (x: number, y: number) => setCursorTrack("screen", buildTrack(parseCursorFile({ version: 2, baked: false, area: { x: 0, y: 0, width: 960, height: 540 },
    moves: Array.from({ length: 601 }, (_, i) => ({ t: i * 100_000, x, y })), clicks: [], keys: [], cursors: [{ id: 1, type: "arrow" }], cursorChanges: [{ t: 0, id: 1 }] }),
    { assetId: "screen", startOffset: 0, duration: ticks(60), width: 1920, height: 1080 }));
  const p = fixture();
  p.zooms = [{ id: "z", assetId: "screen", start: ticks(50), end: ticks(52), level: 2, focus: { kind: "point", x: 0.5, y: 0.5 } } as any];
  const face = (from: number, to: number) => {
    let low = 1;
    for (let t = from; t < to; t += 1 / 30) low = Math.min(low, layoutStateAt(p, ticks(t))!.frame.camera.o);
    return low;
  };
  try {
    track(0.4, 0.4); // on the screen, away from the bubble: inside the full-screen face only
    assert.ok(face(9, 13) > 0.99, "never fades on the way to the corner");
    track(0.93, 0.9); // resting on the bubble's spot
    assert.ok(face(10, 10.8) > 0.99, "still whole while it glides");
    assert.ok(face(12, 13) < 0.01, "then hides under the cursor");
  } finally { setCursorTrack("screen", undefined); }
});

test("a background change glides in with the boxes; a cut section still switches at once", () => {
  const p = fixture();
  p.canvas = { ...p.canvas, background: "#204060", backdrop: "solid", wallpaperSet: null, wallpaperId: null, gradient: null };
  p.layouts![1] = { ...p.layouts![1], background: "#ffffff" };
  assert.equal(canvasFade(p, ticks(9.99)), null);
  const half = canvasFade(p, ticks(10.4))!;
  assert.equal(half.from.background, "#204060");
  assert.equal(evaluatedCanvas(p, ticks(10.4)).background, "#ffffff");
  assert.ok(Math.abs(half.progress - 0.5) < 1e-9);
  assert.equal(canvasFade(p, ticks(10.8)), null);
  p.layouts![1] = { ...p.layouts![1], transitionIn: "cut" };
  assert.equal(canvasFade(p, ticks(10.4)), null);
  assert.equal(canvasFade(fixture(), ticks(10.4)), null, "same background: nothing to fade");
});

test("play: the line runs from where it is, holds near the right edge, and never jumps back", () => {
  let left = 3000, hold: number | null = null, before = 429;
  for (let x = 3429; x < 6000; x += 4) {
    ({ left, hold } = followLine(x, left, 1400, hold));
    const line = x - left;
    assert.ok(line >= before - 1e-6, `line went back at ${x}`);
    before = line;
    if (line < 1120) assert.equal(left, 3000, "the timeline stands still");
  }
  assert.equal(before, 1120);
  assert.equal(followLine(3000 + 1300, 3000, 1400, null).left, 3000, "started past the hold spot: no jump");
  assert.equal(followLine(9000, 3000, 1400, null).left, 9000 - TIMELINE_ANCHOR_PX, "out of view: brought in");
  assert.equal(followLine(3050, 3000, 1400, 1120).left, 3050 - TIMELINE_ANCHOR_PX, "went back behind the view");
});

test("thumbnails stay on their footage while an edge is trimmed", () => {
  const at = { anchor: 20e6, rate: 1, zoom: 55, from: 0, to: 2000, duration: 60e6 };
  const rest = filmTiles({ ...at, start: 20e6, width: 550 });
  const grown = filmTiles({ ...at, start: 18e6, width: 660 }); // left edge pulled out by 2 s = 110 px
  const inner = rest.slice(0, -1).map((t) => t.time);
  assert.ok(inner.every((t) => grown.some((g) => g.time === t)), "every whole tile is reused");
  assert.equal(Math.round(grown.find((g) => g.time === rest[0].time)!.x), rest[0].x + 110);
  assert.deepEqual(filmTiles({ ...at, start: 20e6, width: 700 }).slice(0, inner.length).map((t) => t.time), inner);
  assert.deepEqual(filmTiles({ ...at, start: 20e6, width: 550, from: 900, to: 1200 }), []);
});

test("a copied project never shows the other one's thumbnails", async () => {
  // Both projects list the same asset; the file behind it differs. A picture says which project's file it was read from.
  const asset = fixture().assets[1], one = filmKey("one", asset), two = filmKey("two", asset);
  assert.notEqual(one, two);
  let open = "one", hold: Promise<void> | undefined;
  class Video extends EventTarget {
    videoWidth = 1920; videoHeight = 1080; duration = 60; readyState = 2; at = 0; shows = "";
    load() {}
    removeAttribute() {}
    set src(_: string) { this.shows = open; queueMicrotask(() => this.dispatchEvent(new Event("loadeddata"))); }
    get currentTime() { return this.at; }
    set currentTime(v: number) { this.at = v; queueMicrotask(() => this.dispatchEvent(new Event("seeked"))); }
  }
  class Canvas { shows = ""; getContext() { return { drawImage: (v: Video) => { this.shows = v.shows; } }; } }
  const fakes = { document: { createElement: () => new Video() }, OffscreenCanvas: Canvas, window: globalThis,
    createImageBitmap: async (c: Canvas) => { await hold; return c.shows; } };
  const before = Object.keys(fakes).map((k) => [k, Object.getOwnPropertyDescriptor(globalThis, k)] as const);
  for (const [k, value] of Object.entries(fakes)) Object.defineProperty(globalThis, k, { value, configurable: true, writable: true });
  const read = (key: string) => new Promise<unknown>((done, fail) =>
    wantTiles({ key, url: () => "nami-media://asset/cam" }, [1e6], { tile: () => done(tileAt(key, 1e6, 0)), failed: () => fail(new Error("unreadable")) }));
  const pause = () => new Promise((done) => setTimeout(done, 20));
  try {
    assert.equal(await read(one), "one");
    assert.equal(tileAt(two, 1e6, 60e6), undefined, "the second project starts empty");
    forgetFilm(); open = "two";
    assert.equal(tileAt(one, 1e6, 60e6), undefined, "gone when its project closes");
    assert.equal(await read(two), "two");
    // Closed while a picture is being read: it is dropped, and opening again reads the file again.
    forgetFilm(); open = "one";
    let release = () => {};
    hold = new Promise((done) => { release = done; });
    void read(one);
    await pause();
    forgetFilm(); release(); hold = undefined; open = "changed";
    await pause();
    assert.equal(tileAt(one, 1e6, 60e6), undefined);
    assert.equal(await read(one), "changed");
  } finally {
    forgetFilm();
    for (const [k, d] of before) if (d) Object.defineProperty(globalThis, k, d); else delete (globalThis as Record<string, unknown>)[k];
  }
});

test("a trimmed waveform is read in blocks, not once per step", () => {
  const reads = new Set<string>();
  for (let i = 0; i < 60; i++) {
    const range = { start: 20e6 - i * 18_182, end: 30e6, step: 9090.909 }, read = waveformRead(range);
    assert.ok(read.start <= range.start && read.end >= range.end);
    reads.add(JSON.stringify(read));
  }
  assert.ok(reads.size <= 2, `${reads.size} reads`);
});
