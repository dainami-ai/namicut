import test from "node:test";
import { TOOLS } from "../packages/mcp/tools";
import { trimGesture, rippleSpan, rippleStart, rippleEnd, rippleGroupValue, rippleTails, rippleLead } from "../packages/project-core/gestures";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  apply,
  createProject,
  fullRect,
  ticks,
  timelineTranscript,
  upgradeProject,
  validate,
  type Clip,
  type Command,
  type Project,
} from "../packages/project-core/index";
import { ProjectStore } from "../packages/project-core/store";
import { footageAt } from "../packages/project-core/pinned";
import { cutsAtSeam, joinPairs, seamNear } from "../packages/project-core/seams";

// Camera "cam": 30 s, one word per second (w0 at 0.0–0.8 s, w1 at 1.0–1.8 s …), in three clips of 10 s.
// Graphics on the overlay lane: g1 2–4 s, g2 5–8 s, g3 12–14 s, g4 22–26 s. An image overlay "logo" 15–19 s.
function fixture(): Project {
  const p = createProject("Pinned");
  p.assets.push(
    { id: "cam", kind: "video", name: "camera.mov", path: "cam.mov", duration: ticks(30), width: 1920, height: 1080, hasAudio: true },
    { id: "img", kind: "image", name: "logo.png", path: "logo.png", duration: ticks(5), width: 400, height: 400, hasAudio: false },
  );
  p.transcript = Array.from({ length: 30 }, (_, i) => ({
    id: `w${i}`, assetId: "cam", text: `w${i}`, start: ticks(i), end: ticks(i + 0.8),
  }));
  const cam = (id: string, start: number): Clip => ({
    id, trackId: "camera", assetId: "cam", name: "camera.mov", start: ticks(start), in: ticks(start), duration: ticks(10),
    rect: fullRect(), fit: "cover", volume: 1, muted: false, instanceId: "take", linkId: null,
  });
  const graphic = (id: string, start: number, length: number): Clip => ({
    id, trackId: "motion", motionId: `m-${id}`, name: id, start: ticks(start), in: 0, duration: ticks(length),
    rect: fullRect(), fit: "contain", volume: 0, muted: true,
  });
  for (const id of ["g1", "g2", "g3", "g4"])
    p.motions.push({ id: `m-${id}`, name: id, engine: "hyperframes/1", revision: 1, source: "<div></div>", parameters: {}, duration: ticks(10) });
  p.clips = [
    cam("A", 0), cam("B", 10), cam("C", 20),
    graphic("g1", 2, 2), graphic("g2", 5, 3), graphic("g3", 12, 2), graphic("g4", 22, 4),
    { id: "logo", trackId: "motion", assetId: "img", name: "logo.png", start: ticks(15), in: 0, duration: ticks(4),
      rect: fullRect(), fit: "contain", volume: 1, muted: false },
  ];
  p.revision = 1;
  validate(p);
  return p;
}
const run = (p: Project, c: Command) => apply(p, c, p.revision);
const clip = (p: Project, id: string) => p.clips.find((c) => c.id === id);
const at = (p: Project, id: string) => [clip(p, id)!.start, clip(p, id)!.duration];
/** The spoken word under a timeline time (what the viewer hears when the graphic appears). */
function wordAt(p: Project, t: number) {
  return timelineTranscript(p).filter((w) => w.start <= t).at(-1)?.text;
}
const graphics = ["g1", "g2", "g3", "g4"];
const wordsUnder = (p: Project) => Object.fromEntries(graphics.filter((g) => clip(p, g)).map((g) => [g, wordAt(p, clip(p, g)!.start)]));

test("a cut before a graphic moves it with its words", () => {
  const p = fixture();
  const words = wordsUnder(p);
  const q = run(p, { type: "cutRange", start: ticks(0.9), end: ticks(1.9), ripple: true });
  assert.deepEqual(at(q, "g1"), [ticks(1), ticks(2)]);
  assert.deepEqual(wordsUnder(q), words);
  assert.equal(q.clips.filter((c) => c.motionId).length, 4, "no graphic was sliced");
});

