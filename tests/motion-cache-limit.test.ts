import test, { type TestContext } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { markUsed, trimMotionCache } from "../packages/motion/cache-limit";

const HOUR = 3_600_000;
const render = (n: number) => String(n).padStart(64, "0") + ".mov";
/** Files of 100 bytes, each last used the given number of hours ago. */
function folder(t: TestContext, files: Record<string, number>) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "namicut-graphics-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  for (const [name, hours] of Object.entries(files)) {
    const file = path.join(root, name), used = new Date(Date.now() - hours * HOUR);
    fs.writeFileSync(file, Buffer.alloc(100));
    fs.utimesSync(file, used, used);
  }
  return { root, names: () => fs.readdirSync(root).sort() };
}
const idle = () => false;

test("saved graphics: the least recently used go first, only until the folder fits", async (t) => {
  const f = folder(t, { [render(1)]: 9, [render(2)]: 30, [render(3)]: 5, [render(4)]: 20 });
  assert.deepEqual(await trimMotionCache(f.root, idle, { limit: 250 }), { removed: 2, bytes: 200 });
  assert.deepEqual(f.names(), [render(1), render(3)]);
  assert.equal((await trimMotionCache(f.root, idle, { limit: 250 })).removed, 0);
});

test("saved graphics: using an old one again keeps it", async (t) => {
  const f = folder(t, { [render(1)]: 30, [render(2)]: 20, [render(3)]: 10 });
  await markUsed(path.join(f.root, render(1)));
  await trimMotionCache(f.root, idle, { limit: 200 });
  assert.deepEqual(f.names(), [render(1), render(3)]);
});

test("saved graphics: nothing goes during an export or within an hour of use", async (t) => {
  const f = folder(t, { [render(1)]: 30, [render(2)]: 0.5, [render(3)]: 0.1 });
  assert.equal((await trimMotionCache(f.root, () => true, { limit: 0 })).removed, 0);
  assert.equal(f.names().length, 3);
  // An export that starts part way stops the rest.
  let asked = 0;
  await trimMotionCache(f.root, () => asked++ > 0, { limit: 0 });
  assert.deepEqual(f.names(), [render(2), render(3)]);
  await trimMotionCache(f.root, idle, { limit: 0 });
  assert.deepEqual(f.names(), [render(2), render(3)]);
});

test("saved graphics: crash leftovers go, other files and links are never touched", async (t) => {
  const old = render(1) + ".0b0f9e0a-1111-4222-8333-444455556666.mov", fresh = render(2) + ".abc.mov";
  const f = folder(t, { [old]: 2, [fresh]: 0.1, "my-video.mov": 900, "notes.txt": 900 });
  const outside = folder(t, { "original.mov": 900 });
  fs.mkdirSync(path.join(f.root, "diagnostics"));
  let link = true;
  try { fs.symlinkSync(path.join(outside.root, "original.mov"), path.join(f.root, render(9))); } catch { link = false; }
  await trimMotionCache(f.root, idle, { limit: 0 });
  assert.deepEqual(f.names(), [...(link ? [render(9)] : []), fresh, "diagnostics", "my-video.mov", "notes.txt"].sort());
  assert.deepEqual(outside.names(), ["original.mov"]);
});

test("saved graphics: crash leftovers go before any finished one", async (t) => {
  const part = render(2) + ".abc.mov", f = folder(t, { [render(1)]: 30, [part]: 2, [render(3)]: 5 });
  assert.deepEqual(await trimMotionCache(f.root, idle, { limit: 200 }), { removed: 1, bytes: 200 });
  assert.deepEqual(f.names(), [render(1), render(3)]);
});

test("saved graphics: a missing folder is fine", async () => {
  assert.deepEqual(await trimMotionCache(path.join(os.tmpdir(), "namicut-no-such-folder"), idle), { removed: 0, bytes: 0 });
});
