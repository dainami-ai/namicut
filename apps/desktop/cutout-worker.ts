import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { createReadStream, createWriteStream, promises as fs } from "node:fs";
import { arch, platform } from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import sharp from "sharp";
import { CUTOUT_ENCODE, CUTOUT_MODEL } from "../../packages/project-core/cutout";

/**
 * Make cut-out, in its own process (plain Node inside the NamiCut binary): reads the whole source at a constant
 * rate, runs the person model on each sampled frame and writes a see-through VP9 file. Progress lines on stdout.
 * Request: { source, output, modelDir, ffmpeg, width, height, rate, frames, inMatrix }.
 */
type Request = { source: string; output: string; modelDir: string; ffmpeg: string; width: number; height: number; rate: string; frames: number; fast?: boolean; inMatrix?: string };
const idx = process.argv.indexOf("--namicut-cutout-worker"), requestFile = process.argv[idx + 1];
const say = (v: unknown) => new Promise<void>((r) => process.stdout.write("NAMI_CUTOUT " + JSON.stringify(v) + "\n", () => r()));

async function sha256(file: string) {
  const h = createHash("sha256");
  await pipeline(createReadStream(file), h);
  return h.digest("hex");
}
/** The model file in the app data folder, fetched once and checked against its known size and checksum. */
async function model(dir: string) {
  const file = path.join(dir, CUTOUT_MODEL.name);
  const ok = async (f: string) => (await fs.stat(f).then((s) => s.size, () => 0)) === CUTOUT_MODEL.bytes && (await sha256(f)) === CUTOUT_MODEL.sha256;
  if (await ok(file)) return file;
  await fs.mkdir(dir, { recursive: true });
  await say({ stage: "model" });
  const part = file + ".part", res = await fetch(CUTOUT_MODEL.url, { redirect: "follow" });
  if (!res.ok || !res.body) throw new Error(`Couldn't download the person model (${res.status})`);
  let got = 0, last = 0;
  const body = Readable.fromWeb(res.body as any);
  body.on("data", (c: Buffer) => { got += c.length; if (got - last > 8e6) { last = got; void say({ stage: "model", progress: got / CUTOUT_MODEL.bytes }); } });
  await pipeline(body, createWriteStream(part));
  if (!(await ok(part))) { await fs.rm(part, { force: true }); throw new Error("The downloaded person model did not match its checksum"); }
  await fs.rename(part, file);
  return file;
}