test("a cut across a graphic's start moves it to the join whole; Bring back puts it back", () => {
  const p = fixture();
  const q = run(p, { type: "cutRange", start: ticks(4.9), end: ticks(6), ripple: true });
  assert.deepEqual(at(q, "g2"), [ticks(4.9), ticks(3)], "full length kept, starts at the join");
  assert.equal(q.clips.filter((c) => c.motionId === "m-g2").length, 1);
  assert.equal(wordAt(q, clip(q, "g3")!.start), "w12");
  const record = cutsAtSeam(q, ticks(4.9))[0];
  assert.ok(record, "the cut is listed at its seam");
  const r = run(q, { type: "restoreMedia", id: record.id });
  assert.deepEqual(at(r, "g2"), [ticks(5), ticks(3)]);
  assert.deepEqual(wordsUnder(r), wordsUnder(p));
});

test("a cut under the middle of a graphic keeps it one piece at full length", () => {
  const p = fixture();
  const q = run(p, { type: "cutRange", start: ticks(6), end: ticks(7), ripple: true });
  assert.deepEqual(at(q, "g2"), [ticks(5), ticks(3)]);
  assert.equal(q.clips.filter((c) => c.motionId === "m-g2").length, 1);
  const r = run(q, { type: "restoreMedia", id: q.removedMedia![0].id });
  assert.deepEqual(at(r, "g2"), [ticks(5), ticks(3)]);
  assert.equal(r.clips.filter((c) => c.motionId === "m-g2").length, 1, "restore does not split it");
  assert.deepEqual(at(r, "g3"), [ticks(12), ticks(2)]);
});

test("cutting all a graphic's words removes it; Bring back restores footage and graphic in one step", () => {
  const p = fixture();
  const q = run(p, { type: "cutRange", start: ticks(1.9), end: ticks(4.1), ripple: true });
  assert.equal(clip(q, "g1"), undefined);
  assert.deepEqual(wordsUnder(q), { g2: "w5", g3: "w12", g4: "w22" });
  const r = run(q, { type: "restoreMedia", id: q.removedMedia![0].id });
  assert.deepEqual(at(r, "g1"), [ticks(2), ticks(2)], "same ID and timing");
  assert.equal(r.revision, q.revision + 1);
  assert.deepEqual(wordsUnder(r), wordsUnder(p));
  validate(r);
});

test("transcript word cuts keep every graphic on its words", () => {
  const p = fixture();
  const q = run(p, { type: "cutWords", ids: ["w1", "w3", "w11", "w21"] });
  assert.deepEqual(wordsUnder(q), { g1: "w2", g2: "w5", g3: "w12", g4: "w22" });
  assert.equal(q.clips.filter((c) => c.motionId).length, 4);
});

test("an overlay crossing a cut shrinks to one piece and grows back", () => {
  const p = fixture();
  const q = run(p, { type: "cutRange", start: ticks(16), end: ticks(17), ripple: true });
  assert.deepEqual(q.clips.filter((c) => c.assetId === "img").map((c) => [c.start, c.in, c.duration]), [[ticks(15), 0, ticks(3)]]);
  const r = run(q, { type: "restoreMedia", id: q.removedMedia![0].id });
  assert.deepEqual(r.clips.filter((c) => c.assetId === "img").map((c) => [c.start, c.in, c.duration]), [[ticks(15), 0, ticks(4)]]);
});

