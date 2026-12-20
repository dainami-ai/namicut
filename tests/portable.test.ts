// Also included by the full suite. Keep these tests independent of native helpers and media tools.
import "./editor-layout.test";
import "./timeline-view.test";
import "./timeline-zoom.test";
import "./playback-clock.test";
import "./playback-transport.test";
import "./frame-step.test";
import "./player-engine.test";
import "./time-stretch.test";
import "./caption-linkage.test";
import "./transcript-editing.test";
import "./import-placement.test";
import "./ripple-delete-and-gaps.test";
import "./viewer-zoom.test";
import "./check-ui.test";

import test from "node:test";
import { createRequire } from "node:module";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, writeFile, realpath, rm } from "node:fs/promises";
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
