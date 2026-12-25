import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtemp, mkdir, readdir, rm, utimes, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { apply, createProject, duration } from "../packages/project-core/index";
import { binary } from "../packages/project-core/store";
import {
  planPreview, renderPreview, soundFacts, cutJumps, integratedLoudness, sheetLayout, drawSheet, timecode, PREVIEW_MAX_US,
  choosePreviewMode, previewOutput, withPreviewCopies,
} from "../packages/export/preview";
import { listPreviews, prunePreviews, previewFolder, previewFile, readyCopies } from "../apps/desktop/preview-service";
import { composeFrame } from "../packages/export/frame";
import { frameTime } from "../packages/project-core/frames";
import { resolveOutput } from "../packages/project-core/output";
import { previewKey } from "../packages/project-core/preview-copies";

const S = 1_000_000;
function project(seconds: number, kind: "video" | "audio" = "video") {
  return apply(
    createProject("Preview"),
    {
      type: "import",
      assets: [{ id: "a1", name: "clip", path: kind === "audio" ? "media/a1.wav" : "media/a1.mp4", kind, duration: seconds * S, width: 1920, height: 1080, hasAudio: kind === "audio", offset: 0 }],
    } as any,
    0,
  );
}

test("preview ranges: at most 60 s, inside the timeline, 4-25 frames on the export grid", () => {
  const p = project(90);
  assert.equal(duration(p), 90 * S);
  const ok = planPreview(p, { start: 10 * S, end: 20 * S, show: ["frames", "sound", "video"], frames: 6 });
  assert.deepEqual(ok.show, ["frames", "sound", "video"]);
  assert.equal(ok.times.length, 6);
  assert.equal(ok.times[0], 10 * S);
  assert.ok(ok.times.at(-1)! < 20 * S && ok.times.at(-1)! >= 20 * S - Math.round(S / 30));
  assert.equal(new Set(ok.times).size, 6);
  assert.deepEqual(ok.adjusted, []);
  // Exactly 60 s is allowed; one microsecond more is refused with the length.
  assert.equal(planPreview(p, { start: 0, end: PREVIEW_MAX_US }).end, 60 * S);
  assert.throws(() => planPreview(p, { start: 0, end: PREVIEW_MAX_US + 1 }), /at most 60 s; this range is 60\.0 s/);
  assert.throws(() => planPreview(p, { start: 5 * S, end: 70 * S }), /at most 60 s/);
  // Outside the timeline or backwards.
  assert.throws(() => planPreview(p, { start: 90 * S, end: 91 * S }), /inside the timeline/);
  assert.throws(() => planPreview(p, { start: -1, end: S }), /inside the timeline/);
  assert.throws(() => planPreview(p, { start: 1.5, end: S }), /inside the timeline/);
  assert.throws(() => planPreview(p, { start: 2 * S, end: 2 * S }), /after start/);
  // An end past the timeline is clamped and named.
  const tail = planPreview(p, { start: 85 * S, end: 100 * S });
  assert.equal(tail.end, 90 * S);
  assert.match(tail.adjusted[0], /past the timeline/);
  // Frame counts outside 4-25 are clamped; a range shorter than the count uses every frame once.
  assert.equal(planPreview(p, { start: 0, end: 10 * S, frames: 2 }).frames, 4);
  assert.equal(planPreview(p, { start: 0, end: 10 * S, frames: 40 }).frames, 25);
  const short = planPreview(p, { start: 0, end: 100_000, frames: 10 });
  assert.equal(short.frames, 3);
  assert.equal(new Set(short.times).size, 3);
  // show defaults to what agents read; unknown views are refused.
  assert.deepEqual(planPreview(p, { start: 0, end: S }).show, ["frames", "sound"]);
  assert.throws(() => planPreview(p, { start: 0, end: S, show: ["clip"] }), /show must list/);
  assert.throws(() => planPreview(createProject("Empty"), { start: 0, end: S }), /empty/);
});

