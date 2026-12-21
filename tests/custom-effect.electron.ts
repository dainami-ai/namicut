// Run with scripts/test-custom-effect.mjs (real Electron): custom effects and Adjust items draw the same pixels in
// the preview compositor, editor_frame (one-frame export) and a full export.
import { app, BrowserWindow } from "electron";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { Writable } from "node:stream";
import sharp from "sharp";
import { build } from "esbuild";
import { apply, createProject, fullRect, ticks, type Clip, type Project } from "../packages/project-core/index";
import { binary } from "../packages/project-core/store";
import { exportProject } from "../packages/motion/export";
import { frameRange } from "../packages/export/frame";
import { exportFrameCount } from "../packages/project-core/frames";
import { playbackBands } from "../packages/project-core/playback-model";
import { buildChunk, tablePlan } from "../apps/desktop/renderer/engine/layer-table";

const W = 192, H = 108, FPS = 30, FRAME = 15;
const OUT = process.env.STEP5_FRAMES;
const RIPPLE = `uniform float amount; // @param 0..0.1 = 0.02
uniform float speed; // @param 0..10 = 3
vec4 effect(vec2 uv) {
  return texture(image, uv + vec2(sin(uv.y * 40.0 + time * speed) * amount, 0.0));
}`;
const BAD = `vec4 effect(vec2 uv) { return texture(image, uv) + nope; }`;
const TINT = `uniform float strength; // @param 0..1 = 1
vec4 effect(vec2 uv) {
  vec4 c = texture(image, uv + vec2(0.0, sin(uv.x * 30.0) * 0.03));
  return vec4(mix(c.rgb, vec3(1.0) - c.rgb, strength * step(0.5, uv.y)), c.a);
}`;

/** A still with stripes and gradients (RGBA, rows top first), and a lossless 2 s video of it. */
function source() {
  const px = Buffer.alloc(W * H * 4);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const i = (y * W + x) * 4;
    px[i] = Math.round((x / W) * 255); px[i + 1] = Math.round((y / H) * 255); px[i + 2] = x % 16 < 8 ? 230 : 30; px[i + 3] = 255;
  }
  return px;
}
const rgbOf = (yuv: Buffer) => execFileSync(binary("ffmpeg"), ["-v", "error", "-f", "rawvideo", "-pix_fmt", "yuv420p", "-s", `${W}x${H}`, "-i", "-", "-pix_fmt", "rgba", "-f", "rawvideo", "-"], { input: yuv });
/** The preview through the export's own yuv420p step, so only the drawing is compared. */
const viaYuv = (rgba: Buffer) => rgbOf(execFileSync(binary("ffmpeg"), ["-v", "error", "-f", "rawvideo", "-pix_fmt", "rgba", "-s", `${W}x${H}`, "-i", "-", "-pix_fmt", "yuv420p", "-f", "rawvideo", "-"], { input: rgba }));
const diff = (a: Uint8Array, b: Uint8Array) => { let e = 0, n = 0; for (let i = 0; i < a.length; i += 4) for (let k = 0; k < 3; k++) { e += Math.abs(a[i + k] - b[i + k]); n++; } return e / n; };
const png = (px: Uint8Array, name: string) => OUT ? sharp(Buffer.from(px), { raw: { width: W, height: H, channels: 4 } }).png().toFile(path.join(OUT, name)) : null;

