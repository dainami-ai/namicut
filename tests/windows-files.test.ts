import test from "node:test";
import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { copyWithProgress, inside, retryBusy, samePath } from "../packages/project-core/files";
import { fileHash } from "../packages/project-core/linked-media";
import { plainNames } from "../apps/desktop/speech-audio";
import { pointTo } from "../packages/export/snapshot";
import { run } from "../packages/project-core/store";
const busy = (code: string) => Object.assign(new Error(code), { code });

test("a whole drive can be a workspace, and its neighbours stay outside", () => {
  assert.ok(inside("D:\\", "D:\\film.mp4", path.win32));
  assert.ok(inside("D:\\Videos", "d:\\videos\\a\\b.mp4", path.win32));
  assert.ok(inside("D:\\Videos", "D:\\Videos\\..hidden", path.win32));
  assert.ok(!inside("D:\\", "C:\\film.mp4", path.win32));
  assert.ok(!inside("D:\\Videos", "D:\\Videos2\\film.mp4", path.win32));
  assert.ok(!inside("D:\\Videos", "D:\\", path.win32));
  assert.ok(!inside("D:\\Videos", "\\\\server\\share\\film.mp4", path.win32));
  assert.ok(inside("/", "/film.mp4", path.posix));
  assert.ok(!inside("/videos", "/videos2/film.mp4", path.posix));
});

test("big and small letters name the same folder on Windows only", () => {
  assert.ok(samePath("C:\\Programs\\NamiCut", "c:\\programs\\namicut", path.win32));
  assert.ok(!samePath("C:\\Programs\\NamiCut", "C:\\Programs\\NamiCut2", path.win32));
  assert.ok(!samePath("/apps/NamiCut", "/apps/namicut", path.posix));
});

test("saving waits for a busy file, but not for other errors or on a Mac", async () => {
  let tries = 0;
  assert.equal(await retryBusy(() => { if (++tries < 4) throw busy("EPERM"); return "saved"; }, true, 1), "saved");
  assert.equal(tries, 4);
  tries = 0;
  await assert.rejects(retryBusy(() => { tries++; throw busy("ENOENT"); }, true, 1), { code: "ENOENT" });
  assert.equal(tries, 1);
  await assert.rejects(retryBusy(() => { tries++; throw busy("EPERM"); }, false, 1), { code: "EPERM" });
  assert.equal(tries, 2);
  await assert.rejects(retryBusy(() => { throw busy("EBUSY"); }, true, 1), { code: "EBUSY" });
});

test("a file link that Windows refuses becomes a copy; other errors still stop", async () => {
  assert.equal(await pointTo("a", "b", async () => { throw busy("EPERM"); }), false);
  assert.equal(await pointTo("a", "b", async () => {}), true);
  await assert.rejects(pointTo("a", "b", async () => { throw busy("ENOSPC"); }), { code: "ENOSPC" });
});

test("big copies and checks say how far they are", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "nami-copy-"));
  try {
    const from = path.join(dir, "a"), to = path.join(dir, "b"), data = Buffer.alloc(3 << 20, 7);
    await writeFile(from, data);
    const copied: number[] = [], read: number[] = [];
    await copyWithProgress(from, to, (n) => copied.push(n));
    assert.ok(copied.length > 1 && copied.at(-1) === data.length);
    assert.deepEqual(await readFile(to), data);
    assert.equal(await fileHash(to, (n) => read.push(n)), await fileHash(from));
    assert.equal(read.at(-1), data.length);
    await assert.rejects(copyWithProgress(from, to, () => {}), { code: "EEXIST" });
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("speech finds its files when the user's name has letters outside English", async () => {
  const home = await mkdtemp(path.join(os.tmpdir(), "nami-José-陈-"));
  try {
    const dir = path.join(home, "work"), models = path.join(home, "models");
    await mkdir(dir); await mkdir(models);
    await writeFile(path.join(models, "ggml.bin"), "model");
    const files = { wav: path.join(dir, "audio.wav"), out: path.join(dir, "transcript"), model: path.join(models, "ggml.bin"), vad: path.join(models, "ggml.bin") };
    assert.deepEqual(await plainNames(dir, files, false), files);
    const names = await plainNames(dir, files, true);
    assert.equal(names.cwd, dir);
    for (const name of [names.wav, names.out, names.model, names.vad]) assert.match(name, /^[\x20-\x7e]+$/);
    assert.equal(await readFile(path.join(dir, names.model), "utf8"), "model");
    await rm(dir, { recursive: true, force: true });
    assert.equal(await readFile(files.model, "utf8"), "model");
  } finally {
    await rm(home, { recursive: true, force: true });
  }
});

test("A tool's answer is read to the end, even when it arrives after the tool stops", async () => {
  const late = `require("node:child_process").spawn(process.execPath, ["-e", "setTimeout(() => console.log('late answer'), 300)"], { stdio: "inherit", detached: true, windowsHide: true }).unref()`; // Windows ends children that are not detached.
  assert.equal((await run(process.execPath, ["-e", late])).trim(), "late answer");
});