test("timecodes and the frame sheet layout", () => {
  assert.equal(timecode(7_500_000), "0:07.50");
  assert.equal(timecode(3_725_010_000), "1:02:05.01");
  const l = sheetLayout(6, { width: 1920, height: 1080 });
  assert.equal(l.cols, 3);
  assert.equal(l.rows, 2);
  assert.ok(l.width <= 1600 && l.cellW % 2 === 0 && l.cellH % 2 === 0);
  const tall = sheetLayout(25, { width: 1080, height: 1920 });
  assert.equal(tall.cols, 5);
  assert.ok(tall.cellH > tall.cellW);
  const cell = Buffer.alloc(l.cellW * l.cellH * 3, 128);
  const sheet = drawSheet(Array(6).fill(cell), Array(6).fill("0:01.00"), l);
  assert.equal(sheet.length, l.width * l.height * 3);
  // Label pixels are white, the label box is darkened, the rest of the cell is untouched.
  const at = (x: number, y: number) => sheet[(y * l.width + x) * 3];
  const whites = Array.from({ length: 40 }, (_, x) => at(l.gap + x, l.gap + 10)).filter((v) => v === 255).length;
  assert.ok(whites > 3);
  assert.equal(at(l.gap + 1, l.gap + 1), 32);
  assert.equal(at(l.gap + l.cellW - 2, l.gap + l.cellH - 2), 128);
});

test("sound facts: levels, silence, clipping, loudness and jumps from samples", () => {
  const rate = 48000, n = rate * 4, s = new Float32Array(n * 2);
  for (let i = 0; i < n; i++) {
    const t = i / rate;
    // 0-1 s quiet tone, 1-2 s silence, 2-3 s loud tone, 3-4 s clipped square.
    const v = t < 1 ? 0.05 * Math.sin(2 * Math.PI * 440 * t) : t < 2 ? 0 : t < 3 ? 0.5 * Math.sin(2 * Math.PI * 440 * t) : Math.sin(2 * Math.PI * 440 * t) > 0 ? 1 : -1;
    s[i * 2] = s[i * 2 + 1] = v;
  }
  const f = soundFacts(s, 2, rate, 10 * S);
  assert.equal(f.levelsDb.length, 8);
  assert.ok(Math.abs(f.levelsDb[0] - -29) < 0.3, String(f.levelsDb[0]));
  assert.equal(f.levelsDb[2], -120);
  assert.ok(Math.abs(f.levelsDb[4] - -9) < 0.3);
  assert.equal(f.silences.length, 1);
  assert.equal(f.silences[0].start, 11 * S);
  assert.equal(f.silences[0].end, 12 * S);
  assert.equal(f.peakDb, 0);
  assert.ok(f.clipping.samples > rate * 0.9);
  assert.equal(f.clipping.at[0], 13 * S);
  const jumps = cutJumps(s, 2, rate, 10 * S, [11 * S, 12 * S, 12_500_000]);
  assert.deepEqual(jumps.map((j) => j.at), [11 * S, 12 * S]);
  assert.ok(jumps[1].jumpDb > 60);
  // A 1 kHz sine at -20 dBFS RMS in each of two channels measures -17 LUFS (K-weighting is ~0 dB at 1 kHz).
  const sine = new Float32Array(rate * 3 * 2);
  for (let i = 0; i < rate * 3; i++) sine[i * 2] = sine[i * 2 + 1] = 0.1 * Math.SQRT2 * Math.sin((2 * Math.PI * 1000 * i) / rate);
  const lufs = integratedLoudness(sine, 2)!;
  assert.ok(Math.abs(lufs - -17) < 0.3, String(lufs));
  assert.equal(integratedLoudness(new Float32Array(rate * 2), 2), null);
});

