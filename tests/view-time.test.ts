import test from "node:test";
import assert from "node:assert/strict";
import { apply, createProject, fullRect, ticks, uid, type Clip, type Project } from "../packages/project-core/index";
import { trimGesture } from "../packages/project-core/gestures";
import {
  createViewTime, scrollForTime, timeForScroll, wordAtTime, rowAtOffset, outOfView, scrollRenderBucket, SCROLL_RENDER_STEP,
} from "../apps/desktop/renderer/view-time";

test("Timeline scroll and view time map to each other at every zoom", () => {
  for (const zoom of [8, 55, 240, 1000]) for (const s of [12.5, 61, 600]) {
    const t = ticks(s), left = scrollForTime(t, zoom);
    assert.ok(Math.abs(timeForScroll(left, zoom) - t) <= 1, `zoom ${zoom} at ${s}s`);
    // The time sits 200 px into the viewport: 56 px into the track area.
    assert.ok(Math.abs(144 + s * zoom - left - 200) < 1e-6);
  }
  assert.equal(scrollForTime(0, 55), 0, "no negative scroll at the start");
  assert.equal(outOfView(144 + 10 * 55, 0, 1400), false);
  assert.equal(outOfView(144 + 30 * 55, 0, 1400), true);
  assert.equal(outOfView(144 + 1 * 55, 400, 1400), true, "left of the track area");
});

test("Time maps to the word playing, and a transcript scroll offset maps back to a word", () => {
  const words = [{ start: 0, end: 400 }, { start: 500, end: 900 }, { start: 900, end: 1300 }, { start: 2000, end: 2400 }];
  assert.equal(wordAtTime(words, 100), 0);
  assert.equal(wordAtTime(words, 950), 2);
  assert.equal(wordAtTime(words, 1500), 2, "in a pause: the word already spoken");
  assert.equal(wordAtTime(words, 9999), 3);
  assert.equal(wordAtTime([{ start: 300, end: 400 }], 0), 0, "before any word: the first");
  // Four words on three lines (24 px each). The anchor line picks the last word whose top is at or above it.
  const tops = [0, 0, 24, 48];
  assert.equal(rowAtOffset(tops.length, i => tops[i], 10), 1);
  assert.equal(rowAtOffset(tops.length, i => tops[i], 30), 2);
  assert.equal(rowAtOffset(tops.length, i => tops[i], 500), 3);
  assert.equal(rowAtOffset(tops.length, i => tops[i], -5), 0);
  // Round trip: transcript scroll → word → time → timeline scroll → time → the same word.
  const spoken = words.map(w => ({ start: w.start * 100 + ticks(20), end: w.end * 100 + ticks(20) }));
  const word = spoken[rowAtOffset(tops.length, i => tops[i], 30)];
  for (const zoom of [8, 55, 1000]) assert.equal(wordAtTime(spoken, timeForScroll(scrollForTime(word.start, zoom), zoom)), 2);
});

test("One view time and one follow switch: each side hears the other, not itself", () => {
  const view = createViewTime(), heard: string[] = [], follow: boolean[] = [];
  const timeline = view.subscribe((t, from) => { if (from !== "timeline") heard.push("timeline<-" + from + "@" + t); });
  view.subscribe((t, from) => { if (from !== "transcript") heard.push("transcript<-" + from + "@" + t); });
  view.subscribeFollow(on => follow.push(on));
  view.set(500, "transcript");
  view.follow(false); view.follow(false);
  view.set(900, "timeline");
  view.follow(true);
  timeline();
  view.set(-5, "play");
  assert.deepEqual(heard, ["timeline<-transcript@500", "transcript<-timeline@900", "transcript<-play@0"]);
  assert.deepEqual(follow, [false, true], "the switch tells listeners only when it flips");
  assert.equal(view.get(), 0);
});

test("Render counter: a hand scroll of 1 px per event re-renders the timeline once per 400 px, not per event", () => {
  let renders = 0, last = scrollRenderBucket(0);
  for (let left = 0; left <= 1200; left += 1) {
    const bucket = scrollRenderBucket(left);
    if (bucket !== last) { renders++; last = bucket; }
    // The drawn area (bucket .. bucket + view + step) still covers the real view.
    assert.ok(bucket <= left && bucket + SCROLL_RENDER_STEP > left);
  }
  assert.equal(renders, 3);
});

const clip = (v: Partial<Clip> & Pick<Clip, "trackId" | "start" | "duration">): Clip => ({
  id: uid(), assetId: "cam", name: "clip", in: 0, rect: fullRect(), fit: "cover", volume: 1, muted: false, ...v,
});
function project(): Project {
  const p = createProject("Trim test");
  p.assets.push(
    { id: "cam", kind: "video", name: "cam.mp4", path: "cam.mp4", duration: ticks(30), width: 1920, height: 1080, hasAudio: true },
    { id: "img", kind: "image", name: "logo.png", path: "logo.png", duration: ticks(5), width: 400, height: 400, hasAudio: false },
  );
  return p;
}

test("Main lane left trim closes up (no gap); an overlay left trim keeps its end where it was", () => {
  let p = project();
  const a = clip({ trackId: "camera", start: 0, duration: ticks(4), in: 0 });
  const b = clip({ trackId: "camera", start: ticks(4), duration: ticks(4), in: ticks(4) });
  const c = clip({ trackId: "camera", start: ticks(8), duration: ticks(4), in: ticks(8) });
  const logo = clip({ trackId: "motion", assetId: "img", start: ticks(1), duration: ticks(2) });
  p.clips = [a, b, c, logo];
  // Drag b's left edge 1 s to the right, as the timeline does on release.
  p = apply(p, { type: "patch", id: b.id, value: trimGesture(b, "left", ticks(1), ticks(30), true) }, p.revision);
  const lane = p.clips.filter(x => x.trackId === "camera").sort((x, y) => x.start - y.start);
  assert.equal(lane.length, 3);
  for (let i = 1; i < lane.length; i++) assert.equal(lane[i].start, lane[i - 1].start + lane[i - 1].duration, "no gap on the main lane");
  assert.equal(lane[1].start, ticks(4), "the trimmed clip stays put");
  assert.equal(lane[1].in, ticks(5), "its first second is gone");
  assert.equal(lane[2].start, ticks(7), "the clip after closes up");
  // Overlay: its left edge moves, its end does not, and nothing else moves.
  const before = p.clips.find(x => x.id === logo.id)!;
  p = apply(p, { type: "patch", id: logo.id, value: trimGesture(before, "left", ticks(0.5), Infinity) }, p.revision);
  const after = p.clips.find(x => x.id === logo.id)!;
  assert.equal(after.start, ticks(1.5));
  assert.equal(after.start + after.duration, ticks(3));
  assert.equal(p.clips.find(x => x.id === lane[2].id)!.start, ticks(7));
});
