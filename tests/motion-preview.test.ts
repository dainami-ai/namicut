import test from "node:test";
import assert from "node:assert/strict";
import { MotionPreviewSession, WARMUP_MS, type PreviewPort, type PlayerEvent, type PreviewStatus } from "../packages/motion/preview-session";
import { previewClips, motionPreviewTime } from "../packages/motion/preview-clips";
import { template } from "../packages/motion/index";
import { createProject, apply, ticks } from "../packages/project-core/index";

function fixture() {
  const slots: (PreviewPort & { receive: (e: PlayerEvent) => void; messages: any[]; visible: boolean; dead: boolean })[] = [];
  const status: PreviewStatus[] = [];
  const session = new MotionPreviewSession((_motion, receive) => {
    const slot = {
      receive, messages: [] as any[], visible: false, dead: false, currentTime: 0, paused: true,
      rate() {}, pause() { this.paused = true; }, play() { this.paused = false; },
      seek(t: number) { this.currentTime = t; }, post(m: object) { this.messages.push(m); },
      show(v: boolean) { this.visible = v; }, destroy() { this.dead = true; this.visible = false; },
    };
    slots.push(slot);
    return slot;
  }, value => status.push(value));
  const motion = template("clear-title");
  const state = { motion, time: 2, playing: false, rate: 1 };
  const ready = (i: number) => {
    for (const kind of ["bridge", "painted", "ready"] as const) slots[i].receive({ kind });
  };
  const ack = (i: number) => slots[i].receive({ kind: "frame", requestId: slots[i].messages.at(-1).requestId });
  return { session, slots, status, state, ready, ack };
}

test("source replacement retains last good preview until the current frame is acknowledged", () => {
  const f = fixture();
  try {
    f.session.update(f.state); f.ready(0);
    assert.equal(f.slots[0].visible, false);
    f.ack(0);
    assert.equal(f.slots[0].visible, true);
    const changed = { ...f.state, motion: { ...f.state.motion, source: "replacement" } };
    f.session.update(changed); f.ready(1);
    assert.equal(f.slots[0].dead, false);
    assert.equal(f.slots[1].visible, false);
    f.session.update({ ...changed, time: 4 });
    f.ack(1); // This frame was at 2s, so it must not replace the preview.
    assert.equal(f.slots[0].dead, false);
    assert.equal(f.slots[1].messages.at(-1).time, 4);
    f.ack(1);
    assert.equal(f.slots[0].dead, true);
    assert.equal(f.slots[1].visible, true);
    assert.equal(f.slots[1].currentTime, 4);
  } finally { f.session.dispose(); }
});

test("parameter changes reuse the document; playback ticks do not resend parameters", () => {
  const f = fixture();
  try {
    f.session.update(f.state); f.ready(0); f.ack(0);
    const next = { ...f.state, motion: { ...f.state.motion, revision: 2, parameters: { title: "Gold" } } };
    f.session.update(next);
    const count = f.slots[0].messages.length;
    f.session.update({ ...next, time: 2.1, playing: true });
    f.session.update({ ...next, time: 2.2, playing: true });
    assert.equal(f.slots.length, 1);
    assert.equal(f.slots[0].messages.length, count);
    assert.equal(f.slots[0].messages.at(-1).parameters.title, "Gold");
    assert.equal(f.slots[0].paused, false);
  } finally { f.session.dispose(); }
});

test("rapid edits cancel stale frames, failures retain an explicitly labelled old preview, undo recovers", () => {
  const f = fixture();
  try {
    f.session.update(f.state); f.ready(0); f.ack(0);
    f.session.update({ ...f.state, motion: { ...f.state.motion, source: "B" } });
    f.ready(1);
    f.session.update({ ...f.state, motion: { ...f.state.motion, source: "C" } });
    f.ack(1);
    assert.equal(f.slots[1].dead, true);
    assert.equal(f.slots[0].dead, false);
    f.slots[2].receive({ kind: "error", message: "Broken source" });
    assert.deepEqual(f.status.at(-1), { kind: "error", message: "Broken source", retained: true });
    f.session.update(f.state);
    assert.equal(f.slots.length, 3);
    assert.equal(f.status.at(-1)?.kind, "ready");
  } finally { f.session.dispose(); }
  assert.ok(f.slots.every(s => s.dead));
});

