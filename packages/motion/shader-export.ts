import { spawn } from "node:child_process";
import { promises as fs } from "node:fs";
import path from "node:path";
import type { Asset, Clip, Project } from "../project-core/index";
import { stackOrder, uid } from "../project-core/index";
import { binary, confinedMedia } from "../project-core/store";
import { effectWeight, paramAt, type ClipEffect } from "../project-core/effects";
import { CUSTOM_VERTEX, customCodeProblem, customParams, customShaderSource } from "../project-core/custom-effect";

/**
 * Export side of custom effects: a clip's frames in the export range are drawn through the same GLSL
 * (customShaderSource) in a hidden window, written to a see-through file, and FFmpeg places that file where the clip
 * was (same layout, other effects, masks). The original clip keeps only its sound.
 */
const sec = (us: number) => us / 1e6;

/** The hidden page: one WebGL2 canvas; setup() compiles, shade() runs one RGBA frame (rows top first). */
const PAGE = `<!doctype html><canvas></canvas><script>
let gl,prog,u,tex,fbo,W,H;
window.setup=(vs,fs,names,w,h)=>{W=w;H=h;const c=document.querySelector('canvas');c.width=w;c.height=h;
gl=c.getContext('webgl2',{premultipliedAlpha:false,antialias:false});if(!gl)return'WebGL2 is not available';
const sh=(t,s)=>{const x=gl.createShader(t);gl.shaderSource(x,s);gl.compileShader(x);if(!gl.getShaderParameter(x,gl.COMPILE_STATUS))throw new Error(gl.getShaderInfoLog(x)||'');return x};
try{prog=gl.createProgram();gl.attachShader(prog,sh(gl.VERTEX_SHADER,vs));gl.attachShader(prog,sh(gl.FRAGMENT_SHADER,fs));gl.bindAttribLocation(prog,0,'p');gl.linkProgram(prog);
if(!gl.getProgramParameter(prog,gl.LINK_STATUS))throw new Error(gl.getProgramInfoLog(prog)||'')}catch(e){return String(e.message||e)||'Shader did not compile'}
gl.useProgram(prog);u=Object.fromEntries(names.map(n=>[n,gl.getUniformLocation(prog,n)]));
const b=gl.createBuffer();gl.bindBuffer(gl.ARRAY_BUFFER,b);gl.bufferData(gl.ARRAY_BUFFER,new Float32Array([0,0,1,0,0,1,1,1]),gl.STATIC_DRAW);gl.enableVertexAttribArray(0);gl.vertexAttribPointer(0,2,gl.FLOAT,false,0,0);
const t=()=>{const x=gl.createTexture();gl.bindTexture(gl.TEXTURE_2D,x);for(const [k,v] of [[gl.TEXTURE_MIN_FILTER,gl.LINEAR],[gl.TEXTURE_MAG_FILTER,gl.LINEAR],[gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE],[gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE]])gl.texParameteri(gl.TEXTURE_2D,k,v);return x};
const out=t();gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA8,w,h,0,gl.RGBA,gl.UNSIGNED_BYTE,null);fbo=gl.createFramebuffer();gl.bindFramebuffer(gl.FRAMEBUFFER,fbo);gl.framebufferTexture2D(gl.FRAMEBUFFER,gl.COLOR_ATTACHMENT0,gl.TEXTURE_2D,out,0);
tex=t();gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA8,w,h,0,gl.RGBA,gl.UNSIGNED_BYTE,null);gl.viewport(0,0,w,h);gl.uniform1i(u.image,0);gl.uniform2f(u.resolution,w,h);return''};
window.shade=(b64,time,weight,values)=>{gl.activeTexture(gl.TEXTURE0);gl.bindTexture(gl.TEXTURE_2D,tex);gl.pixelStorei(gl.UNPACK_ALIGNMENT,1);
gl.texSubImage2D(gl.TEXTURE_2D,0,0,0,W,H,gl.RGBA,gl.UNSIGNED_BYTE,Uint8Array.fromBase64(b64));gl.uniform1f(u.time,time);gl.uniform1f(u.weight,weight);
values.forEach(([n,v])=>gl.uniform1f(u[n],v));gl.drawArrays(gl.TRIANGLE_STRIP,0,4);const px=new Uint8Array(W*H*4);gl.pixelStorei(gl.PACK_ALIGNMENT,1);gl.readPixels(0,0,W,H,gl.RGBA,gl.UNSIGNED_BYTE,px);return px.toBase64()};
</script>`;

