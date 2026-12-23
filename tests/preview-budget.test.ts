import test from "node:test";
import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { uhdH264 } from "../packages/motion/alpha-input";
import { sparseKeyframes, trimPreviewCache } from "../packages/project-core/preview-copies";

test("seek cost uses timestamps and restarts at each keyframe", () => {
  const key = { pts_time: "0", flags: "K__" };
  assert.equal(sparseKeyframes([key, { pts_time: "1.5", flags: "K__" }, { pts_time: "2.7" }]), false);
  assert.equal(sparseKeyframes([key, { pts_time: "N/A" }, { pts_time: "2.7" }]), true);
  assert.equal(sparseKeyframes([{ pts_time: "10" }]), false);
});

test("only old, inactive generated previews can be evicted, oldest first", async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "nami-budget-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const dir = path.join(root, ".cache", "previews");
  await fs.mkdir(dir, { recursive: true });
  const write = async (name: string, age: number) => {
    const file = path.join(dir, name);
    await fs.writeFile(file, "data");
    const time = new Date(Date.now() - age * 86400000);
    await fs.utimes(file, time, time);
    return name;
  };
  const oldest = await write("a".repeat(32) + ".mov", 5);
  const stale = await write("b".repeat(32) + ".webm", 3);
  const active = await write("c".repeat(32) + ".mp4", 8);
  const recent = await write("d".repeat(32) + ".mp4", 0);
  const partial = await write("d".repeat(32) + ".12345678.part.mp4", 9);
  const other = await write("Original.mp4", 10);
  await trimPreviewCache(root, new Set([active]), 12, () => false);
  assert.ok((await fs.readdir(dir)).includes(oldest));
  await trimPreviewCache(root, new Set([active]), 12);
  assert.deepEqual((await fs.readdir(dir)).sort(), [stale, active, recent, partial, other].sort());
  await trimPreviewCache(root, new Set([active]), 0);
  assert.deepEqual((await fs.readdir(dir)).sort(), [active, recent, partial, other].sort());
  const outside = path.join(root, "real");
  await fs.rename(dir, outside);
  await fs.symlink(outside, dir, "junction");
  await trimPreviewCache(root, new Set(), 0);
  assert.equal(await fs.readFile(path.join(outside, active), "utf8"), "data");
});

test("the hardware delivery path only accepts verified 8-bit UHD H.264 sources", () => {
  const camera = { codec_name: "h264", profile: "High", width: 3840, height: 2160, pix_fmt: "yuv420p" };
  assert.ok(uhdH264(camera));
  assert.ok(uhdH264({ ...camera, width: 2160, height: 3840 }));
  for (const change of [{ width: 16, height: 16 }, { width: 1920, height: 1080 },
    { codec_name: "hevc" }, { pix_fmt: "yuva420p" }, { pix_fmt: "yuv420p10le" }, { profile: "High 4:4:4 Predictive" }])
    assert.equal(uhdH264({ ...camera, ...change }), false);
});
