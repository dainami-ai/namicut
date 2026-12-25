import { runCutoutPipes, writeCutoutFile, writeCutoutVideo } from "./cutout-job";
import { createHash } from "node:crypto";
import { createReadStream, createWriteStream, promises as fs } from "node:fs";
import { arch, platform } from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import sharp from "sharp";
import { CUTOUT_ENCODE, CUTOUT_MODEL, stabilizeMatte, refineMatte, matteHistory, matteQuality, combineMattes } from "../../packages/project-core/cutout";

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
  await writeCutoutFile(file, async (part) => {
    const res = await fetch(CUTOUT_MODEL.url, { redirect: "follow" });
    if (!res.ok || !res.body) throw new Error(`Couldn't download the person model (${res.status})`);
    let got = 0, last = 0;
    const body = Readable.fromWeb(res.body as any);
    body.on("data", (c: Buffer) => { got += c.length; if (got - last > 8e6) { last = got; void say({ stage: "model", progress: got / CUTOUT_MODEL.bytes }); } });
    await pipeline(body, createWriteStream(part));
    if (!(await ok(part))) throw new Error("The downloaded person model did not match its checksum");
  });
  return file;
}

async function main() {
  if (idx < 0 || !requestFile) throw new Error("Missing cut-out request");
  const q = JSON.parse(await fs.readFile(requestFile, "utf8")) as Request;
  const ort = require("onnxruntime-node") as typeof import("onnxruntime-node");
  const file = await model(q.modelDir);
  const providers = platform() === "darwin" && arch() === "arm64" ? ["coreml", "cpu"] : ["cpu"];
  const createSession = () => ort.InferenceSession.create(file, { executionProviders: providers, graphOptimizationLevel: "all" })
    .catch(() => ort.InferenceSession.create(file, { executionProviders: ["cpu"] }));
  let n = 0;
  let started = 0;
  await writeCutoutVideo(q.output, createSession, async (part, session, inflight) => {
    started = Date.now();
    n = await render(q, part, ort, session, inflight);
  });
  await say({ done: true, frames: n, seconds: (Date.now() - started) / 1000, provider: providers[0] });
}

async function render(q: Request, part: string, ort: typeof import("onnxruntime-node"),
  session: import("onnxruntime-node").InferenceSession, inflight: Promise<Buffer>[]) {
  const S = CUTOUT_MODEL.inputSize, P = S * S, W = q.width, H = q.height, bytes = W * H * 3;
  const decode = ["-v", "error", "-i", q.source, "-an", "-sn",
    "-vf", `fps=${q.rate},scale=${W}:${H}:flags=bicubic${q.inMatrix ? `:in_color_matrix=${q.inMatrix}` : ""},format=rgb24`,
    "-frames:v", String(q.frames), "-f", "rawvideo", "-"];
  const encode = ["-v", "error", "-y", "-f", "rawvideo", "-pix_fmt", "rgba", "-s", `${W}x${H}`, "-r", q.rate, "-i", "-",
    "-vf", "setparams=color_primaries=bt709:color_trc=bt709:colorspace=bt709,scale=out_color_matrix=bt709:out_range=tv,format=yuva420p", ...CUTOUT_ENCODE, part];
  let pending = Buffer.allocUnsafe(bytes), filled = 0, n = 0, lastSay = 0;
  /** One frame: person model on a small copy, mask scaled back, picture + mask as RGBA. */
  let priorShare:number|undefined;
  const stabilize = q.fast ? undefined : matteHistory(S);
  const segment = async (rgb: Buffer) => {
    const small = await sharp(rgb, { raw: { width: W, height: H, channels: 3 } }).resize(S, S, { kernel: "lanczos3", fit: "fill" }).raw().toBuffer();
    let max = 1;
    for (let i = 0; i < small.length; i++) if (small[i] > max) max = small[i];
    const input = new Float32Array(3 * P);
    for (let i = 0; i < P; i++)
      for (let k = 0; k < 3; k++) input[k * P + i] = (small[i * 3 + k] / max - CUTOUT_MODEL.mean[k]) / CUTOUT_MODEL.std[k];
    const predict=async(flip:boolean)=>{
      const mirror=(i:number)=>i+S-1-2*(i%S);
      const data=flip?input.map((_,i)=>input[mirror(i)]):input;
      const out=await session.run({[session.inputNames[0]]:new ort.Tensor("float32",data,[1,3,S,S])},[session.outputNames[0]]);
      const d=out[session.outputNames[0]].data as Float32Array;
      let lo=Infinity,hi=-Infinity;
      for(const value of d){lo=Math.min(lo,value);hi=Math.max(hi,value);}
      const result=Buffer.alloc(P),span=hi-lo||1;
      for(let i=0;i<P;i++) result[i]=Math.round((d[flip?mirror(i):i]-lo)*255/span);
      return result;
    };
    const mask=await predict(false);
    if(stabilize){
      if(matteQuality(mask,priorShare).retry) combineMattes(mask,await predict(true),priorShare);
      priorShare=matteQuality(mask).share;
      stabilize(mask, small);
    }
    // One channel out (sharp would otherwise widen a grey picture to three).
    const full = await sharp(mask, { raw: { width: S, height: S, channels: 1 } }).resize(W, H, { kernel: "lanczos3", fit: "fill" }).toColourspace("b-w").extractChannel(0).raw().toBuffer();
    if (full.length !== W * H) throw new Error("Unexpected mask size");
    if (!q.fast) refineMatte(full, rgb, W, H, mask, small, S);
    return full;
  };
  // Fast mode reuses only the matte. Every RGB frame keeps its original timestamp.
  const composite = async (rgb: Buffer, matte: Promise<Buffer>) => {
    const full = await matte;
    const rgba = Buffer.allocUnsafe(W * H * 4);
    for (let i = 0, j = 0; i < W * H; i++, j += 4) { rgba[j] = rgb[i * 3]; rgba[j + 1] = rgb[i * 3 + 1]; rgba[j + 2] = rgb[i * 3 + 2]; rgba[j + 3] = full[i]; }
    return rgba;
  };
  await runCutoutPipes(q.ffmpeg, decode, encode, async (input, send) => {
    let previous:Buffer|undefined;
    const write = async (rgba: Buffer) => {
      if (!q.fast) {
        if (previous) stabilizeMatte(rgba,previous);
        previous=rgba;
      }
      await send(rgba);
      n++;
      if (Date.now() - lastSay > 500) { lastSay = Date.now(); await say({ stage: "frames", progress: Math.min(0.99, n / q.frames), frames: n }); }
    };
    // Full quality needs the previous silhouette before evaluating a retry.
    let matte: Promise<Buffer> | undefined, index = 0;
    for await (const chunk of input) {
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
        if (inflight.length >= (q.fast?2:1)) await write(await inflight.shift()!);
      }
    }
    while (inflight.length) await write(await inflight.shift()!);
  });
  if (!n || filled) throw new Error("Couldn't make the cut-out: incomplete frames");
  return n;
}
main().then(() => process.exit(0), async (e) => { await say({ error: String(e?.message || e) }); process.exit(1); });
