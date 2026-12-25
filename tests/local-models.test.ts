import test from "node:test";
import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import { createHash } from "node:crypto";
import path from "node:path";
import os from "node:os";
import { LocalModels } from "../apps/desktop/local-models";

async function fixture(t: import("node:test").TestContext) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "models-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const file = path.join(root, "models", "speech.bin"), shared = path.join(root, "shared.bin");
  const m = { id: "speech", name: "Speech", bytes: 4, file, shared,
    sha: createHash("sha256").update("good").digest("hex"), url: "https://example.invalid/model" };
  const models = new LocalModels(root, [m]);
  const {id} = m;
  await fs.mkdir(path.dirname(file));
  return {root, file, shared, models, id, m};
}

test("same-size damage fails readiness and repair rechecks before atomic replacement", async t => {
  const {file, models, id} = await fixture(t);
  await fs.writeFile(file, "oops");
  assert.equal((await models.info(id)).ready, false);
  assert.equal((await models.info(id)).damaged, true);
  let body = "nope";
  const fetch = t.mock.method(globalThis, "fetch", async () => new Response(body));
  await assert.rejects(models.download(id), /verification/);
  assert.deepEqual(await fs.readdir(path.dirname(file)), ["speech.bin"]);
  assert.equal(await fs.readFile(file, "utf8"), "oops");
  body = "good";
  await models.download(id);
  assert.equal((await models.info(id)).ready, true);
  await models.download(id);
  await models.download(id);
  assert.equal(fetch.mock.callCount(), 2);
  await fs.writeFile(file + ".other","evil");
  await fs.rename(file + ".other", file);
  assert.equal(await models.location(id), undefined);
});

test("only idle, app-owned downloads are removable, even with a shared fallback", async t => {
  const {file, shared, models, id} = await fixture(t);
  await fs.writeFile(file, "oops");
  await fs.writeFile(shared, "good");
  assert.equal(await models.location(id), shared);
  await models.use(id, async () => { await assert.rejects(models.remove(id), /in use/); });
  await models.remove(id);
  assert.equal(await models.location(id), shared);
  await assert.rejects(models.remove(id), /No app/);
  await assert.rejects(models.remove("../shared.bin"), /Unknown/);
  await fs.link(shared,file);
  await assert.rejects(models.remove(id), /linked/);
  assert.equal((await models.describe(id)).blocked, true);
  assert.equal(await fs.readFile(shared,"utf8"), "good");
});

test("a redirected app cache cannot remove or overwrite another folder", async t => {
  const {root, file, models, id} = await fixture(t);
  const other = path.join(root, "other");
  await fs.rename(path.dirname(file),other);
  await fs.writeFile(path.join(other,"speech.bin"),"good");
  await fs.symlink(other,path.dirname(file),process.platform === "win32" ? "junction" : "dir");
  await assert.rejects(models.remove(id), /folder/);
  await assert.rejects(models.download(id), /folder/);
  assert.equal(await fs.readFile(path.join(other,"speech.bin"),"utf8"),"good");
});

test("concurrent requests share one transfer with independent approval checks", async t => {
  const {models, id} = await fixture(t);
  let allowed = true;
  const fetch = t.mock.method(globalThis, "fetch", async () => { allowed = false; return new Response("good"); });
  const first = models.download(id, undefined, () => { if (!allowed) throw Error("revoked"); });
  const second = models.download(id);
  await assert.rejects(models.remove(id), /in use/);
  await assert.rejects(first, /revoked/);
  await second;
  assert.equal(fetch.mock.callCount(), 1);
  assert.equal((await models.info(id)).ready, true);
});

test("cancel, loss of the last approval and oversize downloads never replace the original", async t => {
  const {models, file, id} = await fixture(t);
  await fs.writeFile(file, "oops");
  let allowed = true, body = "good";
  t.mock.method(globalThis, "fetch", async () => new Response(body));
  await assert.rejects(models.download(id, () => models.cancel(id)), /abort/i);
  await assert.rejects(models.download(id, () => {allowed = false;}, () => {
    if (!allowed) throw Error("revoked");
  }), /cancelled/);
  body = "excess";
  await assert.rejects(models.download(id), /size/);
  assert.equal(await fs.readFile(file, "utf8"), "oops");
  assert.deepEqual(await fs.readdir(path.dirname(file)), ["speech.bin"]);
});