test("trims, speed changes and reordering camera clips move graphics with their words", () => {
  const p = fixture();
  const words = wordsUnder(p);
  // Left-edge trim of B ripples: B stays at 10 s, everything after slides 1 s left, g3 stays on w12.
  const trimmed = run(p, { type: "patch", id: "B", value: { start: ticks(11), in: ticks(11), duration: ticks(9) } });
  assert.deepEqual(at(trimmed, "B"), [ticks(10), ticks(9)]);
  assert.deepEqual(at(trimmed, "g3"), [ticks(11), ticks(2)]);
  assert.equal(wordAt(trimmed, ticks(11)), "w12");
  // 2× speed on B: g3 lands on w12 at its new time.
  const fast = run(p, { type: "speed", id: "B", speed: 2, wholeTake: false });
  assert.deepEqual(at(fast, "g3"), [ticks(11), ticks(2)]);
  assert.equal(wordAt(fast, clip(fast, "g3")!.start), "w12");
  // Swap A and B: B to 0, A to 10.
  let swapped = run(p, { type: "patch", id: "B", value: { start: ticks(30) } });
  swapped = run(swapped, { type: "patch", id: "A", value: { start: ticks(10) } });
  swapped = run(swapped, { type: "patch", id: "B", value: { start: 0 } });
  assert.deepEqual(at(swapped, "g3"), [ticks(2), ticks(2)]);
  assert.deepEqual(at(swapped, "g1"), [ticks(12), ticks(2)]);
  assert.deepEqual(wordsUnder(swapped), words);
  // Dragging a graphic re-pins it to the footage under its new start.
  const dragged = run(swapped, { type: "patch", id: "g4", value: { start: ticks(3) } });
  assert.equal(wordAt(dragged, ticks(3)), "w13");
  const back = run(dragged, { type: "patch", id: "B", value: { start: ticks(20) } });
  assert.equal(clip(back, "g4")!.start, ticks(23));
});

test("graphics over no footage keep clock time", () => {
  const p = fixture();
  p.clips.push({ id: "late", trackId: "motion", motionId: "m-g1", name: "late", start: ticks(40), in: 0, duration: ticks(2),
    rect: fullRect(), fit: "contain", volume: 0, muted: true });
  assert.equal(footageAt(p, ticks(40)), undefined);
  const q = run(p, { type: "patch", id: "C", value: { start: ticks(25) } });
  assert.equal(clip(q, "late")!.start, ticks(40));
  assert.equal(clip(q, "g4")!.start, ticks(27));
});

test("join merges a through-edit and keeps graphics", () => {
  const p = fixture();
  assert.ok(joinPairs(p, clip(p, "A")!));
  const seam = seamNear(p, "camera", ticks(10.05), ticks(0.1));
  assert.equal(seam?.left.id, "A");
  const q = run(p, { type: "join", id: "A" });
  assert.deepEqual(at(q, "A"), [0, ticks(20)]);
  assert.equal(clip(q, "B"), undefined);
  assert.deepEqual(wordsUnder(q), wordsUnder(p));
  const cut = run(p, { type: "cutRange", start: ticks(9), end: ticks(11), ripple: true });
  assert.equal(joinPairs(cut, clip(cut, "A")!), undefined, "a real cut is not a through-edit");
  assert.throws(() => run(cut, { type: "join", id: "A" }), /continue the same recording/);
});

test("a joint transition change is one edit (batch of patch + layout)", () => {
  let p = fixture();
  p = run(p, { type: "layoutAdd", layout: { id: "L2", start: ticks(10), duration: ticks(5), screen: { rect: fullRect(), visible: true }, background: "#123456", backdrop: "solid", wallpaperId: null, backgroundAssetId: null, transitionIn: "glide" } as any });
  const q = run(p, { type: "batch", commands: [
    { type: "patch", id: "B", value: { transition: { kind: "fade", duration: 400000 } } },
    { type: "layoutUpdate", id: "L2", value: { transitionIn: "cut" } },
  ] });
  assert.equal(q.revision, p.revision + 1);
  assert.equal(clip(q, "B")!.transition?.kind, "fade");
  assert.equal(q.layouts!.find((l) => l.id === "L2")!.transitionIn, "cut");
  assert.throws(() => run(p, { type: "batch", commands: [{ type: "join", id: "A" } as any] }), /Batch only supports/);
});

test("stale revisions are rejected as before", () => {
  const p = fixture();
  assert.throws(() => apply(p, { type: "cutRange", start: 0, end: ticks(1), ripple: true }, p.revision - 1), /Project changed/);
});

