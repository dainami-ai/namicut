// Effects and masks: export frames follow the same math as the preview (effects.ts, masks.ts, layer-paint.ts).
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import path from "node:path";
import { Writable } from "node:stream";
import { createProject, fullRect, ticks, type Clip, type Project } from "../packages/project-core/index";
import { binary } from "../packages/project-core/store";
import { exportFrameCount } from "../packages/project-core/frames";
import { evaluatedClip } from "../packages/project-core/layouts";
import { exportProject } from "../packages/motion/export";
import { colourAdjust, type ClipEffect } from "../packages/project-core/effects";
import { maskAlpha, shapeCoverage, shapeDistance, type Mask, type MaskShape } from "../packages/project-core/masks";
import { layerFrame } from "../apps/desktop/renderer/layer-paint";

const W = 96, H = 54, FPS = 30;
const ff = (...args: string[]) => execFileSync(binary("ffmpeg"), ["-v", "error", "-y", ...args], { maxBuffer: 100_000_000 });

/** A project with one full-canvas video clip over a black canvas. */
function scene(root: string, file: string, clip: Partial<Clip> = {}, assets: Project["assets"] = []): Project {
  const p = createProject("Effects");
  p.canvas = { ...p.canvas, width: W, height: H, fps: FPS, background: "#000000", backdrop: "solid" };
  p.assets = [{ id: "src", name: "src.mp4", path: file, kind: "video", hasAudio: false, duration: ticks(2), width: W, height: H } as any, ...assets];
  p.clips = [{ id: "c", name: "Clip", assetId: "src", trackId: p.tracks[0].id, start: 0, in: 0, duration: ticks(1), speed: 1, volume: 0, muted: true, fit: "cover", rect: fullRect(), ...clip } as Clip];
  void root;
  return p;
}
/** Luma planes of the exported frames in [0, end). */
async function frames(p: Project, root: string, end = ticks(1)) {
  const chunks: Buffer[] = [];
  const out = new Writable({ write(c, _e, next) { chunks.push(Buffer.from(c)); next(); } });
  await exportProject(p, root, () => {}, { output: path.join(root, "unused"), losslessVideoOnly: true, videoStream: out, range: { start: 0, end } });
  out.end();
  const raw = Buffer.concat(chunks), size = W * H * 1.5, n = exportFrameCount({ start: 0, end }, p.canvas.fps);
  assert.equal(raw.length, n * size);
  return Array.from({ length: n }, (_, i) => raw.subarray(i * size, i * size + W * H));
}
/** Limited-range luma of a white picture at alpha a over black. */
const lumaOf = (a: number) => 16 + 219 * a;
const white = (root: string) => { const f = path.join(root, "white.mp4"); ff("-f", "lavfi", "-i", `color=c=white:s=${W}x${H}:r=${FPS}:d=2`, "-c:v", "libx264", "-qp", "0", "-pix_fmt", "yuv420p", f); return "white.mp4"; };
const within = async (name: string, body: (root: string) => Promise<void>) => {
  const root = await mkdtemp(path.join(tmpdir(), `nami-${name}-`));
  try { await body(root); } finally { await rm(root, { recursive: true, force: true }); }
};

test("masks: rounded Keep minus circle Cut on an export frame match maskAlpha", () => within("mask-shapes", async (root) => {
  const masks: Mask[] = [
    { id: "k", mode: "keep", softness: 0.05, grow: 0, source: { kind: "shape", shape: "rounded", box: { x: 0.1, y: 0.1, width: 0.8, height: 0.8 }, radius: 0.25 } },
    { id: "c", mode: "cut", softness: 0, grow: 0.02, source: { kind: "shape", shape: "circle", box: { x: 0.4, y: 0.3, width: 0.2, height: 0.4 } } },
  ];
  const [frame] = await frames(scene(root, white(root), { masks }), root, ticks(1 / FPS));
  let err = 0;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const cov = masks.map((m) => shapeCoverage(m, shapeDistance(m.source as MaskShape, (x + 0.5) / W, (y + 0.5) / H, W, H), 1 / H));
    err += Math.abs(frame[y * W + x] - lumaOf(maskAlpha(masks, cov)));
  }
  assert.ok(err / (W * H) < 2, `mean luma error ${(err / (W * H)).toFixed(2)}`);
  assert.ok(frame[2 * W + 2] < 20, "outside the Keep box is clear");
  assert.ok(frame[Math.round(0.5 * H) * W + Math.round(0.5 * W)] < 20, "the Cut circle is clear");
  assert.ok(frame[Math.round(0.8 * H) * W + Math.round(0.2 * W)] > 230, "inside the box is kept");
}));

