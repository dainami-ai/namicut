import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import path from "node:path";
import { Writable } from "node:stream";
import { createProject } from "../packages/project-core/index";
import { binary } from "../packages/project-core/store";
import { exportFrameCount, frameTime, SOURCE_FRAME_SLACK } from "../packages/project-core/frames";
import { exportProject } from "../packages/motion/export";

// Cuts made at 30 fps store times in whole microseconds, so a clip's start or in-point sits a third of a microsecond
// before or after the frame line (5 466 667 µs = frame 164 + 0.33 µs; in 115 533 333 µs = frame 3466 − 0.33 µs).
// The preview counts a source frame as showing when it starts up to SOURCE_FRAME_SLACK after the asked time; the
// export must show the very same source frame on every output frame.
test("Export shows the same source frame as the preview when cut times sit a hair off the frame line", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "nami-frame-line-"));
  try {
    // Each source frame carries its index as luma (lossless), 30 fps on a 1/15360 clock like real H.264 files.
    execFileSync(binary("ffmpeg"), ["-v", "error", "-y", "-f", "lavfi", "-i", "nullsrc=s=16x16:r=30:d=4",
      "-vf", "geq=lum='20+N':cb=128:cr=128", "-c:v", "libx264", "-qp", "0", "-pix_fmt", "yuv420p", "-video_track_timescale", "15360",
      path.join(root, "count.mp4")]);
    const p = createProject("Frame line");
    p.canvas = { ...p.canvas, width: 16, height: 16, fps: 30, background: "#000000", backdrop: "solid" };
    p.assets = [{ id: "count", name: "count.mp4", path: "count.mp4", kind: "video", hasAudio: false, duration: 4_000_000, width: 16, height: 16 } as any];
    const clip = (id: string, start: number, input: number, duration: number) =>
      ({ id, name: id, assetId: "count", trackId: p.tracks[0].id, start, in: input, duration, speed: 1, volume: 0, muted: true, fit: "cover", rect: { x: 0, y: 0, width: 1, height: 1 } }) as any;
    p.clips = [
      clip("a", 0, 1_000_000, 166_667), // frames 0–4 show source 30…
      clip("b", 166_667, 1_133_333, 400_000), // start frame 5 + 0.33 µs, in frame 34 − 0.33 µs
      clip("c", 566_667, 2_066_667, 366_666), // start 17 + 0.33 µs, in 62 + 0.33 µs
      clip("d", 933_333, 333_333, 400_000), // start 28 − 0.33 µs, in 10 − 0.33 µs
    ];
    const range = { start: 0, end: 1_333_333 }, frames = exportFrameCount(range, 30), frameBytes = 16 * 16 * 1.5;
    const chunks: Buffer[] = [];
    const destination = new Writable({ write(chunk, _e, next) { chunks.push(Buffer.from(chunk)); next(); } });
    await exportProject(p, root, () => {}, { output: path.join(root, "unused"), losslessVideoOnly: true, videoStream: destination, range });
    destination.end();
    const raw = Buffer.concat(chunks);
    assert.equal(raw.length, frames * frameBytes);
    const wrong: string[] = [];
    for (let n = 0; n < frames; n++) {
      const t = frameTime(range, 30, n), c = p.clips.find((x) => x.start <= t && t < x.start + x.duration)!;
      // The preview's rule: source time in + (t − start) × speed, then the frame showing there (30 fps source).
      const at = c.in + Math.round(t - c.start);
      let source = 0;
      while (Math.round(((source + 1) * 1e6) / 30) <= at + SOURCE_FRAME_SLACK) source++;
      const got = raw[n * frameBytes] - 20;
      if (got !== source) wrong.push(`frame ${n} (clip ${c.id}): export shows source frame ${got}, preview ${source}`);
    }
    assert.deepEqual(wrong, []);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

// One frame on its own (editor_frame, review frames) lists only a short span of source frame times. Files with
// B-frames store frames out of order, and the listing stops at the first stored frame past the span, before the
// frames that are shown just before it: the frame tool then drew a frame 2–3 frames early.
test("A single frame shows the right source frame in a file with B-frames", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "nami-frame-bframes-"));
  try {
    execFileSync(binary("ffmpeg"), ["-v", "error", "-y", "-f", "lavfi", "-i", "nullsrc=s=64x64:r=30:d=2.5",
      // Lossless x264 never uses B-frames (nor does a 16×16 picture), so a near-lossless 64×64 file, luma 3 apart per frame.
      "-vf", "geq=lum='16+3*N':cb=128:cr=128", "-c:v", "libx264", "-qp", "6", "-x264-params", "bframes=3:b-adapt=0:b-pyramid=normal:scenecut=0",
      "-g", "60", "-pix_fmt", "yuv420p", "-video_track_timescale", "15360", path.join(root, "count.mp4")]);
    const p = createProject("B-frames");
    p.canvas = { ...p.canvas, width: 64, height: 64, fps: 30, background: "#000000", backdrop: "solid" };
    p.assets = [{ id: "count", name: "count.mp4", path: "count.mp4", kind: "video", hasAudio: false, duration: 2_500_000, width: 64, height: 64 } as any];
    p.clips = [{ id: "c", name: "c", assetId: "count", trackId: p.tracks[0].id, start: 0, in: 0, duration: 3_000_000, speed: 1, volume: 0, muted: true, fit: "cover", rect: { x: 0, y: 0, width: 1, height: 1 } } as any];
    const all = { start: 0, end: 3_000_000 }, wrong: string[] = [];
    for (const n of [5, 6, 9, 13, 17, 22, 38, 45, 61, 66]) {
      const chunks: Buffer[] = [];
      const destination = new Writable({ write(chunk, _e, next) { chunks.push(Buffer.from(chunk)); next(); } });
      await exportProject(p, root, () => {}, { output: path.join(root, "unused"), losslessVideoOnly: true, videoStream: destination, videoFrames: 1,
        range: { start: frameTime(all, 30, n), end: frameTime(all, 30, n + 1) } });
      destination.end();
      const got = Math.round((Buffer.concat(chunks)[32 * 64 + 32] - 16) / 3);
      if (got !== n) wrong.push(`frame ${n}: shows source frame ${got}`);
    }
    assert.deepEqual(wrong, []);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
