// Make cut-out: frame plan, file names and the per-source cache (portable: no model, no media tools).
import test from "node:test";
import { promises as fs } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { runCutoutPipes, writeCutoutFile, writeCutoutVideo } from "../apps/desktop/cutout-job";
import assert from "node:assert/strict";
import { cachedCutout, cutoutName, cutoutPath, CUTOUT_ENCODE, framePlan, sourceKey, workingSize } from "../packages/project-core/cutout";
import { createProject, ticks } from "../packages/project-core/index";

test("cut-out: frame plan covers the whole source at its own fps, VFR sources use the CFR copy", () => {
  const steady = framePlan({ r_frame_rate: "25/1", avg_frame_rate: "25/1" }, ticks(30));
  assert.deepEqual(steady, { fps: 25, rate: "25", frames: 750, cfr: false });
  const ntsc = framePlan({ r_frame_rate: "30000/1001", avg_frame_rate: "30000/1001" }, ticks(10));
  assert.equal(ntsc.rate, "30000/1001");
  assert.equal(ntsc.frames, 300);
  // A screen .mov: container says 60, frames really arrive at ~29.4 on average.
  const vfr = framePlan({ r_frame_rate: "60/1", avg_frame_rate: "4410/150" }, ticks(20));
  assert.equal(vfr.cfr, true);
  assert.equal(vfr.fps, 29.4);
  assert.equal(vfr.frames, 588);
  assert.equal(framePlan({}, ticks(2)).frames, 60);
  assert.deepEqual(workingSize(2560, 1440), { width: 1920, height: 1080 });
  assert.deepEqual(workingSize(1080, 1920), { width: 1080, height: 1920 });
  assert.deepEqual(workingSize(1279, 719), { width: 1280, height: 720 });
  // See-through VP9 tagged BT.709 so preview and export read the colours alike.
  for (const flag of ["libvpx-vp9", "yuva420p", "bt709", "alpha_mode=1"]) assert.ok(CUTOUT_ENCODE.includes(flag), flag);
});

test("cut-out: same source twice returns the cached cut-out; a changed source makes a new file name", () => {
  const p = createProject();
  const cam = { id: "cam", name: "Studio take.mov", path: "media/cam.mov", kind: "video" as const, duration: ticks(60), width: 1920, height: 1080, hasAudio: true };
  p.assets.push(cam);
  assert.equal(cutoutName(cam.name), "Studio take · cut-out.webm");
  assert.equal(cutoutName("noext"), "noext · cut-out.webm");
  const key = sourceKey(cam, { size: 1000, mtimeMs: 1_700_000_000_000 });
  assert.equal(key, sourceKey(cam, { size: 1000, mtimeMs: 1_700_000_000_000.4 }));
  assert.equal(cachedCutout(p, cam, key), undefined);
  p.assets.push({ id: "made", name: cutoutName(cam.name), path: cutoutPath(cam, key), kind: "video", duration: cam.duration, width: 1920, height: 1080, hasAudio: false });
  assert.equal(cachedCutout(p, cam, key)?.id, "made");
  // The source file was replaced: new key, new folder, no cache hit, the old cut-out stays as it was.
  const changed = sourceKey(cam, { size: 2000, mtimeMs: 1_700_000_100_000 });
  assert.notEqual(changed, key);
  assert.notEqual(cutoutPath(cam, changed), cutoutPath(cam, key));
  assert.equal(cachedCutout(p, cam, changed), undefined);
  assert.match(cutoutPath(cam, key), /^media\/cut-outs\/[0-9a-f]{12}\/Studio take · cut-out\.webm$/);
});

test("cut-out: drain pending inference before releasing the session, including on failure", async t => {
  const root = await fs.mkdtemp(path.join(tmpdir(), "cutout-test-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const file = path.join(root, "person.webm");
  const events: string[] = [];
  const create = async () => ({ async release() { events.push("release"); } });
  await assert.rejects(writeCutoutVideo(file, create, async (_part, _session, pending) => {
    pending.push(new Promise(resolve => setImmediate(() => {
      events.push("frame");
      resolve(Buffer.alloc(1));
    })));
    throw new Error("encoding failed");
  }), /encoding failed/);
  assert.deepEqual(events, ["frame", "release"]);
  await writeCutoutVideo(file, create, part => fs.writeFile(part, "ready"));
  assert.equal(await fs.readFile(file, "utf8"), "ready");
  assert.deepEqual(events, ["frame", "release", "release"]);
});

test("cut-out: session release failure preserves the previous video and removes the partial", async t => {
  const root = await fs.mkdtemp(path.join(tmpdir(), "cutout-test-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const file = path.join(root, "person.webm");
  await fs.writeFile(file, "previous");
  const create = async () => ({ async release() { throw new Error("release failed"); } });
  await assert.rejects(writeCutoutVideo(file, create, part => fs.writeFile(part, "replacement")), /release failed/);
  assert.equal(await fs.readFile(file, "utf8"), "previous");
  assert.deepEqual(await fs.readdir(root), ["person.webm"]);
});

test("cut-out: a failed download or render leaves no partials and never removes another file", async t => {
  const root = await fs.mkdtemp(path.join(tmpdir(), "cutout-test-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  for (const name of ["model.onnx", "person.webm"]) {
    const output = path.join(root, name);
    await fs.writeFile(output, "previous");
    await writeCutoutFile(output, async other => {
      await fs.writeFile(other, "retry");
      await assert.rejects(writeCutoutFile(output, async part => {
        assert.notEqual(part, other);
        await fs.writeFile(part, "incomplete");
        throw new Error("interrupted");
      }), /interrupted/);
      assert.equal(await fs.readFile(output, "utf8"), "previous");
      assert.equal(await fs.readFile(other, "utf8"), "retry");
    });
    assert.equal(await fs.readFile(output, "utf8"), "retry");
  }
  const blocked = path.join(root, "blocked.webm");
  await fs.mkdir(blocked);
  await assert.rejects(writeCutoutFile(blocked, part => fs.writeFile(part, "frame")));
  await assert.rejects(writeCutoutFile(path.join(root, "empty.webm"), async () => {}), /Empty/);
  assert.deepEqual((await fs.readdir(root)).sort(), ["blocked.webm", "model.onnx", "person.webm"]);
});

test("cut-out: a missing executable or early encoder exit stops both pipes", { timeout: 10000 }, async () => {
  const decode = ["-e", "process.stdout.write('frame'); process.stdin.resume(); setTimeout(() => {}, 20000)"];
  const encode = ["-e", "process.stderr.write('encoder failed'); process.exitCode = 1"];
  await assert.rejects(runCutoutPipes(path.join(tmpdir(), "nonexistent-cutout-ffmpeg"), [], [], async () => {}),
    /ENOENT/);
  await assert.rejects(runCutoutPipes(process.execPath, decode, encode, async (input, write) => {
    for await (const _frame of input) await write(Buffer.alloc(1024 * 1024));
  }), /encoder|EPIPE|broken pipe|ECONNRESET|write EOF/i);
});
