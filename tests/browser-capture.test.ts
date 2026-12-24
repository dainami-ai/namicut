import test, { type TestContext } from "node:test";
import assert from "node:assert/strict";
import { promises as fs, readdirSync } from "node:fs";
import { execFileSync } from "node:child_process";
import os from "node:os";
import path from "node:path";
import { BrowserCaptureQueue } from "../packages/project-core/browser-capture";
import { binary, ProjectStore, type ProjectSession } from "../packages/project-core/store";
import { operationScope } from "../packages/project-core/operation-scope";

function gate() {
  let release!: () => void;
  const waiting = new Promise<void>((resolve) => (release = resolve));
  return { waiting, release };
}
async function fixture(t: TestContext) {
  const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "browser-tests-")));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const scratch = path.join(root, "spool");
  await fs.mkdir(scratch);
  const store = new ProjectStore();
  await store.setWorkspace(root);
  await store.create("Flow");
  const a = store.session!;
  await store.create("Wire");
  const b = store.session!;
  const queue = new BrowserCaptureQueue(scratch, 2);
  return { root, scratch, a, b, queue };
}
function owner(session: ProjectSession) {
  return { session, maxBytes: 1024 * 1024, check: () => {}, signal: new AbortController().signal };
}
const video = (dir: string, colour: string) => {
  const file = path.join(dir, "capture.mp4");
  execFileSync(binary("ffmpeg"), [
    "-v",
    "error",
    "-f",
    "lavfi",
    "-i",
    "color=c=" + colour + ":s=320x180:r=30:d=1",
    "-c:v",
    "libx264",
    "-pix_fmt",
    "yuv420p",
    file,
  ]);
  return file;
};

test("constrained recording queues visibly, cancels a waiter and resumes in the right approval", async (t) => {
  const { queue, a, b, scratch } = await fixture(t);
  queue.setConstrained(true);
  const start = gate(),
    end = gate();
  const first = queue.submit(owner(a), async (ctx) => {
    start.release();
    await end.waiting;
    ctx.check();
    return ctx.id;
  });
  await start.waiting;
  const cancelled = queue.submit(owner(a), async () => assert.fail("Cancelled waiter started"));
  const last = operationScope.run({ check: () => {}, inputs: [] }, () =>
    queue.submit(owner(b), async (ctx) => {
      assert.deepEqual(operationScope.getStore()?.inputs, []);
      return ctx.id;
    }),
  );
  assert.equal(last.status().position, 2);
  const copy = last.status();
  copy.stage = "done";
  assert.equal(last.status().stage, "queued");
  assert.match(last.status().reason!, /load/);
  cancelled.cancel();
  await assert.rejects(cancelled.result, /abort/i);
  assert.equal(last.status().position, 1);
  end.release();
  assert.notEqual(await first.result, await last.result);
  assert.equal(last.status().stage, "done");
  assert.deepEqual(await fs.readdir(scratch), []);
});

