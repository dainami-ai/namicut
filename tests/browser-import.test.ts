import test from "node:test";
import assert from "node:assert/strict";
import { promises as fs, readdirSync } from "node:fs";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import os from "node:os";
import path from "node:path";
import { ProjectStore, binary } from "../packages/project-core/store";
import { recordChange } from "../packages/project-core/change-log";
import { operationScope } from "../packages/project-core/operation-scope";
import { autoZoomFor, loadCursorTracks } from "../packages/project-core/cursor-file";
import { planSnapshot } from "../packages/export/snapshot";
import { syncFrameRoot } from "../packages/export/frame";
import { demoPreflight } from "../apps/desktop/agent-demo";
import { demoActions, planDemoPace } from "../packages/project-core/browser-demo";

test("browser import checks grants, identity and revision before one reversible registration", async (t) => {
  const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "demo-")));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const store = new ProjectStore();
  await store.setWorkspace(root);
  await store.create("Recording");
  const s = store.session!,
    media = path.join(s.directory, "media"),
    file = path.join(root, "page.mp4");
  execFileSync(binary("ffmpeg"), [
    "-v",
    "error",
    "-f",
    "lavfi",
    "-i",
    "color=c=blue:s=320x200:r=30:d=20",
    "-c:v",
    "libx264",
    "-pix_fmt",
    "yuv420p",
    file,
  ]);
  const hash = async () =>
    createHash("sha256")
      .update(await fs.readFile(file))
      .digest("hex");
  const payload = {
    version: 1,
    clock: "media-us",
    width: 320,
    height: 200,
    sha256: await hash(),
    baked: false,
    automated: true,
    events: [
      { type: "move", t: 0, x: 0.1, y: 0.1 },
      { type: "down", t: 1_000_000, x: 0.7, y: 0.8 },
      { type: "result", t: 2_000_000, x: 0.2, y: 0.3 },
    ],
  };
  const req = { file, projectId: s.id, requestId: "first", revision: 0, interactions: JSON.stringify(payload) };
  const original = await fs.readdir(media);
  const scope = { check: () => {}, inputs: [{ id: "source", name: "Shared", path: root }] };
  const checkFile = (file: string) => operationScope.run(scope, () =>
    demoPreflight(store, { action: "preflight", revision: 0, file }));
  const ready = await checkFile(file);
  assert.equal(ready.file, "source/page.mp4");
  assert.equal(ready.width, 320);
  assert.equal(ready.height, 200);
  assert.deepEqual(await checkFile(ready.file), ready);
  assert.ok(!JSON.stringify(ready).includes(root));
  assert.equal(s.project.revision, 0);
  await assert.rejects(checkFile("source/../page.mp4"), /shared inputs/);
  await assert.rejects(checkFile("source/.private/file.mp4"), /shared inputs/);
  await assert.rejects(operationScope.run({ ...scope, inputs: [] }, () =>
    demoPreflight(store, {action:"preflight",revision:0,file})), /shared inputs/);
  await assert.rejects(
    operationScope.run({ check: () => {}, inputs: [] }, () => s.importBrowserTake(req)),
    /access|shared/,
  );
  await assert.rejects(s.importBrowserTake({ ...req, revision: 1 }), /changed/);
  await assert.rejects(
    s.importBrowserTake({ ...req, interactions: JSON.stringify({ ...payload, sha256: "0".repeat(64) }) }),
    /identity/,
  );
  await assert.rejects(
    s.importBrowserTake({ ...req, interactions: JSON.stringify({ ...payload, url: "secret" }) }),
    /version/,
  );
  await assert.rejects(s.importBrowserTake({ ...req, interactions: " ".repeat(8_000_001) }), /8 MB/);
  await assert.rejects(
    operationScope.run(
      {
        check() {
          if (readdirSync(s.directory).some((f) => f.startsWith("project.nami.json.") && f.endsWith(".tmp")))
            throw Error("revoked");
        },
      },
      () => s.importBrowserTake(req),
    ),
    /revoked/,
  );
  assert.equal(s.project.revision, 0);
  assert.deepEqual(await fs.readdir(media), original);
  const pair = await Promise.all([s.importBrowserTake(req), s.importBrowserTake(req)]);
  assert.equal(pair.filter((r) => r.replay).length, 1);
  const a = pair[0];
  assert.equal(pair[1].takeId, a.takeId);
  assert.equal((await fs.readdir(media)).length, original.length + 2);
  assert.equal(s.project.clips.length, 1);
  assert.equal(s.project.revision, 1);
  assert.equal(a.clicks, 1);
  assert.equal(await hash(), payload.sha256);
  await assert.rejects(s.importBrowserTake({ ...req, insert: false }), /already used/);
  await store.history("undo", 1);
  assert.equal(s.project.clips.length, 0);
  assert.equal(s.project.takes.length, 0);
  await store.history("redo", 2);
  const reopened = new ProjectStore();
  await reopened.setWorkspace(root);
  await reopened.open(s.id);
  const v = reopened.session!;
  assert.equal((await v.importBrowserTake(req)).revision, 1);
  assert.equal(v.project.revision, 3);
  assert.equal((await loadCursorTracks(v.project, v.directory))[0].automated, true);
  assert.equal((await autoZoomFor(v.project, v.directory)).length, 1);
  assert.equal(demoActions(v.project, a.assetId).rows[1].evidence, "annotated");
  const plain = await v.importBrowserTake({ ...req, revision: 3, requestId: "plain", interactions: undefined });
  assert.equal(plain.clicks, 0);
  assert.equal(v.project.clips.length, 2);
  assert.equal((await autoZoomFor(v.project, v.directory, [plain.assetId])).length, 0);
  assert.equal((await v.importBrowserTake({ ...req, revision: 4, requestId: "spare", insert: false })).revision, 5);
  assert.equal(v.project.clips.length, 2);
  // The isolated renderer must see the same pointer as the editor. Leave unused takes behind.
  const snapshot = await planSnapshot(v.project, v.directory, [], { start: 0, end: 2_000_000 });
  const renderDir = path.join(root, "render");
  assert.equal(snapshot.files.filter((file) => file.target.endsWith(".cursor.json")).length, 1);
  await syncFrameRoot(renderDir, snapshot.project, snapshot.files);
  const tracks = await loadCursorTracks(snapshot.project, renderDir);
  assert.equal(tracks.length, 1);
  assert.deepEqual(tracks[0], (await loadCursorTracks(v.project, v.directory))[0]);
  assert.ok(v.project.takes[0].capture!.cursor!.path.startsWith("media/"));
  const escaped = structuredClone(v.project);
  escaped.takes[0].capture!.cursor!.path = "../private.json";
  await assert.rejects(planSnapshot(escaped, v.directory, [], { start: 0, end: 2_000_000 }), /pointer/);
  const timing = planDemoPace(v.project, v.project.clips[0].id, [{ start: 4_000_000, end: 16_000_000 }]);
  assert.ok(timing.command);
  // Wire the desktop change log. The plain history stack only lives in this session.
  reopened.onSessionChange = (session, change) => {
    if (change) void session.exclusive(() => recordChange(session.directory, change));
  };
  const actor = { kind: "agent" as const, sessionId: "demo" };
  await v.commit(timing.command, timing.revision, undefined, { author: { ...actor, client: "Demo", label: "Demo" } });
  await v.exclusive(async () => {});
  const receipt = v.receipts.at(-1)!.id;
  const cold = new ProjectStore();
  await cold.setWorkspace(root);
  await cold.open(s.id);
  assert.equal(
    cold.project!.clips.filter((c) => c.assetId === a.assetId).reduce((sum, c) => sum + c.duration, 0),
    9_500_000,
  );
  await cold.session!.undoChanges([receipt], "undo", actor);
  assert.equal(cold.project!.clips[0].duration, 20_000_000);
});
