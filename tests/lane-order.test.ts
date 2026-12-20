// Portable: lane order, bands and lane-move undo use only project-core (no files, native helpers or media tools).
import test from "node:test";
import assert from "node:assert/strict";
import { apply, createProject, fullRect, lanesFrontToBack, moveTarget, stackOrder, ticks, uid, visualOrder, type Clip, type Command, type Project } from "../packages/project-core/index";
import { bandOfLane, playbackBands } from "../packages/project-core/playback-model";
import { touchedValues, touches, type Receipt } from "../packages/project-core/change-touch";
import { takeBack } from "../packages/project-core/selective-undo";

/** Lanes back to front: "g…" holds a graphic, "v…"/"c…"/"m…" a video. */
function lanes(spec: string[]): Project {
  const p = createProject();
  p.assets = [{ id: "cam", name: "c", path: "media/c.mp4", kind: "video", duration: ticks(60), width: 1920, height: 1080, hasAudio: false }];
  p.tracks = spec.map((id) => ({ id, name: id, kind: id.startsWith("g") ? "motion" as const : "video" as const }));
  const base = (trackId: string): Clip => ({ id: uid(), trackId, name: trackId, rect: fullRect(), fit: "contain", volume: 1, muted: false, assetId: "cam", start: 0, in: 0, duration: 1 });
  p.clips = spec.map((id) => id.startsWith("g") ? { ...base(id), assetId: undefined, motionId: `m-${id}` } : base(id));
  return p;
}

test("portable bands: speaker over background graphics and the other lane mixes", () => {
  assert.deepEqual(playbackBands(lanes(["g1", "g2", "mspeaker", "mcutout"])), [[], ["mspeaker", "mcutout"]]);
  assert.deepEqual(playbackBands(lanes(["g1", "m1", "g2", "m2"])), [[], ["m1"], ["m2"]]);
  assert.deepEqual(playbackBands(lanes(["g1"])), [[]]);
  assert.deepEqual(playbackBands(lanes(["v", "g", "c"])), [["v"], ["c"]]);
  assert.deepEqual(bandOfLane([[], ["a", "b"]], 1), { band: 1, index: 1 });
  assert.deepEqual(bandOfLane([["a"], ["b", "c"]], 2), { band: 1, index: 1 });
  assert.equal(bandOfLane([["a"]], 1), undefined);
});

test("portable order: stored back to front, listed front first, clips stack by lane then project order", () => {
  const p = lanes(["g", "v", "c"]);
  assert.deepEqual([...visualOrder(p)], [["g", 0], ["v", 1], ["c", 2]]);
  assert.deepEqual(lanesFrontToBack(p).map((t) => t.id), ["c", "v", "g"]);
  const later = { ...p.clips[1], id: "later" };
  p.clips = [p.clips[2], later, p.clips[0], p.clips[1]];
  assert.deepEqual([...p.clips].sort(stackOrder(p)).map((c) => c.trackId + (c.id === "later" ? "+" : "")), ["g", "v+", "v", "c"]);
});

test("portable moveTrack: moves among its kind, undo and redo restore the order", () => {
  const p0 = lanes(["g", "v", "c"]);
  p0.clips = p0.clips.filter((c) => !c.motionId);
  p0.tracks.push({ id: "a", name: "A", kind: "audio" });
  assert.equal(moveTarget(p0, "v", 1), 2);
  assert.equal(moveTarget(p0, "c", 1), -1, "the sound lane is not a picture lane");
  assert.equal(moveTarget(p0, "g", -1), -1);
  const order = (p: Project) => p.tracks.map((t) => t.id);
  const run = (p: Project, c: Command) => apply(structuredClone(p), c, p.revision);
  const p1 = run(p0, { type: "moveTrack", id: "v", by: 1 });
  assert.deepEqual(order(p1), ["g", "c", "v", "a"]);
  assert.throws(() => run(p1, { type: "moveTrack", id: "v", by: 1 }), /front/);
  // Undo and redo as the app does it: take back the change, then take back the undo.
  const receipt = (before: Project, after: Project): [Receipt, { before: any; after: any }] => {
    const t = touches(before, after);
    return [{ id: uid(), revision: after.revision, kind: "commit", at: "", owner: { kind: "user" }, summary: "", touches: t },
      { before: touchedValues(before, t), after: touchedValues(after, t) }];
  };
  const p2 = takeBack(p1, ...receipt(p0, p1), []);
  assert.deepEqual(order(p2), order(p0));
  const p3 = takeBack(p2, ...receipt(p1, p2), []);
  assert.deepEqual(order(p3), order(p1));
});
