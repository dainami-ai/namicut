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
import { exportProject, type SourceFrameIndex } from "../packages/motion/export";

// The source-frame rule: export frame i (at range.start + i/fps) shows, for a video clip, the
// newest source frame that has started by in + (t - clip.start) × speed, counting a frame that starts up to
// SOURCE_FRAME_SLACK later — what the preview player shows at that time. It must not depend on where blocks start.
const W = 32, H = 16;
const sources: [string, string, string[]][] = [
  ["29.97", "30000/1001", []],
  ["25", "25", []],
  ["60", "60", []],
  ["59.94", "60000/1001", []],
  // Phone-like jitter (0/4/8 ms) and a 0.4 s freeze, like a screen recording.
  ["uneven", "30", ["-vf", "settb=1/90000,setpts='N*3000+mod(N,3)*360+if(gt(N,40),36000,0)'", "-fps_mode", "passthrough", "-enc_time_base", "1/90000", "-video_track_timescale", "90000"]],
];
for (const [name, rate, timing] of sources)
  test(`Video clips show the source frame that has started, whatever the block layout (${name} fps source)`, async () => {
    const root = await mkdtemp(path.join(tmpdir(), "nami-source-frames-"));
    try {
      const file = path.join(root, "counter.mp4");
      // Frame number n is drawn as two luma patches: 16 + 4·(n mod 50) and 16 + 4·⌊n/50⌋.
      const vf = "geq=lum='if(lt(X,16),16+4*mod(N,50),16+4*floor(N/50))':cb=128:cr=128";
      const extra = timing[0] === "-vf" ? ["-vf", `${vf},${timing[1]}`, ...timing.slice(2)] : ["-vf", vf, ...timing];
      execFileSync(binary("ffmpeg"), ["-v", "error", "-y", "-f", "lavfi", "-i", `nullsrc=s=${W}x${H}:r=${rate}:d=4`, ...extra,
        "-c:v", "libx264", "-qp", "0", "-pix_fmt", "yuv420p", "-g", "24", file]);
      const starts = execFileSync(binary("ffprobe"), ["-v", "error", "-select_streams", "v:0", "-show_entries", "packet=pts_time", "-of", "csv=p=0", file])
        .toString().split("\n").filter(Boolean).map(Number).sort((a, b) => a - b);
      const showing = (s: number) => { let k = -1; for (let j = 0; j < starts.length; j++) if (starts[j] <= s + SOURCE_FRAME_SLACK / 1e6) k = j; else break; return k; };
      for (const speed of [1, 1.5]) {
        const p = createProject("Source frames");
        p.canvas = { ...p.canvas, width: W, height: H, fps: 30, background: "#000000", backdrop: "solid" };
        p.assets = [{ id: "v", name: "counter.mp4", path: "counter.mp4", kind: "video", hasAudio: false, duration: 3_900_000, width: W, height: H } as any];
        // Odd start and in-point, so source frames fall between export frames.
        const clip = { id: "c", name: "C", assetId: "v", trackId: p.tracks[0].id, start: 123_457, in: 987_653, duration: 1_300_000, speed, volume: 0, muted: true, fit: "cover", rect: { x: 0, y: 0, width: 1, height: 1 } } as any;
        p.clips = [clip];
        const range = { start: 0, end: clip.start + clip.duration }, frames = exportFrameCount(range, 30);
        // One block, 7-frame blocks, and single frames (how agent review frames are drawn).
        for (const size of name === "29.97" ? [frames, 7, 1] : [frames, 7]) {
          // Exports share one frame index across blocks; single agent frames look up a short span.
          const chunks: Buffer[] = [], sourceFrames: SourceFrameIndex | undefined = size > 1 ? new Map() : undefined;
          for (let frame = 0; frame < frames; frame += size) {
            const dest = new Writable({ write(c, _e, next) { chunks.push(Buffer.from(c)); next(); } });
            await exportProject(p, root, () => {}, { output: path.join(root, "unused"), losslessVideoOnly: true, videoStream: dest,
              videoFrames: Math.min(size, frames - frame), sourceFrames, range: { start: frameTime(range, 30, frame), end: Math.min(range.end, frameTime(range, 30, frame + size)) } });
            dest.end();
          }
          const raw = Buffer.concat(chunks), bytes = W * H * 1.5;
          assert.equal(raw.length, frames * bytes);
          for (let i = 0; i < frames; i++) {
            const t = frameTime(range, 30, i);
            if (t < clip.start) continue;
            const expected = showing((clip.in + Math.round((t - clip.start) * speed)) / 1e6);
            const lo = raw[i * bytes + 8 * W + 8], hi = raw[i * bytes + 8 * W + 24];
            const got = Math.round((hi - 16) / 4) * 50 + Math.round((lo - 16) / 4);
            assert.equal(got, expected, `speed ${speed}, ${size}-frame blocks: export frame ${i} shows source frame ${got}, expected ${expected}`);
          }
        }
      }
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
