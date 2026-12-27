import { staticGrade } from "./static-grade";
import { tableData, uploadTable } from "../project-core/colour-tables";
import { once } from "node:events";
import { alphaInputOptions } from "./alpha-input";
import { spawn } from "node:child_process";
import { promises as fs } from "node:fs";
import path from "node:path";
import type { Asset, Clip, Project } from "../project-core/index";
import { stackOrder, uid } from "../project-core/index";
import { binary, confinedMedia } from "../project-core/store";
import { effectWeight, paramAt, sourceAt } from "../project-core/effects";
import { CUSTOM_VERTEX, customCodeProblem, customParams, customShaderSource } from "../project-core/custom-effect";

/**
 * Export side of custom effects: a clip's frames in the export range are drawn through the same GLSL
 * (customShaderSource) in the bundled headless browser, written to a see-through file, and FFmpeg places that file where the clip
 * was. Only the picture input changes. Layout, timing, masks, screen zooms and sound stay on the original clip.
 */
const sec = (us: number) => us / 1e6;

/** The hidden page: one WebGL2 canvas; setup() compiles, shade() runs one RGBA frame (rows top first). */
const PAGE = `<!doctype html><canvas></canvas><script>
let gl,W,H;const programs=[],targets=[];
const uploadTable=${uploadTable.toString()};
window.setup=(vs,fs,names,w,h,table)=>{
if(!gl){
  W=w;H=h;const c=document.querySelector('canvas');c.width=w;c.height=h;
  gl=c.getContext('webgl2',{premultipliedAlpha:false,antialias:false});if(!gl)return'WebGL2 is not available';
  const b=gl.createBuffer();gl.bindBuffer(gl.ARRAY_BUFFER,b);gl.bufferData(gl.ARRAY_BUFFER,new Float32Array([0,0,1,0,0,1,1,1]),gl.STATIC_DRAW);gl.enableVertexAttribArray(0);gl.vertexAttribPointer(0,2,gl.FLOAT,false,0,0);
  for(let i=0;i<2;i++){
    const tex=gl.createTexture();gl.bindTexture(gl.TEXTURE_2D,tex);
    for(const [k,v] of [[gl.TEXTURE_MIN_FILTER,gl.LINEAR],[gl.TEXTURE_MAG_FILTER,gl.LINEAR],[gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE],[gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE]])gl.texParameteri(gl.TEXTURE_2D,k,v);
    gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA8,w,h,0,gl.RGBA,gl.UNSIGNED_BYTE,null);
    const fbo=gl.createFramebuffer();gl.bindFramebuffer(gl.FRAMEBUFFER,fbo);gl.framebufferTexture2D(gl.FRAMEBUFFER,gl.COLOR_ATTACHMENT0,gl.TEXTURE_2D,tex,0);
    targets.push({tex,fbo});
  }
}
let prog;
const sh=(t,s)=>{const x=gl.createShader(t);gl.shaderSource(x,s);gl.compileShader(x);if(!gl.getShaderParameter(x,gl.COMPILE_STATUS))throw new Error(gl.getShaderInfoLog(x)||'');return x};
try{prog=gl.createProgram();gl.attachShader(prog,sh(gl.VERTEX_SHADER,vs));gl.attachShader(prog,sh(gl.FRAGMENT_SHADER,fs));gl.bindAttribLocation(prog,0,'p');gl.linkProgram(prog);
if(!gl.getProgramParameter(prog,gl.LINK_STATUS))throw new Error(gl.getProgramInfoLog(prog)||'')}catch(e){return String(e.message||e)||'Shader did not compile'}
gl.useProgram(prog);const u=Object.fromEntries(names.map(n=>[n,gl.getUniformLocation(prog,n)]));
gl.uniform1i(u.image,0);gl.uniform2f(u.resolution,w,h);const cube=table?uploadTable(gl,table):null;
if(cube)gl.uniform1i(gl.getUniformLocation(prog,'namiCube'),7);
programs.push({prog,u,cube});return''};
window.shade=(b64,passes)=>{
gl.bindTexture(gl.TEXTURE_2D,targets[0].tex);
gl.texSubImage2D(gl.TEXTURE_2D,0,0,0,W,H,gl.RGBA,gl.UNSIGNED_BYTE,Uint8Array.fromBase64(b64));
passes.forEach(({idx,time,weight,values},i)=>{
  const {prog,u,cube}=programs[idx];gl.useProgram(prog);
  if(cube){gl.activeTexture(gl.TEXTURE7);gl.bindTexture(gl.TEXTURE_3D,cube);gl.activeTexture(gl.TEXTURE0)}
  gl.bindTexture(gl.TEXTURE_2D,targets[i%2].tex);gl.bindFramebuffer(gl.FRAMEBUFFER,targets[1-i%2].fbo);
  gl.uniform1f(u.time,time);gl.uniform1f(u.weight,weight);
  values.forEach(([n,v])=>gl.uniform1f(u[n],v));gl.drawArrays(gl.TRIANGLE_STRIP,0,4);
});
const px=new Uint8Array(W*H*4);gl.pixelStorei(gl.PACK_ALIGNMENT,1);gl.readPixels(0,0,W,H,gl.RGBA,gl.UNSIGNED_BYTE,px);return px.toBase64()};
</script>`;

