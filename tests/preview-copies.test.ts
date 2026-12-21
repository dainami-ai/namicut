import test, { type TestContext } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { apply, createProject, ticks, type Project } from "../packages/project-core/index";
import { heavyAssets, isHeavyVideo, previewArgs, streamAlpha, previewKey, previewSize, PreviewCopies, type PreviewEncoder, type PreviewJob } from "../packages/project-core/preview-copies";

test("preview copies: only videos over 1080p, fitted inside 1920×1080 with the aspect kept", () => {
  assert.equal(isHeavyVideo({ kind: "video", width: 3840, height: 2160 }), true);
  assert.equal(isHeavyVideo({ kind: "video", width: 2118, height: 1622 }), true);
  assert.equal(isHeavyVideo({ kind: "video", width: 1920, height: 1080 }), false);
  assert.equal(isHeavyVideo({ kind: "image", width: 4000, height: 3000 }), false);
  assert.deepEqual(previewSize(3840, 2160), { width: 1920, height: 1080 });
  assert.deepEqual(previewSize(2118, 1622), { width: 1410, height: 1080 });
  assert.deepEqual(previewSize(2880, 1622), { width: 1918, height: 1080 });
  assert.deepEqual(previewSize(2160, 3840), { width: 608, height: 1080 });
});

test("preview copies keep every frame's time and the sound as is", () => {
  const args = previewArgs("in.mov", "out.mov", { width: 1410, height: 1080, timescale: 600, hardware: true }).join(" ");
  assert.match(args, /-fps_mode passthrough/);
  assert.match(args, /-video_track_timescale 600/);
  assert.match(args, /-c:a copy/);
  assert.match(args, /-map 0:v:0 -map 0:a:0\?/);
  assert.match(args, /h264_videotoolbox/);
  assert.match(args, /force_key_frames expr:gte\(t,n_forced\*0.5\)/);
  assert.doesNotMatch(args, /-r |fps=/);
  assert.match(previewArgs("a.mp4", "b.mp4", { width: 2, height: 2, hardware: false }).join(" "), /libx264/);
});

test("preview copy of an alpha source keeps alpha", () => {
  const vp9 = previewArgs("cut.webm", "out.webm", { width: 1080, height: 1920, hardware: true, alpha: ["-c:v", "libvpx-vp9"] }).join(" ");
  assert.match(vp9, /-c:v libvpx-vp9 -i cut\.webm/, "VP9 alpha is read with libvpx (the built-in decoder drops it)");
  assert.match(vp9, /-c:v libvpx-vp9 .*-pix_fmt yuva420p/);
  assert.doesNotMatch(vp9, /h264|movflags|video_track_timescale|-c:a copy/);
  assert.match(vp9, /-fps_mode passthrough/);
  const prores = previewArgs("logo.mov", "out.webm", { width: 1920, height: 1080, hardware: true, alpha: [] }).join(" ");
  assert.match(prores, /-i logo\.mov .*-c:v libvpx-vp9 .*-pix_fmt yuva420p/);
  assert.ok(streamAlpha({ codec_name: "vp9", tags: { alpha_mode: "1" } }) && streamAlpha({ codec_name: "prores", pix_fmt: "yuva444p12le" }));
  assert.ok(!streamAlpha({ codec_name: "h264", pix_fmt: "yuv420p" }) && !streamAlpha({ codec_name: "vp9", pix_fmt: "yuv420p" }));
});

// A later failure can retain the whole run. Release large media after its own test passes.
function tempDir(t: TestContext, prefix: string) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  const original = fs.lstatSync(dir);
  t.after(() => {
    if (!("passed" in t) || !t.passed) return;
    const current = fs.lstatSync(dir, { throwIfNoEntry: false });
    if (current?.isDirectory() && current.dev === original.dev && current.ino === original.ino)
      fs.rmSync(dir, { recursive: true, maxRetries: 3 });
  });
  return dir;
}