async function main() {
  if (idx < 0 || !requestFile) throw new Error("Missing cut-out request");
  const q = JSON.parse(await fs.readFile(requestFile, "utf8")) as Request;
  const ort = require("onnxruntime-node") as typeof import("onnxruntime-node");
  const file = await model(q.modelDir);
  const providers = platform() === "darwin" && arch() === "arm64" ? ["coreml", "cpu"] : ["cpu"];
  const session = await ort.InferenceSession.create(file, { executionProviders: providers, graphOptimizationLevel: "all" })
    .catch(() => ort.InferenceSession.create(file, { executionProviders: ["cpu"] }));
  const S = CUTOUT_MODEL.inputSize, P = S * S, W = q.width, H = q.height, bytes = W * H * 3;
  const decoder = spawn(q.ffmpeg, ["-v", "error", "-i", q.source, "-an", "-sn",
    "-vf", `fps=${q.rate},scale=${W}:${H}:flags=bicubic${q.inMatrix ? `:in_color_matrix=${q.inMatrix}` : ""},format=rgb24`,
    "-frames:v", String(q.frames), "-f", "rawvideo", "-"], { stdio: ["ignore", "pipe", "pipe"] });
  const part = q.output.replace(/\.webm$/, ".part.webm");
  await fs.mkdir(path.dirname(q.output), { recursive: true });
  const encoder = spawn(q.ffmpeg, ["-v", "error", "-y", "-f", "rawvideo", "-pix_fmt", "rgba", "-s", `${W}x${H}`, "-r", q.rate, "-i", "-",
    "-vf", "setparams=color_primaries=bt709:color_trc=bt709:colorspace=bt709,scale=out_color_matrix=bt709:out_range=tv,format=yuva420p", ...CUTOUT_ENCODE, part], { stdio: ["pipe", "ignore", "pipe"] });
  let errors = "";
  decoder.stderr.on("data", (d) => (errors = (errors + d).slice(-2000)));
  encoder.stderr.on("data", (d) => (errors = (errors + d).slice(-2000)));
  const ended = (p: ReturnType<typeof spawn>) => new Promise<number>((r) => p.on("close", (c) => r(c ?? 1)));
  const decoded = ended(decoder), encoded = ended(encoder);
  let pending = Buffer.allocUnsafe(bytes), filled = 0, n = 0, lastSay = 0;
  const started = Date.now();
  /** One frame: person model on a small copy, mask scaled back, picture + mask as RGBA. */
  const segment = async (rgb: Buffer) => {
    const small = await sharp(rgb, { raw: { width: W, height: H, channels: 3 } }).resize(S, S, { kernel: "lanczos3", fit: "fill" }).raw().toBuffer();
    let max = 1;
    for (let i = 0; i < small.length; i++) if (small[i] > max) max = small[i];
    const input = new Float32Array(3 * P);
    for (let i = 0; i < P; i++)
      for (let k = 0; k < 3; k++) input[k * P + i] = (small[i * 3 + k] / max - CUTOUT_MODEL.mean[k]) / CUTOUT_MODEL.std[k];
    const out = await session.run({ [session.inputNames[0]]: new ort.Tensor("float32", input, [1, 3, S, S]) }, [session.outputNames[0]]);
    const d = out[session.outputNames[0]].data as Float32Array;
    let lo = Infinity, hi = -Infinity;
    for (let i = 0; i < P; i++) { if (d[i] < lo) lo = d[i]; if (d[i] > hi) hi = d[i]; }
    const mask = Buffer.alloc(P), span = hi - lo || 1;
    for (let i = 0; i < P; i++) mask[i] = Math.round(((d[i] - lo) / span) * 255);
    // One channel out (sharp would otherwise widen a grey picture to three).
    const full = await sharp(mask, { raw: { width: S, height: S, channels: 1 } }).resize(W, H, { kernel: "lanczos3", fit: "fill" }).toColourspace("b-w").extractChannel(0).raw().toBuffer();
    if (full.length !== W * H) throw new Error("Unexpected mask size");
    return full;
  };
  // Fast mode reuses only the matte. Every RGB frame keeps its original timestamp.
  const composite = async (rgb: Buffer, matte: Promise<Buffer>) => {
    const full = await matte;
    const rgba = Buffer.allocUnsafe(W * H * 4);
    for (let i = 0, j = 0; i < W * H; i++, j += 4) { rgba[j] = rgb[i * 3]; rgba[j + 1] = rgb[i * 3 + 1]; rgba[j + 2] = rgb[i * 3 + 2]; rgba[j + 3] = full[i]; }
    return rgba;
  };
  const write = async (rgba: Buffer) => {
    if (!encoder.stdin!.write(rgba)) await new Promise((r) => encoder.stdin!.once("drain", r));
    n++;
    if (Date.now() - lastSay > 500) { lastSay = Date.now(); await say({ stage: "frames", progress: Math.min(0.99, n / q.frames), frames: n }); }
  };
  // Two frames in flight: the next frame is prepared while the model runs, written in order.
  const inflight: Promise<Buffer>[] = [];
  let matte: Promise<Buffer> | undefined, index = 0;
  for await (const chunk of decoder.stdout as AsyncIterable<Buffer>) {
    for (let offset = 0; offset < chunk.length;) {
      const copied = chunk.copy(pending, filled, offset, offset + bytes - filled);
      offset += copied;
      filled += copied;
      if (filled < bytes) continue;
      const rgb = pending;
      pending = Buffer.allocUnsafe(bytes);
      filled = 0;
      if (!matte || !q.fast || index % 3 === 0) matte = segment(rgb);
      index++;
      const job = composite(rgb, matte);
      job.catch(() => {});
      inflight.push(job);
      if (inflight.length >= 2) await write(await inflight.shift()!);
    }
  }
  while (inflight.length) await write(await inflight.shift()!);
  encoder.stdin!.end();
  const [dc, ec] = await Promise.all([decoded, encoded]);
  if (dc || ec || !n) { await fs.rm(part, { force: true }); throw new Error(`Couldn't make the cut-out: ${errors.trim().split("\n").pop() || "no frames"}`); }
  await fs.rename(part, q.output);
  await say({ done: true, frames: n, seconds: (Date.now() - started) / 1000, provider: providers[0] });
}
main().then(() => process.exit(0), async (e) => { await say({ error: String(e?.message || e) }); process.exit(1); });
