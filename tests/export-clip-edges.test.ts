import test from "node:test";
import assert from "node:assert/strict";
import { chmod, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import path from "node:path";
import { Writable } from "node:stream";
import { apply, createProject } from "../packages/project-core/index";
import { binary } from "../packages/project-core/store";
import { exportFrameCount } from "../packages/project-core/frames";
import { exportProject } from "../packages/motion/export";
import { evaluatedClip } from "../packages/project-core/layouts";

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

// A glide is drawn as one layer per picture with per-frame geometry. Drawing it as one layer per
// frame (each with its own shadow input) made one export block use gigabytes and stall.
test("Glides keep the export graph the same size at any frame rate, one layer per picture", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "nami-glide-graph-"));
  const ffmpeg = binary("ffmpeg"), saved = process.env.NAMI_FFMPEG, log = path.join(root, "args.txt");
  try {
    for (const [name, color] of [["screen", "red"], ["camera", "blue"]])
      execFileSync(ffmpeg, ["-v", "error", "-y", "-f", "lavfi", "-i", `color=c=${color}:s=160x96:r=30:d=4`, "-c:v", "libx264", "-pix_fmt", "yuv420p", path.join(root, name + ".mp4")]);
    let p = createProject("Glide graph");
    p = apply(p, { type: "import", assets: (["screen", "camera"] as const).map((id) => ({ id, name: id + ".mp4", kind: "video" as const, path: id + ".mp4", duration: 4_000_000, width: 160, height: 96, hasAudio: false })) }, 0);
    p = apply(p, { type: "canvas", value: { width: 192, height: 108, fps: 30, background: "#000000" } } as any, p.revision);
    for (const [start, kind] of [[0, "bubble"], [1_000_000, "side"], [2_000_000, "camera"], [3_000_000, "screen"]] as const)
      p = apply(p, { type: "layoutAdd", layout: { start, duration: 1_000_000, kind } } as any, p.revision);
    const wrapper = path.join(root, "ffmpeg.sh");
    await writeFile(wrapper, `#!/bin/sh\nprintf '%s\\n' "$@" -- >> '${log}'\nexec '${ffmpeg}' "$@"\n`);
    await chmod(wrapper, 0o755);
    process.env.NAMI_FFMPEG = wrapper;
    // Each FFmpeg run of the export: its input and filter counts.
    const graph = async (fps: number) => {
      await writeFile(log, "");
      const destination = new Writable({ write(_c, _e, next) { next(); } });
      await exportProject(p, root, () => {}, { output: path.join(root, "unused"), losslessVideoOnly: true, videoStream: destination, fps, range: { start: 0, end: 4_000_000 } });
      return (await readFile(log, "utf8")).split("\n--\n").filter((run) => run.includes("-filter_complex")).map((run) => {
        const args = run.split("\n");
        return { inputs: args.filter((a) => a === "-i").length, filters: args[args.indexOf("-filter_complex") + 1].split(";").length };
      });
    };
    const at30 = await graph(30), at120 = await graph(120);
    assert.deepEqual(at120, at30, "4× the frames, same graphs");
    assert.equal(at30.length, 4, "one run per layout section");
    // Per run: base + background + per picture: the glide (source, mask and shadow sequences) and the
    // fixed rest of the section (source, shape, shadow).
    for (const run of at30) assert.ok(run.inputs <= 1 + 1 + 2 * 6, `${run.inputs} inputs in one run`);
  } finally {
    if (saved === undefined) delete process.env.NAMI_FFMPEG;
    else process.env.NAMI_FFMPEG = saved;
    await rm(root, { recursive: true, force: true });
  }
});

// Every frame of a glide shows the picture exactly where the shared layout model puts it then,
// and the same source frame a fixed piece would show (the newest one already started).
test("Each glide frame draws the right source frame on that frame's computed box", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "nami-glide-box-"));
  try {
    // 25 fps source whose luma is 40 + 2 × its frame number.
    for (const name of ["screen", "camera"])
      execFileSync(binary("ffmpeg"), ["-v", "error", "-y", "-f", "lavfi", "-i", "nullsrc=s=160x96:r=25:d=4", "-vf", "geq=lum='40+N*2':cb=128:cr=128", "-c:v", "libx264", "-qp", "0", "-pix_fmt", "yuv420p", path.join(root, name + ".mp4")]);
    let p = createProject("Glide box");
    p = apply(p, { type: "import", assets: (["screen", "camera"] as const).map((id) => ({ id, name: id + ".mp4", kind: "video" as const, path: id + ".mp4", duration: 4_000_000, width: 160, height: 96, hasAudio: false })) }, 0);
    p = apply(p, { type: "canvas", value: { width: 384, height: 216, fps: 30, background: "#000000" } } as any, p.revision);
    p = apply(p, { type: "layoutAdd", layout: { start: 0, duration: 2_200_000, kind: "screen" } } as any, p.revision);
    p = apply(p, { type: "layoutAdd", layout: { start: 2_200_000, duration: 1_800_000, kind: "side" } } as any, p.revision);
    p.tracks.find((t) => t.id === "camera")!.hidden = true;
    const W = 384, H = 216, range = { start: 2_000_000, end: 3_200_000 }, frames = exportFrameCount(range, 30), frameBytes = W * H * 1.5;
    const chunks: Buffer[] = [];
    const destination = new Writable({ write(chunk, _e, next) { chunks.push(Buffer.from(chunk)); next(); } });
    await exportProject(p, root, () => {}, { output: path.join(root, "unused"), losslessVideoOnly: true, videoStream: destination, range });
    const raw = Buffer.concat(chunks), screen = p.clips.find((c) => c.trackId === "video")!;
    assert.equal(raw.length, frames * frameBytes);
    let moved = 0, last = "";
    for (let i = 0; i < frames; i++) {
      const t = range.start + Math.round((i * 1e6) / 30), r = evaluatedClip(p, screen, t).rect;
      const x = Math.round(r.x * W), y = Math.round(r.y * H),
        want = [x, y, x + Math.round(r.width * W) - 1, y + Math.round(r.height * H) - 1];
      let x0 = W, y0 = H, x1 = -1, y1 = -1;
      for (let y = 0; y < H; y++)
        for (let x = 0; x < W; x++)
          if (raw[i * frameBytes + y * W + x] > 50) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
      const got = [x0, y0, x1, y1];
      assert.ok(got.every((v, k) => Math.abs(v - want[k]) <= 1), `${(t / 1e6).toFixed(4)} s: picture at ${got}, layout says ${want}`);
      const centre = raw[i * frameBytes + Math.round((y0 + y1) / 2) * W + Math.round((x0 + x1) / 2)], source = Math.floor((t + 1) / 40_000);
      assert.ok(Math.abs(centre - (40 + 2 * source)) <= 1, `${(t / 1e6).toFixed(4)} s shows luma ${centre}, source frame ${source} is ${40 + 2 * source}`);
      if (String(want) !== last) moved++, (last = String(want));
    }
    assert.ok(moved > 10, `the picture moves through the glide (${moved} positions)`);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