test("preview key follows the content, not the path", async t => {
  const dir = tempDir(t, "nami-preview-key-");
  const a = path.join(dir, "a.mp4"), b = path.join(dir, "elsewhere.mp4"), c = path.join(dir, "c.mp4");
  fs.writeFileSync(a, Buffer.alloc(3 << 20, 1));
  fs.copyFileSync(a, b);
  const other = Buffer.alloc(3 << 20, 1); other[other.length - 1] = 2;
  fs.writeFileSync(c, other);
  assert.equal(await previewKey(a), await previewKey(b));
  assert.notEqual(await previewKey(a), await previewKey(c));
});

function fixture() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "nami-preview-"));
  const p = createProject("Preview copies");
  const files: Record<string, string> = {};
  const add = (id: string, width: number, height: number) => {
    files[id] = path.join(dir, id + ".mp4");
    fs.writeFileSync(files[id], id);
    p.assets.push({ id, name: id + ".mp4", path: `media/${id}.mp4`, kind: "video", duration: ticks(20), width, height, hasAudio: true });
  };
  add("camera", 3840, 2160);
  add("screen", 2118, 1622);
  add("render", 1920, 1080);
  return { dir, p, files };
}
function fakeEncoder() {
  const jobs: PreviewJob[] = [];
  const encode: PreviewEncoder = (job, progress) => {
    jobs.push(job);
    return { done: (async () => { progress(0.5); fs.writeFileSync(job.output, "copy"); })() };
  };
  return { jobs, encode };
}
const fast = (q: PreviewCopies) => (q.setEnabled(true), q);
// fixture() writes asset IDs, not media. Keep external FFprobe startup out of
// queue tests. The codec and alpha tests provide their own probe inputs.
function fixtureCopies(encode: PreviewEncoder) {
  return new PreviewCopies(encode, async f => path.basename(f, ".mp4"), async () => "h264", async () => undefined);
}
async function untilReady(condition: () => boolean) {
  const deadline = Date.now() + 3000;
  while (!condition() && Date.now() < deadline) await new Promise(r => setTimeout(r, 5));
  assert.ok(condition(), "preview queue did not reach the expected state");
}
const settle = (q: PreviewCopies) => untilReady(() => [...q.status.values()].every(s => s.state === "ready" || s.state === "failed"));

test("copies are made once per heavy video, timeline order first, and reused after a restart", async () => {
  const { dir, p, files } = fixture();
  let project: Project = apply(p, { type: "insert", assetId: "screen", start: 0 }, p.revision);
  project = apply(project, { type: "insert", assetId: "render", start: ticks(20) }, project.revision);
  const { jobs, encode } = fakeEncoder();
  const q = fast(fixtureCopies(encode));
  q.sync(project, dir, async id => files[id]);
  await settle(q);
  assert.deepEqual(jobs.map(j => j.assetId), ["screen"], "a library file not on the timeline gets no copy");
  assert.equal(q.status.get("camera"), undefined);
  project = apply(project, { type: "insert", assetId: "camera", start: ticks(40) }, project.revision);
  q.sync(project, dir, async id => files[id]);
  await settle(q);
  assert.deepEqual(jobs.map(j => j.assetId), ["screen", "camera"], "placing it starts its copy");
  assert.deepEqual(heavyAssets(project).map(a => a.id), ["screen", "camera"]);
  assert.deepEqual(jobs.map(j => [j.width, j.height]), [[1410, 1080], [1920, 1080]]);
  assert.equal(q.status.get("camera")?.state, "ready");
  assert.equal(q.status.get("render"), undefined);
  assert.equal(q.file("camera"), path.join(dir, ".cache", "previews", "camera.mp4"));
  assert.deepEqual(fs.readdirSync(path.join(dir, ".cache", "previews")).sort(), ["camera.mp4", "screen.mp4"]);
  // A fresh app finds the finished copies and makes nothing.
  const again = fakeEncoder();
  const q2 = fast(fixtureCopies(again.encode));
  q2.sync(project, dir, async id => files[id]);
  await settle(q2);
  assert.equal(again.jobs.length, 0);
  assert.equal(q2.status.get("screen")?.state, "ready");
});

