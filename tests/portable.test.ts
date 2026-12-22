// Also included by the full suite. Keep these tests independent of native helpers and media tools.
import "./agent-apps.test";
import "./editor-layout.test";
import "./review-state.test";
import "./timeline-view.test";
import "./timeline-zoom.test";
import "./playback-clock.test";
import "./playback-transport.test";
import "./view-time.test";
import "./frame-step.test";
import "./player-engine.test";
import "./time-stretch.test";
import "./caption-linkage.test";
import "./transcript-editing.test";
import "./import-placement.test";
import "./ripple-delete-and-gaps.test";
import "./viewer-zoom.test";
import "./check-ui.test";
import "./speech-sources.test";
import "./transcript-dropdown.test";
import "./home-calm.test";
import "./stages-board.test";
import "./posting.test";
import "./post-queue.test";
import "./post-manage.test";
import "./many-accounts.test";
import "./lane-order.test";
import "./compositor-alpha.test";
import "./timeline-look.test";
import "./effects.test";
import "./looks.test";

import { ConnectionActivity } from "../apps/desktop/agent-access";
import test from "node:test";
import { createRequire } from "node:module";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, readFile, readdir, writeFile, realpath, rm } from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { recordExport, resolveExportPath } from "../packages/project-core/delivery";

test("an absolute native export is recorded as a portable path and can be reopened", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "Portable delivery "));
  try {
    const file = path.join(dir, "exports", "sample.mp4");
    await mkdir(path.dirname(file));
    await writeFile(file, "video");
    const record = { path: file, revision: 1, duration: 1_500_000, width: 320, height: 180, fps: 30 };
    const { exports: [saved] } = await recordExport(dir, record);
    assert.equal(saved.path, "exports/sample.mp4");
    assert.equal(await resolveExportPath(dir, saved.id), await realpath(file));
    await assert.rejects(recordExport(dir, { ...record, path: "exports/../sample.mp4" }), /inside/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("Windows private builds use staged resources and exclude the Mac update feed", () => {
  const load = createRequire(path.resolve("package.json"));
  const config = load("./scripts/windows-builder.cjs");
  assert.equal(config.publish, null);
  assert.equal(config.directories.output, "release/windows");
  assert.deepEqual(config.win.target, [{ target: "nsis", arch: ["x64"] }]);
  assert.deepEqual(config.extraResources, [
    ...["media-tools", "transcription", "export-browser"].map(to => ({ from: "native/windows-x64/" + to, to })),
    { from: "dist/mcp.cjs", to: "mcp.cjs" },
    { from: "dist/cli.cjs", to: "cli.cjs" },
  ]);
  assert.match(load("./package.json").scripts["pack:windows"], /--publish never$/);
});

test("failed Windows tool replacement restores the previous tools and allows a retry", async () => {
  const load = createRequire(path.resolve("package.json"));
  const { replaceWindowsTools } = load("./scripts/replace-windows-tools.cjs");
  const root = await mkdtemp(path.join(os.tmpdir(), "Windows tools "));
  const target = path.join(root, "windows-x64");
  const incoming = path.join(root, "incoming");
  const tool = path.join(target, "ffmpeg.exe");
  try {
    await mkdir(incoming);
    await writeFile(path.join(incoming, "ffmpeg.exe"), "working");
    await replaceWindowsTools(incoming, target);

    // The incoming folder is gone. The second rename must fail after saving the first set.
    await assert.rejects(replaceWindowsTools(incoming, target), { code: "ENOENT" });
    assert.equal(await readFile(tool, "utf8"), "working");
    assert.deepEqual(await readdir(root), ["windows-x64"]);

    await mkdir(incoming);
    await writeFile(path.join(incoming, "ffmpeg.exe"), "updated");
    await replaceWindowsTools(incoming, target);
    assert.equal(await readFile(tool, "utf8"), "updated");
    assert.deepEqual(await readdir(root), ["windows-x64"]);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
import "./cutout.test";

test("agent verification needs a successful call tied to this setup, client and workspace", () => {
  const activity = new ConnectionActivity();
  const setup = "31743c49-585a-488b-a344-620ba06571f7";
  const idle = { lastUsed: 0, live: false };
  const live = () => true;
  assert.equal(activity.record("", "unknown", "Kimi"), false);
  assert.deepEqual(activity.status(setup, "Kimi", live), idle);
  activity.record(setup, "a", "Kimi");
  activity.record(setup, "b", "Kimi");
  activity.record(setup, "other", "Unknown client");
  assert.deepEqual(activity.status(setup, "Codex", live), idle);
  assert.deepEqual(activity.status("replaced", "Kimi", live), idle);
  activity.release("a");
  assert.ok(activity.status(setup, "Kimi", live).live);
  assert.equal(activity.status(setup, "Kimi", () => false).live, false);
  activity.release("b");
  const last = activity.status(setup, "Kimi", live);
  assert.ok(!last.live && last.lastUsed > 0);
  activity.clear();
  assert.deepEqual(activity.status(setup, "Kimi", live), idle);
});