type Shader = { shade(frame: Uint8Array, time: number, weight: number, values: [string, number][]): Promise<Uint8Array>; close(): void };
/** A hidden window that runs `code` on w×h frames. Throws the plain compiler message when the code does not compile. */
async function openShader(code: string, w: number, h: number): Promise<Shader> {
  const problem = customCodeProblem(code);
  if (problem) throw new Error(problem);
  const electron = await import("electron");
  if (!electron.BrowserWindow) throw new Error("Custom effects export in the NamiCut app");
  const win = new electron.BrowserWindow({ show: false, width: 64, height: 64, webPreferences: { sandbox: true, nodeIntegration: false, contextIsolation: true, backgroundThrottling: false, partition: `shader-${uid()}` } });
  win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  win.webContents.session.setPermissionRequestHandler((_w, _p, cb) => cb(false));
  try {
    await win.loadURL("data:text/html;charset=utf-8," + encodeURIComponent(PAGE));
    const names = ["image", "resolution", "time", "weight", ...customParams(code).map((p) => p.name)];
    const error: string = await win.webContents.executeJavaScript(`setup(${JSON.stringify(CUSTOM_VERTEX)},${JSON.stringify(customShaderSource(code))},${JSON.stringify(names)},${w},${h})`);
    if (error) throw new Error("Shader error: " + error.split("\n").map((l) => l.trim()).find(Boolean)?.replace(/^ERROR:\s*/, ""));
  } catch (e) {
    win.destroy();
    throw e;
  }
  return {
    async shade(frame, time, weight, values) {
      const b64: string = await win.webContents.executeJavaScript(`shade("${Buffer.from(frame.buffer, frame.byteOffset, frame.byteLength).toString("base64")}",${time},${weight},${JSON.stringify(values)})`);
      return Buffer.from(b64, "base64");
    },
    close: () => win.destroy(),
  };
}

const customOf = (c: Clip) => (c.effects ?? []).filter((e) => e.type === "custom" && e.code);

/** Reads raw RGBA frames of exactly `size` bytes from a child's stdout. */
async function* rawFrames(stream: NodeJS.ReadableStream, size: number) {
  let held: Buffer = Buffer.alloc(0);
  for await (const chunk of stream as AsyncIterable<Buffer>) {
    held = held.length ? Buffer.concat([held, chunk]) : chunk;
    while (held.length >= size) { yield held.subarray(0, size); held = held.subarray(size); }
  }
}

/**
 * Draws the custom effects of every clip that shows one in [start, end) and returns the project to export instead:
 * each such clip's picture becomes a shaded file (same place, same other effects); its sound stays on the original.
 */
