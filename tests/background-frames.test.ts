import test from "node:test";
import assert from "node:assert/strict";
import { mkdir, rename, symlink, mkdtemp, readdir, readFile, rm, stat, utimes, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { apply, createProject } from "../packages/project-core/index";
import { frameRange, syncFrameRoot } from "../packages/export/frame";
import { exportFrameCount } from "../packages/project-core/frames";
import { FrameService } from "../apps/desktop/frame-service";

function project() {
  return apply(
    createProject("Frames"),
    {
      type: "import",
      assets: [{ id: "a1", name: "clip.mp4", path: "media/a1.mp4", kind: "video", duration: 4_000_000, width: 640, height: 360, hasAudio: false, offset: 0 }],
    } as any,
    0,
  );
}

test("a background frame covers exactly one export frame inside the timeline", () => {
  const p = project();
  const r = frameRange(p, 1_500_000);
  assert.equal(r.start, 1_500_000);
  assert.equal(exportFrameCount(r, p.canvas.fps), 1);
  const last = frameRange(p, 3_999_999);
  assert.ok(last.end <= 4_000_000);
  assert.throws(() => frameRange(p, 4_000_000), /inside the timeline/);
  assert.throws(() => frameRange(p, -1), /inside the timeline/);
  assert.throws(() => frameRange(p, 1.5), /inside the timeline/);
  assert.throws(() => frameRange(createProject("Empty"), 0), /This video is empty/);
});

test("the frame folder reuses unchanged media and refreshes changed media", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "namicut-frame-root-"));
  try {
    const source = path.join(dir, "source.mp4"), root = path.join(dir, "root");
    await writeFile(source, "first");
    const st = await stat(source);
    const files = [{ source, target: "media/a1.mp4", size: st.size, mtimeMs: st.mtimeMs }];
    const p = project();
    await syncFrameRoot(root, p, files);
    assert.equal(await readFile(path.join(root, "media/a1.mp4"), "utf8"), "first");
    assert.equal(JSON.parse(await readFile(path.join(root, "project.nami.json"), "utf8")).id, p.id);
    // Unchanged source: the existing copy is kept.
    await writeFile(path.join(root, "media/a1.mp4"), "kept copy");
    await syncFrameRoot(root, p, files);
    assert.equal(await readFile(path.join(root, "media/a1.mp4"), "utf8"), "kept copy");
    // A different source file (new size/time) is copied again.
    await writeFile(source, "second version");
    await utimes(source, new Date(), new Date(Date.now() + 5000));
    const changed = await stat(source);
    await syncFrameRoot(root, p, [{ ...files[0], size: changed.size, mtimeMs: changed.mtimeMs }]);
    assert.equal(await readFile(path.join(root, "media/a1.mp4"), "utf8"), "second version");
    await writeFile(path.join(root, "untracked"), "keep");
    await syncFrameRoot(root, p, []);
    await assert.rejects(stat(path.join(root, "media/a1.mp4")), { code: "ENOENT" });
    assert.equal(await readFile(path.join(root, "untracked"), "utf8"), "keep");
    await assert.rejects(syncFrameRoot(root, p, [{ ...files[0], target: "../escape.mp4" }]), /escapes/);
    // The plan's size/time must still match when copying.
    await assert.rejects(syncFrameRoot(path.join(dir, "other"), p, [{ ...files[0], size: 1 }]), /changed while preparing/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("frames for a stopped agent are cancelled, including queued ones", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "namicut-frame-queue-"));
  try {
    // A worker that never finishes on its own, so the queue holds while we cancel.
    const worker = path.join(dir, "worker.cjs");
    await writeFile(worker, "setInterval(() => {}, 1000);");
    const frames = new FrameService(process.execPath, worker, "", dir, 30_000);
    const request = { project: project(), files: [], root: path.join(dir, "r"), time: 0, cacheRoot: dir, sourceCache: dir };
    const first = frames.render(request, "first");
    const owner = "agent-x";
    const running = frames.render(request, owner), queued = frames.render(request, owner);
    const outcomes = [assert.rejects(running, /cancelled/), assert.rejects(queued, /cancelled/)];
    const started = Date.now();
    frames.cancel(owner);
    await Promise.all(outcomes);
    assert.ok(Date.now() - started < 2000, "waiting frames stop at once, not when their turn comes");
    // The other owner's frame was not affected by that cancel; end it so the test finishes.
    const firstDone = assert.rejects(first, /cancelled/);
    frames.cancel("first");
    await firstDone;
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("a single frame never waits behind previews, and two previews run at once", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "namicut-frame-lines-"));
  try {
    // Previews hang until cancelled; a frame writes its PNG and answers at once.
    const worker = path.join(dir, "worker.cjs");
    await writeFile(worker, `const fs=require("fs");const r=JSON.parse(fs.readFileSync(process.argv[3],"utf8"));
if(r.kind==="preview"){fs.writeFileSync(r.work+".started",r.root);setInterval(()=>{},1000);}
else{fs.writeFileSync(r.output,"png");console.log("NAMI_FRAME "+JSON.stringify({type:"result",result:{}}));}`);
    const frames = new FrameService(process.execPath, worker, "", dir, 30_000);
    const base = { project: project(), files: [], root: path.join(dir, "r"), cacheRoot: dir, sourceCache: dir };
    const previews = ["a", "b", "c"].map((o) => frames.preview({ ...base, start: 0, end: 1_000_000 } as any, o));
    const done = previews.map((p) => assert.rejects(p, /cancelled/));
    const started = Date.now();
    assert.equal(String(await frames.render({ ...base, time: 0 }, "d")), "png");
    assert.ok(Date.now() - started < 5000, "the frame did not wait for the hanging previews");
    // Two previews started; the third waits for a free slot.
    const jobs = path.join(dir, "jobs");
    const startedPreviews = async () => (await readdir(jobs, { recursive: true })).filter((file) => file.endsWith(".started"));
    for (let i = 0; i < 50 && (await startedPreviews()).length < 2; i++) await new Promise((r) => setTimeout(r, 100));
    const markers = await startedPreviews();
    assert.equal(markers.length, 2);
    const roots = await Promise.all(markers.map((file) => readFile(path.join(jobs, file), "utf8")));
    assert.equal(new Set([base.root, ...roots]).size, 3, "concurrent workers must not replace each other's snapshots");
    for (const o of ["a", "b", "c"]) frames.cancel(o);
    await Promise.all(done);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("auto preview mode switches for concurrent renders and active exports", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "namicut-preview-load-"));
  try {
    const worker = path.join(dir, "worker.cjs");
    await writeFile(worker, `const req=JSON.parse(require("fs").readFileSync(process.argv[3],"utf8"));
console.log("NAMI_FRAME "+JSON.stringify({type:"result",result:{video:{mode:req.mode},timings:{}}}));`);
    const frames = new FrameService(process.execPath, worker, "", dir);
    const request = {
      project: project(), files: [], root: path.join(dir, "root"), cacheRoot: dir, sourceCache: dir,
      start: 0, end: 1_000_000, show: ["video" as const], times: [], video: path.join(dir, "preview.mp4"),
    };
    let exporting = false;
    const preview = (owner: string, mode: "auto" | "quality" = "auto") =>
      frames.preview(request, owner, mode, () => exporting);
    assert.equal((await preview("solo")).video?.mode, "quality");
    const concurrent = await Promise.all(["one", "two", "three", "four"].map((owner) => preview(owner)));
    assert.deepEqual(concurrent.map((result) => result.video?.mode), ["quick", "quick", "quick", "quick"]);
    assert.ok(concurrent.every((result) => typeof result.timings.queue === "number"));
    exporting = true;
    assert.equal((await preview("with-export")).video?.mode, "quick");
    assert.equal((await preview("explicit", "quality")).video?.mode, "quality");
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("idle frame slots expire, switch projects and never delete a supplied path", async t => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "namicut-slots-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const worker = path.join(dir, "worker.cjs");
  await writeFile(worker, `const fs = require("fs"), r = JSON.parse(fs.readFileSync(process.argv[3]));
    fs.mkdirSync(r.root, {recursive:true});
    fs.writeFileSync(r.output, r.root);
    console.log('NAMI_FRAME {"type":"result"}');`);
  const frames = new FrameService(process.execPath, worker, "", dir, 5000, 200);
  const render = async (root: string) => String(await frames.render({
    project: project(), files: [], root, cacheRoot: dir, sourceCache: dir, time: 0,
  }));
  const first = await render(worker);
  assert.equal(await render(worker), first);
  const second = await render(dir);
  assert.notEqual(first, second);
  await assert.rejects(stat(first), { code: "ENOENT" });
  for (let i = 0; i < 100 && await stat(second).catch(() => false); i++)
    await new Promise(r => setTimeout(r, 10));
  await assert.rejects(stat(second), { code: "ENOENT" });
  const third = await render(dir);
  frames.close();
  await assert.rejects(stat(third), { code: "ENOENT" });
  assert.ok((await stat(worker)).isFile());
});

test("recovery skips live workers, other apps, links and old project directories", async t => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "namicut-orphans-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const dead = 2147483647;
  const orphan = async (pid: number, worker: number) => {
    const root = path.join(dir, `slot-${pid}-${crypto.randomUUID()}`);
    await mkdir(root);
    await writeFile(path.join(root, "worker.pid"), String(worker));
    return root;
  };
  const stopped = await orphan(dead, dead);
  const live = await orphan(dead, process.pid), other = await orphan(process.pid, dead);
  const projects = path.join(dir, "projects");
  await mkdir(projects);
  await writeFile(path.join(projects, "worker.pid"), String(dead));
  const alias = path.join(dir, `slot-${dead}-${crypto.randomUUID()}`);
  await symlink(projects, alias);
  await new FrameService(process.execPath, "", "", dir).recover();
  await assert.rejects(stat(stopped), { code: "ENOENT" });
  for (const folder of [live, other, alias, projects]) assert.ok((await stat(folder)).isDirectory());
});