test("old projects open with identical timing and old cut records still restore", () => {
  // The state the previous build left after cutting 6–7 s: camera and graphic g2 sliced, fragments saved.
  const p = fixture();
  const A = clip(p, "A")!, g2 = clip(p, "g2")!;
  A.duration = ticks(6);
  p.clips.push({ ...structuredClone(A), id: "A2", start: ticks(6), in: ticks(7), duration: ticks(3) });
  g2.duration = ticks(1);
  p.clips.push({ ...structuredClone(g2), id: "g2b", start: ticks(6), in: ticks(2), duration: ticks(1) });
  for (const c of p.clips) if (c.start >= ticks(10)) c.start -= ticks(1);
  p.removedMedia = [{
    id: "old-cut", at: ticks(6), duration: ticks(1), ripple: true, captions: [], layouts: [], comments: [],
    clips: [
      { ...structuredClone(A), id: "frag-cam", start: 0, in: ticks(6), duration: ticks(1) },
      { ...structuredClone(g2), id: "frag-g2", start: 0, in: ticks(1), duration: ticks(1) },
    ],
  }];
  validate(p);
  const before = JSON.stringify(p.clips);
  assert.equal(JSON.stringify(upgradeProject(p).clips), before, "opening changes no timing");
  const r = run(p, { type: "restoreMedia", id: "old-cut" });
  assert.deepEqual(r.clips.filter((c) => c.motionId === "m-g2").sort((a, b) => a.start - b.start).map((c) => [c.start, c.in, c.duration]),
    [[ticks(5), 0, ticks(1)], [ticks(6), ticks(1), ticks(1)], [ticks(7), ticks(2), ticks(1)]]);
  assert.deepEqual(at(r, "g3"), [ticks(12), ticks(2)]);
  assert.equal(wordAt(r, ticks(12)), "w12");
});

