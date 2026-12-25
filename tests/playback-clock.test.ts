import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { PlaybackClock, clockReader, cutTimes, cutAhead } from "../apps/desktop/renderer/playback-clock";
import { createProject, fullRect, ticks, type Clip } from "../packages/project-core/index";

// The playhead lives in a small store, not in the editor's React state, so a playback tick redraws
// only the parts that show it. These tests pin the store's contract and keep the editor from sliding back.

test("The clock holds the latest time and tells every listener once per change", () => {
  const clock = new PlaybackClock();
  const seen: number[] = [];
  const stop = clock.subscribe(() => seen.push(clock.get()));
  clock.set(100);
  clock.set((t) => t + 50);
  assert.equal(clock.get(), 150);
  assert.deepEqual(seen, [100, 150]);
  stop();
  clock.set(200);
  assert.deepEqual(seen, [100, 150], "a removed listener hears nothing more");
  assert.equal(clock.get(), 200);
});

test("Setting the same time again does not wake listeners", () => {
  const clock = new PlaybackClock();
  let calls = 0;
  clock.subscribe(() => calls++);
  clock.set(0);
  clock.set(40);
  clock.set(40);
  clock.set((t) => t);
  assert.equal(calls, 1);
});

test("A listener that leaves during a tick does not break the others", () => {
  const clock = new PlaybackClock();
  const seen: string[] = [];
  const stopFirst = clock.subscribe(() => { seen.push("first"); stopFirst(); });
  clock.subscribe(() => seen.push("second"));
  clock.set(1);
  clock.set(2);
  assert.deepEqual(seen, ["first", "second", "second"]);
});

test("The ready flag has its own listeners, so pausing never looks like a seek", () => {
  const clock = new PlaybackClock();
  let timeCalls = 0, readyCalls = 0;
  clock.subscribe(() => timeCalls++);
  clock.ready.subscribe(() => readyCalls++);
  assert.equal(clock.ready.get(), false);
  clock.ready.set(true);
  clock.ready.set(true);
  clock.ready.set(false);
  assert.equal(readyCalls, 2);
  assert.equal(timeCalls, 0);
});

test("A reader keeps its last answer until the answer really changes", () => {
  const clock = new PlaybackClock();
  const parts = [{ id: "a", start: 0, end: 100 }, { id: "b", start: 100, end: 200 }];
  const partAt = (t: number) => parts.find((p) => t >= p.start && t < p.end);
  const read = clockReader<typeof parts[number] | undefined>(clock);
  const first = read(partAt);
  clock.set(50);
  assert.equal(read(partAt), first, "same part: same object, so nothing redraws");
  clock.set(150);
  assert.equal(read(partAt)?.id, "b");

  const box = clockReader<{ start: number }>(clock, (a, b) => a.start === b.start);
  const one = box((t) => ({ start: Math.floor(t / 100) }));
  clock.set(199);
  assert.equal(box((t) => ({ start: Math.floor(t / 100) })), one, "equal by value keeps the first object");
});

test("The editor does not keep the playhead in React state", () => {
  const source = readFileSync("apps/desktop/renderer/main.tsx", "utf8");
  const app = source.slice(source.indexOf("function App("), source.indexOf("\nfunction Preview("));
  assert.ok(app.length > 1000, "found the App component");
  assert.doesNotMatch(app, /\[\s*time\s*,\s*setTime\s*\]\s*=\s*useState/);
  assert.match(app, /new PlaybackClock\(\)/);
});

const cutClip = (id: string, start: number, source: number, length: number): Clip => ({
  id, trackId: "video", assetId: "talk", name: id, start: ticks(start), in: ticks(source), duration: ticks(length),
  rect: fullRect(), fit: "contain", volume: 1, muted: false,
});

test("cut times are every clip start and end, once, in order", () => {
  const p = createProject("Cuts");
  p.clips = [cutClip("b", 20, 21, 19), cutClip("a", 0, 0, 20), cutClip("c", 39, 41, 19)];
  assert.deepEqual(cutTimes(p), [0, 20, 39, 58].map(ticks));
});

test("a cut is painted on the frame before the position reaches it, and only once", () => {
  const cuts = [20, 39].map(ticks), frame = 16_667;
  assert.equal(cutAhead(cuts, ticks(19.9), ticks(19.95), frame), null, "50 ms before: not yet");
  assert.equal(cutAhead(cuts, ticks(19.95), ticks(19.99), frame), ticks(20), "inside the next frame: now");
  assert.equal(cutAhead(cuts, ticks(19.95), ticks(20.01), frame), ticks(20), "a late frame still paints the cut itself first");
  assert.equal(cutAhead(cuts, ticks(20), ticks(19.99), frame), null, "already painted: the next cut is far away");
  assert.equal(cutAhead(cuts, ticks(39), ticks(60), frame), null, "nothing after the last cut");
  assert.equal(cutAhead([], 0, ticks(5), frame), null);
});

test("clicks are exact, scrubs settle once and a stale release cannot move a newer playhead", () => {
  const clock = new PlaybackClock();
  const seen: (boolean | undefined)[] = [];
  clock.subscribe(() => seen.push(clock.scrubbing));
  clock.seek(10);
  clock.seek(11);
  clock.seek(12, "pointer");
  assert.equal(clock.finishScrub("keys"), false);
  assert.equal(clock.finishScrub("pointer"), true);
  assert.equal(clock.finishScrub("pointer"), false);
  clock.seek(13, "keys");
  clock.seek(14);
  assert.equal(clock.finishScrub("keys"), false);
  clock.seek(15, "pointer");
  clock.set(20);
  assert.equal(clock.finishScrub("pointer"), false);
  assert.deepEqual(seen, [false, false, true, true, false, true, undefined]);
  assert.equal(clock.get(), 20);
});

test("clicking the last drag position requests refinement without a second clock change", () => {
  const clock = new PlaybackClock();
  let updates = 0;
  clock.subscribe(() => updates++);
  clock.seek(200, "pointer");
  assert.equal(clock.seek(200), true);
  assert.equal(clock.finishScrub("pointer"), false);
  assert.equal(clock.seek(200), false);
  assert.equal(updates, 1);
});
