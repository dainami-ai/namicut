import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import path from "node:path";
import { Writable } from "node:stream";
import { apply, createProject } from "../packages/project-core/index";
import { binary } from "../packages/project-core/store";
import { exportFrameCount } from "../packages/project-core/frames";
import { exportProject } from "../packages/motion/export";

// A 25 fps clip that starts mid-source and ends where its last source frame and the last
// 30 fps output frame share a timestamp (1.2 s). It must stay visible through that frame.
for (const end of [1_210_000, 1_240_000])
  test(`A video clip stays visible on its final export frame (clip ends at ${end / 1e6} s)`, async () => {
    const root = await mkdtemp(path.join(tmpdir(), "nami-clip-edge-"));
    try {
      execFileSync(binary("ffmpeg"), ["-v", "error", "-y", "-f", "lavfi", "-i", "color=c=red:s=16x16:r=25:d=3", "-c:v", "libx264", "-pix_fmt", "yuv420p", path.join(root, "red25.mp4")]);
      const p = createProject("Clip edge");
      p.canvas = { ...p.canvas, width: 16, height: 16, fps: 30, background: "#000000", backdrop: "solid" };
      p.assets = [{ id: "red", name: "red25.mp4", path: "red25.mp4", kind: "video", hasAudio: false, duration: 3_000_000, width: 16, height: 16 } as any];
      p.clips = [{ id: "clip", name: "Red", assetId: "red", trackId: p.tracks[0].id, start: 860_000, in: 860_000, duration: end - 860_000, speed: 1, volume: 0, muted: true, fit: "cover", rect: { x: 0, y: 0, width: 1, height: 1 } } as any];
      const range = { start: 0, end }, frames = exportFrameCount(range, 30), frameBytes = 16 * 16 * 1.5;
      const chunks: Buffer[] = [];
      const destination = new Writable({ write(chunk, _e, next) { chunks.push(Buffer.from(chunk)); next(); } });
      await exportProject(p, root, () => {}, { output: path.join(root, "unused"), losslessVideoOnly: true, videoStream: destination, range });
      destination.end();
      const raw = Buffer.concat(chunks);
      assert.equal(raw.length, frames * frameBytes);
      // Every output frame from the clip start onward shows the clip (red luma ~81, black 16).
      const first = Math.ceil((860_000 * 30) / 1e6);
      for (let i = first; i < frames; i++) {
        const t = (i * 1e6) / 30;
        if (t >= end) break;
        assert.ok(raw[i * frameBytes] > 60, `frame ${i} (${(t / 1e6).toFixed(4)} s) lost the clip: luma ${raw[i * frameBytes]}`);
      }
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

// Scene/motion frames must land on the exact timeline frame: frame n of the export shows motion
// frame (n - start frame). Each motion frame carries its index as luma so any lag is visible.
test("Motion frames line up with the timeline exactly while clips keep their final frame", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "nami-motion-sync-"));
  try {
    const motion = path.join(root, "counter.mov");
    execFileSync(binary("ffmpeg"), ["-v", "error", "-y", "-f", "lavfi", "-i", "nullsrc=s=16x16:r=30:d=1.2",
      "-vf", "geq=lum='40+N*5':cb=128:cr=128,format=argb", "-c:v", "qtrle", motion]);
    const p = createProject("Motion sync");
    p.canvas = { ...p.canvas, width: 16, height: 16, fps: 30, background: "#000000", backdrop: "solid" };
    const start = 400_000, length = 800_000; // starts on frame 12, ends on frame 36 (1.2 s)
    p.clips = [{ id: "m", name: "Counter", motionId: "m", trackId: p.tracks[0].id, start, in: 0, duration: length, speed: 1, volume: 0, muted: true, fit: "contain", rect: { x: 0, y: 0, width: 1, height: 1 } } as any];
    const range = { start: 0, end: start + length }, frames = exportFrameCount(range, 30), frameBytes = 16 * 16 * 1.5;
    const chunks: Buffer[] = [];
    const destination = new Writable({ write(chunk, _e, next) { chunks.push(Buffer.from(chunk)); next(); } });
    await exportProject(p, root, () => {}, { output: path.join(root, "unused"), losslessVideoOnly: true, videoStream: destination, preparedMotion: { m: motion }, motionOffsets: { m: 0 }, range });
    destination.end();
    const raw = Buffer.concat(chunks);
    assert.equal(raw.length, frames * frameBytes);
    for (let n = 12; n < frames; n++) {
      const index = n - 12, luma = raw[n * frameBytes];
      const expected = 40 + index * 5;
      assert.ok(Math.abs(luma - expected) <= 2, `export frame ${n}: motion luma ${luma}, expected motion frame ${index} (${expected})`);
    }
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

// Clips are cropped and scaled in the source's YUV format before RGBA. A crop at an odd pixel
// must still land exactly, and a contain fit must still show the canvas around the picture.
test("Video crop and contain fit keep exact geometry when scaled before RGBA", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "nami-clip-fit-"));
  try {
    // 64x32 black source with a 3 px white stripe starting at the odd column 21.
    execFileSync(binary("ffmpeg"), ["-v", "error", "-y", "-f", "lavfi", "-i", "color=c=black:s=64x32:r=30:d=1",
      "-vf", "drawbox=x=21:y=0:w=3:h=32:color=white:t=fill", "-c:v", "libx264", "-qp", "0", "-pix_fmt", "yuv420p", path.join(root, "stripe.mp4")]);
    const p = createProject("Clip fit");
    p.canvas = { ...p.canvas, width: 32, height: 64, fps: 30, background: "#808080", backdrop: "solid" };
    p.assets = [{ id: "s", name: "stripe.mp4", path: "stripe.mp4", kind: "video", hasAudio: false, duration: 1_000_000, width: 64, height: 32 } as any];
    const clip = { id: "clip", name: "Stripe", assetId: "s", trackId: p.tracks[0].id, start: 0, in: 0, duration: 1_000_000, speed: 1, volume: 0, muted: true, rect: { x: 0, y: 0, width: 1, height: 1 } };
    // Crop starts at the stripe: x 21/64, width 32/64 → a 32x32 picture, contained in 32x64.
    p.clips = [{ ...clip, fit: "contain", crop: { x: 21 / 64, y: 0, width: 0.5, height: 1 } } as any];
    const range = { start: 0, end: 100_000 }, W = 32, H = 64, frameBytes = W * H * 1.5;
    const chunks: Buffer[] = [];
    const destination = new Writable({ write(chunk, _e, next) { chunks.push(Buffer.from(chunk)); next(); } });
    await exportProject(p, root, () => {}, { output: path.join(root, "unused"), losslessVideoOnly: true, videoStream: destination, range });
    destination.end();
    const y = Buffer.concat(chunks).subarray(0, W * H), at = (x: number, row: number) => y[row * W + x];
    // Picture rows 16..47: stripe in columns 0..2, black from column 4.
    for (const x of [0, 1, 2]) assert.ok(at(x, 32) > 200, `column ${x} should be stripe, luma ${at(x, 32)}`);
    for (const x of [4, 10, 31]) assert.ok(at(x, 32) < 40, `column ${x} should be black, luma ${at(x, 32)}`);
    // Contain bands above and below show the grey canvas, not black.
    for (const row of [2, 61]) assert.ok(Math.abs(at(16, row) - 126) < 12, `row ${row} should be canvas grey, luma ${at(16, row)}`);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

// Computed layouts draw each picture in pieces (one per frame while gliding) with a shadow
// overlay. A frame exactly on a section start must still show the pictures: it was exported
// as bare background (float rounding of t at the boundary, and a shadow input that ended early).
test("Pictures stay visible on the exact frame a layout section and its glide begin", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "nami-glide-edge-"));
  try {
    for (const [name, color, rate] of [["screen", "red", "30"], ["camera", "blue", "30000/1001"]])
      execFileSync(binary("ffmpeg"), ["-v", "error", "-y", "-f", "lavfi", "-i", `color=c=${color}:s=160x96:r=${rate}:d=5`, "-c:v", "libx264", "-pix_fmt", "yuv420p", path.join(root, name + ".mp4")]);
    let p = createProject("Glide edge");
    p = apply(p, { type: "import", assets: (["screen", "camera"] as const).map((id) => ({ id, name: id + ".mp4", kind: "video" as const, path: id + ".mp4", duration: 5_000_000, width: 160, height: 96, hasAudio: false })) }, 0);
    p = apply(p, { type: "canvas", value: { width: 192, height: 108, fps: 30, background: "#000000" } } as any, p.revision);
    p = apply(p, { type: "layoutAdd", layout: { start: 0, duration: 2_200_000, kind: "bubble" } } as any, p.revision);
    p = apply(p, { type: "layoutAdd", layout: { start: 2_200_000, duration: 2_200_000, kind: "side" } } as any, p.revision);
    p = apply(p, { type: "layoutAdd", layout: { start: 4_400_000, duration: 600_000, kind: "camera" } } as any, p.revision);
    const frameBytes = 192 * 108 * 1.5, at = (raw: Buffer, i: number) => raw[i * frameBytes + 54 * 192 + 58];
    // Ranges as export blocks: each holds a section start on a frame (2.2 s and 4.4 s).
    for (const range of [{ start: 2_100_000, end: 2_300_000 }, { start: 4_300_000, end: 4_500_000 }]) {
      const chunks: Buffer[] = [];
      const destination = new Writable({ write(chunk, _e, next) { chunks.push(Buffer.from(chunk)); next(); } });
      await exportProject(p, root, () => {}, { output: path.join(root, "unused"), losslessVideoOnly: true, videoStream: destination, range });
      destination.end();
      const raw = Buffer.concat(chunks);
      // The screen (red, luma ~81) covers the probe point up to and including the section start.
      for (let i = 0; i <= 3; i++)
        assert.ok(at(raw, i) > 60, `${((range.start + (i * 1e6) / 30) / 1e6).toFixed(4)} s shows background only: luma ${at(raw, i)}`);
    }
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