test("a replaced source refreshes the frame even with matching size and timestamp", async t => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "namicut-replace-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const root = path.join(dir, "slot"), source = path.join(dir, "clip");
  const time = new Date(1700000000000);
  const files = [{ source, target: "media/clip", size: 3, mtimeMs: time.getTime() }];
  for (const text of ["one", "two"]) {
    await writeFile(source + text, text);
    await utimes(source + text, time, time);
    await rename(source + text, source);
    await syncFrameRoot(root, project(), files);
    assert.equal(await readFile(path.join(root, "media/clip"), "utf8"), text);
  }
  await rm(path.join(root, "media"), { recursive: true });
  await symlink(dir, path.join(root, "media"));
  await assert.rejects(syncFrameRoot(root, project(), []), /escapes/);
  assert.equal(await readFile(source, "utf8"), "two");
});

test("a replaced frame slot cannot redirect cleanup through a directory link", async t => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "namicut-slot-link-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const slot = path.join(dir, "slot"), outside = path.join(dir, "outside");
  await mkdir(outside);
  await writeFile(path.join(outside, "original"), "keep");
  await writeFile(path.join(outside, "frame-manifest.json"), JSON.stringify({ original: {} }));
  await symlink(outside, slot);
  await assert.rejects(syncFrameRoot(slot, project(), []), /frame folder/i);
  assert.equal(await readFile(path.join(outside, "original"), "utf8"), "keep");
});