export async function shadeCustomClips(p: Project, root: string, cache: string, range: { start: number; end: number }, signal?: AbortSignal): Promise<Project> {
  const fps = p.canvas.fps;
  const targets = p.clips.filter((c) => customOf(c).length && c.assetId && !c.motionId && c.sourceStream !== "audio" &&
    c.start < range.end && c.start + c.duration > range.start && p.assets.some((a) => a.id === c.assetId && a.kind === "video"));
  if (!targets.length) return p;
  p = structuredClone(p);
  for (const target of targets) {
    const clip = p.clips.find((c) => c.id === target.id)!, asset = p.assets.find((a) => a.id === clip.assetId)!;
    const speed = clip.speed ?? 1, w = asset.width ?? p.canvas.width, h = asset.height ?? p.canvas.height;
    // Whole canvas frames of the clip inside the range.
    const first = Math.max(0, Math.ceil(((Math.max(range.start, clip.start) - clip.start) * fps) / 1e6 - 1e-6));
    const last = Math.ceil(((Math.min(range.end, clip.start + clip.duration) - clip.start) * fps) / 1e6 - 1e-6);
    if (last <= first) continue;
    const a = clip.start + Math.round((first * 1e6) / fps), b = Math.min(clip.start + clip.duration, clip.start + Math.round((last * 1e6) / fps));
    const file = await confinedMedia(root, asset.path), out = path.join(cache, `shaded-${uid()}.mov`);
    await fs.mkdir(cache, { recursive: true });
    const sourceStart = clip.in + (a - clip.start) * speed;
    const decode = spawn(binary("ffmpeg"), ["-v", "error", "-ss", String(sec(sourceStart)), "-i", file, "-t", String(sec((b - a) * speed) + 1 / fps),
      "-vf", `setpts=(PTS-STARTPTS)/${speed},fps=${fps}:start_time=0:round=near,scale=${w}:${h}`, "-frames:v", String(last - first), "-pix_fmt", "rgba", "-f", "rawvideo", "-"], { stdio: ["ignore", "pipe", "inherit"], signal });
    const encode = spawn(binary("ffmpeg"), ["-v", "error", "-y", "-f", "rawvideo", "-pix_fmt", "rgba", "-s", `${w}x${h}`, "-r", String(fps), "-i", "-", "-c:v", "qtrle", "-pix_fmt", "argb", out], { stdio: ["pipe", "ignore", "inherit"], signal });
    const encoded = new Promise<void>((res, rej) => encode.on("close", (code) => (code === 0 ? res() : rej(new Error("Custom effect export failed")))));
    void encoded.catch(() => {});
    const shaders = new Map<string, Shader>();
    try {
      let k = 0;
      for await (const raw of rawFrames(decode.stdout!, w * h * 4)) {
        const t = clip.start + Math.round(((first + k) * 1e6) / fps), s = clip.in + (t - clip.start) * speed;
        let frame: Uint8Array = Buffer.from(raw);
        // Custom effects in list order, each over the last one's result (preview: the showing one).
        const showing = customOf(clip).filter((e) => effectWeight(e, s) > 0).slice(-1);
        for (const e of showing) {
          if (!shaders.has(e.code!)) shaders.set(e.code!, await openShader(e.code!, w, h));
          frame = await shaders.get(e.code!)!.shade(frame, Math.max(0, s - e.from) / 1e6, effectWeight(e, s), customParams(e.code!).map((q) => [q.name, paramAt(e, q.name, s)]));
        }
        if (!encode.stdin!.write(frame)) await new Promise((r) => encode.stdin!.once("drain", r));
        k++;
      }
    } catch (e) {
      decode.kill();
      encode.kill();
      throw new Error(`${clip.name}: ${(e as Error).message}`);
    } finally {
      for (const s of shaders.values()) s.close();
      encode.stdin!.end();
    }
    await encoded;
    // The shaded picture: same place and layout, starting at `a`, its other effects moved to the new file's time.
    const id = `shaded-${clip.id}`, map = (us: number) => Math.max(0, Math.round((us - clip.in) / speed + clip.start - a));
    const shaded: Asset = { ...asset, id, name: asset.name, path: path.relative(root, out), hasAudio: false, duration: b - a } as Asset;
    p.assets.push(shaded);
    const moved = (e: ClipEffect): ClipEffect => ({ ...e, from: map(e.from), to: e.to >= Number.MAX_SAFE_INTEGER ? e.to : map(e.to),
      params: { ...e.params, ...(typeof e.params.rampIn === "number" ? { rampIn: Math.round(e.params.rampIn / speed) } : {}), ...(typeof e.params.rampOut === "number" ? { rampOut: Math.round(e.params.rampOut / speed) } : {}) },
      ...(e.keys ? { keys: e.keys.map((x) => ({ ...x, at: map(x.at) })) } : {}) });
    const picture: Clip = { ...structuredClone(clip), id, assetId: id, start: a, in: 0, duration: b - a, speed: 1, sourceStream: "picture",
      effects: (clip.effects ?? []).filter((e) => e.type !== "custom").map(moved) };
    if (clip.punch) picture.punch = { ...clip.punch, at: map(clip.punch.at), ...(clip.punch.returnAt !== undefined ? { returnAt: map(clip.punch.returnAt) } : {}) };
    if (!picture.effects!.length) delete picture.effects;
    const index = p.clips.indexOf(clip);
    if (asset.hasAudio) { clip.sourceStream = "audio"; p.clips.splice(index + 1, 0, picture); }
    else p.clips.splice(index, 1, picture);
  }
  return p;
}

