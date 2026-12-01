import test from "node:test";
import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import path from "node:path";
import os from "node:os";
import {
  emptyMaterials, validateMaterials, applyMaterialsOps, readMaterials, editMaterials, MATERIALS_LIMIT,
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
  assert.equal(full.materials.length, 200);
  assert.throws(() => applyMaterialsOps(full, [{ op: "add", assetIds: ["one-more"] }]), /200/);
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
