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
  // Opening may add a lane role (one-time migration); order and the file on disk stay as they were.
  assert.deepEqual(again.project!.tracks.map((x) => x.id), JSON.parse(saved).tracks.map((x: any) => x.id));
  assert.deepEqual(JSON.parse(await fs.readFile(file, "utf8")).tracks, JSON.parse(saved).tracks);
});

// The app's Cmd+Z and agents' undo are selective (by receipt): a lane move must be something undo takes back.
const USER = { kind: "user" } as const;
async function lanes(t: any) {
  const s = await store(t);
  await s.commit({ type: "overlayTrack" }, s.project!.revision);
  const ids = () => s.project!.tracks.map((x) => x.id);
  const undo = (ids?: string[]) => s.session!.undoChanges(ids, "undo", USER);
  const redo = (ids?: string[]) => s.session!.undoChanges(ids, "redo", USER);
  const lastId = () => s.session!.receipts.at(-1)!.id;
  return { s, ids, undo, redo, lastId };
}

test("Cmd+Z undoes Move forward and redo moves the lane again", async (t) => {
  const { s, ids, undo, redo } = await lanes(t);
  const before = ids();
  await s.commit({ type: "moveTrack", id: "camera", by: 1 }, s.project!.revision);
  const moved = ids();
  assert.notDeepEqual(moved, before);
  await undo();
  assert.deepEqual(ids(), before, "stored order is exactly the old one");
  await redo();
  assert.deepEqual(ids(), moved, "moved again");
});

test("Cmd+Z undoes a lane drag (track with index) and redo puts it back", async (t) => {
  const { s, ids, undo, redo } = await lanes(t);
  const before = ids();
  await s.commit({ type: "track", id: "video", value: {}, index: 2 }, s.project!.revision);
  const moved = ids();
  assert.notDeepEqual(moved, before);
  await undo();
  assert.deepEqual(ids(), before);
  await redo();
  assert.deepEqual(ids(), moved);
});

test("a later rename or hide of a lane does not block undoing the move; an agent can undo its own move by id", async (t) => {
  const { s, ids, undo, lastId } = await lanes(t);
  const before = ids();
  await s.commit({ type: "moveTrack", id: "camera", by: 1 }, s.project!.revision);
  const move = lastId();
  await s.commit({ type: "track", id: "camera", value: { name: "Speaker" } }, s.project!.revision);
  await s.commit({ type: "track", id: "motion", value: { hidden: true } }, s.project!.revision);
  await undo([move]);
  assert.deepEqual(ids(), before);
  assert.equal(s.project!.tracks.find((x) => x.id === "camera")!.name, "Speaker", "the rename stays");
  assert.equal(s.project!.tracks.find((x) => x.id === "motion")!.hidden, true, "the hide stays");

  const view = s.view(s.project!.id, { author: { kind: "agent", client: "Codex", sessionId: "a1", label: "Codex" } });
  await view.commit({ type: "moveTrack", id: "video", by: 1 }, s.project!.revision);
  const agentMove = lastId();
  const r = await s.session!.undoChanges([agentMove], "undo", { kind: "agent", sessionId: "a1" });
  assert.deepEqual(r.targets, [agentMove]);
  assert.deepEqual(ids(), before);
});

test("a later lane move blocks undoing an earlier one with the usual message", async (t) => {
  const { s, ids, undo, lastId } = await lanes(t);
  await s.commit({ type: "moveTrack", id: "camera", by: 1 }, s.project!.revision);
  const first = lastId();
  await s.commit({ type: "moveTrack", id: "video", by: 1 }, s.project!.revision);
  const now = ids();
  await assert.rejects(() => undo([first]), (e: any) => e.code === "blocked" && /Can't undo/.test(e.message) && /lane order/.test(e.message));
  assert.deepEqual(ids(), now, "nothing changed");
  // Newest first still works.
  await undo();
  await undo();
  assert.deepEqual(ids().filter((x) => x !== "audio"), ["video", "camera", "motion", s.project!.tracks.find((x) => x.name === "Overlay 2")!.id]);
});

test("adding a lane after a move does not block undoing the move; the new lane keeps its place", async (t) => {
  const { s, ids, undo, lastId } = await lanes(t);
  await s.commit({ type: "moveTrack", id: "camera", by: 1 }, s.project!.revision);
  const move = lastId();
  await s.commit({ type: "overlayTrack" }, s.project!.revision);
  const added = s.project!.tracks.find((x) => x.name === "Overlay 3")!.id;
  const at = ids().indexOf(added);
  await undo([move]);
  assert.equal(ids().indexOf(added), at, "the new lane did not move");
  const old = ids().filter((x) => x !== added && x !== "audio");
  assert.deepEqual(old.slice(0, 2), ["video", "camera"], "camera is back in its old slot");
});

test("undoing a lane delete puts the lane back in its old place; redo of an added lane too", async (t) => {
  const { s, ids, undo, redo } = await lanes(t);
  const before = ids();
  await s.commit({ type: "removeTrack", id: "motion" }, s.project!.revision);
  await undo();
  assert.deepEqual(ids(), before, "not at the front");
  await s.commit({ type: "overlayTrack" }, s.project!.revision);
  const added = ids();
  await undo();
  await redo();
  assert.deepEqual(ids(), added);
});
