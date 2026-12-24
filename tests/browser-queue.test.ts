import test from "node:test";
import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { BrowserCaptureQueue } from "../packages/project-core/browser-capture";
import { ProjectStore } from "../packages/project-core/store";

test("pressure stops admissions without interrupting either active capture and resumes in order", async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "admission-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const store = new ProjectStore();
  await store.setWorkspace(root);
  await store.create("Demo");
  const owner = { session: store.session!, maxBytes: 1024, check: () => {}, signal: new AbortController().signal };
  const queue = new BrowserCaptureQueue(root, 2);
  const launch = () => {
    let release!: () => void;
    const wait = new Promise<void>((done) => (release = done));
    return {
      ...queue.submit(owner, async (ctx) => {
        ctx.check();
        await wait;
        return ctx.id;
      }),
      release,
    };
  };
  const first = launch(),
    second = launch();
  queue.setConstrained(true);
  const third = launch(),
    fourth = launch();
  assert.equal(first.status().stage, "recording");
  assert.equal(second.status().stage, "recording");
  first.release();
  await first.result;
  assert.equal(third.status().position, 1);
  assert.equal(fourth.status().position, 2);
  assert.match(third.status().reason!, /load/);
  queue.setConstrained(false);
  assert.equal(third.status().stage, "recording");
  assert.equal(fourth.status().position, 1);
  second.release();
  third.release();
  fourth.release();
  const ids = await Promise.all([second.result, third.result, fourth.result]);
  assert.equal(new Set(ids).size, 3);
  assert.equal(store.project!.revision, 0);
});