test("a parameter change overtaking preparation needs another matching frame", () => {
  const f = fixture();
  try {
    f.session.update(f.state); f.ready(0);
    f.session.update({ ...f.state, motion: { ...f.state.motion, parameters: { title: "New" } } });
    f.ack(0);
    assert.equal(f.slots[0].visible, false);
    assert.equal(f.slots[0].messages.at(-1).parameters.title, "New");
    f.ack(0);
    assert.equal(f.slots[0].visible, true);
  } finally { f.session.dispose(); }
});

test("a stalled replacement times out, releases its player and ignores late readiness", t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const f = fixture();
  try {
    f.session.update(f.state); f.ready(0); f.ack(0);
    f.session.update({ ...f.state, motion: { ...f.state.motion, source: "stalled" } });
    t.mock.timers.tick(12_001);
    assert.equal(f.status.at(-1)?.kind, "error");
    assert.equal(f.status.at(-1)?.retained, true);
    assert.equal(f.slots[1].dead, true);
    f.ready(1);
    assert.equal(f.slots[0].visible, true);
    f.session.dispose();
    f.slots[0].receive({ kind: "error", message: "late" });
    assert.notEqual(f.status.at(-1)?.message, "late");
  } finally { f.session.dispose(); }
});

test("time spent in a hidden editor cannot time out its preview; returning prepares the current frame", t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const f = fixture();
  try {
    f.session.update({ ...f.state, suspended: true }); f.ready(0);
    t.mock.timers.tick(30_000);
    assert.equal(f.slots[0].dead, false);
    assert.equal(f.slots[0].messages.length, 0);
    f.session.update({ ...f.state, time: 3, suspended: false });
    assert.equal(f.slots[0].messages.at(-1).time, 3);
    f.ack(0);
    assert.equal(f.slots[0].visible, true);
  } finally { f.session.dispose(); }
});

test("prewarming is bounded, preserves active layers/stacking and never mounts inactive media", () => {
  let p = createProject("Warm");
  for (let i = 0; i < 20; i++) {
    p = apply(p, { type: "motion", motion: template("clear-title"), start: ticks(i * 5) }, p.revision);
  }
  const active = previewClips(p, ticks(25), false);
  const warm = previewClips(p, ticks(25), true);
  assert.equal(active.length, 1);
  assert.equal(warm.length, 4);
  assert.ok(warm.some(c => c.id === active[0].id));
  assert.deepEqual(warm.map(c => c.start), [20, 25, 30, 35].map(ticks));
  const c = { ...active[0], in: ticks(1), speed: 2 };
  assert.equal(motionPreviewTime(c, 0), 1);
  assert.equal(motionPreviewTime(c, ticks(26)), 3);
  assert.ok(motionPreviewTime(c, ticks(100)) < 11);
  p.tracks.find(t => t.id === active[0].trackId)!.hidden = true;
  assert.equal(previewClips(p, ticks(25), true).length, 1);
});

test("a corrected file-backed variable retries after a failed instance preparation",()=>{
  const f=fixture();
  const m={...f.state.motion,package:{id:"pkg",entry:"index.html",originalEntry:"index.html",originalRoot:"/project",variables:[],files:[],scripts:{}}};
  f.session.update({...f.state,motion:m});f.ready(0);f.ack(0);
  f.session.update({...f.state,motion:{...m,parameters:{title:"bad"}}});
  f.slots[1].receive({kind:"error",message:"Bad variable"});
  f.session.update({...f.state,motion:{...m,parameters:{title:"fixed"}}});
  assert.equal(f.slots.length,3);f.ready(2);f.ack(2);
  assert.equal(f.status.at(-1)?.kind,"ready");f.session.dispose();
});