test("masks: WorkBuddy look on one clip: cut-out file mask + rounded-box mask; head above the box opaque, room outside clear", () => within("workbuddy", async (root) => {
  // Room = mid grey with a light "head" disc high in the frame; the cut-out file's alpha is that disc plus the body below.
  ff("-f", "lavfi", "-i", `color=c=gray:s=${W}x${H}:r=${FPS}:d=2`, "-vf", `drawbox=x=38:y=4:w=20:h=50:color=white:t=fill`, "-c:v", "libx264", "-qp", "0", "-pix_fmt", "yuv420p", path.join(root, "room.mp4"));
  ff("-f", "lavfi", "-i", `color=c=white:s=${W}x${H}:r=${FPS}:d=2,format=yuva420p,geq=lum='lum(X,Y)':cb=128:cr=128:a='if(between(X,38,57)*gte(Y,4),255,0)'`,
    "-c:v", "libvpx-vp9", "-pix_fmt", "yuva420p", "-auto-alt-ref", "0", path.join(root, "cut.webm"));
  const masks: Mask[] = [
    { id: "person", mode: "keep", softness: 0, grow: 0, source: { kind: "file", assetId: "cut" } },
    { id: "box", mode: "keep", softness: 0, grow: 0, source: { kind: "shape", shape: "rounded", box: { x: 0.1, y: 0.55, width: 0.8, height: 0.45 }, radius: 0.1 } },
  ];
  const p = scene(root, "room.mp4", { masks }, [{ id: "cut", name: "room · cut-out.webm", path: "cut.webm", kind: "video", hasAudio: false, duration: ticks(2), width: W, height: H } as any]);
  const [frame] = await frames(p, root, ticks(1 / FPS));
  const at = (x: number, y: number) => frame[y * W + x];
  assert.ok(at(47, 10) > 200, `head above the box is drawn (${at(47, 10)})`);
  assert.ok(at(15, 10) < 20, `room outside the box and the person is clear (${at(15, 10)})`);
  assert.ok(Math.abs(at(20, 45) - 126) < 12, `room inside the box shows (${at(20, 45)})`);
  assert.ok(at(47, 45) > 200, "the person inside the box shows");
  // Without Calvin-head-grid: no other clip, no extra lane.
  assert.equal(p.clips.length, 1);
}));

test("effects: blur with a shape mask blurs only inside the shape", () => within("blur-mask", async (root) => {
  ff("-f", "lavfi", "-i", `nullsrc=s=${W}x${H}:r=${FPS}:d=2`, "-vf", "geq=lum='if(mod(floor(X/3)+floor(Y/3),2),235,16)':cb=128:cr=128", "-c:v", "libx264", "-qp", "0", "-pix_fmt", "yuv420p", path.join(root, "check.mp4"));
  const blur: ClipEffect = { id: "b", type: "blur", from: 0, to: ticks(2), params: { amount: 40 },
    masks: [{ id: "m", mode: "keep", softness: 0, grow: 0, source: { kind: "shape", shape: "rect", box: { x: 0, y: 0, width: 0.5, height: 1 } } }] };
  const [plain] = await frames(scene(root, "check.mp4"), root, ticks(1 / FPS));
  const [blurred] = await frames(scene(root, "check.mp4", { effects: [blur] }), root, ticks(1 / FPS));
  let inside = 0, outside = 0;
  for (let y = 4; y < H - 4; y++) {
    for (let x = 4; x < W / 2 - 4; x++) inside += Math.abs(blurred[y * W + x] - plain[y * W + x]);
    for (let x = W / 2 + 4; x < W - 4; x++) outside += Math.abs(blurred[y * W + x] - plain[y * W + x]);
  }
  const n = (H - 8) * (W / 2 - 8);
  assert.ok(inside / n > 50, `inside the shape is blurred (mean change ${(inside / n).toFixed(1)})`);
  assert.ok(outside / n < 1, `outside the shape is untouched (mean change ${(outside / n).toFixed(2)})`);
}));