function scene(file: string, effects: Clip["effects"]): Project {
  const p = createProject("Custom");
  p.canvas = { ...p.canvas, width: W, height: H, fps: FPS, background: "#000000", backdrop: "solid" };
  p.assets = [{ id: "src", name: "src.mov", path: file, kind: "video", hasAudio: false, duration: ticks(2), width: W, height: H } as any];
  p.clips = [{ id: "c", name: "Clip", assetId: "src", trackId: "video", start: 0, in: 0, duration: ticks(1), speed: 1, volume: 0, muted: true, fit: "cover", rect: fullRect(), ...(effects ? { effects } : {}) } as Clip];
  return p;
}
async function exportFrames(p: Project, root: string, range: { start: number; end: number }, one = false) {
  const chunks: Buffer[] = [];
  const out = new Writable({ write(c, _e, next) { chunks.push(Buffer.from(c)); next(); } });
  await exportProject(p, root, () => {}, { output: path.join(root, "unused"), losslessVideoOnly: true, videoStream: out, range, ...(one ? { videoFrames: 1 } : {}) });
  const raw = Buffer.concat(chunks), size = W * H * 1.5;
  assert.equal(raw.length, exportFrameCount(range, FPS) * size);
  return (k: number) => rgbOf(raw.subarray(k * size, (k + 1) * size));
}
async function preview(win: BrowserWindow, p: Project, px: Buffer, frame: number) {
  const lanes = playbackBands(p).flat();
  const chunk = buildChunk(p, lanes, tablePlan(p, lanes), frame, 1, 1, (id) => id);
  const r = await win.webContents.executeJavaScript(`previewFrame(${JSON.stringify({ width: W, height: H, records: [...chunk.data], customs: chunk.customs, prior: chunk.prior, lanes: lanes.length, source: px.toString("base64") })})`);
  return { pixels: Buffer.from(r.pixels, "base64"), errors: r.errors as string[] };
}

