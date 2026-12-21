import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, rm, symlink, writeFile, realpath, readdir } from "node:fs/promises";
import { existsSync } from "node:fs";
import path from "node:path";
import os from "node:os";
import { firstBrightTime, homeThumbnail, lumaSamples, DARK_LUMA } from "../packages/project-core/home-thumbnail";
import { pictureFit } from "../apps/desktop/renderer/home-picture";
import { PreviewCopies } from "../packages/project-core/preview-copies";
import { ProjectStore, atomic } from "../packages/project-core/store";
import { createProject } from "../packages/project-core/index";
import { registerLocation } from "../packages/project-core/project-locations";

test("Home pictures: the first frame above the dark threshold wins; all dark gives none", () => {
  const text = [
    "frame:0    pts:0       pts_time:0", "lavfi.signalstats.YAVG=16.0",
    "frame:1    pts:1       pts_time:0.25", "lavfi.signalstats.YAVG=21.5",
    "frame:2    pts:2       pts_time:0.5", "lavfi.signalstats.YAVG=96.2",
    "frame:3    pts:3       pts_time:0.75", "lavfi.signalstats.YAVG=120",
  ].join("\n");
  const samples = lumaSamples(text);
  assert.deepEqual(samples.map((s) => s.time), [0, 0.25, 0.5, 0.75]);
  assert.equal(firstBrightTime(samples), 0.5);
  assert.equal(firstBrightTime(samples.slice(0, 2)), null, "black and near-black only: fall back");
  assert.ok(DARK_LUMA > 16, "video black (16) never counts as a picture");
});

test("Home pictures: 16:9 fills the frame, 9:16 and 1:1 are shown whole", () => {
  assert.equal(pictureFit(1920, 1080), "fill");
  assert.equal(pictureFit(640, 360), "fill");
  assert.equal(pictureFit(640, 358), "fill", "rounding to even sides still fills");
  assert.equal(pictureFit(360, 640), "whole");
  assert.equal(pictureFit(640, 640), "whole");
  assert.equal(pictureFit(640, 274), "whole", "ultra-wide is not cropped either");
});

test("archiving deletes a project's preview copies, open or not", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "nami-archive-copies-"));
  try {
    const folder = path.join(dir, ".cache", "previews");
    await mkdir(folder, { recursive: true });
    await writeFile(path.join(folder, "copy.mp4"), "copy");
    await new PreviewCopies().remove(dir);
    assert.equal(existsSync(folder), false);
    assert.deepEqual(await readdir(path.join(dir, ".cache")), []);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("Home pictures use an ordinary project cache directory", async (t) => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "nami-home-cache-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const other = path.join(dir, "material");
  await mkdir(other);
  await symlink(other, path.join(dir, ".cache"), "junction");
  await assert.rejects(homeThumbnail(dir, { file: path.join(dir, "fixture.png"), kind: "image" }), /project cache/);
  assert.deepEqual(await readdir(other), []);
});

test("projects in subfolders keep opening where they are; new ones go to the workspace default", async () => {
  const root = await realpath(await mkdtemp(path.join(os.tmpdir(), "nami-subfolder-")));
  try {
    const store = new ProjectStore();
    await store.setWorkspace(root);
    const old = createProject("Client video");
    const dir = path.join(root, "Client work", "Acme", "NamiCut Project");
    await mkdir(dir, { recursive: true });
    await atomic(path.join(dir, "project.nami.json"), old);
    await registerLocation(root, old.id, dir);
    const row = (await store.list()).find((r) => r.id === old.id);
    assert.ok(row && !row.unavailable);
    assert.equal(row.kind, "page", "no takes or media yet: the Page icon");
    await store.open(old.id);
    assert.equal(store.directory, dir);
    await store.create("Fresh");
    assert.equal(path.dirname(store.directory), path.join(root, "NamiCut Projects"));
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
