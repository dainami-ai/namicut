import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import path from "node:path";
import { Writable } from "node:stream";
import { createProject, type Clip } from "../packages/project-core/index";
import { binary } from "../packages/project-core/store";
import { zoomFilter } from "../packages/motion/effect-filter";
import { evaluateEffects } from "../packages/project-core/effects";
/** The part of the fitted picture the zoom shows (shares of its width/height). */
const punchViewport = (c: Clip, t: number) => {
  const z = evaluateEffects(c, t).zoom;
  return { x: z.originX * (1 - 1 / z.scale), y: z.originY * (1 - 1 / z.scale), width: 1 / z.scale, height: 1 / z.scale };
};
import { exportFrameCount, frameTime } from "../packages/project-core/frames";
import { exportProject } from "../packages/motion/export";

const W = 160,
  H = 284,
  FPS = 30;
// A clip whose punch ramps in over 0.35 s and back out from 1.2 s, about a face-height origin.
const clip = {
  id: "c",
  start: 0,
  in: 0,
  duration: 2_000_000,
  speed: 1,
  punch: { at: 0, duration: 350_000, scale: 1.14, originX: 0.5, originY: 0.38, easing: "power3.out", returnAt: 1_200_000 },
} as unknown as Clip;
const MARKER = { x: 40, y: 60, size: 6 };

/** Render the export punch on a black picture with one white marker; returns gray frames. */
function render(skipFrames: number): Buffer[] {
  const out = execFileSync(binary("ffmpeg"), [
    "-v", "error",
    "-f", "lavfi", "-i", `color=c=black:s=${W}x${H}:r=${FPS}:d=2`,
    "-vf", [
      `drawbox=x=${MARKER.x}:y=${MARKER.y}:w=${MARKER.size}:h=${MARKER.size}:color=white:t=fill`,
      `trim=start_frame=${skipFrames},setpts=PTS-STARTPTS`,
      "format=rgba",
      // A render block that starts `skipFrames` into the clip passes that elapsed time, like export.ts.
      zoomFilter(clip, W, H, skipFrames / FPS).slice(1),
      "format=gray",
    ].join(","),
    "-f", "rawvideo", "-",
  ], { maxBuffer: 50_000_000 });
  const size = W * H,
    frames: Buffer[] = [];
  for (let i = 0; i + size <= out.length; i += size) frames.push(out.subarray(i, i + size));
  return frames;
}
function centroid(frame: Buffer) {
  let sx = 0, sy = 0, n = 0;
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++)
      if (frame[y * W + x] > 128) { sx += x; sy += y; n++; }
  return { x: sx / n + 0.5, y: sy / n + 0.5 };
}

test("Export punch zooms about its origin exactly where the shared preview model puts it", () => {
  const frames = render(0);
  assert.equal(frames.length, 2 * FPS);
  const px = MARKER.x + MARKER.size / 2,
    py = MARKER.y + MARKER.size / 2;
  for (let i = 0; i < frames.length; i++) {
    const v = punchViewport(clip, Math.round((i * 1e6) / FPS)),
      expected = { x: (px - v.x * W) / v.width, y: (py - v.y * H) / v.height },
      got = centroid(frames[i]);
    assert.ok(
      Math.abs(got.x - expected.x) <= 1.5 && Math.abs(got.y - expected.y) <= 1.5,
      `frame ${i}: marker at ${got.x.toFixed(1)},${got.y.toFixed(1)}, preview model ${expected.x.toFixed(1)},${expected.y.toFixed(1)}`,
    );
  }
});

test("Export punch does not depend on where a render block starts", () => {
  const whole = render(0);
  for (const skip of [6, 9, 40]) {
    const block = render(skip);
    for (let i = 0; i < block.length; i++)
      assert.ok(
        block[i].equals(whole[skip + i]),
        `block starting at frame ${skip}: frame ${skip + i} differs from the continuous render`,
      );
  }
});

test("One frame rule turns any range into delivered frames", () => {
  assert.equal(exportFrameCount({ start: 0, end: 51_240_000 }, 30), 1538); // between frames
  assert.equal(exportFrameCount({ start: 0, end: 75_133_333 }, 30), 2254); // µs-rounded grid end
  assert.equal(exportFrameCount({ start: 0, end: 10_000_000 }, 30), 300);
  assert.equal(exportFrameCount({ start: 40_000_000, end: 51_233_333 }, 30), 337);
  const range = { start: 0, end: 51_240_000 };
  for (let i = 0; i < 1538; i++) assert.ok(frameTime(range, 30, i) < frameTime(range, 30, i + 1));
});

test("Exports whose range ends between frames deliver every frame (blocks and direct MP4)", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "nami-frame-rule-"));
  try {
    const motion = path.join(root, "motion.mov");
    execFileSync(binary("ffmpeg"), ["-v", "error", "-y", "-f", "lavfi", "-i", "color=c=red:s=16x16:r=30:d=2", "-c:v", "qtrle", "-pix_fmt", "argb", motion]);
    const p = createProject("Off-grid end");
    p.canvas = { ...p.canvas, width: 16, height: 16, fps: 30, background: "#000000", backdrop: "solid" };
    p.clips = [{ id: "motion", name: "Motion", motionId: "m", trackId: p.tracks[0].id, start: 0, in: 0, duration: 1_240_000, speed: 1, volume: 0, muted: true, fit: "contain", rect: { x: 0, y: 0, width: 1, height: 1 } } as any];
    const range = { start: 0, end: 1_240_000 }, frames = exportFrameCount(range, 30);
    assert.equal(frames, 38);
    // Block path: raw frames for the compositor.
    const chunks: Buffer[] = [];
    const destination = new Writable({ write(chunk, _e, next) { chunks.push(Buffer.from(chunk)); next(); } });
    await exportProject(p, root, () => {}, { output: path.join(root, "unused"), losslessVideoOnly: true, videoStream: destination, preparedMotion: { motion }, motionOffsets: { motion: 0 }, range });
    destination.end();
    assert.equal(Buffer.concat(chunks).length, frames * 16 * 16 * 1.5);
    // Direct MP4 path: the encoder previously truncated the partial last frame with -t.
    const output = path.join(root, "direct.mp4");
    await exportProject(p, root, () => {}, { output, preparedMotion: { motion }, range });
    const count = execFileSync(binary("ffprobe"), ["-v", "error", "-count_frames", "-select_streams", "v:0", "-show_entries", "stream=nb_read_frames", "-of", "csv=p=0", output]).toString().trim();
    assert.equal(Number(count), frames);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