test("effects: colour in export equals colourAdjust() within 3 levels (8-bit steps)", () => {
  // The export's colour filter on an RGB ramp, compared pixel by pixel.
  const e: ClipEffect = { id: "c", type: "colour", from: 0, to: 1, params: { brightness: 0.08, contrast: 1.3, saturation: 0.4 } };
  const p = createProject(); p.canvas = { ...p.canvas, width: 64, height: 3 };
  const filter = (async () => (await import("../packages/motion/effect-filter")))();
  return filter.then(async () => {
    const { pictureEffects } = await import("../packages/motion/effect-filter");
    const g = { args: [] as string[], filters: [] as string[], nextInput: () => 1, cache: tmpdir() };
    const clip = { id: "c", in: 0, start: 0, duration: 1, speed: 1, effects: [e] } as unknown as Clip;
    await pictureEffects(g, clip, "0:v", 64, 3, 1080, 0, "t");
    const graph = `[0:v]format=rgba[in0];${g.filters.join(";").replace("[0:v]", "[in0]")}`;
    const last = g.filters.at(-1)!.match(/\[([^\]]+)\]$/)![1];
    const out = execFileSync(binary("ffmpeg"), ["-v", "error", "-f", "lavfi", "-i", "nullsrc=s=64x3:d=0.04,geq=r='X*4':g='255-X*4':b='Y*100',format=rgb24",
      "-filter_complex", `${graph};[${last}]format=rgb24[o]`, "-map", "[o]", "-frames:v", "1", "-f", "rawvideo", "-"]);
    let worst = 0;
    for (let y = 0; y < 3; y++) for (let x = 0; x < 64; x++) {
      const want = colourAdjust([x * 4 / 255, (255 - x * 4) / 255, Math.min(255, y * 100) / 255], { brightness: 0.08, contrast: 1.3, saturation: 0.4 });
      for (let k = 0; k < 3; k++) worst = Math.max(worst, Math.abs(out[(y * 64 + x) * 3 + k] - want[k] * 255));
    }
    assert.ok(worst <= 3, `worst channel difference ${worst.toFixed(2)}`);
  });
});

test("effects: slide, crop and fade land where the preview puts them", () => within("geometry", async (root) => {
  const effects: ClipEffect[] = [
    { id: "s", type: "slide", from: 0, to: ticks(2), params: { x: 0.25, y: 0 } },
    { id: "k", type: "crop", from: 0, to: ticks(2), params: { right: 0.5 } },
    { id: "f", type: "fade", from: 0, to: ticks(2), params: { opacity: 0.5 } },
  ];
  const p = scene(root, white(root), { effects });
  const [frame] = await frames(p, root, ticks(1 / FPS));
  const g = layerFrame({ clip: p.clips[0], time: 0, hidden: false, warm: false }, p.assets[0], p.canvas);
  // Preview: visible from x = 0.25 W to the crop edge, at 50 %.
  const [x0, , x1] = g.clip!;
  assert.deepEqual([x0, x1, g.opacity], [0.25 * W, 0.25 * W + 0.5 * W, 0.5]);
  const row = Math.round(H / 2) * W;
  for (let x = 0; x < W; x++) {
    const inside = x + 0.5 > x0 && x + 0.5 < x1;
    const want = inside ? lumaOf(0.5) : 16;
    assert.ok(Math.abs(frame[row + x] - want) <= 3, `x=${x}: luma ${frame[row + x]}, preview says ${want.toFixed(0)}`);
  }
}));

