import test from "node:test";
import assert from "node:assert/strict";
import { fit, fraction, nudge, parseTyped, snap, transitionIn, transitionInPatch, timecodeText, parseTimecode, laneMoveAllowed, layerChoices, clipSettings } from "../apps/desktop/renderer/panel-values";

const padding = { min: 0, max: 0.25, step: 0.005 };
const speed = { min: 0.25, max: 4, step: 0.05, snaps: [0.5, 1, 1.5, 2] };

test("number rows clamp and round typed values to the step grid", () => {
  assert.equal(fit(0.0651, padding), 0.065);
  assert.equal(fit(0.4, padding), 0.25);
  assert.equal(fit(-1, padding), 0);
  assert.equal(fit(NaN, padding), 0);
  assert.equal(fit(1.234, speed), 1.25);
});

test("value boxes read what people type, with or without the unit", () => {
  assert.equal(parseTyped("6.5 %"), 6.5);
  assert.equal(parseTyped("2x"), 2);
  assert.equal(parseTyped("0,4 s"), 0.4);
  assert.equal(parseTyped("abc"), null);
});

test("arrow keys step once, shift steps ten times, never past the ends", () => {
  assert.equal(nudge(0.065, 1, false, padding), 0.07);
  assert.equal(nudge(0.065, -1, true, padding), 0.015);
  assert.equal(nudge(0.245, 1, true, padding), 0.25);
});

test("speed snaps to 0.5 / 1 / 1.5 / 2 when the slider passes close", () => {
  assert.equal(snap(1.04, speed), 1);
  assert.equal(snap(1.2, speed), 1.2);
});

test("the slider thumb stays inside the track at both ends", () => {
  assert.equal(fraction(0, padding), 0);
  assert.equal(fraction(0.25, padding), 1);
  assert.equal(fraction(9, padding), 1);
});

test("Clip › Transitions › In reads and writes the existing fadeIn / transition fields", () => {
  assert.deepEqual(transitionIn({}), { kind: "none", dir: null, duration: 400_000 });
  assert.equal(transitionIn({ fadeIn: 250_000 }).kind, "fade");
  assert.deepEqual(transitionIn({ fadeIn: 250_000, transition: { kind: "slide-up", duration: 300_000 } }), { kind: "slide", dir: "up", duration: 300_000 });
  assert.deepEqual(transitionInPatch("fade", null, 400_000), { fadeIn: 400_000, transition: undefined });
  assert.deepEqual(transitionInPatch("slide", "right", 500_000), { fadeIn: undefined, transition: { kind: "slide-right", duration: 500_000 } });
  assert.deepEqual(transitionInPatch("wipe", "up", 500_000).transition, { kind: "wipe-left", duration: 500_000 }, "wipe only goes left or right");
  assert.deepEqual(transitionInPatch("none", "left", 1), { fadeIn: undefined, transition: undefined });
});

test("timecode boxes show mm:ss.cc and read timecodes or seconds", () => {
  assert.equal(timecodeText(10_300_000), "00:10.30");
  assert.equal(timecodeText(75_500_000), "01:15.50");
  assert.equal(parseTimecode("01:15.5"), 75_500_000);
  assert.equal(parseTimecode("2.25"), 2_250_000);
  assert.equal(parseTimecode("abc"), null);
});

test("screen and camera clips can't be dragged onto another lane; overlays can", () => {
  assert.equal(laneMoveAllowed("video", "camera"), false);
  assert.equal(laneMoveAllowed("camera", "video"), false);
  assert.equal(laneMoveAllowed("camera", "camera"), true);
  assert.equal(laneMoveAllowed("motion", "motion-2"), true);
});

test("Move to layer / Track: only overlay and graphic clips get lane choices", () => {
  const tracks = [
    { id: "video", kind: "video" }, { id: "camera", kind: "video" }, { id: "overlay-1", kind: "video" },
    { id: "motion", kind: "motion" }, { id: "motion-2", kind: "motion" }, { id: "audio", kind: "audio" },
  ];
  assert.equal(layerChoices({ trackId: "video", assetId: "s" }, tracks, "video"), null);
  assert.equal(layerChoices({ trackId: "camera", assetId: "c" }, tracks, "video"), null);
  assert.equal(layerChoices({ trackId: "audio", assetId: "a" }, tracks, "audio"), null);
  assert.deepEqual(layerChoices({ trackId: "motion", motionId: "m" }, tracks)!.map((t) => t.id), ["motion", "motion-2"]);
  assert.deepEqual(layerChoices({ trackId: "overlay-1", assetId: "i" }, tracks, "image")!.map((t) => t.id), ["video", "camera", "overlay-1", "motion", "motion-2"]);
});

test("right-click Speed… / Mute follow the Clip panel: no Speed… on graphics, no Mute without sound", () => {
  const assets = [{ id: "s", hasAudio: false }, { id: "c", hasAudio: true }];
  const motions = [{ id: "m", media: [] }, { id: "mv", media: [{ hasAudio: true }] }];
  assert.deepEqual(clipSettings({ assetId: "s" }, assets, motions), { speed: true, transitions: true, sound: false });
  assert.deepEqual(clipSettings({ assetId: "c" }, assets, motions), { speed: true, transitions: true, sound: true });
  assert.deepEqual(clipSettings({ motionId: "m" }, assets, motions), { speed: false, transitions: true, sound: false });
  assert.deepEqual(clipSettings({ motionId: "mv" }, assets, motions), { speed: false, transitions: true, sound: true });
});
