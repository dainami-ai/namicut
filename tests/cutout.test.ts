// Make cut-out: frame plan, file names and the per-source cache (portable: no model, no media tools).
import test from "node:test";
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
