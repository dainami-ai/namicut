import test from "node:test";
import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { apply, createProject, lanesFrontToBack, moveTarget } from "../packages/project-core/index";
import { ProjectStore } from "../packages/project-core/store";

async function store(t: any) {
  const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "nami-track-order-")));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const s = new ProjectStore();
  await s.setWorkspace(root);
  await s.create("Track order");
  return s;
}

test("moveTrack forward swaps with the next lane; undo restores; hidden lanes count", async (t) => {
  const s = await store(t);
  // Stored back to front: Screen, Camera, Overlay 1, Audio. Add a hidden Overlay 2 in front.
  await s.commit({ type: "overlayTrack" }, s.project!.revision);
  const overlay2 = s.project!.tracks.find((t) => t.name === "Overlay 2")!.id;
  await s.commit({ type: "track", id: overlay2, value: { hidden: true } }, s.project!.revision);
  const ids = () => s.project!.tracks.map((t) => t.id);
  const before = ids();
  assert.deepEqual(before.filter((id) => id !== "audio"), ["video", "camera", "motion", overlay2]);
  // The timeline lists the picture lanes front first.
  assert.deepEqual(lanesFrontToBack(s.project!).filter((t) => t.kind !== "audio").map((t) => t.id), [overlay2, "motion", "camera", "video"]);
  // Forward past the hidden lane: it counts.
  await s.commit({ type: "moveTrack", id: "motion", by: 1 }, s.project!.revision);
  assert.deepEqual(ids().filter((id) => id !== "audio"), ["video", "camera", overlay2, "motion"]);
  // Picture lanes move among picture lanes: the Audio lane in between is skipped.
  assert.equal(moveTarget(s.project!, "motion", 1), -1, "already in front");
  assert.throws(() => apply(s.project!, { type: "moveTrack", id: "motion", by: 1 }, s.project!.revision), /front/);
  await s.commit({ type: "moveTrack", id: "camera", by: -1 }, s.project!.revision);
  assert.deepEqual(ids().filter((id) => id !== "audio"), ["camera", "video", overlay2, "motion"]);
  await s.history("undo", s.project!.revision);
  await s.history("undo", s.project!.revision);
  assert.deepEqual(ids(), before);
  await s.history("redo", s.project!.revision);
  assert.deepEqual(ids().filter((id) => id !== "audio"), ["video", "camera", overlay2, "motion"]);
});

test("moveTrack never moves a lane past the sound lanes", () => {
  let p = createProject();
  // An older project with a graphics lane stored after the Audio lane.
  const overlay2 = "o2";
  p.tracks.push({ id: overlay2, name: "Overlay 2", kind: "motion" });
  const order = () => p.tracks.map((t) => t.id);
  assert.ok(order().indexOf(overlay2) > order().indexOf("audio"));
  p = apply(p, { type: "moveTrack", id: overlay2, by: -1 }, p.revision);
  assert.ok(order().indexOf(overlay2) < order().indexOf("motion"), "swapped with Overlay 1, not with Audio");
  assert.throws(() => apply(p, { type: "moveTrack", id: "audio", by: 1 }, p.revision), /front/);
  assert.throws(() => apply(p, { type: "moveTrack", id: "video", by: 0 }, p.revision), /move/i);
});

test("opening an old project leaves stored track order untouched", async (t) => {
  const s = await store(t);
  const file = path.join(s.directory, "project.nami.json");
  // An old project: a graphics lane stored first (at the back), captions last.
  const p = JSON.parse(await fs.readFile(file, "utf8"));
  p.tracks = [{ id: "bg", name: "Canvas", kind: "motion" }, ...p.tracks.filter((t: any) => t.id !== "motion"), { id: "motion", name: "Captions", kind: "motion" }];
  await fs.writeFile(file, JSON.stringify(p, null, 2));
  const saved = await fs.readFile(file, "utf8");
  const id = p.id;
  const again = new ProjectStore();
  await again.setWorkspace(path.dirname(path.dirname(s.directory)));
  await again.open(id);
  assert.deepEqual(again.project!.tracks, JSON.parse(saved).tracks);
  assert.deepEqual(JSON.parse(await fs.readFile(file, "utf8")).tracks, JSON.parse(saved).tracks);
});
