import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { BATCH, finishTrack, intervalUnits, segmentName, trackArgs } from "../apps/desktop/windows-tracks";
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
