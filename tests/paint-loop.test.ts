import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { PlaybackClock, SmoothTime } from "../apps/desktop/renderer/playback-clock";
import { paintLayer } from "../apps/desktop/renderer/layer-paint";
import { MotionPreviewSession, type PreviewPort, type PlayerEvent } from "../packages/motion/preview-session";
import { template } from "../packages/motion/index";
import { evaluateEffects } from "../packages/project-core/effects";
const punchScale = (c: Parameters<typeof evaluateEffects>[0], t: number) => evaluateEffects(c, t).zoom.scale;
import type { Clip, Project } from "../packages/project-core/index";

// The picture is painted from one clock on every screen frame while playing (zoom, punch, transitions, which clip
// shows), not 30 times a second through React. These tests pin that loop and the graphics steering.

test("The paint loop runs every painter at the painted time, then once more at the stored time when it stops", () => {
  const clock = new PlaybackClock();
  clock.set(1_000_000);
  const seen: number[] = [];
  const stop = clock.onPaint((t) => seen.push(t));
  assert.equal(clock.shown(), 1_000_000, "paused: the stored time");
  clock.paint(1_016_667);
  clock.paint(1_033_333);
  assert.equal(clock.shown(), 1_033_333, "playing: the painted time, ahead of the 30 Hz stored time");
  assert.equal(clock.get(), 1_000_000, "painting does not move the stored time (no panel renders)");
  clock.paint(null);
  assert.deepEqual(seen, [1_016_667, 1_033_333, 1_000_000]);
  stop();
  clock.paint(5);
  assert.equal(seen.length, 3, "a removed painter is not called");
});

const canvas = { width: 1920, height: 1080, fps: 30, background: "#000" } as Project["canvas"];
const clip = {
  id: "c", trackId: "video", assetId: "a", start: 0, duration: 10_000_000, in: 0, fit: "cover",
  rect: { x: 0, y: 0, width: 1, height: 1 },
  punch: { at: 1_000_000, duration: 8_000_000, scale: 1.09, easing: "linear", originX: 0.5, originY: 0.5 },
} as unknown as Clip;

test("A slow punch-in moves on every screen frame, with the same curve export uses", () => {
  let last = 0;
  for (let i = 0; i < 120; i++) {
    const time = 2_000_000 + Math.round((i * 1e6) / 60);
    const look = paintLayer({ clip, time, hidden: false, warm: false }, undefined, canvas, null, false);
    const scale = Number(/scale\(([\d.]+)\)/.exec(look.punch.transform)![1]);
    assert.equal(scale, punchScale(clip, time));
    assert.ok(scale > last, `frame ${i} moved`);
    last = scale;
  }
});

test("Hidden, warm and fading layers get the same styles the render used to give them", () => {
  const fading = { ...clip, transition: { kind: "fade", duration: 1_000_000 } } as Clip;
  assert.equal(paintLayer({ clip: fading, time: 500_000, hidden: false, warm: false }, undefined, canvas, null, false).outer.opacity, "0.5");
  const hidden = paintLayer({ clip, time: 0, hidden: true, warm: false }, undefined, canvas, null, false).outer;
  assert.equal(hidden.visibility, "hidden");
  assert.equal(hidden.pointerEvents, "none");
  const warm = paintLayer({ clip, time: 0, hidden: true, warm: "paint" }, undefined, canvas, null, false).outer;
  assert.equal(warm.visibility, "");
  assert.equal(warm.opacity, "0.002");
  const shown = paintLayer({ clip, time: 0, hidden: false, warm: false }, undefined, canvas, null, false).outer;
  assert.deepEqual([shown.visibility, shown.opacity, shown.transform, shown.left], ["", "", "", "-1px"]);
});

test("Time-based styles are painted, not rendered: no punch or transition in the layer's JSX", () => {
  const source = readFileSync("apps/desktop/renderer/canvas-tools.tsx", "utf8");
  assert.doesNotMatch(source, /punchScale|transitionStyle/);
  const main = readFileSync("apps/desktop/renderer/main.tsx", "utf8");
  assert.match(main, /clock\.paint\(Math\.max\(shown, next\)\)/, "the play loop paints every animation frame");
});

