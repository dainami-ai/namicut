import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { BATCH, finishTake, finishTrack, intervalUnits, segmentName, trackArgs } from "../apps/desktop/windows-tracks";
import { binary } from "../packages/project-core/store";

test("many short pauses never add up to picture and sound drift", () => {
  const spans = Array.from({ length: 500 }, (_, i) => 717_001 + i * 37);
  const total = spans.reduce((a, b) => a + b, 0) / 1e6;
  const sum = (rate: number) => intervalUnits(spans, rate).reduce((a, b) => a + b, 0) / rate;
  assert.ok(Math.abs(sum(30) - total) <= 1 / 60);
  assert.ok(Math.abs(sum(30) - sum(48000)) < 0.017);
  // Shorter than half a frame: skipped, its time kept for the next interval.
  assert.deepEqual(intervalUnits([10_000, 10_000, 80_000], 30), [0, 1, 2]);
  assert.match(trackArgs("screen", [10_000, 90_000], 30).join(" "), /concat=n=1/);
});

test("a take with more pauses than one command can hold is joined in parts, in order", async t => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "windows tracks "));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const count = BATCH + 3, spans = Array.from({ length: count }, () => 217_000);
  for (let i = 0; i < count; i++) {
    execFileSync(binary("ffmpeg"), ["-v", "error", "-f", "lavfi", "-i", `color=c=${i < BATCH ? "red" : "blue"}:s=64x64:r=30:d=0.25`,
      "-c:v", "libvpx", path.join(dir, segmentName("screen", i))]);
    execFileSync(binary("ffmpeg"), ["-v", "error", "-f", "lavfi", "-i", "sine=frequency=440:sample_rate=48000:duration=0.25",
      "-c:a", "libopus", path.join(dir, segmentName("microphone", i))]);
  }
  const screen = await finishTrack(dir, "screen", spans, 30);
  const mic = await finishTrack(dir, "microphone", spans, 30);
  const total = count * 0.217;
  assert.equal(screen.frames, Math.round(total * 30));
  assert.ok(Math.abs(mic.audioSamples! / 48000 - total) < 0.025, String(mic.audioSamples));
  const colour = (time: number) => execFileSync(binary("ffmpeg"), ["-v", "error", "-ss", String(time), "-i", path.join(dir, screen.name),
    "-vf", "scale=1:1", "-frames:v", "1", "-pix_fmt", "rgb24", "-f", "rawvideo", "-"]);
  assert.ok(colour(BATCH * 0.217 - 0.1)[0] > 200 && colour(BATCH * 0.217 + 0.1)[2] > 200);
  assert.deepEqual((await readdir(dir)).filter(name => name.startsWith("join-")), []);
});

test("a Windows recording cut off part-way keeps every track that can be kept", async t => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "windows rescue "));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const video = (role: "screen" | "camera", index: number, seconds: number) => execFileSync(binary("ffmpeg"), ["-v", "error", "-f", "lavfi",
    "-i", `testsrc2=s=320x180:r=30:d=${seconds}`, "-c:v", "libx264", "-g", "15", "-bf", "0", "-pix_fmt", "yuv420p", "-f", "matroska", path.join(dir, segmentName(role, index))]);
  video("screen", 0, 2);
  const whole = path.join(dir, segmentName("screen", 0)), bytes = await readFile(whole);
  await writeFile(whole, bytes.subarray(0, Math.floor(bytes.length * 0.6)));
  // The camera never delivered: the screen is kept at its full length, its last picture held.
  const one = await finishTake(dir, ["screen", "camera"], [2_000_000], 30, true);
  assert.deepEqual([one.files.map(f => f.name), one.lost, one.files[0].frames], [["screen.mov"], ["camera"], 60]);
  await rm(path.join(dir, "screen.mov"));
  // A later part without a camera is left out, so the earlier part keeps both.
  video("camera", 0, 2); video("screen", 1, 1);
  const two = await finishTake(dir, ["screen", "camera"], [2_000_000, 1_000_000], 30, true);
  assert.deepEqual([two.files.map(f => f.frames), two.lost, two.cut], [[60, 60], [], true]);
  assert.ok((await readdir(dir)).includes("screen-1.webm"), "raw files stay");
  for (const name of ["screen.mov", "camera.mov"]) await rm(path.join(dir, name));
  // Both parts were closed by a pause: a broken camera never shortens the screen.
  const closed = await finishTake(dir, ["screen", "camera"], [2_000_000, 1_000_000], 30);
  assert.deepEqual([closed.files.map(f => [f.name, f.frames]), closed.lost, closed.cut], [[["screen.mov", 90]], ["camera"], false]);
  await assert.rejects(finishTake(dir, ["microphone"], [2_000_000], 30));
});