test("one owner aborting, running out of space or losing access cannot interrupt the other project", async (t) => {
  const { queue, a, b, scratch, root } = await fixture(t);
  const original = await fs.readdir(path.join(a.directory, "media"));
  const together = gate(),
    resume = gate(),
    stop = new AbortController();
  const bad = queue.submit({ ...owner(a), signal: stop.signal }, async (ctx) => {
    await fs.writeFile(path.join(ctx.directory, "abandoned"), "partial");
    together.release();
    await resume.waiting;
    ctx.check();
  });
  const survivor = queue.submit(owner(b), async (ctx) => {
    await together.waiting;
    const file = video(ctx.directory, "navy");
    stop.abort();
    resume.release();
    return ctx.register({ file }, 0);
  });
  await assert.rejects(bad.result, /abort/i);
  assert.equal((await survivor.result).projectId, b.id);
  assert.equal(bad.status().stage, "cancelled");
  const low = queue.submit({ ...owner(a), maxBytes: 1 }, async (ctx) =>
    ctx.register({ file: video(ctx.directory, "pink") }, 0),
  );
  await assert.rejects(low.result, /budget/);
  let revoked = false;
  const late = queue.submit(
    {
      ...owner(a),
      check() {
        if (readdirSync(a.directory).some((name) => name.startsWith("project.nami.json.") && name.endsWith(".tmp")))
          revoked = true;
        if (revoked) throw new Error("revoked");
      },
    },
    async (ctx) => ctx.register({ file: video(ctx.directory, "red") }, 0),
  );
  await assert.rejects(late.result, /revoked/);
  assert.ok(revoked);
  assert.equal(a.project.revision, 0);
  assert.deepEqual(await fs.readdir(path.join(a.directory, "media")), original);
  assert.deepEqual(await fs.readdir(scratch), []);
  const reopen = new ProjectStore();
  await reopen.setWorkspace(root);
  await reopen.open(a.id);
  assert.equal(reopen.project!.revision, 0);
  await reopen.open(b.id);
  assert.equal(reopen.project!.clips.length, 1);
});

test("two live recordings in one project reject stale registration and retain both takes on explicit retry", async (t) => {
  const { queue, a, scratch } = await fixture(t);
  const recorded = gate(),
    firstSaved = gate();
  let otherFile = "";
  const one = queue.submit(owner(a), async (ctx) => {
    const file = video(ctx.directory, "gold");
    await recorded.waiting;
    await assert.rejects(ctx.register({ file: otherFile }, 0), /own output/);
    try {
      return await ctx.register({ file, insert: false }, 0);
    } finally {
      firstSaved.release();
    }
  });
  const two = queue.submit(owner(a), async (ctx) => {
    otherFile = video(ctx.directory, "green");
    recorded.release();
    await firstSaved.waiting;
    await assert.rejects(ctx.register({ file: otherFile }, 0), /changed/i);
    assert.equal(a.project.takes.length, 1);
    const receipt = await ctx.register({ file: otherFile }, a.project.revision);
    await assert.rejects(ctx.register({ file: otherFile }, a.project.revision), /already/);
    return receipt;
  });
  const [first, second] = await Promise.all([one.result, two.result]);
  assert.notEqual(first.takeId, second.takeId);
  assert.equal(a.project.clips[0].assetId, second.assetId);
  assert.equal(a.project.revision, 2);
  assert.deepEqual(await fs.readdir(scratch), []);
});

test("an unqualified host never starts a second recording and checks queued revocation before launch", async (t) => {
  const { a, b, scratch } = await fixture(t);
  const queue = new BrowserCaptureQueue(scratch);
  const g = gate();
  const active = queue.submit(owner(a), async () => g.waiting);
  let allowed = true;
  const pending = queue.submit(
    {
      ...owner(b),
      check: () => {
        if (!allowed) throw Error("expired");
      },
    },
    async () => assert.fail("Expired session started"),
  );
  assert.equal(pending.status().position, 1);
  allowed = false;
  g.release();
  await active.result;
  await assert.rejects(pending.result, /expired/);
  assert.deepEqual(await fs.readdir(scratch), []);
});

test("double registration cannot race the first import and a failed attempt releases its lock", async (t) => {
  const { queue, a, scratch } = await fixture(t);
  const job = queue.submit(owner(a), async (ctx) => {
    const file = video(ctx.directory, "blue");
    const link = path.join(ctx.directory, "alias.mp4");
    await fs.link(file, link);
    await assert.rejects(ctx.register({ file: link }, 0), /private/);
    await fs.unlink(link);
    const stale = assert.rejects(ctx.register({ file }, 9), /changed/i);
    await assert.rejects(ctx.register({ file }, 0), /progress/);
    await stale;
    return ctx.register({ file }, 0);
  });
  assert.equal((await job.result).projectId, a.id);
  assert.equal(a.project.takes.length, 1);
  assert.deepEqual(await fs.readdir(scratch), []);
});