test("agent edits (cut, add graphic, layout, caption) start no copy jobs", async () => {
  const { dir, p, files } = fixture();
  let project: Project = apply(p, { type: "insert", assetId: "camera", start: 0 }, p.revision);
  const { jobs, encode } = fakeEncoder();
  const q = fast(fixtureCopies(encode));
  const sync = () => q.sync(project, dir, async id => files[id]);
  sync();
  await settle(q);
  const started = q.jobsStarted;
  assert.equal(started, 1);
  const edits: any[] = [
    { type: "cutRange", start: ticks(2), end: ticks(3), ripple: true },
    { type: "motion", start: ticks(4), motion: { id: "title", name: "Title", engine: "hyperframes/1", revision: 1, source: "<div></div>", parameters: {}, duration: ticks(2) } },
    { type: "layoutAdd", layout: { id: "section", start: 0, duration: ticks(1), kind: "camera" } },
    { type: "captionsEnabled", enabled: true },
    () => { const c = project.clips.find(c => c.assetId === "camera" && c.start <= ticks(10) && c.start + c.duration > ticks(10))!; return { type: "split", id: c.id, at: ticks(10) }; },
  ];
  for (const command of edits) {
    project = apply(project, typeof command === "function" ? command() : command, project.revision);
    sync();
    await settle(q);
  }
  assert.equal(q.jobsStarted, started);
  assert.equal(jobs.length, started);
});

test("a copy that is cut short is thrown away and redone; export pause holds the queue", async () => {
  const { dir, p, files } = fixture();
  const jobs: string[] = [];
  let fail = true;
  const encode: PreviewEncoder = job => {
    jobs.push(job.assetId);
    fs.writeFileSync(job.output, "half");
    return { done: fail ? Promise.reject(new Error("boom")) : Promise.resolve() };
  };
  const placed = apply(p, { type: "insert", assetId: "camera", start: 0 }, p.revision);
  const q = fast(fixtureCopies(encode));
  q.pause("export", true);
  q.sync(placed, dir, async id => files[id]);
  await new Promise(r => setTimeout(r, 30));
  assert.equal(jobs.length, 0, "nothing runs while an export runs");
  q.pause("export", false);
  await settle(q);
  assert.equal(q.status.get("camera")?.state, "failed");
  assert.deepEqual(fs.readdirSync(path.join(dir, ".cache", "previews")), [], "no partial copy is left");
  fail = false;
  const q2 = fast(fixtureCopies(encode));
  q2.sync(placed, dir, async id => files[id]);
  await settle(q2);
  assert.equal(q2.status.get("camera")?.state, "ready");
  await q2.clear();
  assert.equal(fs.existsSync(path.join(dir, ".cache", "previews")), false);
});

test("Full stops and throws away the running copy; Fast starts it again", async t => {
  const { dir, p, files } = fixture();
  const project = apply(p, { type: "insert", assetId: "camera", start: 0 }, p.revision);
  const signals: string[] = [];
  let finish: (() => void) | undefined, fail: ((e: Error) => void) | undefined, runs = 0;
  const encode: PreviewEncoder = job => {
    runs++;
    fs.writeFileSync(job.output, "half");
    const done = new Promise<void>((res, rej) => { finish = () => { fs.writeFileSync(job.output, "copy"); res(); }; fail = rej; });
    return { done, child: { kill: (s: string) => { signals.push(s); if (s === "SIGTERM") fail!(new Error("Stopped")); return true; } } as any };
  };
  const q = fixtureCopies(encode);
  t.after(() => q.stop());
  q.sync(project, dir, async id => files[id]);
  await new Promise(r => setTimeout(r, 30));
  assert.equal(runs, 0, "nothing runs before the editor says Fast");
  q.setEnabled(true);
  q.sync(project, dir, async id => files[id]);
  await untilReady(() => runs >= 1);
  assert.equal(runs, 1);
  q.setEnabled(false);
  await untilReady(() => fs.readdirSync(path.join(dir, ".cache", "previews")).length === 0);
  assert.ok(signals.includes("SIGTERM"), "the running copy is stopped");
  assert.equal(q.status.get("camera")?.state, "waiting");
  assert.deepEqual(fs.readdirSync(path.join(dir, ".cache", "previews")), [], "its partial file is gone");
  q.sync(project, dir, async id => files[id]);
  await new Promise(r => setTimeout(r, 30));
  assert.equal(runs, 1, "Full makes nothing");
  q.setEnabled(true);
  q.sync(project, dir, async id => files[id]);
  await untilReady(() => runs >= 2);
  assert.equal(runs, 2, "Fast starts it again");
  finish!();
  await settle(q);
  assert.equal(q.status.get("camera")?.state, "ready");
});

