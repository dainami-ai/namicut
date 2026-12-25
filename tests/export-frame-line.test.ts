import test, { type TestContext } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm, mkdir, realpath } from "node:fs/promises";
import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import path from "node:path";
import { Writable } from "node:stream";
import { apply, createProject } from "../packages/project-core/index";
import { binary, type ProjectStore } from "../packages/project-core/store";
import { exportFrameCount, frameTime, SOURCE_FRAME_SLACK } from "../packages/project-core/frames";
import { recordExport } from "../packages/project-core/delivery";
import { pictureFix, visualCheck } from "../apps/desktop/visual-check";
import { trackMask } from "../apps/desktop/track-mask";
import sharp from "sharp";
import { exportProject } from "../packages/motion/export";

// Cuts made at 30 fps store times in whole microseconds, so a clip's start or in-point sits a third of a microsecond
// before or after the frame line (5 466 667 µs = frame 164 + 0.33 µs; in 115 533 333 µs = frame 3466 − 0.33 µs).
// The preview counts a source frame as showing when it starts up to SOURCE_FRAME_SLACK after the asked time; the
// export must show the very same source frame on every output frame.
test("Export shows the same source frame as the preview when cut times sit a hair off the frame line", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "nami-frame-line-"));
  try {
    // Each source frame carries its index as luma (lossless), 30 fps on a 1/15360 clock like real H.264 files.
    execFileSync(binary("ffmpeg"), ["-v", "error", "-y", "-f", "lavfi", "-i", "nullsrc=s=16x16:r=30:d=4",
      "-vf", "geq=lum='20+N':cb=128:cr=128", "-c:v", "libx264", "-qp", "0", "-pix_fmt", "yuv420p", "-video_track_timescale", "15360",
      path.join(root, "count.mp4")]);
    const p = createProject("Frame line");
    p.canvas = { ...p.canvas, width: 16, height: 16, fps: 30, background: "#000000", backdrop: "solid" };
    p.assets = [{ id: "count", name: "count.mp4", path: "count.mp4", kind: "video", hasAudio: false, duration: 4_000_000, width: 16, height: 16 } as any];
    const clip = (id: string, start: number, input: number, duration: number) =>
      ({ id, name: id, assetId: "count", trackId: p.tracks[0].id, start, in: input, duration, speed: 1, volume: 0, muted: true, fit: "cover", rect: { x: 0, y: 0, width: 1, height: 1 } }) as any;
    p.clips = [
      clip("a", 0, 1_000_000, 166_667), // frames 0–4 show source 30…
      clip("b", 166_667, 1_133_333, 400_000), // start frame 5 + 0.33 µs, in frame 34 − 0.33 µs
      clip("c", 566_667, 2_066_667, 366_666), // start 17 + 0.33 µs, in 62 + 0.33 µs
      clip("d", 933_333, 333_333, 400_000), // start 28 − 0.33 µs, in 10 − 0.33 µs
    ];
    const range = { start: 0, end: 1_333_333 }, frames = exportFrameCount(range, 30), frameBytes = 16 * 16 * 1.5;
    const chunks: Buffer[] = [];
    const destination = new Writable({ write(chunk, _e, next) { chunks.push(Buffer.from(chunk)); next(); } });
    await exportProject(p, root, () => {}, { output: path.join(root, "unused"), losslessVideoOnly: true, videoStream: destination, range });
    destination.end();
    const raw = Buffer.concat(chunks);
    assert.equal(raw.length, frames * frameBytes);
    const wrong: string[] = [];
    for (let n = 0; n < frames; n++) {
      const t = frameTime(range, 30, n), c = p.clips.find((x) => x.start <= t && t < x.start + x.duration)!;
      // The preview's rule: source time in + (t − start) × speed, then the frame showing there (30 fps source).
      const at = c.in + Math.round(t - c.start);
      let source = 0;
      while (Math.round(((source + 1) * 1e6) / 30) <= at + SOURCE_FRAME_SLACK) source++;
      const got = raw[n * frameBytes] - 20;
      if (got !== source) wrong.push(`frame ${n} (clip ${c.id}): export shows source frame ${got}, preview ${source}`);
    }
    assert.deepEqual(wrong, []);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

// One frame on its own (editor_frame, review frames) lists only a short span of source frame times. Files with
// B-frames store frames out of order, and the listing stops at the first stored frame past the span, before the
// frames that are shown just before it: the frame tool then drew a frame 2–3 frames early.
test("A single frame shows the right source frame in a file with B-frames", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "nami-frame-bframes-"));
  try {
    execFileSync(binary("ffmpeg"), ["-v", "error", "-y", "-f", "lavfi", "-i", "nullsrc=s=64x64:r=30:d=2.5",
      // Lossless x264 never uses B-frames (nor does a 16×16 picture), so a near-lossless 64×64 file, luma 3 apart per frame.
      "-vf", "geq=lum='16+3*N':cb=128:cr=128", "-c:v", "libx264", "-qp", "6", "-x264-params", "bframes=3:b-adapt=0:b-pyramid=normal:scenecut=0",
      "-g", "60", "-pix_fmt", "yuv420p", "-video_track_timescale", "15360", path.join(root, "count.mp4")]);
    const p = createProject("B-frames");
    p.canvas = { ...p.canvas, width: 64, height: 64, fps: 30, background: "#000000", backdrop: "solid" };
    p.assets = [{ id: "count", name: "count.mp4", path: "count.mp4", kind: "video", hasAudio: false, duration: 2_500_000, width: 64, height: 64 } as any];
    p.clips = [{ id: "c", name: "c", assetId: "count", trackId: p.tracks[0].id, start: 0, in: 0, duration: 3_000_000, speed: 1, volume: 0, muted: true, fit: "cover", rect: { x: 0, y: 0, width: 1, height: 1 } } as any];
    const all = { start: 0, end: 3_000_000 }, wrong: string[] = [];
    for (const n of [5, 6, 9, 13, 17, 22, 38, 45, 61, 66]) {
      const chunks: Buffer[] = [];
      const destination = new Writable({ write(chunk, _e, next) { chunks.push(Buffer.from(chunk)); next(); } });
      await exportProject(p, root, () => {}, { output: path.join(root, "unused"), losslessVideoOnly: true, videoStream: destination, videoFrames: 1,
        range: { start: frameTime(all, 30, n), end: frameTime(all, 30, n + 1) } });
      destination.end();
      const got = Math.round((Buffer.concat(chunks)[32 * 64 + 32] - 16) / 3);
      if (got !== n) wrong.push(`frame ${n}: shows source frame ${got}`);
    }
    assert.deepEqual(wrong, []);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

async function sampleVideo(t: TestContext) {
  const directory = await realpath(await mkdtemp(path.join(tmpdir(), "picture-review-")));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const file = path.join(directory,"exports","shot.mp4");
  await mkdir(path.dirname(file));
  execFileSync(binary("ffmpeg"),["-v","error","-f","lavfi","-i","testsrc2=s=160x90:r=30:d=1","-threads","1",file]);
  const project = apply(createProject(),{type:"import",assets:[
    {id:"shot",kind:"video",name:"shot.mp4",path:"media/shot.mp4",duration:1000000,width:160,height:90,hasAudio:false},
  ]},0);
  const store = {project,directory,assetPath:async()=>file} as unknown as ProjectStore;
  return {project,directory,file,store};
}

test("save the actual automatic colour correction and reuse its portrait settings", async t => {
  const {project,store} = await sampleVideo(t);
  const clipId = project.clips[0].id;
  const fix = await pictureFix(store,project.revision,{clipIds:[clipId]});
  const corrected = apply(project,fix,project.revision);
  const saved = apply(corrected,{type:"gradeSave",name:"Portrait",clipId},corrected.revision);
  const grade = saved.grades![0];
  assert.equal(grade.params.saturation,1);
  const next = apply(saved,{type:"insert",assetId:"shot",start:1000000},saved.revision);
  const reused = apply(next,{type:"gradeApply",gradeId:grade.id,clipIds:[next.clips[1].id]},next.revision);
  assert.deepEqual(reused.clips[1].effects![0].params,corrected.clips[0].effects![0].params);
});

test("visual review checks the displayed frame up to the last microsecond of an export", async t => {
  const {project,directory,file,store} = await sampleVideo(t);
  const revision = project.revision;
  const {exports:[video]} = await recordExport(directory,{path:file,revision,duration:1000000,width:160,height:90,fps:30});
  const preview = await sharp({create:{width:160,height:90,channels:3,background:"black"}}).png().toBuffer();
  const result = await visualCheck(store,{revision,clipIds:[],exportId:video.id,times:[33332,33333,999999]},async()=>preview);
  assert.deepEqual(result.samples!.map(s=>[s.frame,s.time]),[[0,0],[1,33333],[29,966667]]);
});

test("a translucent static wallpaper is blended once and repeated on the delivery clock",async t=>{
  const root=await mkdtemp(path.join(tmpdir(),"nami-backdrop-"));
  t.after(()=>rm(root,{recursive:true,force:true}));
  await sharp({create:{width:32,height:32,channels:4,background:{r:255,g:255,b:255,alpha:.5}}})
    .png().toFile(path.join(root,"paper.png"));
  const p=createProject("Backdrop");
  p.canvas={...p.canvas,width:32,height:32,fps:30,background:"#000000",backgroundAssetId:"paper",wallpaperSet:undefined};
  p.assets=[{id:"paper",name:"paper.png",path:"paper.png",kind:"image",width:32,height:32,hasAudio:false,duration:0}];
  const chunks:Buffer[]=[];
  const stream=new Writable({write(chunk,_,done){chunks.push(Buffer.from(chunk));done()}});
  await exportProject(p,root,()=>{},{output:path.join(root,"unused"),losslessVideoOnly:true,
    videoStream:stream,range:{start:1_333_333,end:1_566_667},videoFrames:7});
  stream.end();
  const data=Buffer.concat(chunks),stride=32*32*1.5;
  assert.equal(data.length,7*stride);
  assert.ok(data[0]>110&&data[0]<145,"retains translucent white over black");
  for(let i=1;i<7;i++) assert.deepEqual(data.subarray(i*stride,(i+1)*stride),data.subarray(0,stride));
});

test("tracking covers a 24 fps cut beginning between 30 fps source frames", async t => {
  const {project, file, store} = await sampleVideo(t);
  // Use a static textured feature to isolate sampling from pose changes.
  execFileSync(binary("ffmpeg"), ["-v","error","-y","-f","lavfi","-i","testsrc2=s=160x90:r=30:d=1",
    "-vf","trim=end_frame=1,loop=loop=29:size=1,setpts=N","-threads","1",file]);
  project.canvas.fps = 24;
  const clip = project.clips[0];
  clip.in = 250000;
  clip.duration = 500000;
  const command = await trackMask(store, project.revision, {
    clipId: clip.id, mode: "focus", box: {x:.23,y:.1,width:.18,height:.28},
  });
  const updated = apply(project, command, project.revision);
  const keys = updated.clips[0].effects![0].keys!;
  assert.equal(keys.length, 12);
  assert.equal(keys[0].at, 250000);
  assert.equal(keys.at(-1)!.at, 708333);
});

test("follow adds a slide path to editable text over a moving feature", async t => {
  const {project, file} = await sampleVideo(t);
  execFileSync(binary("ffmpeg"), ["-v","error","-y","-f","lavfi","-i","color=s=160x90:r=30:d=1",
    "-vf","drawbox=x=31:y=30:w=23:h=24:color=white:t=4,drawbox=x=36:y=38:w=5:h=5:color=red:t=fill,scroll=horizontal=.00625",
    "-threads","1",file]);
  const { template } = await import("../packages/motion");
  const motion = { ...template("clear-title"), duration: 500000 };
  project.canvas = { ...project.canvas, width: 160, height: 90, fps: 30 };
  project.layoutStyle = { ...project.layoutStyle, padding: 0 };
  const p = apply(project, {type: "motion", motion, start: 0}, project.revision);
  const layer = p.clips.at(-1)!;
  const store = {project:p,assetPath:async()=>file} as unknown as ProjectStore;
  const command = await trackMask(store, p.revision, {clipId:p.clips[0].id, mode:"follow", followId:layer.id,
    box:{x:29/160,y:29/90,width:27/160,height:26/90},to:500000});
  const next = apply(p, command, p.revision);
  const moved = next.clips.at(-1)!;
  assert.equal(moved.motionId, motion.id);
  assert.equal(moved.effects![0].type, "slide");
  assert.equal(moved.effects![0].keys!.length,15);
  assert.ok(Math.abs(moved.effects![0].keys!.at(-1)!.params.x) > .06);
  assert.throws(() => apply(next,{type:"effectAdd",clipId:layer.id,effect:{
    type:"zoom",from:0,to:500000,params:{scale:2},
  }},next.revision), /slide/);
});