/** Renders `p` in `range` as raw yuv420p canvas frames into a file (the export's own lossless stream). */
export type RenderBelow = (p: Project, range: { start: number; end: number }, file: string) => Promise<void>;

/**
 * Adjust items in [start, end): everything below each one is exported for its time, drawn through its custom effect
 * in the hidden window, and placed back as one full-canvas picture in its place (covering what it was made from).
 */
export async function shadeAdjustItems(p: Project, root: string, cache: string, range: { start: number; end: number }, renderBelow: RenderBelow, signal?: AbortSignal): Promise<Project> {
  const items = p.clips.filter((c) => c.adjust && c.start < range.end && c.start + c.duration > range.start);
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
    if (!shown.length) { p.clips.splice(index, 1); continue; }
    for (const e of shown) { const problem = customCodeProblem(e.code); if (problem) throw new Error(`Adjust: ${problem}`); }
    const yuv = path.join(cache, `below-${uid()}.yuv`), out = path.join(cache, `adjust-${uid()}.mov`);
    await renderBelow({ ...p, clips: below, captions: [], captionsEnabled: false }, { start: a, end: b }, yuv);
    const decode = spawn(binary("ffmpeg"), ["-v", "error", "-f", "rawvideo", "-pix_fmt", "yuv420p", "-s", `${w}x${h}`, "-r", String(fps), "-i", yuv, "-pix_fmt", "rgba", "-f", "rawvideo", "-"], { stdio: ["ignore", "pipe", "inherit"], signal });
    const encode = spawn(binary("ffmpeg"), ["-v", "error", "-y", "-f", "rawvideo", "-pix_fmt", "rgba", "-s", `${w}x${h}`, "-r", String(fps), "-i", "-", "-c:v", "qtrle", "-pix_fmt", "argb", out], { stdio: ["pipe", "ignore", "inherit"], signal });
    const encoded = new Promise<void>((res, rej) => encode.on("close", (code) => (code === 0 ? res() : rej(new Error("Adjust export failed")))));
    void encoded.catch(() => {});
    const shaders = new Map<string, Shader>();
    let frames = 0;
    try {
      for await (const raw of rawFrames(decode.stdout!, w * h * 4)) {
        const t = a + Math.round((frames * 1e6) / fps), s = t - item.start;
        let frame: Uint8Array = Buffer.from(raw);
        for (const e of shown.filter((e) => effectWeight(e, s) > 0).slice(-1)) {
          if (!shaders.has(e.code!)) shaders.set(e.code!, await openShader(e.code!, w, h));
          frame = await shaders.get(e.code!)!.shade(frame, Math.max(0, s - e.from) / 1e6, effectWeight(e, s), customParams(e.code!).map((q) => [q.name, paramAt(e, q.name, s)]));
        }
        if (!encode.stdin!.write(frame)) await new Promise((r) => encode.stdin!.once("drain", r));
        frames++;
      }
    } catch (e) {
      decode.kill();
      encode.kill();
      throw new Error(`Adjust: ${(e as Error).message}`);
    } finally {
      for (const s of shaders.values()) s.close();
      encode.stdin!.end();
      await fs.rm(yuv, { force: true });
    }
    await encoded;
    const id = `adjusted-${item.id}`, length = Math.round((frames * 1e6) / fps);
    p.assets.push({ id, name: "Adjust", path: path.relative(root, out), kind: "video", hasAudio: false, duration: length, width: w, height: h } as Asset);
    p.clips.splice(index, 1, { id, name: "Adjust", trackId: item.trackId, start: a, in: 0, duration: Math.min(b - a, length), speed: 1, assetId: id, rect: { x: 0, y: 0, width: 1, height: 1 }, fit: "cover", volume: 0, muted: true } as unknown as Clip);
  }
  return p;
}
