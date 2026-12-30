import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm, mkdir, writeFile, readFile } from "node:fs/promises";
import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import path from "node:path";
import { Writable } from "node:stream";
import { apply, createProject, type Asset, type Project } from "../packages/project-core/index";
import { binary } from "../packages/project-core/store";
import { exportFrameCount, frameTime } from "../packages/project-core/frames";
import { evaluatedClip } from "../packages/project-core/layouts";
import { setCursorTrack, timelineCursor } from "../packages/project-core/zooms";
import { exportProject } from "../packages/motion/export";
import { planZoomPiece } from "../packages/motion/export-zoom";

const SW = 640, SH = 400, W = 320, H = 200;
const MARK = { x: 476, y: 96, size: 16 }; // a white square in the source picture
const us = (s: number) => Math.round(s * 1e6);

async function fixture(cursor = false, prefix = "nami-zoom-") {
  const root = await mkdtemp(path.join(tmpdir(), prefix));
  execFileSync(binary("ffmpeg"), ["-v", "error", "-y", "-f", "lavfi", "-i", `color=c=black:s=${SW}x${SH}:r=30:d=3`,
    "-vf", `drawbox=x=${MARK.x}:y=${MARK.y}:w=${MARK.size}:h=${MARK.size}:color=white:t=fill`, "-c:v", "libx264", "-pix_fmt", "yuv420p", "-g", "15", path.join(root, "screen.mp4")]);
  let p = createProject("Zoom export");
  const screen: Asset = { id: "screen", name: "screen.mp4", path: "screen.mp4", kind: "video", duration: us(3), width: SW, height: SH, hasAudio: false, takeId: "t" };
  p = apply(p, { type: "import", assets: [screen], takeId: "t", ...(cursor ? { capture: { clock: "host", sources: [{ assetId: "screen", role: "screen", startOffset: 0 }], cursor: { path: "cursor.json", version: 2, baked: false } } } : {}) } as any, p.revision);
  p = apply(p, { type: "canvas", value: { width: W, height: H, fps: 30, background: "#000000", backdrop: "solid", wallpaperSet: null, gradient: null, wallpaperId: null } }, p.revision);
  if (cursor) {
    const moves = [];
    for (let i = 0; i <= 180; i++) moves.push({ t: us(i / 60), x: 0.2 + 0.4 * (i / 180), y: 0.7 });
    await writeFile(path.join(root, "cursor.json"), JSON.stringify({ version: 2, baked: false, area: { x: 0, y: 0, width: SW / 2, height: SH / 2 }, moves, clicks: [], keys: [], cursors: [{ id: 1, type: "arrow" }], cursorChanges: [{ t: 0, id: 1 }] }));
  }
  return { root, p };
}
async function frames(p: Project, root: string, range = { start: 0, end: us(3) }) {
  const chunks: Buffer[] = [];
  const destination = new Writable({ write(chunk, _e, next) { chunks.push(Buffer.from(chunk)); next(); } });
  await exportProject(p, root, () => {}, { output: path.join(root, "unused"), losslessVideoOnly: true, videoStream: destination, range });
  destination.end();
  const all = Buffer.concat(chunks), size = W * H * 1.5, out: Buffer[] = [];
  for (let i = 0; i + size <= all.length; i += size) out.push(all.subarray(i, i + W * H)); // luma plane
  return out;
}
function centroid(frame: Buffer, threshold = 128) {
  let sx = 0, sy = 0, n = 0;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (frame[y * W + x] > threshold) { sx += x; sy += y; n++; }
  return n ? { x: sx / n + 0.5, y: sy / n + 0.5, n } : null;
}

