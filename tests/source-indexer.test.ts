import { once } from "node:events";
import test from "node:test";
import assert from "node:assert/strict";
import { promises as fs, existsSync } from "node:fs";
import path from "node:path";
import os from "node:os";
import { execFileSync } from "node:child_process";
import sharp from "sharp";
import { binary, copyInto } from "../packages/project-core/store";
import { searchIndexes } from "../packages/project-core/source-index";
import { SourceIndexer, type IndexStatus } from "../apps/desktop/source-indexer";
import { ScreenText } from "../apps/desktop/screen-text";

const S = 1_000_000;
const helper = path.resolve("native/capture-macos/bin/nami-capture");
async function folder(t: any) {
  const dir = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "nami-indexer-")));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  return dir;
}
const card = (text: string, bg: string) =>
  sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="640" height="360"><rect width="100%" height="100%" fill="${bg}"/>
    <text x="40" y="190" font-family="Helvetica" font-size="44" fill="#fff">${text}</text></svg>`)).png().toBuffer();
/** 12 s: "First screen hello" until 5 s, then "Second screen world". No sound. */
async function clip(dir: string) {
  await fs.writeFile(path.join(dir, "a.png"), await card("First screen hello", "#123"));
  await fs.writeFile(path.join(dir, "b.png"), await card("Second screen world", "#612"));
  const out = path.join(dir, "clip.mp4");
  execFileSync(binary("ffmpeg"), ["-v", "error", "-y", "-loop", "1", "-t", "5", "-i", path.join(dir, "a.png"), "-loop", "1", "-t", "7", "-i", path.join(dir, "b.png"),
    "-filter_complex", "[0:v][1:v]concat=n=2:v=1,fps=10,format=yuv420p", "-c:v", "libx264", out]);
  return out;
}
/** Fake OCR: answers with the picture's file name, counting calls. */
function fakeText() {
  const calls: string[] = [];
  return {
    calls,
    make: () => ({ read: async (f: string) => (calls.push(f), { lines: [{ text: "picture " + path.basename(f), box: [0, 0, 1, 1] as [number, number, number, number], conf: 1 }] }), close: async () => {}, kill: () => {} }),
  };
}
const asset = (id: string, extra = {}) => ({ id, name: "clip.mp4", kind: "video" as const, duration: 12 * S, hasAudio: false, ...extra });
function waitFor(ix: SourceIndexer, projectId: string, assetId: string, states: IndexStatus["state"][]) {
  return new Promise<IndexStatus>((resolve) => {
    const check = () => { const s = ix.status(projectId).find((x) => x.assetId === assetId); if (s && states.includes(s.state)) { off(); resolve(s); } };
    const off = ix.onEvent(check);
    check();
  });
}

test("source indexer: frames on scene change and every 2 s, unchanged frames reuse text, index written last", async (t) => {
  const dir = await folder(t), file = await clip(dir);
  const text = fakeText();
  const ix = new SourceIndexer({ ffmpeg: binary("ffmpeg"), text: text.make });
  const seen: IndexStatus[] = [];
  ix.onEvent((projectId, s) => projectId === "p" && seen.push({ ...s }));
  ix.enqueue({ projectId: "p", directory: dir, asset: asset("clip1"), file });
  const done = await waitFor(ix, "p", "clip1", ["ready", "failed"]);
  assert.equal(done.state, "ready", done.error);
  const index = (await ix.read(dir, "clip1"))!;
  const times = index.frames.map((f) => f.t / S);
  assert.equal(times[0], 0);
  for (let i = 1; i < times.length; i++) assert.ok(times[i] - times[i - 1] <= 2.05, `gap before ${times[i]} s`);
  assert.ok(times.some((x) => x >= 5 && x <= 5.5), `a frame right after the change at 5 s: ${times}`);
  // Only the two different screens are read; the rest reuse their text.
  assert.equal(text.calls.length, 2, `read ${text.calls.length} pictures`);
  assert.equal(index.frames.filter((f) => f.same !== undefined).length, index.frames.length - 2);
  assert.equal(index.speechNote, "No sound in this file");
  for (const f of index.frames) {
    const meta = await sharp(ix.thumb(dir, index, f.thumb)).metadata();
    assert.ok(meta.width! <= 320);
  }
  // Full-size working pictures are gone; only the index file and its pictures are left.
  assert.deepEqual((await fs.readdir(path.join(dir, ".cache/materials-index"))).sort(), [index.thumbs, "clip1.json"]);
  assert.deepEqual((await fs.readdir(path.join(dir, ".cache/materials-index", index.thumbs))).length, index.frames.length);
  assert.deepEqual(seen.map((s) => s.state).filter((s, i, a) => s !== a[i - 1]), ["queued", "indexing", "ready"]);
  const pct = seen.filter((s) => s.state === "indexing" && s.percent !== undefined).map((s) => s.percent!);
  assert.ok(pct.every((p, i) => i === 0 || p >= pct[i - 1]), "progress only goes up");
  assert.ok(done.frames === index.frames.length && done.seconds! >= 0);
});

test("source indexer: a stopped run leaves no index; asking again builds it; a changed file is stale", async (t) => {
  const dir = await folder(t), file = await clip(dir);
  const slow = { make: () => ({ read: () => new Promise<any>((r) => setTimeout(() => r({ lines: [] }), 400)), close: async () => {}, kill: () => {} }) };
  const ix = new SourceIndexer({ ffmpeg: binary("ffmpeg"), text: slow.make });
  ix.enqueue({ projectId: "p", directory: dir, asset: asset("c"), file });
  await waitFor(ix, "p", "c", ["indexing"]);
  ix.cancel("p");
  await new Promise((r) => setTimeout(r, 800));
  assert.equal(await ix.read(dir, "c"), null);
  assert.equal(ix.status("p").length, 0);
  ix.enqueue({ projectId: "p", directory: dir, asset: asset("c"), file });
  assert.equal((await waitFor(ix, "p", "c", ["ready", "failed"])).state, "ready");
  assert.ok(await ix.read(dir, "c"));
  assert.ok(await ix.fresh(dir, "c", file));
  await fs.appendFile(file, Buffer.from([0]));
  assert.equal(await ix.fresh(dir, "c", file), false);
  const index = (await ix.read(dir, "c"))!;
  assert.deepEqual((await fs.readdir(path.join(dir, ".cache/materials-index"))).sort(), [index.thumbs, "c.json"], "no half-built folders left behind");
});

test("source indexer: an old index folder that can't be deleted never blocks a rebuild", async (t) => {
  const dir = await folder(t), file = await clip(dir);
  const ix = new SourceIndexer({ ffmpeg: binary("ffmpeg"), text: fakeText().make });
  ix.enqueue({ projectId: "p", directory: dir, asset: asset("d"), file });
  await waitFor(ix, "p", "d", ["ready"]);
  const first = (await ix.read(dir, "d"))!;
  // Like a stuck file on a network drive: the old pictures can't be removed.
  const stuck = path.join(dir, ".cache/materials-index", first.thumbs);
  await fs.chmod(stuck, 0o555);
  ix.retry({ projectId: "p", directory: dir, asset: asset("d"), file });
  const done = await waitFor(ix, "p", "d", ["ready", "failed"]);
  assert.equal(done.state, "ready", done.error);
  const second = (await ix.read(dir, "d"))!;
  assert.notEqual(second.thumbs, first.thumbs);
  assert.ok((await fs.stat(ix.thumb(dir, second, second.frames[0].thumb))).size > 0);
  await fs.chmod(stuck, 0o755);
});

test("source indexer: sound is transcribed when there is some; a failure leaves a note, not a failed index", async (t) => {
  const dir = await folder(t), file = await clip(dir);
  const words = [{ start: 1 * S, end: 1.4 * S, text: "hello" }, { start: 1.5 * S, end: 2 * S, text: "there" }];
  let ix = new SourceIndexer({ ffmpeg: binary("ffmpeg"), text: fakeText().make, speech: async job => {
    assert.equal(job.directory,dir);
    assert.equal(job.asset.id,"s");
    assert.equal(job.file,file);
    return {words};
  } });
  ix.enqueue({ projectId: "p", directory: dir, asset: asset("s", { hasAudio: true }), file });
  await waitFor(ix, "p", "s", ["ready"]);
  assert.deepEqual((await ix.read(dir, "s"))!.speech, words);
  ix = new SourceIndexer({ ffmpeg: binary("ffmpeg"), text: fakeText().make, speech: async () => { throw new Error("Download this model first"); } });
  ix.enqueue({ projectId: "p", directory: dir, asset: asset("s2", { hasAudio: true }), file });
  await waitFor(ix, "p", "s2", ["ready"]);
  assert.match((await ix.read(dir, "s2"))!.speechNote!, /model/);
});

test("source indexer: with the native helper, the clip's text is searchable at the right time", { skip: !existsSync(helper) && "native helper not built" }, async (t) => {
  const dir = await folder(t), file = await clip(dir);
  const ix = new SourceIndexer({ ffmpeg: binary("ffmpeg"), text: () => new ScreenText(helper, undefined, 15_000) });
  ix.enqueue({ projectId: "p", directory: dir, asset: asset("n"), file });
  await waitFor(ix, "p", "n", ["ready"]);
  const [hit] = searchIndexes([(await ix.read(dir, "n"))!], "second screen world");
  assert.ok(hit, "found");
  assert.ok(hit.start >= 5 * S && hit.start <= 5.5 * S, `starts at ${hit.start}`);
  assert.equal(hit.end, 12 * S);
});

test("media copy: progress is reported, and a failed copy leaves no half file", async (t) => {
  const dir = await folder(t);
  const from = path.join(dir, "big.bin");
  await fs.writeFile(from, Buffer.alloc(3_000_000, 7));
  const to = path.join(dir, "out", "big.bin");
  await fs.mkdir(path.dirname(to));
  const seen: number[] = [];
  await copyInto(from, to, 3_000_000, (b) => seen.push(b));
  assert.equal(seen.at(-1), 3_000_000);
  assert.equal((await fs.stat(to)).size, 3_000_000);
  assert.deepEqual(await fs.readdir(path.dirname(to)), ["big.bin"]);
  await assert.rejects(copyInto(path.join(dir, "missing.bin"), path.join(dir, "out", "x.bin"), 1));
  assert.deepEqual(await fs.readdir(path.dirname(to)), ["big.bin"]);
});

test("paused background encoder stops on loss of the owner pipe", async t => {
  const partial = path.join(await folder(t), "output.part.mp4");
  await fs.writeFile(partial, "unfinished");
  const { backgroundProcess, pauseBackground } = await import("../packages/project-core/background-process");
  const child = backgroundProcess(process.execPath, ["-e", "console.log(process.pid);setInterval(()=>{},5000)"], partial);
  const closed = once(child, "close");
  const pid = Number((await once(child.stdout, "data"))[0]);
  pauseBackground(child, true);
  child.stdin.end();
  await closed;
  assert.ok(pid > 0);
  assert.equal(existsSync(partial), false);
  assert.throws(() => process.kill(pid, 0), { code: "ESRCH" });
});

test("stopping an indexer cancels its queue and blocks late work", async t => {
  const dir = await folder(t);
  const ix = new SourceIndexer({ ffmpeg: binary("ffmpeg"), text: fakeText().make });
  const job = { projectId: "p", directory: dir, asset: asset("clip1"), file: path.join(dir, "clip.mp4") };
  ix.pause(true);
  ix.enqueue(job);
  assert.equal(ix.status("p")[0].state, "queued");
  ix.stop();
  ix.enqueue(job);
  ix.pause(false);
  assert.deepEqual(ix.status("p"), []);
});

test("source indexer waits for preview, playback and export to all release it", async (t) => {
  const dir = await folder(t);
  const ix = new SourceIndexer({ ffmpeg: binary("ffmpeg"), text: fakeText().make });
  ix.pause(true, "preview");
  ix.pause(true);
  ix.pause(true, "export");
  ix.enqueue({ projectId: "p", directory: dir, asset: asset("clip1"), file: path.join(dir, "missing.mp4") });
  ix.pause(false, "preview");
  ix.pause(false);
  await new Promise<void>(resolve => setImmediate(resolve));
  assert.equal(ix.status("p")[0].state, "queued");
  ix.pause(false, "export");
  assert.equal((await waitFor(ix, "p", "clip1", ["failed"])).state, "failed");
});