type Pass = { idx: number; time: number; weight: number; values: [string, number][] };
type Shader = { shade(frame: Uint8Array, passes: Pass[]): Promise<Uint8Array>; close(): Promise<void> };
/** A hidden window that runs `code` on w×h frames. Throws the plain compiler message when the code does not compile. */
async function openShader(codes: string[], w: number, h: number): Promise<Shader> {
  for (const code of codes) {
    const problem = customCodeProblem(code);
    if (problem) throw new Error(problem);
  }
  // Both frame and export workers are plain Node. Use the same private browser as motion export.
  const engine = await import("@hyperframes/engine");
  const chromePath = process.env.NAMI_EXPORT_CHROME;
  const args = engine.buildChromeArgs({ width: 64, height: 64, captureMode: "screenshot" }, { chromePath, browserGpuMode: "software" });
  const lease = await engine.acquireBrowser(args, { chromePath, forceScreenshot: true, enableBrowserPool: false,
    browserTimeout: 30_000, protocolTimeout: 30_000 });
  try {
    if (Number((await lease.browser.version()).match(/(?:Chrome|HeadlessChrome)\/(\d+)/)?.[1] || 0) < 152)
      throw new Error("Secure graphics export requires Chromium 152 or newer");
    const page = await lease.browser.newPage();
    await page.setOfflineMode(true);
    await page.setContent(PAGE);
    for (const code of codes) {
      const names = ["image", "resolution", "time", "weight", ...customParams(code).map(p => p.name)];
      const error = await page.evaluate((...args) => (window as any).setup(...args) as string,
        CUSTOM_VERTEX, customShaderSource(code), names, w, h, tableData(code) ?? null);
      if (error) throw new Error("Shader error: " + error.split("\n").map(l => l.trim()).find(Boolean)?.replace(/^ERROR:\s*/, ""));
    }
    return {
      async shade(frame, passes) {
        const input = Buffer.from(frame.buffer, frame.byteOffset, frame.byteLength).toString("base64");
        const b64 = await page.evaluate((...args) => (window as any).shade(...args) as string, input, passes);
        return Buffer.from(b64, "base64");
      },
      close: () => lease.release(),
    };
  } catch (e) {
    await lease.release();
    throw e;
  }
}

const customOf = (c: Clip) => (c.effects ?? []).filter((e) => e.type === "custom" && e.code);

/** Reads raw RGBA frames of exactly `size` bytes from a child's stdout. */
async function* rawFrames(stream: NodeJS.ReadableStream, size: number) {
  let frame = Buffer.allocUnsafe(size), used = 0;
  for await (const chunk of stream as AsyncIterable<Buffer>) {
    for (let offset = 0; offset < chunk.length;) {
      const n = chunk.copy(frame, used, offset);
      used += n;
      offset += n;
      if (used === size) {
        yield frame;
        frame = Buffer.allocUnsafe(size);
        used = 0;
      }
    }
  }
  if (used) throw new Error("Incomplete frame from FFmpeg");
}

