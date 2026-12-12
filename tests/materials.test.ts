import test from "node:test";
import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import path from "node:path";
import os from "node:os";
import {
  emptyMaterials, validateMaterials, applyMaterialsOps, readMaterials, editMaterials, MATERIALS_LIMIT, suggestedFilm, takeFilm,
} from "../packages/project-core/materials";

async function folder(t: any) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "nami-materials-"));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  return fs.realpath(dir);
}

test("materials: a project without the file has none, and reading writes nothing", async (t) => {
  const dir = await folder(t);
  const m = await readMaterials(dir);
  assert.deepEqual(m, emptyMaterials());
  assert.equal(m.film, null);
  assert.deepEqual(await fs.readdir(dir), []);
});

test("materials: film, add and remove round-trip through disk; duplicates are ignored", async (t) => {
  const dir = await folder(t);
  let m = await editMaterials(dir, [{ op: "film", assetId: "film1" }, { op: "add", assetIds: ["a1", "a2", "a1"] }], 0);
  assert.equal(m.version, 1);
  assert.deepEqual(m.film, { assetId: "film1" });
  assert.deepEqual(m.materials.map((x) => x.assetId), ["a1", "a2"]);
  m = await editMaterials(dir, [{ op: "add", assetIds: ["a2", "a3"] }, { op: "remove", assetId: "a1" }], 1);
  assert.deepEqual(m.materials.map((x) => x.assetId), ["a2", "a3"]);
  assert.ok(m.materials.every((x) => !Number.isNaN(Date.parse(x.addedAt))));
  const again = await readMaterials(dir);
  assert.deepEqual(again, m);
  m = await editMaterials(dir, [{ op: "film", assetId: null }], 2);
  assert.equal(m.film, null);
  const raw = JSON.parse(await fs.readFile(path.join(dir, "materials.nami.json"), "utf8"));
  assert.equal(raw.schemaVersion, 1);
  assert.equal((await fs.readdir(dir)).filter((f) => f.endsWith(".tmp")).length, 0);
});

test("materials: limits and bad input are refused with a plain reason", () => {
  const many = Array.from({ length: MATERIALS_LIMIT }, (_, i) => "m" + i);
  const full = applyMaterialsOps(emptyMaterials(), [{ op: "add", assetIds: many }]);
  assert.equal(full.materials.length, 1000);
  assert.throws(() => applyMaterialsOps(full, [{ op: "add", assetIds: ["one-more"] }]), /1000/);
  assert.throws(() => applyMaterialsOps(emptyMaterials(), [{ op: "add", assetIds: ["../x"] }]), /asset id/i);
  assert.throws(() => applyMaterialsOps(emptyMaterials(), [{ op: "nope" } as any]), /Unknown/);
  const withFilm = applyMaterialsOps(emptyMaterials(), [{ op: "film", assetId: "f" }]);
  assert.throws(() => applyMaterialsOps(withFilm, [{ op: "add", assetIds: ["f"] }]), /filmed video/);
  // Setting a material as the film moves it out of the materials.
  const moved = applyMaterialsOps(applyMaterialsOps(emptyMaterials(), [{ op: "add", assetIds: ["x", "y"] }]), [{ op: "film", assetId: "x" }]);
  assert.deepEqual(moved.materials.map((m) => m.assetId), ["y"]);
  assert.throws(() => validateMaterials({ ...emptyMaterials(), schemaVersion: 2 }), /newer NamiCut/);
  assert.throws(() => validateMaterials({ ...emptyMaterials(), materials: "x" }), /Invalid materials/);
});

test("materials: a stale version is refused, and two writers can't both win", async (t) => {
  const dir = await folder(t);
  await editMaterials(dir, [{ op: "add", assetIds: ["a"] }], 0);
  await assert.rejects(editMaterials(dir, [{ op: "add", assetIds: ["b"] }], 0), /changed/i);
  const results = await Promise.allSettled([
    editMaterials(dir, [{ op: "add", assetIds: ["b"] }], 1),
    editMaterials(dir, [{ op: "add", assetIds: ["c"] }], 1),
  ]);
  assert.equal(results.filter((r) => r.status === "fulfilled").length, 1);
  assert.equal(results.filter((r) => r.status === "rejected").length, 1);
  const m = await readMaterials(dir);
  assert.equal(m.version, 2);
  assert.equal(m.materials.length, 2);
});

/** A small project: assets, takes and timeline clips, as an older NamiCut saved them. */
function project(o: { assets?: [string, string][]; takes?: { id: string; roles?: Record<string, string>; assetIds?: string[] }[]; clips?: string[] }) {
  return {
    assets: (o.assets ?? []).map(([id, kind]) => ({ id, kind, name: id + ".mov", path: "media/" + id, duration: 1, offset: 0 })) as any[],
    takes: (o.takes ?? []).map((t) => ({
      id: t.id, name: t.id, assetIds: t.assetIds ?? Object.values(t.roles ?? {}),
      ...(t.roles ? { capture: { clock: "host", sources: Object.entries(t.roles).map(([role, assetId]) => ({ assetId, role, startOffset: 0 })) } } : {}),
    })) as any[],
    clips: (o.clips ?? []).map((assetId, i) => ({ id: "c" + i, trackId: "t", name: assetId, start: i * 1_000_000, in: 0, duration: 1_000_000, assetId })) as any[],
  };
}
const none = emptyMaterials();

test("suggested film: nothing on the timeline means no suggestion (the empty card stays)", () => {
  assert.equal(suggestedFilm(project({}), none), null);
  // Recorded once, but the take was removed from the timeline: still nothing to suggest.
  assert.equal(suggestedFilm(project({ assets: [["cam", "video"]], takes: [{ id: "t1", roles: { camera: "cam" } }] }), none), null);
  // Only sound on the timeline.
  assert.equal(suggestedFilm(project({ assets: [["mic", "audio"]], clips: ["mic"] }), none), null);
});

test("suggested film: a recorded take on the timeline gives its camera, like Record", () => {
  const p = project({
    assets: [["scr", "video"], ["cam", "video"], ["mic", "audio"], ["scr2", "video"], ["cam2", "video"]],
    takes: [{ id: "t1", roles: { screen: "scr", camera: "cam", microphone: "mic" } }, { id: "t2", roles: { screen: "scr2", camera: "cam2" } }],
    clips: ["scr", "cam", "mic", "scr2", "cam2"],
  });
  assert.equal(suggestedFilm(p, none), "cam", "camera of the first take");
  assert.equal(takeFilm(p, p.takes[1]), "cam2");
});

test("suggested film: a screen-only take gives its screen; a first take not on the timeline is skipped", () => {
  const p = project({
    assets: [["old", "video"], ["scr", "video"], ["mic", "audio"]],
    takes: [{ id: "t0", roles: { camera: "old" } }, { id: "t1", roles: { screen: "scr", microphone: "mic" } }],
    clips: ["scr", "mic"],
  });
  assert.equal(suggestedFilm(p, none), "scr");
});

test("suggested film: imported footage (no takes) gives the first video on the timeline", () => {
  const p = project({ assets: [["music", "audio"], ["a", "video"], ["b", "video"]], clips: ["music", "a", "b"] });
  assert.equal(suggestedFilm(p, none), "a");
});

test("suggested film: none when a film is already set", () => {
  const p = project({ assets: [["cam", "video"]], takes: [{ id: "t1", roles: { camera: "cam" } }], clips: ["cam"] });
  assert.equal(suggestedFilm(p, applyMaterialsOps(none, [{ op: "film", assetId: "other" }])), null);
});