test("sound facts of a generated clip with a known silence, through the export mixer", { timeout: 60_000 }, async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "namicut-preview-sound-"));
  try {
    await mkdir(path.join(root, "media"));
    // 6 s: tone 0-2 s, silence 2-4 s, tone 4-6 s.
    const made = spawnSync(binary("ffmpeg"), [
      "-v", "error", "-y",
      "-f", "lavfi", "-i", "sine=frequency=440:sample_rate=48000:duration=6",
      "-af", "volume=0.5,volume=enable='between(t,2,4)':volume=0", "-ac", "2", "-c:a", "pcm_s16le",
      path.join(root, "media", "a1.wav"),
    ]);
    assert.equal(made.status, 0, String(made.stderr));
    const p = project(6, "audio");
    const work = path.join(root, "work");
    const r = await renderPreview(
      { kind: "preview", project: p, files: [], root, cacheRoot: path.join(root, "c"), sourceCache: path.join(root, "s"), start: S, end: 5 * S, show: ["sound"], times: [], work },
      { runtime: "", signal: new AbortController().signal },
    );
    assert.ok(r.sound && "mix" in r.sound, JSON.stringify(r.sound));
    const mix = r.sound.mix;
    assert.equal(mix.levelsDb.length, 8);
    assert.equal(mix.silences.length, 1);
    assert.ok(Math.abs(mix.silences[0].start - 2 * S) <= 60_000, JSON.stringify(mix.silences));
    assert.ok(Math.abs(mix.silences[0].end - 4 * S) <= 60_000, JSON.stringify(mix.silences));
    assert.equal(mix.clipping.samples, 0);
    // Same loudness as FFmpeg's EBU R128 meter on the same 1-5 s of the source.
    const meter = spawnSync(binary("ffmpeg"), ["-hide_banner", "-i", path.join(root, "media", "a1.wav"), "-af", "atrim=1:5,ebur128", "-f", "null", "-"]);
    const expected = Number([...String(meter.stderr).matchAll(/I:\s+(-?[\d.]+) LUFS/g)].at(-1)?.[1]);
    assert.ok(Number.isFinite(expected) && mix.lufs !== null && Math.abs(mix.lufs - expected) <= 0.5, `${mix.lufs} vs ${expected}`);
    assert.equal(r.sound.tracks.length, 1);
    assert.ok(typeof r.timings.sound === "number");
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("the previews folder keeps the newest 10 per video and leaves running ones alone", async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), "namicut-previews-"));
  try {
    const dir = previewFolder(directory);
    assert.equal(dir, path.join(directory, ".namicut", "previews"));
    await mkdir(dir, { recursive: true });
    for (let i = 0; i < 13; i++) {
      const id = `pv_${String(i).padStart(2, "0")}`;
      await writeFile(path.join(dir, `${id}.json`), JSON.stringify({ id, projectId: "p", revision: 1, start: 0, end: S, createdAt: new Date(Date.UTC(2026, 0, 1, 0, i)).toISOString(), client: "Codex", video: "", thumb: "", width: 854, height: 480, bytes: 1 }));
      await writeFile(path.join(dir, `${id}.mp4`), "v");
      await writeFile(path.join(dir, `${id}.jpg`), "t");
    }
    // A preview still rendering, and a leftover of a run that died long ago.
    await writeFile(path.join(dir, "pv_running.mp4.partial"), "x");
    await writeFile(path.join(dir, "pv_running.jpg"), "x");
    await writeFile(path.join(dir, "pv_dead.mp4.partial"), "x");
    const old = new Date(Date.now() - 2 * 3_600_000);
    await utimes(path.join(dir, "pv_dead.mp4.partial"), old, old);
    await writeFile(path.join(dir, "notes.txt"), "not ours");
    const removed = await prunePreviews(directory);
    assert.deepEqual(removed.sort(), ["pv_00", "pv_01", "pv_02"]);
    const rows = await listPreviews(directory);
    assert.equal(rows.length, 10);
    assert.equal(rows[0].id, "pv_12");
    const files = (await readdir(dir)).sort();
    assert.ok(!files.some((f) => f.startsWith("pv_00") || f.startsWith("pv_dead")));
    assert.ok(files.includes("pv_running.mp4.partial") && files.includes("pv_running.jpg") && files.includes("notes.txt"));
    assert.equal(files.filter((f) => f.endsWith(".mp4")).length, 10);
    // Only preview files can be served.
    assert.throws(() => previewFile(directory, "../project.nami.json"), /Not a preview file/);
    assert.equal(previewFile(directory, "pv_12.mp4"), path.join(dir, "pv_12.mp4"));
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("preview videos take cheap settings and ready preview copies; exports keep theirs", async () => {
  const p = project(10);
  const fast = previewOutput(p);
  assert.equal(fast.height, 480);
  assert.equal(fast.fps, p.canvas.fps);
  assert.equal(previewOutput(p, "quick").fps, 15);
  assert.equal(previewOutput({ ...p, canvas: { ...p.canvas, fps: 12 } }, "quick").fps, 12);
  assert.equal(choosePreviewMode("auto", true), "quick");
  assert.equal(choosePreviewMode("auto", false), "quality");
  assert.equal(choosePreviewMode("quality", true), "quality");
  assert.equal(choosePreviewMode("quick", false), "quick");
  assert.throws(() => planPreview(p, { mode: "slow" }), /Preview mode/);
  assert.equal(fast.encoderPreset, "superfast");
  assert.equal(fast.hardwareDecode, true);
  const exported = resolveOutput(p, { kind: "video", preset: "fast" });
  assert.equal(exported.encoderPreset, "veryfast");
  assert.equal("hardwareDecode" in exported, false);

  const directory = await mkdtemp(path.join(os.tmpdir(), "namicut-preview-copies-"));
  try {
    await mkdir(path.join(directory, "media"));
    await mkdir(path.join(directory, ".cache", "previews"), { recursive: true });
    const file = (name: string) => path.join(directory, "media", name);
    for (const name of ["cam.mp4", "screen.mp4", "small.mp4", "nocopy.mp4"]) await writeFile(file(name), name.repeat(100));
    const q = structuredClone(p);
    q.assets = [
      { ...p.assets[0], id: "cam", path: "media/cam.mp4", width: 3840, height: 2160 },
      { ...p.assets[0], id: "screen", path: "media/screen.mp4", width: 2118, height: 1622 },
      { ...p.assets[0], id: "small", path: "media/small.mp4", width: 1920, height: 1080 },
      { ...p.assets[0], id: "nocopy", path: "media/nocopy.mp4", width: 3840, height: 2160 },
    ];
    q.zooms = [{ assetId: "screen" } as any];
    // Ready copies exist for the camera, the zoomed screen and the 1080p clip; none for "nocopy".
    for (const name of ["cam.mp4", "screen.mp4", "small.mp4"]) await writeFile(path.join(directory, ".cache", "previews", (await previewKey(file(name))) + ".mp4"), "copy");
    const files = q.assets.map((a) => ({ source: file(path.basename(a.path)), target: a.path, size: 1, mtimeMs: 1 }));
    const copies = await readyCopies(q, files, directory);
    // Only the heavy camera: the screen is placed in source pixels (zoom), 1080p gets no copy, "nocopy" has none.
    assert.deepEqual(copies.map((c) => [c.assetId, c.width, c.height]), [["cam", 1920, 1080]]);
    assert.equal(files.length, 5);
    assert.equal(files.at(-1)!.target, copies[0].target);
    const drawn = withPreviewCopies(q, copies);
    assert.deepEqual([drawn.assets[0].path, drawn.assets[0].width], [copies[0].target, 1920]);
    assert.equal(q.assets[0].path, "media/cam.mp4");
    assert.equal(withPreviewCopies(q, []), q);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("preview and still captions follow timeline samples at a nonzero, off-grid start", { timeout: 60_000 }, async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "namicut-preview-captions-"));
  try {
    const p = project(15, "audio");
    // A muted audio clip keeps the fixture's timeline without any external media.
    p.clips[0].muted = true;
    p.canvas = { ...p.canvas, width: 320, height: 180, background: "#000000" };
    const range = { start: 2_013_001, end: 6_613_001 }, fps = 15;
    const at = (index: number) => frameTime(range, fps, index);
    p.captionsEnabled = true;
    p.captions = [
      { id: "earlier", text: "OUTSIDE RANGE", start: S / 2, duration: S / 2 },
      { id: "initial", text: "ALREADY VISIBLE", start: 2 * S, duration: at(1) - 2 * S },
      { id: "brief", text: "ONE FRAME", start: at(2), duration: at(3) - at(2) },
      { id: "chunk", text: "CROSSES THE CHUNK", start: at(59), duration: at(62) - at(59) },
      { id: "late", text: "LAST FRAME", start: at(68), duration: at(69) - at(68) },
    ];
    const options = { runtime: "", signal: new AbortController().signal };
    const caches = { cacheRoot: path.join(root, "cache"), sourceCache: path.join(root, "source") };
    const video = path.join(root, "preview.mp4");
    const result = await renderPreview({
      kind: "preview", project: p, files: [], root, ...caches, ...range,
      mode: "quick", show: ["video"], times: [], work: path.join(root, "work"), video,
      thumb: path.join(root, "thumb.jpg"),
    }, options);
    assert.equal(result.video?.mode, "quick");
    assert.equal(result.video?.fps, fps);

    const hasCaption = (bytes: Buffer) => bytes.some((value) => value > 120);
    const readPixels = (input: string, frame?: Buffer) => {
      const decoded = spawnSync(binary("ffmpeg"), ["-v", "error", "-i", input, "-f", "rawvideo", "-pix_fmt", "gray", "-"], {
        input: frame, maxBuffer: 16 * 1024 ** 2,
      });
      assert.equal(decoded.status, 0, String(decoded.stderr));
      return decoded.stdout;
    };
    const pixels = readPixels(video), stride = p.canvas.width * p.canvas.height;
    assert.equal(pixels.length / stride, 69);
    const visible = Array.from({ length: 69 }, (_, index) => index)
      .filter((index) => hasCaption(pixels.subarray(index * stride, (index + 1) * stride)));
    assert.deepEqual(visible, [0, 2, 59, 60, 61, 68]);

    for (const [time, captionVisible] of [[range.start, true], [at(2) - 1, false], [at(2), true]] as const) {
      const png = await composeFrame(p, root, time, { ...options, ...caches, temp: path.join(root, "still") });
      assert.equal(hasCaption(readPixels("pipe:0", png)), captionVisible, `caption at ${time} µs`);
    }
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

import { inspectStory } from "../apps/desktop/story-check";
import { existsSync } from "node:fs";
import sharp from "sharp";

test("rendered story uses the MP4 clock, detects a frozen build and checks the final stock label", async t => {
  const root = await mkdtemp(path.join(os.tmpdir(),"story-preview-"));
  t.after(()=>rm(root,{recursive:true,force:true}));
  const helper = path.resolve("native/capture-macos/bin/nami-capture");
  const video = path.join(root,"steps.mp4");
  const labels = ["Unsorted stock", "Count shelf A12", "Count shelf A12", "A12 total 12 boxes", "Back to speaker"];
  for (const [i,label] of labels.entries()) {
    const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="720" height="360">' +
      '<rect width="100%" height="100%" fill="#111"/><text x="40" y="120" font-family="Helvetica" font-size="52" fill="white">' +
      label + '</text></svg>';
    await sharp(Buffer.from(svg)).png().toFile(path.join(root,i+".png"));
  }
  const result = spawnSync(binary("ffmpeg"),["-v","error","-framerate","1","-i",path.join(root,"%d.png"),
    "-vf","fps=15","-c:v","libx264","-pix_fmt","yuv420p",video]);
  assert.equal(result.status,0,String(result.stderr));
  const record = { start: 12*S, end: 17*S, video, fps:15, width:720,height:360 };
  const { report, sheet } = await inspectStory({
    kind:"build", source:"illustration", goal:"Group stock by shelf", subject:"A12", through:17*S, carryText:"A12",
    steps:[
      {role:"problem",at:12*S,expect:"Unsorted"},
      {role:"input",at:13*S,expect:"Visible problem",text:"Count shelf"},
      {role:"action",at:14*S,expect:"Processing"},
      {role:"result",at:15*S,expect:"Total by shelf",text:"12 boxes"},
    ],
  }, record,helper);
  assert.equal(report.status,"flagged");
  assert.ok(report.issues.some(i=>i.role==="action"));
  assert.equal(report.evidence[4].at,16_933_333);
  if (process.platform === "darwin" && existsSync(helper)) {
    assert.equal(report.evidence[1].checks[0].found,true);
    assert.equal(report.evidence[3].checks[0].found,true);
    assert.ok(report.issues.some(i=>i.role==="hold"));
  } else assert.equal(report.evidence[1].checks[0].found,"unavailable");
  assert.equal((await sharp(sheet).metadata()).format,"png");
});