test("quick graphics load ahead: every graphic starting within 2.5 s is warm, not just the next two", () => {
  let p = createProject("Quick");
  for (const s of [0, 1, 2, 3, 4, 12]) p = apply(p, { type: "motion", motion: template("clear-title"), start: ticks(s), trackId: "motion" }, p.revision);
  for (const c of p.clips) c.duration = ticks(1);
  assert.deepEqual(previewClips(p, ticks(0.5), true).map(c => c.start / 1e6), [0, 1, 2, 3]);
  assert.deepEqual(previewClips(p, ticks(5.5), true).map(c => c.start / 1e6), [4, 12], "far graphics: still the next one, plus the last one");
});

test("graphics that start together are all loaded before they enter", () => {
  let p = createProject("Together");
  for (let i = 0; i < 5; i++) p = apply(p, { type: "motion", motion: template("clear-title", ticks(1)), start: ticks(6) }, p.revision);
  assert.equal(previewClips(p, ticks(4), true).length, 5);
  assert.equal(previewClips(p, ticks(1), true).length, 2, "far ahead: only the next two");
  for (let i = 0; i < 10; i++) p = apply(p, { type: "motion", motion: template("clear-title", ticks(1)), start: ticks(6) }, p.revision);
  assert.equal(previewClips(p, ticks(4), true).length, 8, "bounded");
});

test("a graphic about to enter runs once hidden, then waits on its first frame", async () => {
  const f = fixture();
  try {
    const hidden = { ...f.state, time: 0, active: false };
    f.session.update(hidden); f.ready(0); f.ack(0);
    assert.equal(f.slots[0].paused, true);
    f.session.update({ ...hidden, warmup: true });
    assert.equal(f.slots[0].paused, false, "plays hidden to warm up");
    await new Promise(r => setTimeout(r, WARMUP_MS + 30));
    assert.equal(f.slots[0].paused, true);
    assert.equal(f.slots[0].currentTime, 0, "back on its first frame");
    f.session.update({ ...hidden, warmup: false });
    f.session.update({ ...hidden, warmup: true });
    assert.equal(f.slots[0].paused, true, "only once per loaded graphic");
  } finally { f.session.dispose(); }
});

test("a graphic that enters while playing shows even when its first frame comes back late", () => {
  const f = fixture();
  try {
    let t = 1;
    f.session.update({ ...f.state, time: t, playing: true, active: true }); f.ready(0);
    // Each answer arrives 200 ms after it was asked for; time has moved on by then.
    for (let i = 0; i < 5 && !f.slots[0].visible; i++) {
      t += 0.2;
      f.session.update({ ...f.state, time: t, playing: true, active: true });
      f.ack(0);
    }
    assert.equal(f.slots[0].visible, true);
    assert.equal(f.slots[0].paused, false, "playing on from the current time");
    assert.ok(Math.abs(f.slots[0].currentTime - t) < 0.001);
  } finally { f.session.dispose(); }
});

test("a graphic kept longer than its animation holds its last picture while playing", () => {
  const f = fixture();
  const motion = { ...f.state.motion, source: '<div data-composition-id="main" data-duration="4"></div>', duration: ticks(10) };
  try {
    f.session.update({ ...f.state, motion, time: 3.9 }); f.ready(0); f.ack(0);
    const port = f.slots[0] as any;
    let plays = 0, at = 0, now = 10_000;
    port.play = function () { this.paused = false; plays++; if (this.currentTime >= 4) this.currentTime = 0; };
    port.sample = () => ({ time: port.currentTime, at: now });
    f.session.update({ ...f.state, motion, time: 3.9, playing: true });
    assert.equal(plays, 1);
    for (let t = 3.9; t < 10; t += 1 / 60) { now += 1000 / 60; at = t; f.session.follow(t, now); }
    f.session.update({ ...f.state, motion, time: at, playing: true });
    assert.equal(plays, 1, "never starts again");
    assert(port.paused && port.currentTime >= 4);
    f.session.update({ ...f.state, motion, time: 1, playing: true });
    assert.equal(port.paused, false, "plays again after going back");
  } finally { f.session.dispose(); }
});