test("Fast plays the copy and shows the sharp original when paused; Full plays originals only", async () => {
  const s = await import("../apps/desktop/renderer/preview-source");
  s.setPreviewQuality("fast");
  s.setPreviewPlaying(false);
  s.setPreviewRows([{ assetId: "cam", state: "ready", progress: 1 }]);
  assert.equal(s.previewURL("cam"), "nami-media://preview/cam", "plays the light copy");
  assert.equal(s.stillURL("cam"), "nami-media://asset/cam", "the original waits on top for pauses");
  // A copy that becomes ready mid-play waits for the pause.
  s.setPreviewPlaying(true);
  s.setPreviewRows([{ assetId: "cam", state: "ready", progress: 1 }, { assetId: "scr", state: "ready", progress: 1 }]);
  assert.equal(s.previewURL("scr"), "nami-media://asset/scr");
  s.setPreviewPlaying(false);
  assert.equal(s.previewURL("scr"), "nami-media://preview/scr");
  s.setPreviewQuality("full");
  assert.equal(s.previewURL("cam"), "nami-media://asset/cam");
  assert.equal(s.stillURL("cam"), undefined, "Full: one original, nothing on top");
  s.setPreviewQuality("fast");
  s.setPreviewRows([]);
});

test("stopping a hardware copy does not start a software copy in its place", async t => {
  const { ffmpegEncoder } = await import("../packages/project-core/preview-copies");
  const ffmpeg = process.env.NAMI_FFMPEG || "/opt/homebrew/bin/ffmpeg";
  if (!fs.existsSync(ffmpeg)) return t.skip("FFmpeg unavailable");
  const dir = tempDir(t, "nami-preview-stop-");
  const input = path.join(dir, "in.mp4"), output = path.join(dir, "out.part.mp4");
  const { spawnSync } = await import("node:child_process");
  const generated = spawnSync(ffmpeg, ["-v", "error", "-f", "lavfi", "-i", "testsrc2=s=2560x1440:r=60:d=30", "-c:v", "libx264", "-preset", "ultrafast", input]);
  assert.equal(generated.status, 0, generated.stderr?.toString());
  const job = ffmpegEncoder({ assetId: "a", input, output, duration: 30_000_000, width: 1920, height: 1080 }, () => {});
  for (let i = 0; i < 100 && !job.child; i++) await new Promise(r => setTimeout(r, 20));
  job.stop!();
  await assert.rejects(job.done, /Stopped/);
  await new Promise(r => setTimeout(r, 200));
  const left = spawnSync("pgrep", ["-f", output]).stdout.toString().trim();
  assert.equal(left, "", "no encoder left running");
});

test("Full still makes copies preview can't play without (ProRes, or the decoder said no), first, even while playing", async () => {
  const { dir, p, files } = fixture();
  let project: Project = apply(p, { type: "insert", assetId: "camera", start: 0 }, p.revision);
  project = apply(project, { type: "insert", assetId: "render", start: ticks(20) }, project.revision);
  const { jobs, encode } = fakeEncoder();
  const q = new PreviewCopies(encode, async f => path.basename(f, ".mp4"), async f => (f.includes("render") ? "prores" : "h264"), async () => undefined);
  q.pause("playing", true);
  q.sync(project, dir, async id => files[id]);
  await new Promise(r => setTimeout(r, 30));
  await settle(q);
  assert.deepEqual(jobs.map(j => j.assetId), ["render"], "Full: only the ProRes video, whatever its size, while playing");
  assert.equal(q.mustCopy("render"), true);
  assert.deepEqual(q.wanted(project).map(a => a.id), ["render"], "Full rows: only the required copy");
  // The decoder can't play the 4K camera (say HEVC on this Mac): it is made too, still in Full.
  q.require("camera");
  await new Promise(r => setTimeout(r, 30));
  await settle(q);
  assert.deepEqual(jobs.map(j => j.assetId), ["render", "camera"]);
});