test("Export zoom: every frame's geometry matches the shared evaluator within 1 px, sharp from the full-res source", async () => {
  const { root, p: base } = await fixture(false, "Director's cut, 東京-");
  try {
    const p = apply(base, { type: "zoomAdd", zoom: { assetId: "screen", start: us(0.8), end: us(2.2), level: 2, focus: { kind: "point", x: 0.7, y: 0.3 }, animation: "smooth" } }, base.revision);
    const out = await frames(p, root);
    assert.equal(out.length, exportFrameCount({ start: 0, end: us(3) }, 30));
    let worst = 0;
    for (let i = 0; i < out.length; i++) {
      const t = frameTime({ start: 0, end: us(3) }, 30, i), crop = evaluatedClip(p, p.clips[0], t).crop || { x: 0, y: 0, width: 1, height: 1 };
      const sx = (MARK.x + MARK.size / 2) / SW, sy = (MARK.y + MARK.size / 2) / SH;
      const want = { x: ((sx - crop.x) / crop.width) * W, y: ((sy - crop.y) / crop.height) * H };
      const got = centroid(out[i])!;
      worst = Math.max(worst, Math.abs(got.x - want.x), Math.abs(got.y - want.y));
    }
    // Crop offsets are whole source pixels (½ output px at 2× here) plus the centroid's own rounding.
    assert(worst <= 1.05, `worst ${worst.toFixed(3)} px`);
    // At 2× the marker covers 4× the pixels it covers unzoomed: read from the source, not upscaled.
    const flat = centroid(out[5])!, zoomed = centroid(out[60])!;
    assert(zoomed.n > flat.n * 3.2, `${flat.n} → ${zoomed.n}`);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("Export zoom graph: +1 input at most, identical filter text at 30 and 120 fps, small command files", async () => {
  const { root, p: base } = await fixture(true);
  try {
    const p = apply(base, { type: "zoomAdd", zoom: { assetId: "screen", start: us(0.5), end: us(2.5), level: 2, focus: { kind: "cursor" }, animation: "smooth" } }, base.revision);
    const { useCursorTracks } = await import("../packages/project-core/cursor-file");
    await useCursorTracks(p, root);
    const graph = async (fps: number) => {
      const cache = path.join(root, "cache-" + fps);
      await mkdir(cache, { recursive: true });
      const plan = (await planZoomPiece({ p, clip: p.clips[0], base: undefined, start: 0, end: us(3), offset: 0, fps, source: { width: SW, height: SH }, cache }))!;
      const text = plan.filters("1:v", 2, "t", "trim=start=0", { width: W, height: H }, "cover").join(";");
      const files = [...text.matchAll(/f='([^']+)'/g)].map((m) => m[1].replace(/\\:/g, ":"));
      const bytes = (await Promise.all(files.map((f) => readFile(f)))).reduce((n, b) => n + b.length, 0);
      return { plan, text: text.replace(/f='[^']+'/g, "f=FILE").replace(/fps=\d+/g, "fps=N").replace(/settb=1\/\d+,loop=loop=\d+/g, "LOOP").replace(/setpts=N\+\d+/g, "setpts=N+K"), bytes, frames: 3 * fps };
    };
    const a = await graph(30), b = await graph(120);
    assert(a.plan.atlas && b.plan.atlas, "one atlas input when the cursor is drawn");
    assert.equal(a.text, b.text, "graph text does not grow with frames or fps");
    assert(b.bytes / b.frames <= 150, `${(b.bytes / b.frames).toFixed(0)} B/frame`);
  } finally {
    setCursorTrack("screen", undefined);
    await rm(root, { recursive: true, force: true });
  }
});

test("Export cursor: drawn where the evaluator puts it, in source pixels", async () => {
  const { root, p } = await fixture(true, "Director's cut, 東京-");
  try {
    const out = await frames(p, root);
    const { useCursorTracks } = await import("../packages/project-core/cursor-file");
    await useCursorTracks(p, root);
    for (const i of [10, 45, 80]) {
      const t = frameTime({ start: 0, end: us(3) }, 30, i), f = timelineCursor(p, p.clips[0], t)!;
      const hx = f.x * W, hy = f.y * H;
      // The arrow's dark body sits right of and below its hotspot; the frame is black elsewhere except the marker.
      let minX = W, minY = H, n = 0;
      for (let y = Math.floor(H * 0.5); y < H; y++) for (let x = 0; x < W; x++) if (out[i][y * W + x] > 60) { minX = Math.min(minX, x); minY = Math.min(minY, y); n++; }
      assert(n > 10, "cursor drawn");
      // The white outline (0.8 of a 32-point box) reaches ~2 px left/up of the hotspot.
      assert(Math.abs(minX - hx) <= 3 && Math.abs(minY - hy) <= 3, `frame ${i}: outline starts at ${minX},${minY}, hotspot ${hx.toFixed(1)},${hy.toFixed(1)}`);
    }
  } finally {
    setCursorTrack("screen", undefined);
    await rm(root, { recursive: true, force: true });
  }
});
