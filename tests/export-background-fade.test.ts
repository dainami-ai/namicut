import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import path from "node:path";
import { Writable } from "node:stream";
import { apply, createProject, ticks, type Project } from "../packages/project-core/index";
import { binary } from "../packages/project-core/store";
import { frameTime } from "../packages/project-core/frames";
import { canvasFade } from "../packages/project-core/layouts";
import { exportProject } from "../packages/motion/export";

const W = 320, H = 180;
test("Export fades a gliding section's background with the preview's mix on every frame, also when a range starts mid-fade", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "nami-fade-"));
  try {
    execFileSync(binary("ffmpeg"), ["-v", "error", "-y", "-f", "lavfi", "-i", `color=c=gray:s=${W}x${H}:r=30:d=4`, "-c:v", "libx264", "-pix_fmt", "yuv420p", path.join(root, "screen.mp4")]);
    let p: Project = createProject("Fade");
    p = apply(p, { type: "import", assets: [{ id: "screen", name: "screen.mp4", path: "screen.mp4", kind: "video", duration: ticks(4), width: W, height: H, hasAudio: false }] } as any, p.revision);
    p = structuredClone(p);
    p.canvas = { ...p.canvas, width: W, height: H, fps: 30, background: "#000000", backdrop: "solid", wallpaperSet: null, gradient: null, wallpaperId: null };
    p.layoutStyle = { auto: true, padding: 0.2 };
    p.layouts = [{ id: "a", start: 0, duration: ticks(1.51), kind: "screen" }, { id: "b", start: ticks(1.51), duration: ticks(2.49), kind: "screen", background: "#ffffff" }] as any;
    const corner = async (range: { start: number; end: number }) => {
      const chunks: Buffer[] = [], to = new Writable({ write(chunk, _e, next) { chunks.push(Buffer.from(chunk)); next(); } });
      await exportProject(p, root, () => {}, { output: path.join(root, "unused"), losslessVideoOnly: true, videoStream: to, range });
      const all = Buffer.concat(chunks), size = W * H * 1.5;
      return Array.from({ length: all.length / size }, (_, i) => all[i * size + 3 * W + 3]);
    };
    for (const range of [{ start: 0, end: ticks(4) }, { start: ticks(1.9), end: ticks(3) }]) {
      const got = await corner(range);
      let worst = 0, mixed = 0;
      got.forEach((luma, i) => {
        const t = frameTime(range, 30, i), fade = canvasFade(p, t), white = fade ? fade.progress : t >= ticks(1.51) ? 1 : 0;
        if (fade) mixed++;
        worst = Math.max(worst, Math.abs(luma - (16 + 219 * white)));
      });
      assert.ok(mixed >= 10, `${mixed} mixed frames`);
      assert.ok(worst <= 3, `worst ${worst.toFixed(1)} of 219`);
    }
  } finally { await rm(root, { recursive: true, force: true }); }
});