test("required copies play in Full and never put the unplayable original on top", async () => {
  const s = await import("../apps/desktop/renderer/preview-source");
  s.setPreviewPlaying(false);
  s.setPreviewQuality("full");
  s.setPreviewRows([{ assetId: "pro", state: "ready", progress: 1, required: true }, { assetId: "cam", state: "ready", progress: 1 }]);
  assert.equal(s.previewURL("pro"), "nami-media://preview/pro", "the copy plays in Full");
  assert.equal(s.stillURL("pro"), undefined, "no original still: it can't be decoded");
  assert.equal(s.previewURL("cam"), "nami-media://asset/cam", "other videos keep the original in Full");
  s.setPreviewRows([{ assetId: "pro", state: "making", progress: 0.4, required: true }]);
  assert.equal(s.previewURL("pro"), "nami-media://asset/pro", "no copy yet");
  assert.equal(s.previewRequired("pro"), true);
  s.setPreviewQuality("fast");
  s.setPreviewRows([]);
});

test("seeking promotes visible work, required copies stay first and indexing can resume after drain", async () => {
  for (const required of [false, true]) {
    const { dir, p, files } = fixture();
    const first = apply(p, { type: "insert", assetId: "screen", start: 0 }, p.revision);
    const both = apply(first, { type: "insert", assetId: "camera", start: ticks(20) }, first.revision);
    const { jobs, encode } = fakeEncoder();
    const q = fast(fixtureCopies(encode));
    const holds: boolean[] = [];
    q.onChange = () => holds.push(q.hasWork);
    q.pause("export", true);
    q.sync(both, dir, async id => files[id]);
    if (required) q.require("screen");
    q.prioritize(ticks(23));
    assert.equal(holds.at(-1), true);
    assert.equal(jobs.length, 0);
    q.pause("export", false);
    await settle(q);
    assert.deepEqual(jobs.map(j => j.assetId), required ? ["screen", "camera"] : ["camera", "screen"]);
    assert.equal(holds.at(-1), false);
    assert.ok(holds.slice(0, -1).every(Boolean));
  }
});

test("probe reads are bounded and late results cannot select a fallback in the next project", async () => {
  const { dir, p, files } = fixture();
  let project = p;
  for (const [i, assetId] of ["screen", "camera", "render"].entries())
    project = apply(project, { type: "insert", assetId, start: ticks(20 * i) }, project.revision);
  const pending: ((value: string) => void)[] = [];
  const seen: string[] = [];
  const q = new PreviewCopies(fakeEncoder().encode, undefined, async f => {
    seen.push(f);
    return new Promise<string>(res => pending.push(res));
  });
  const tick = () => new Promise<void>(resolve => setImmediate(resolve));
  q.sync(project, dir, async id => files[id]);
  q.sync(project, dir, async id => files[id]);
  await tick();
  assert.deepEqual(seen, [files.screen, files.camera]);
  q.sync(project, dir + "-other", async id => "new-" + id);
  pending.splice(0).forEach(done => done("prores"));
  await tick();
  assert.equal(q.mustCopy("screen"), false);
  assert.deepEqual(seen.slice(2), ["new-screen", "new-camera"]);
  pending.splice(0).forEach(done => done("h264"));
  await tick();
  pending.splice(0).forEach(done => done("h264"));
  await tick();
  assert.equal(seen[4], "new-render");
  assert.equal(q.jobsStarted, 0);
});