function graphic() {
  const port = {
    currentTime: 0, paused: true, rates: [] as number[], seeks: [] as number[], last: null as { time: number; at: number } | null,
    rate(v: number) { this.rates.push(v); }, pause() { this.paused = true; }, play() { this.paused = false; },
    seek(t: number) { this.seeks.push(t); this.currentTime = t; this.last = null; }, post() {}, show() {}, destroy() {},
    sample() { return this.last; },
  };
  let receive!: (e: PlayerEvent) => void, now = 0;
  const session = new MotionPreviewSession((_m, r) => { receive = r; return port as PreviewPort; }, () => {}, () => now);
  const state = { motion: template("clear-title"), time: 1, playing: false, rate: 1, active: true };
  session.update(state);
  for (const kind of ["bridge", "painted", "ready"] as const) receive({ kind });
  receive({ kind: "frame", requestId: 1 });
  session.update({ ...state, playing: true });
  return { port, session, at: (ms: number) => { now = ms; } };
}

test("A playing graphic is steered to the clock every frame: nothing within a frame, speed past one, a jump past three", () => {
  const g = graphic();
  g.at(1000);
  g.port.seeks.length = 0;
  g.port.last = { time: 2.005, at: 1000 };
  assert.ok(Math.abs(g.session.follow(2.0, 1000)! - 0.005) < 1e-9);
  assert.equal(g.port.seeks.length, 0);
  g.port.last = { time: 2.03, at: 1000 };
  g.session.follow(2.0, 1000);
  assert.equal(g.port.rates.at(-1), 0.95, "two frames ahead: a little slower");
  g.port.last = { time: 1.97, at: 1000 };
  g.session.follow(2.0, 1000);
  assert.equal(g.port.rates.at(-1), 1.05, "two frames behind: a little faster");
  g.port.last = { time: 2.2, at: 1000 };
  g.session.follow(2.0, 1000);
  assert.equal(g.port.seeks.at(-1), 2.008, "far off: it jumps to the clock");
  assert.equal(g.port.rates.at(-1), 1);
  g.port.last = { time: 2.2, at: 1020 };
  assert.equal(g.session.follow(2.02, 1020), null, "reports sent before the jump landed are not trusted");
  g.session.dispose();
});

test("A stale pause or silent player cannot freeze the first graphic after warmup", () => {
  const g = graphic();
  g.port.seeks.length = 0;
  g.port.paused = true;
  g.session.follow(1.3, 300);
  assert.deepEqual(g.port.seeks, [1.3]);
  assert.equal(g.port.paused, false);
  g.session.follow(1.5, 350);
  assert.equal(g.port.seeks.length, 1);
  g.session.follow(1.6, 600);
  assert.equal(g.port.currentTime, 1.6);
  g.session.dispose();
});

test("Smooth time runs on evenly between the sound's uneven steps, never ahead by more than a step, never back", () => {
  const smooth = new SmoothTime();
  // Sound reports in 40 ms steps; frames every 16.7 ms at 1x (1000 µs per ms).
  const out: number[] = [];
  for (let i = 0; i <= 60; i++) {
    const ms = i * 16.667, sound = Math.floor(ms / 40) * 40_000;
    out.push(smooth.at(sound, ms, 1000));
  }
  const steps = out.slice(10).map((t, i, a) => (i ? t - a[i - 1] : 0)).slice(1);
  assert.ok(steps.every((s) => s >= 0), "never back");
  assert.ok(out.every(Number.isSafeInteger), "whole microseconds, like every timeline time");
  assert.ok(steps.filter((s) => s === 0).length <= 2, `moves on (nearly) every frame: ${steps.join(",")}`);
  assert.ok(Math.abs(out[60] - 1_000_000) <= 40_000, "stays within a step of the sound");
  assert.equal(smooth.at(200_000, 1100, 1000), 200_000, "a seek back is followed at once");
});

test("a moving text overlay follows its canvas offset at the displayed time", () => {
  const overlay: Clip = { ...clip, assetId: undefined, motionId: "label", trackId: "motion", punch: undefined,
    rect: {x: .1, y: .2, width: .5, height: .25},
    effects: [{id: "path", type: "slide", from: 0, to: 1000000, params: {}, keys: [
      {at: 0, params: {x: 0, y: 0}}, {at: 500000, params: {x: .125, y: -.0625}},
    ]}] };
  const look = paintLayer({clip: overlay, time: 500000, hidden: false, warm: false}, undefined, canvas, null, false);
  assert.equal(look.outer.transform, "translate(25%, -25%)");
});