test("effects: a zoom with keys follows the preview's image box", () => within("zoom-keys", async (root) => {
  ff("-f", "lavfi", "-i", `color=c=black:s=${W}x${H}:r=${FPS}:d=2`, "-vf", "drawbox=x=20:y=12:w=4:h=4:color=white:t=fill", "-c:v", "libx264", "-qp", "0", "-pix_fmt", "yuv420p", path.join(root, "dot.mp4"));
  const effects: ClipEffect[] = [{ id: "z", type: "zoom", from: 0, to: ticks(2), params: { originX: 0.3, originY: 0.3 }, keys: [{ at: 0, params: { scale: 1 } }, { at: ticks(0.9), params: { scale: 2.5 } }] }];
  const p = scene(root, "dot.mp4", { effects });
  const list = await frames(p, root, ticks(1));
  for (const i of [0, 9, 18, 27]) {
    const g = layerFrame({ clip: p.clips[0], time: Math.round((i * 1e6) / FPS), hidden: false, warm: false }, p.assets[0], p.canvas);
    const want = { x: g.image.x + (22 / W) * g.image.width, y: g.image.y + (14 / H) * g.image.height };
    let sx = 0, sy = 0, n = 0;
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (list[i][y * W + x] > 128) { sx += x + 0.5; sy += y + 0.5; n++; }
    assert.ok(n > 0 && Math.abs(sx / n - want.x) <= 1.5 && Math.abs(sy / n - want.y) <= 1.5, `frame ${i}: dot at ${(sx / n).toFixed(1)},${(sy / n).toFixed(1)}, preview ${want.x.toFixed(1)},${want.y.toFixed(1)}`);
  }
}));

test("masks: a missing mask file stops the export and says why", () => within("mask-missing", async (root) => {
  const masks: Mask[] = [{ id: "person", mode: "keep", softness: 0, grow: 0, source: { kind: "file", assetId: "cut" } }];
  const p = scene(root, white(root), { masks }, [{ id: "cut", name: "Speaker · cut-out.webm", path: "gone.webm", kind: "video", hasAudio: false, duration: ticks(2), width: W, height: H } as any]);
  await assert.rejects(frames(p, root, ticks(1 / FPS)), /mask file of "Clip" is missing \(Speaker · cut-out\.webm\)/);
}));

test("a 24 fps file matte keeps the subject on the last canvas frame", () => within("matte-tail", async root => {
  const source="color=c=white:s=96x54:r=24:d=3.625";
  ff("-f","lavfi","-i",source,"-c:v","libx264","-pix_fmt","yuv420p",path.join(root,"source.mp4"));
  ff("-f","lavfi","-i",source+",format=yuva420p","-c:v","libvpx-vp9","-auto-alt-ref","0",path.join(root,"alpha.webm"));
  const duration=ticks(3.625);
  const p=scene(root,"source.mp4",{duration,masks:[{id:"person",mode:"keep",softness:.05,grow:0,
    source:{kind:"file",assetId:"alpha",channel:"alpha"}}]},[{id:"alpha",name:"matte",kind:"video",duration,
    path:"alpha.webm",hasAudio:false,width:W,height:H}]);
  p.assets[0].duration=duration;p.canvas.fps=24;
  const out=await frames(p,root,duration);
  assert.equal(out.length,87);
  assert.ok(out.at(-1)![W*25+50]>200);
}));

test("a see-through clip shows in every still, also between its own frames", () => within("alpha-stills", async root => {
  // 25 fps over 30 fps: most stills land between two frames of the see-through file.
  ff("-f","lavfi","-i","color=c=white:s=96x54:r=25:d=2,format=yuva420p","-c:v","libvpx-vp9","-auto-alt-ref","0",path.join(root,"alpha.webm"));
  const p=scene(root,"alpha.webm");
  for(const n of [0,1,2,3,5,7,14]){
    const start=Math.round(n*1e6/FPS),out:Buffer[]=[];
    const stream=new Writable({write(c,_e,next){out.push(Buffer.from(c));next();}});
    await exportProject(p,root,()=>{}, {output:path.join(root,"unused"),losslessVideoOnly:true,videoStream:stream,range:{start,end:start+Math.round(1e6/FPS)}});
    assert.ok(Buffer.concat(out)[W*25+50]>200,`still ${n}`);
  }
}));