test("undo, redo and save/reopen keep pinned edits", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "nami-pinned-"));
  try {
    const store = new ProjectStore();
    await store.setWorkspace(dir);
    await store.create("Pinned");
    const f = fixture();
    Object.assign(store.project!, { assets: f.assets, transcript: f.transcript, motions: f.motions, clips: f.clips });
    await store.persist(store.project!);
    const original = wordsUnder(store.project!);
    await store.commit({ type: "cutRange", start: ticks(1.9), end: ticks(4.1), ripple: true }, store.project!.revision);
    assert.equal(clip(store.project!, "g1"), undefined);
    await store.history("undo", store.project!.revision);
    assert.deepEqual(wordsUnder(store.project!), original);
    await store.history("redo", store.project!.revision);
    assert.equal(clip(store.project!, "g1"), undefined);
    const id = store.project!.removedMedia![0].id;
    const reopened = new ProjectStore();
    await reopened.setWorkspace(dir);
    await reopened.open(store.project!.id);
    assert.equal(clip(reopened.project!, "g1"), undefined);
    await reopened.commit({ type: "restoreMedia", id }, reopened.project!.revision);
    assert.deepEqual(wordsUnder(reopened.project!), original);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("a graphic kept whole is trimmed where it would run into the next one; Bring back gives its length back", () => {
  const p = fixture();
  // Cut 6–11 s: g3 moves from 12 s to 7 s, so g2 (5–8 s) would cover it for 1 s.
  const q = run(p, { type: "cutRange", start: ticks(6), end: ticks(11), ripple: true });
  assert.deepEqual(at(q, "g3"), [ticks(7), ticks(2)]);
  assert.deepEqual(at(q, "g2"), [ticks(5), ticks(2)], "tail ends exactly where g3 starts");
  const r = run(q, { type: "restoreMedia", id: q.removedMedia![0].id });
  assert.deepEqual(at(r, "g2"), [ticks(5), ticks(3)]);
  assert.deepEqual(at(r, "g3"), [ticks(12), ticks(2)]);
  // No overlap → full length kept.
  const s = run(p, { type: "cutRange", start: ticks(6), end: ticks(7), ripple: true });
  assert.deepEqual(at(s, "g2"), [ticks(5), ticks(3)]);
});

test("a cut inside a graphic tags it needs sync; cuts outside it do not", () => {
  const p = fixture();
  const q = run(p, { type: "cutRange", start: ticks(6), end: ticks(7), ripple: true });
  assert.deepEqual(clip(q, "g2")!.needsSync, [{ at: ticks(1), duration: ticks(1), cutId: q.removedMedia![0].id }]);
  for (const g of ["g1", "g3", "g4"]) assert.equal(clip(q, g)!.needsSync, undefined);
  validate(q);
  // Before, across its start, after, and a non-ripple cut inside: no tag.
  for (const [a, b, ripple] of [[0.9, 1.9, true], [4.9, 6, true], [9, 10, true], [6, 7, false]] as const) {
    const o = run(p, { type: "cutRange", start: ticks(a), end: ticks(b), ripple });
    assert.ok(o.clips.every((c) => !c.needsSync), `cut ${a}–${b} ${ripple}`);
  }
  // Bring back clears the tag that cut made.
  const r = run(q, { type: "restoreMedia", id: q.removedMedia![0].id });
  assert.equal(clip(r, "g2")!.needsSync, undefined);
});

test("Mark as synced and agent re-syncs clear the tag; it cannot be set by hand", () => {
  const p = fixture();
  const q = run(p, { type: "cutRange", start: ticks(6), end: ticks(7), ripple: true });
  const marked = run(q, { type: "patch", id: "g2", value: { needsSync: null } });
  assert.equal(clip(marked, "g2")!.needsSync, undefined);
  assert.equal(marked.revision, q.revision + 1, "one edit");
  assert.equal(clip(run(q, { type: "motionUpdate", id: "m-g2", clipId: "g2", parameters: { x: 1 } }), "g2")!.needsSync, undefined);
  assert.equal(clip(run(q, { type: "patch", id: "g2", value: { start: ticks(5.5) } }), "g2")!.needsSync, undefined);
  assert.ok(clip(run(q, { type: "patch", id: "g2", value: { name: "renamed" } }), "g2")!.needsSync, "a rename keeps it");
  assert.ok(clip(run(q, { type: "patch", id: "A", value: { start: ticks(40) } }), "g2")!.needsSync, "moving footage keeps it");
  assert.throws(() => run(q, { type: "patch", id: "g2", value: { needsSync: [{ at: 0, duration: 1 }] } }), /only be cleared/);
});

test("needs sync survives undo, redo and save/reopen", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "nami-sync-"));
  try {
    const store = new ProjectStore();
    await store.setWorkspace(dir);
    await store.create("Sync");
    const f = fixture();
    Object.assign(store.project!, { assets: f.assets, transcript: f.transcript, motions: f.motions, clips: f.clips });
    await store.persist(store.project!);
    await store.commit({ type: "cutRange", start: ticks(6), end: ticks(7), ripple: true }, store.project!.revision);
    const tag = clip(store.project!, "g2")!.needsSync;
    assert.ok(tag);
    await store.commit({ type: "patch", id: "g2", value: { needsSync: null } }, store.project!.revision);
    assert.equal(clip(store.project!, "g2")!.needsSync, undefined);
    await store.history("undo", store.project!.revision);
    assert.deepEqual(clip(store.project!, "g2")!.needsSync, tag, "⌘Z brings the tag back");
    await store.history("redo", store.project!.revision);
    assert.equal(clip(store.project!, "g2")!.needsSync, undefined);
    await store.history("undo", store.project!.revision);
    const reopened = new ProjectStore();
    await reopened.setWorkspace(dir);
    await reopened.open(store.project!.id);
    assert.deepEqual(clip(reopened.project!, "g2")!.needsSync, tag);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("trimming the main footage ripples: no gap, graphics follow, Bring back at the joint restores it", () => {
  const p = fixture();
  const words = wordsUnder(p);
  // W (or dragging B's end) 2 s shorter: C and its graphic slide left; no gap.
  const q = run(p, { type: "patch", id: "B", value: { duration: ticks(8) } });
  assert.equal(q.revision, p.revision + 1, "one undo step");
  assert.deepEqual(at(q, "B"), [ticks(10), ticks(8)]);
  assert.deepEqual(at(q, "C"), [ticks(18), ticks(10)]);
  assert.deepEqual(at(q, "g4"), [ticks(20), ticks(4)]);
  assert.equal(wordAt(q, ticks(20)), "w22");
  const seam = cutsAtSeam(q, ticks(18));
  assert.equal(seam.length, 1, "Bring back is offered at the joint");
  const r = run(q, { type: "restoreMedia", id: seam[0].id });
  assert.deepEqual(at(r, "C"), [ticks(20), ticks(10)]);
  assert.deepEqual(wordsUnder(r), words);
  // Q (or dragging B's start) 1 s shorter: B stays at 10 s, the rest slides left.
  const l = run(p, { type: "patch", id: "B", value: { start: ticks(11), in: ticks(11), duration: ticks(9) } });
  assert.deepEqual(at(l, "B"), [ticks(10), ticks(9)]);
  assert.deepEqual(at(l, "C"), [ticks(19), ticks(10)]);
  assert.equal(cutsAtSeam(l, ticks(10)).length, 1);
});

test("growing a trimmed edge back brings the cut part back; growing into new source opens time", () => {
  const p = fixture();
  const shorter = run(p, { type: "patch", id: "B", value: { duration: ticks(8) } });
  // Drag the end all the way back: same as before the trim, no leftover cut.
  const back = run(shorter, { type: "patch", id: "B", value: { duration: ticks(10) } });
  assert.deepEqual(at(back, "B"), [ticks(10), ticks(10)]);
  assert.deepEqual(at(back, "C"), [ticks(20), ticks(10)]);
  assert.deepEqual(wordsUnder(back), wordsUnder(p));
  assert.equal(back.removedMedia?.length ?? 0, 0);
  assert.equal(back.clips.filter((c) => c.trackId === "camera").length, 3, "one clip again, not two pieces");
  // Half way back: 1 s returns, 1 s stays a cut at the new joint.
  const half = run(shorter, { type: "patch", id: "B", value: { duration: ticks(9) } });
  assert.deepEqual(at(half, "B"), [ticks(10), ticks(9)]);
  assert.deepEqual(at(half, "C"), [ticks(19), ticks(10)]);
  assert.equal(cutsAtSeam(half, ticks(19))[0]?.duration, ticks(1));
  // Left edge shortened, then grown back.
  const l = run(p, { type: "patch", id: "B", value: { start: ticks(11), in: ticks(11), duration: ticks(9) } });
  const lBack = run(l, { type: "patch", id: "B", value: { start: ticks(9), in: ticks(10), duration: ticks(10) } });
  assert.deepEqual(lBack.clips.filter((c) => c.trackId === "camera").map((c) => [c.start, c.in, c.duration]).sort((a, b) => a[0] - b[0]),
    [[0, 0, ticks(10)], [ticks(10), ticks(10), ticks(10)], [ticks(20), ticks(20), ticks(10)]]);
  assert.deepEqual(wordsUnder(lBack), wordsUnder(p));
  // A at 0–10 s grows into source it never used (the camera file is 30 s): B, C and graphics slide right.
  const a = run(p, { type: "patch", id: "C", value: { duration: ticks(10) } }); // no-op guard
  assert.deepEqual(at(a, "C"), [ticks(20), ticks(10)]);
  const shortA = run(p, { type: "patch", id: "A", value: { duration: ticks(9) } });
  const grownA = run({ ...shortA, removedMedia: [] }, { type: "patch", id: "A", value: { duration: ticks(10) } });
  assert.deepEqual(at(grownA, "A"), [0, ticks(10)]);
  assert.deepEqual(at(grownA, "B"), [ticks(10), ticks(10)]);
  assert.deepEqual(at(grownA, "g3"), [ticks(12), ticks(2)]);
});

test("trimming graphics, overlays or a non-main lane does not ripple", () => {
  const p = fixture();
  const g = run(p, { type: "patch", id: "g2", value: { duration: ticks(1) } });
  assert.deepEqual(at(g, "g3"), [ticks(12), ticks(2)]);
  assert.deepEqual(at(g, "C"), [ticks(20), ticks(10)]);
  const logo = run(p, { type: "patch", id: "logo", value: { start: ticks(16), in: ticks(1), duration: ticks(3) } });
  assert.deepEqual(at(logo, "C"), [ticks(20), ticks(10)]);
  // Moving a camera clip away on purpose still leaves a gap.
  const moved = run(p, { type: "patch", id: "C", value: { start: ticks(25) } });
  assert.deepEqual(at(moved, "C"), [ticks(25), ticks(10)]);
});

test("trimming the camera's linked audio ripples too", () => {
  const p = fixture();
  const a = clip(p, "A")!;
  a.linkId = "L";
  p.clips.push({ ...structuredClone(a), id: "A-mic", trackId: "audio", linkId: "L" });
  validate(p);
  const q = run(p, { type: "patch", id: "A-mic", value: { duration: ticks(9) } });
  assert.deepEqual(at(q, "A"), [0, ticks(9)]);
  assert.deepEqual(at(q, "A-mic"), [0, ticks(9)]);
  assert.deepEqual(at(q, "B"), [ticks(9), ticks(10)]);
});

test("Agents are told to find needsSync clips when asked to fix the tagged graphics", () => {
  const text = JSON.stringify(TOOLS);
  assert.match(text, /fix the tagged graphics, find every clip with needsSync/);
});

test("the live drag preview of a ripple trim puts every clip where the edit on release does", () => {
  const p = fixture();
  // A's end 6 s in: g2 (starts inside the removed part) waits at the joint and its tail stops at g3.
  for (const [id, mode, delta] of [["B", "right", ticks(-2)], ["B", "right", ticks(3)], ["B", "left", ticks(1)], ["B", "left", ticks(-2)],
    ["A", "right", ticks(-6)]] as const) {
    const dragged = clip(p, id)!;
    const value = trimGesture(dragged, mode, delta, ticks(30), true);
    const span = rippleSpan(dragged, mode, value)!;
    const tails = rippleTails(p.clips, span);
    const done = run(p, { type: "patch", id, value });
    for (const c of p.clips) {
      const shown = c.id === id ? { ...c, ...rippleGroupValue(c, mode, span) }
        : { ...c, start: rippleStart(span, c.start), duration: tails.get(c.id) ?? c.duration };
      const real = clip(done, c.id);
      if (!real) continue; // removed by the cut
      assert.equal(shown.start, real.start, `${id} ${mode} ${delta}: ${c.id} start`);
      if (c.id === id || c.motionId) assert.deepEqual([shown.in, shown.duration], [real.in, real.duration], `${id} ${mode} ${delta}: ${c.id} in/duration`);
    }
  }
  const A = clip(p, "A")!, cutA = rippleSpan(A, "right", trimGesture(A, "right", ticks(-6), ticks(30), true))!;
  assert.deepEqual([...rippleTails(p.clips, cutA)], [["g2", ticks(2)]], "g2's tail stops where g3 now starts");
  // A section ending exactly at the joint keeps its length; one crossing it stretches or shrinks.
  assert.equal(rippleEnd({ at: ticks(20), shift: ticks(3) }, ticks(20)), ticks(20));
  assert.equal(rippleEnd({ at: ticks(20), shift: ticks(3) }, ticks(25)), ticks(28));
  assert.equal(rippleStart({ at: ticks(18), shift: ticks(-2) }, ticks(19)), ticks(18), "inside the removed part: waits at its start");
});

test("a held left edge stays under the pointer with the clip before it still attached", () => {
  const p = fixture(), A = clip(p, "A")!, B = clip(p, "B")!;
  const drag = (c: typeof A, delta: number) => {
    const span = rippleSpan(c, "left", trimGesture(c, "left", delta, ticks(30), true))!, lead = rippleLead(c, "left", span);
    const shown = { ...c, ...rippleGroupValue(c, "left", span) };
    return { edge: shown.start + lead, end: shown.start + shown.duration + lead,
      before: rippleStart(span, A.start) + A.duration + lead, after: rippleStart(span, c.start + c.duration) + lead };
  };
  for (const delta of [ticks(1), ticks(-2)]) {
    const v = drag(B, delta);
    assert.equal(v.edge, B.start + delta, "the edge is under the pointer");
    assert.equal(v.before, v.edge, "no gap before it");
    assert.equal(v.end, B.start + B.duration, "the far end stays put");
    assert.equal(v.after, v.end, "no gap after it");
  }
  // Nothing fits before 00:00: the first clip keeps its start and the rest makes room.
  A.in = ticks(2);
  const v = drag(A, ticks(-1));
  assert.equal(v.edge, 0);
  assert.equal(v.end, A.duration + ticks(1));
  assert.equal(v.after, v.end);
});