/** Run one bounded piece, keeping a single shader browser alive as the playhead changes effects. */
async function renderShader(clip: Clip, start: number, w: number, h: number, fps: number,
  out: string, input: string[], signal?: AbortSignal, lookup?: ReturnType<typeof staticGrade>) {
  signal?.throwIfAborted();
  const effects = customOf(clip);
  const codes = [...new Set(effects.map(e => e.code!))];
  const decode = spawn(binary("ffmpeg"), ["-v", "error", ...input, "-pix_fmt", "rgba", "-f", "rawvideo", "-"],
    { windowsHide: true, stdio: ["ignore", "pipe", "inherit"], signal });
  const encode = spawn(binary("ffmpeg"), ["-v", "error", "-y", "-f", "rawvideo", "-pix_fmt", "rgba", "-s", `${w}x${h}`,
    "-r", String(fps), "-i", "-", "-c:v", "qtrle", "-pix_fmt", "argb", out], { windowsHide: true, stdio: ["pipe", "ignore", "inherit"], signal });
  const closed = [once(decode, "close"), once(encode, "close")];
  const done = Promise.all(closed);
  void done.catch(() => {});
  encode.stdin!.on("error", () => encode.kill());
  let shader: Shader | undefined, frames = 0;
  try {
    for await (const raw of rawFrames(decode.stdout!, w * h * 4)) {
      signal?.throwIfAborted();
      const s = sourceAt(clip, start + Math.round((frames * 1e6) / fps));
      let frame: Uint8Array = raw;
      const passes: Pass[] = [];
      for (const e of effects) {
        if (!e.code || effectWeight(e, s) <= 0) continue;
        const values = customParams(e.code).map((q): [string, number] => [q.name, paramAt(e, q.name, s)]);
        passes.push({ idx: codes.indexOf(e.code), time: Math.max(0, s - e.from) / 1e6, weight: effectWeight(e, s), values });
      }
      if (lookup && passes.length) {
        lookup(raw);
      } else if (passes.length) {
        shader ??= await openShader(codes, w, h);
        frame = await shader.shade(frame, passes);
      }
      await new Promise<void>((resolve, reject) => encode.stdin!.write(frame, e => e ? reject(e) : resolve()));
      frames++;
    }
    encode.stdin!.end();
    const [read, write] = await done;
    if (read[0] !== 0) throw Error("Could not decode the custom effect source");
    if (!frames) throw Error("No source frame available for the custom effect");
    if (write[0] !== 0) throw Error("Could not encode the custom effect");
    return frames;
  } catch (e) {
    encode.stdin!.destroy();
    decode.kill("SIGKILL");
    encode.kill("SIGKILL");
    await Promise.allSettled(closed);
    throw new Error(`${clip.name}: ${(e as Error).message}`);
  } finally {
    await shader?.close();
  }
}

/** The shaded file has the canvas clock. The caller still uses the original source clock for every other filter. */
export async function shadeCustomClips(p: Project, root: string, cache: string, range: { start: number; end: number }, signal?: AbortSignal) {
  const fps = p.canvas.fps;
  const outputs = new Map<string, { file: string; start: number }>();
  for (const clip of p.clips) {
    if (!clip.assetId || clip.sourceStream === "audio" || !customOf(clip).length ||
        clip.start >= range.end || clip.start + clip.duration <= range.start ||
        p.tracks.some(t => t.id === clip.trackId && t.hidden)) continue;
    const asset = p.assets.find((a) => a.id === clip.assetId);
    if (!asset || asset.kind === "audio") continue;
    const speed = clip.speed ?? 1, w = asset.width ?? p.canvas.width, h = asset.height ?? p.canvas.height;
    const a = Math.max(range.start, clip.start), b = Math.min(range.end, clip.start + clip.duration);
    const count = Math.ceil((b - a) * fps / 1e6 - 1e-6);
    const file = await confinedMedia(root, asset.path), out = path.join(cache, `shaded-${uid()}.mov`);
    await fs.mkdir(cache, { recursive: true });
    // Seeking inside the final frame can discard the only picture that tpad could clone.
    // Decode a short lead-in at the tail, pad before trimming, then start the effect clock.
    const seek = sourceAt(clip, a);
    const lead = asset.kind === "video" && asset.duration - seek < 1e6 ? Math.min(seek, 1e6) : 0;
    const trim = lead ? `tpad=stop_mode=clone:stop_duration=1,trim=start=${sec(lead)},` : "";
    const input = asset.kind === "image" ? ["-loop", "1", "-framerate", String(fps)] :
      [...await alphaInputOptions(file), "-ss", String(sec(seek - lead))];
    await renderShader(clip, a, w, h, fps, out, [...input, "-i", file,
      "-vf", `${trim}setpts=(PTS-STARTPTS)/${speed},fps=${fps}:start_time=0:round=near,scale=${w}:${h},tpad=stop_mode=clone:stop_duration=1`,
      "-frames:v", String(count)], signal, staticGrade(clip,p.grades));
    outputs.set(clip.id, { file: out, start: a });
  }
  return outputs;
}