test("speech trial samples include a short silent audio tail up to the video endpoint", () => within("audio-tail", async root => {
  const {audition,autoOptions}=await import("../apps/desktop/speech-trial");
  const src=path.join(root,"tone.wav");
  ff("-f","lavfi","-i","sine=frequency=400:duration=1.4:sample_rate=48000",src);
  const trial=await audition(async(...args)=>{
    execFileSync(binary("ffmpeg"),["-v","error",...args],{cwd:root});return "";
  },root,src,autoOptions({policy:"preserve"},1416667),undefined,async()=>{throw Error("comparison only");},new AbortController().signal);
  assert.ok(Math.abs(trial.sample.length-11333)<=1);
}));

test("encoded peaks check both stereo channels even when the mono sum clips or cancels", () => within("stereo-peaks",async root=>{
  const {mkdir}=await import("node:fs/promises");
  const {quality}=await import("../apps/desktop/quality");
  const {recordExport}=await import("../packages/project-core/delivery");
  const p=createProject("Peaks"),store={project:p,directory:root} as import("../packages/project-core/store").ProjectStore;
  await mkdir(path.join(root,"exports"));
  for(const [name,left,right] of [["in-phase",.9,.9],["opposed",1,-1]] as const){
    const file=path.join(root,"exports",name+".wav");
    ff("-f","lavfi","-i",`aevalsrc=${left}*sin(2*PI*1000*t)|${right}*sin(2*PI*1000*t):s=48000:d=1`,"-c:a","pcm_s16le",file);
    const record=await recordExport(root,{path:file,revision:p.revision,duration:ticks(1),width:0,height:0,fps:0,kind:"audio",format:"wav"});
    const review=await quality(store,p.id,{revision:p.revision,exportId:record.exports.at(-1)!.id},async()=>{throw Error("unexpected frame");});
    if(!("encoded" in review))throw Error("Expected an export review");
    const sound=review.encoded.sound!;
    assert.equal(sound.channels,2);
    assert.equal(sound.peakDb,name==="in-phase"?-.9:0);
    assert.equal(sound.clipping.samples>0,name==="opposed");
  }
}));

test("darkening, blur and fades stay on while the picture glides to its next box", () => within("glide-effects", async (root) => {
  const from = { rect: fullRect(), fit: "cover" as const }, to = { rect: { x: 0.25, y: 0.1, width: 0.7, height: 0.8 }, fit: "cover" as const };
  const luma = async (effects: ClipEffect[]) => {
    const p = scene(root, white(root), { effects });
    p.layouts = [{ id: "a", start: 0, duration: ticks(0.2), screen: from }, { id: "b", start: ticks(0.2), duration: ticks(1.8), transitionIn: "glide", screen: to }];
    return (await frames(p, root, ticks(1))).map((f) => f[Math.round(H / 2) * W + Math.round(W * 0.6)]);
  };
  const dark = await luma([{ id: "d", type: "colour", from: 0, to: ticks(2), params: { brightness: -0.4 } }]);
  for (const [i, v] of dark.entries()) assert.ok(Math.abs(v - lumaOf(0.6)) < 3, `frame ${i} is as dark as the rest: ${v}`);
  const faded = await luma([{ id: "f", type: "fade", from: 0, to: ticks(2), params: { opacity: 0.5 } }]);
  for (const [i, v] of faded.entries()) assert.ok(Math.abs(v - lumaOf(0.5)) < 3, `frame ${i} is as faint as the rest: ${v}`);
  const half = path.join(root, "half.mp4");
  ff("-f", "lavfi", "-i", `color=c=black:s=${W}x${H}:r=${FPS}:d=2`, "-vf", `drawbox=x=${W / 2}:y=0:w=${W / 2}:h=${H}:color=white:t=fill`, "-c:v", "libx264", "-qp", "0", "-pix_fmt", "yuv420p", half);
  const p = scene(root, "half.mp4", { effects: [{ id: "b", type: "blur", from: 0, to: ticks(2), params: { amount: 80 } }] });
  p.layouts = [{ id: "a", start: 0, duration: ticks(0.2), screen: from }, { id: "b", start: ticks(0.2), duration: ticks(1.8), transitionIn: "glide", screen: to }];
  for (const [i, f] of (await frames(p, root, ticks(1))).entries()) {
    const row = f.subarray(Math.round(H / 2) * W, Math.round(H / 2) * W + W - 6), soft = row.filter((v) => v > 40 && v < 210).length;
    assert.ok(soft >= 5, `frame ${i} is still blurred: ${soft} soft pixels`);
  }
}));