app.on("window-all-closed", () => {});
app.whenReady().then(async () => {
  const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "namicut-custom-")));
  try {
    const px = source();
    await sharp(px, { raw: { width: W, height: H, channels: 4 } }).png().toFile(path.join(root, "src.png"));
    execFileSync(binary("ffmpeg"), ["-v", "error", "-loop", "1", "-i", path.join(root, "src.png"), "-t", "2", "-r", String(FPS), "-c:v", "png", "-pix_fmt", "rgb24", path.join(root, "src.mov")]);
    await build({ entryPoints: ["tests/custom-effect.page.ts"], bundle: true, format: "iife", platform: "browser", outfile: path.join(root, "page.js") });
    await fs.writeFile(path.join(root, "page.html"), `<!doctype html><script src="page.js"></script>`);
    const win = new BrowserWindow({ show: false, webPreferences: { sandbox: true, contextIsolation: true, backgroundThrottling: false } });
    await win.loadFile(path.join(root, "page.html"));
    const at = Math.round((FRAME * 1e6) / FPS);

    // 1. Heat ripple with 2 params: preview = editor_frame = export.
    const ripple = scene("src.mov", [{ id: "fx", type: "custom", from: 0, to: ticks(1), params: { amount: 0.05, speed: 4 }, code: RIPPLE }]);
    const shown = await preview(win, ripple, px, FRAME);
    assert.deepEqual(shown.errors, []);
    const frame = (await exportFrames(ripple, root, frameRange(ripple, at), true))(0);
    const full = (await exportFrames(ripple, root, { start: 0, end: ticks(1) }))(FRAME);
    const plain = (await preview(win, scene("src.mov", undefined), px, FRAME)).pixels;
    await Promise.all([png(shown.pixels, "ripple-preview.png"), png(frame, "ripple-editor-frame.png"), png(full, "ripple-export.png")]);
    console.log("ripple: preview vs editor_frame", diff(viaYuv(shown.pixels), frame).toFixed(2), "vs export", diff(viaYuv(shown.pixels), full).toFixed(2), "vs no effect", diff(shown.pixels, plain).toFixed(2));
    assert.ok(diff(shown.pixels, plain) > 10, "the ripple changes the picture");
    assert.ok(diff(viaYuv(shown.pixels), frame) < 4, "preview = editor_frame");
    assert.ok(diff(frame, full) < 1, "editor_frame = export");

    // The real frame worker runs as plain Node, with no Electron BrowserWindow API.
    const sourcePath = path.join(root, "src.mov"), { size, mtimeMs } = await fs.stat(sourcePath);
    const request = path.join(root, "frame-request.json"), output = path.join(root, "worker.png");
    await fs.writeFile(request, JSON.stringify({
      project: ripple, files: [{ source: sourcePath, target: "src.mov", size, mtimeMs }],
      root: path.join(root, "frame"), time: at, output, cacheRoot: path.join(root, "cache"), sourceCache: path.join(root, "sources"),
    }));
    execFileSync(process.execPath, ["dist/frame-worker.cjs", "--namicut-frame-worker", request],
      { env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" }, timeout: 60_000 });
    const worker = await sharp(output).ensureAlpha().raw().toBuffer();
    assert.ok(diff(worker, full) < 1, "plain Node frame worker matches the full export");

    // The same timed shader on a still must not fall back to the unmodified image.
    const still = structuredClone(ripple);
    still.assets[0].kind = "image";
    still.assets[0].path = "src.png";
    const imageFrame = (await exportFrames(still, root, frameRange(still, at), true))(0);
    assert.ok(diff(frame, imageFrame) < 1, "shaded image matches shaded video");
    await png(plain, "ripple-before.png");

    const stack = scene("src.mov", [
      { id: "a", type: "custom", from: 0, to: ticks(1), params: { amount: 0.05, speed: 4 }, code: RIPPLE },
      { id: "b", type: "custom", from: 0, to: ticks(1), params: { strength: 1 }, code: TINT },
    ]);
    const multi = await preview(win, stack, px, FRAME);
    const rendered = (await exportFrames(stack, root, frameRange(stack, at), true))(0);
    assert.deepEqual(multi.errors, []);
    assert.ok(diff(multi.pixels, shown.pixels) > 8, "second shader is visible");
    assert.ok(diff(viaYuv(multi.pixels), rendered) < 4, "stacked shaders match export");
    await Promise.all([png(multi.pixels, "stack-preview.png"), png(rendered, "stack-export.png")]);
    console.log("stacked shaders: preview vs export", diff(viaYuv(multi.pixels), rendered).toFixed(2));

    // 2. Bad shader code: the clip shows unchanged plus one error; export reports it.
    const bad = scene("src.mov", [{ id: "bad", type: "custom", from: 0, to: ticks(1), params: {}, code: BAD }]);
    const broken = await preview(win, bad, px, FRAME);
    assert.equal(broken.errors.length, 1);
    assert.match(broken.errors[0], /^Shader error: .*nope/);
    assert.ok(diff(broken.pixels, plain) < 0.5, "the clip shows unchanged");
    await assert.rejects(exportFrames(bad, root, frameRange(bad, at), true), /Shader error: .*nope/);
    console.log("bad code:", broken.errors[0]);

    // 3. Adjust item over the clip: preview = export.
    let adj = scene("src.mov", undefined);
    adj = apply(adj, { type: "adjustAdd", id: "adj", start: 0, duration: ticks(1), effects: [{ type: "custom", from: 0, to: ticks(1), params: { strength: 1 }, code: TINT }] }, adj.revision);
    const adjusted = await preview(win, adj, px, FRAME);
    assert.deepEqual(adjusted.errors, []);
    assert.ok(diff(multi.pixels, adjusted.pixels) > 5, "first shader is visible too");
    const adjFrame = (await exportFrames(adj, root, frameRange(adj, at), true))(0);
    await Promise.all([png(adjusted.pixels, "adjust-preview.png"), png(adjFrame, "adjust-export.png")]);
    console.log("adjust: preview vs export", diff(viaYuv(adjusted.pixels), adjFrame).toFixed(2), "vs no effect", diff(adjusted.pixels, plain).toFixed(2));
    assert.ok(diff(adjusted.pixels, plain) > 10, "the Adjust item changes what is below");
    assert.ok(diff(viaYuv(adjusted.pixels), adjFrame) < 4, "Adjust: preview = export");
    win.destroy();
    console.log("custom effect tests passed");
    app.exit(0);
  } catch (e) {
    console.error(e);
    app.exit(1);
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});
