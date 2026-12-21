import test from "node:test";
import assert from "node:assert/strict";
import {
  mkdtemp,
  mkdir,
  writeFile,
  readFile,
  rm,
  symlink,
  readdir,
  realpath,
} from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import {
  readDelivery,
  recordExport,
  setFinalExport,
  removeExport,
  resolveExportPath,
  type NewExport,
} from "../packages/project-core/delivery";
async function fixture(t: { after: (fn: () => Promise<void>) => void }) {
  const root = await mkdtemp(path.join(os.tmpdir(), "nami-delivery-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const dir = path.join(root, "project");
  await mkdir(path.join(dir, "exports"), { recursive: true });
  await writeFile(
    path.join(dir, "project.nami.json"),
    '{"revision":17,"name":"Original editing state"}',
  );
  return { root, dir };
}
async function file(dir: string, name = "one.mp4") {
  const output = path.join(dir, "exports", name);
  await writeFile(output, "fixture bytes");
  return output;
}
const data = (file: string, revision = 17): NewExport => ({
  path: file,
  revision,
  duration: 12_000_000,
  width: 1920,
  height: 1080,
  fps: 30,
});

test("delivery state begins empty without modifying the project folder", async (t) => {
  const { dir } = await fixture(t);
  const before = await readdir(dir);
  assert.deepEqual(await readDelivery(dir), {
    schemaVersion: 1,
    exports: [],
    finalExportId: null,
  });
  assert.deepEqual(await readdir(dir), before);
});

test("completed exports preserve immutable history and explicit final selection", async (t) => {
  const { dir } = await fixture(t);
  const originalProject = await readFile(
    path.join(dir, "project.nami.json"),
    "utf8",
  );
  let manifest = await recordExport(dir, data(await file(dir)));
  const first = structuredClone(manifest.exports[0]);
  assert.equal(first.path, "exports/one.mp4");
  assert.equal(first.revision, 17);
  assert.ok(Number.isFinite(Date.parse(first.createdAt)));
  assert.equal(manifest.finalExportId, null);
  manifest = await setFinalExport(dir, first.id);
  assert.equal(manifest.finalExportId, first.id);
  await file(dir, "two.mp4");
  manifest = await recordExport(dir, data("exports/two.mp4", 18));
  assert.deepEqual(manifest.exports[0], first);
  assert.equal(manifest.finalExportId, first.id);
  assert.deepEqual(await readDelivery(dir), manifest);
  assert.equal(
    await resolveExportPath(dir, first.id),
    await realpath(path.join(dir, "exports", "one.mp4")),
  );
  assert.equal(
    await readFile(path.join(dir, "project.nami.json"), "utf8"),
    originalProject,
  );
  await assert.rejects(
    recordExport(dir, data("exports/one.mp4", 99)),
    /already recorded/,
  );
  assert.deepEqual(await readDelivery(dir), manifest);
});

test("concurrent completed exports cannot overwrite one another", async (t) => {
  const { dir } = await fixture(t);
  const paths = await Promise.all(
    [0, 1, 2, 3].map((i) => file(dir, `concurrent-${i}.mp4`)),
  );
  await Promise.all(paths.map((p, i) => recordExport(dir, data(p, i))));
  const manifest = await readDelivery(dir);
  assert.equal(manifest.exports.length, 4);
  assert.equal(new Set(manifest.exports.map((item) => item.id)).size, 4);
  assert.deepEqual(
    manifest.exports.map((item) => item.path).sort(),
    paths.map((p) => path.relative(dir, p)).sort(),
  );
});

test("delivery rejects source files, traversal and export symlinks outside its project", async (t) => {
  const { dir, root } = await fixture(t);
  await writeFile(path.join(root, "outside.mp4"), "outside");
  await writeFile(path.join(dir, "source.mp4"), "source");
  await symlink(
    path.join(root, "outside.mp4"),
    path.join(dir, "exports", "escape.mp4"),
  );
  await assert.rejects(
    recordExport(dir, data("../outside.mp4")),
    /exports folder/,
  );
  await assert.rejects(
    recordExport(dir, data("exports/../../outside.mp4")),
    /exports folder/,
  );
  await assert.rejects(recordExport(dir, data("source.mp4")), /exports folder/);
  await assert.rejects(
    recordExport(dir, data("exports/escape.mp4")),
    /outside/,
  );
  assert.equal((await readDelivery(dir)).exports.length, 0);
});

test("invalid export metadata cannot be persisted", async (t) => {
  const { dir } = await fixture(t);
  const output = await file(dir);
  for (const invalid of [
    { revision: -1 },
    { duration: 0 },
    { width: 0 },
    { fps: 0 },
  ])
    await assert.rejects(
      recordExport(dir, { ...data(output), ...invalid }),
      /Invalid export record/,
    );
  assert.equal((await readDelivery(dir)).exports.length, 0);
});

test("marking final rejects missing and foreign exports without clearing an existing selection", async (t) => {
  const { dir } = await fixture(t);
  let manifest = await recordExport(dir, data(await file(dir)));
  const one = manifest.exports[0].id;
  await setFinalExport(dir, one);
  manifest = await recordExport(dir, data(await file(dir, "missing.mp4")));
  const missing = manifest.exports[1].id;
  await rm(path.join(dir, "exports", "missing.mp4"));
  await assert.rejects(setFinalExport(dir, "foreign"), /not found/);
  await assert.rejects(setFinalExport(dir, missing), /ENOENT/);
  assert.equal((await readDelivery(dir)).finalExportId, one);
  await assert.rejects(resolveExportPath(dir, missing), /ENOENT/);
  assert.equal((await setFinalExport(dir, null)).finalExportId, null);
});

test("a delivery manifest symlink cannot read or overwrite outside project state", async (t) => {
  const { dir, root } = await fixture(t);
  const outside = path.join(root, "outside-delivery.json");
  const body = JSON.stringify({
    schemaVersion: 1,
    exports: [],
    finalExportId: null,
  });
  await writeFile(outside, body);
  await symlink(outside, path.join(dir, "delivery.nami.json"));
  await assert.rejects(readDelivery(dir), /outside/);
  await assert.rejects(recordExport(dir, data(await file(dir))), /outside/);
  assert.equal(await readFile(outside, "utf8"), body);
});

test("malformed delivery history is surfaced rather than silently replaced", async (t) => {
  const { dir } = await fixture(t);
  const manifestFile = path.join(dir, "delivery.nami.json");
  await writeFile(
    manifestFile,
    JSON.stringify({ schemaVersion: 1, exports: [], finalExportId: "missing" }),
  );
  await assert.rejects(readDelivery(dir), /not in this project's history/);
  await assert.rejects(
    recordExport(dir, data(await file(dir))),
    /not in this project's history/,
  );
  assert.equal(
    JSON.parse(await readFile(manifestFile, "utf8")).finalExportId,
    "missing",
  );
});

test("deleting an export removes its record, and deleting the Final leaves no Final", async (t) => {
  const { dir } = await fixture(t);
  let manifest = await recordExport(dir, data(await file(dir)));
  const one = manifest.exports[0].id;
  manifest = await recordExport(dir, data(await file(dir, "two.mp4"), 18));
  const two = manifest.exports.find((x) => x.id !== one)!.id;
  await setFinalExport(dir, one);
  manifest = await removeExport(dir, two);
  assert.deepEqual(manifest.exports.map((x) => x.id), [one]);
  assert.equal(manifest.finalExportId, one);
  manifest = await removeExport(dir, one);
  assert.deepEqual(manifest.exports, []);
  assert.equal(manifest.finalExportId, null);
  assert.deepEqual(await readDelivery(dir), manifest);
  await assert.rejects(removeExport(dir, one), /not found/);
});