test("masks and a masked blur follow the picture box while it glides", () => within("glide-masks", async (root) => {
  const from = { rect: fullRect(), fit: "cover" as const }, to = { rect: { x: 0.25, y: 0.1, width: 0.7, height: 0.8 }, fit: "cover" as const };
  const half = { id: "m", mode: "keep" as const, softness: 0, grow: 0, source: { kind: "shape" as const, shape: "rect" as const, box: { x: 0, y: 0, width: 0.5, height: 1 } } };
  const run = async (file: string, clip: Partial<Clip>, assets: Project["assets"] = []) => {
    const p = scene(root, file, clip, assets);
    p.layouts = [{ id: "a", start: 0, duration: ticks(0.2), screen: from }, { id: "b", start: ticks(0.2), duration: ticks(1.8), transitionIn: "glide", screen: to }];
    const list = await frames(p, root, ticks(1)), boxes = list.map((_, i) => evaluatedClip(p, p.clips[0], ticks(i / FPS)).rect);
    assert.ok(new Set(boxes.map((b) => b.x.toFixed(3))).size > 4, "the box moves");
    /** Mean value or pixel-to-pixel change of the middle of the box's left (0) or right (0.5) half. */
    return list.map((f, i) => [0, 0.5].map((half) => {
      const b = boxes[i], row = Math.round((b.y + b.height / 2) * H) * W, x0 = Math.round((b.x + b.width * (half + 0.12)) * W), x1 = Math.round((b.x + b.width * (half + 0.38)) * W);
      let sum = 0, change = 0;
      for (let x = x0; x < x1; x++) { sum += f[row + x]; change += Math.abs(f[row + x + 1] - f[row + x]); }
      return { mean: sum / (x1 - x0), change: change / (x1 - x0) };
    }));
  };
  ff("-f", "lavfi", "-i", `nullsrc=s=${W}x${H}:r=${FPS}:d=2`, "-vf", "geq=lum='if(mod(floor(X/6),2),235,16)':cb=128:cr=128", "-c:v", "libx264", "-qp", "0", "-pix_fmt", "yuv420p", path.join(root, "bars.mp4"));
  for (const [i, [left, right]] of (await run("bars.mp4", { effects: [{ id: "b", type: "blur", from: 0, to: ticks(2), params: { amount: 80 }, masks: [half] }] })).entries())
    assert.ok(left.change < right.change * 0.45 && right.change > 20, `frame ${i} is blurred only on the left: ${left.change} ${right.change}`);
  for (const [i, [left, right]] of (await run(white(root), { masks: [half] })).entries())
    assert.ok(left.mean > 230 && right.mean < 20, `frame ${i} keeps only the left half: ${left.mean} ${right.mean}`);
  ff("-f", "lavfi", "-i", `color=c=black:s=${W}x${H}:r=${FPS}:d=2`, "-vf", `drawbox=x=0:y=0:w=${W / 2}:h=${H}:color=white:t=fill`, "-c:v", "libx264", "-qp", "0", "-pix_fmt", "yuv420p", path.join(root, "matte.mp4"));
  const matte = [{ id: "matte", name: "matte", path: "matte.mp4", kind: "video", hasAudio: false, duration: ticks(2), width: W, height: H } as any];
  for (const mode of ["keep", "cut"] as const)
    for (const [i, [left, right]] of (await run(white(root), { masks: [{ id: "f", mode, softness: 0, grow: 0, source: { kind: "file", assetId: "matte", channel: "luma" } }] }, matte)).entries())
      assert.ok(mode === "keep" ? left.mean > 225 && right.mean < 22 : left.mean < 22 && right.mean > 225, `frame ${i} follows the mask file (${mode}): ${left.mean} ${right.mean}`);
}));