/** Renders `p` in `range` as raw yuv420p canvas frames into a file (the export's own lossless stream). */
export type RenderBelow = (p: Project, range: { start: number; end: number }, file: string) => Promise<void>;

/**
 * Adjust items in [start, end): everything below each one is exported for its time, drawn through its custom effect
 * in the hidden window, and placed back as one full-canvas picture in its place (covering what it was made from).
 */
export async function shadeAdjustItems(p: Project, root: string, cache: string, range: { start: number; end: number }, renderBelow: RenderBelow, signal?: AbortSignal): Promise<Project> {
  const items = p.clips.filter((c) => c.adjust && c.start < range.end && c.start + c.duration > range.start).sort(stackOrder(p));
  if (!items.length) return p;
  p = structuredClone(p);
  const { width: w, height: h, fps } = p.canvas;
  await fs.mkdir(cache, { recursive: true });
  for (const item of items) {
    const order = [...p.clips].sort(stackOrder(p));
    const below = order.slice(0, order.findIndex((c) => c.id === item.id));
    const a = Math.max(range.start, item.start), b = Math.min(range.end, item.start + item.duration);
    const shown = customOf(item);
    const index = p.clips.findIndex((c) => c.id === item.id);
    if (!shown.length || p.tracks.some(t => t.id === item.trackId && t.hidden)) { p.clips.splice(index, 1); continue; }
    for (const e of shown) { const problem = customCodeProblem(e.code); if (problem) throw new Error(`Adjust: ${problem}`); }
    const yuv = path.join(cache, `below-${uid()}.yuv`), out = path.join(cache, `adjust-${uid()}.mov`);
    await renderBelow({ ...p, clips: below, captions: [], captionsEnabled: false }, { start: a, end: b }, yuv);
    // exportProject pads YUV to even dimensions. Strip that padding before the shader.
    const frames = await renderShader(item, a, w, h, fps, out,
      ["-f", "rawvideo", "-pix_fmt", "yuv420p", "-s", `${w + w % 2}x${h + h % 2}`, "-r", String(fps), "-i", yuv,
        "-vf", `format=rgba,crop=${w}:${h}:0:0`], signal);
    await fs.rm(yuv, { force: true });
    // A full-span Adjust is opaque. Its inputs already ran through their shaders in renderBelow.
    // Leave timing, sound and clip references intact but avoid rendering those passes a second time.
    if (a === range.start && b === range.end) {
      for (const c of below) if (c.effects?.some(e => e.type === "custom"))
        c.effects = c.effects.filter(e => e.type !== "custom");
    }
    const id = `adjusted-${item.id}`, length = Math.round((frames * 1e6) / fps);
    p.assets.push({ id, name: "Adjust", path: path.relative(root, out), kind: "video", hasAudio: false, duration: length, width: w, height: h } as Asset);
    p.clips.splice(index, 1, { id, name: "Adjust", trackId: item.trackId, start: a, in: 0, duration: Math.min(b - a, length), speed: 1, assetId: id, rect: { x: 0, y: 0, width: 1, height: 1 }, fit: "cover", volume: 0, muted: true } );
  }
  return p;
}
