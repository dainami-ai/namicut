import test from "node:test";
import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import path from "node:path";
import os from "node:os";
import {
  ProjectStore,
  atomic,
  binary,
  run,
} from "../packages/project-core/store";
import { createProject, apply, ticks } from "../packages/project-core/index";
import { registerLocation } from "../packages/project-core/project-locations";
import {
  renderIdentity,
  readDraft,
  saveDraft,
} from "../packages/project-core/project-home";
import { resolveOutput } from "../packages/project-core/output";
import { exportText } from "../packages/project-core/text-export";
import {
  captureDimensions,
  validRegion,
} from "../packages/project-core/capture-selection";
import {
  recordExport,
  setFinalExport,
  readDelivery,
} from "../packages/project-core/delivery";
import { exportAudio } from "../packages/motion/audio-mix";
async function fixture(t: any) {
  const root = await fs.realpath(
    await fs.mkdtemp(path.join(os.tmpdir(), "nami-home-")),
  );
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const store = new ProjectStore();
  await store.setWorkspace(root);
  return { root, store };
}
test("legacy and nested project folders reopen by stable ID without moving originals", async (t) => {
  const { root, store } = await fixture(t),
    legacy = createProject("Legacy");
  const old = path.join(root, "Nami Editor Projects", legacy.id);
  await fs.mkdir(old, { recursive: true });
  await atomic(path.join(old, "project.nami.json"), legacy);
  assert.equal((await store.list())[0].id, legacy.id);
  await store.open(legacy.id);
  assert.equal(store.directory, old);
  const parent = path.join(root, "content", "my-video", "_assets", "edit");
  await fs.mkdir(parent, { recursive: true });
  await store.create("My video", parent);
  const id = store.project!.id,
    dir = store.directory;
  assert.equal(dir, path.join(parent, "NamiCut Project"));
  await store.commit({ type: "rename", name: "New name" }, 0);
  await store.open(id);
  assert.equal(store.project!.name, "New name");
  assert.equal(store.directory, dir);
  await assert.rejects(
    store.create("Nested incorrectly", dir),
    /outside existing NamiCut projects/,
  );
  assert.ok((await store.list()).some((r) => r.id === legacy.id));
  await assert.rejects(store.create("Collision", parent), /EEXIST/);
  const moved = path.join(root, "relocated");
  await fs.rename(dir, moved);
  assert.ok((await store.list()).find((r) => r.id === id)?.unavailable);
  await registerLocation(root, id, moved, true);
  await store.open(id);
  assert.equal(store.directory, moved);
  const copy = path.join(root, "duplicate");
  await fs.cp(moved, copy, { recursive: true });
  await assert.rejects(
    registerLocation(root, id, copy, true),
    /already exists/,
  );
});
test("project registry remains portable when the workspace root moves", async (t) => {
  const { root, store } = await fixture(t);
  await store.create("Portable");
  const id = store.project!.id,
    relative = path.relative(root, store.directory);
  const other = await fs.realpath(
    await fs.mkdtemp(path.join(os.tmpdir(), "nami-relocated-")),
  );
  t.after(() => fs.rm(other, { recursive: true, force: true }));
  await fs.cp(root, other, { recursive: true });
  const reopened = new ProjectStore();
  await reopened.setWorkspace(other);
  await reopened.open(id);
  assert.equal(reopened.directory, path.join(other, relative));
});
test("NamiCut discovers both default folder names without moving or rewriting old projects", async (t) => {
  const { root, store } = await fixture(t);
  const legacy = createProject("Existing recording");
  const oldDirectory = path.join(root, "Nami Editor Projects", legacy.id);
  const oldFile = path.join(oldDirectory, "project.nami.json");
  await atomic(oldFile, legacy);
  const original = await fs.readFile(oldFile);
  await store.create("New recording");
  const modernId = store.project!.id;
  assert.equal(path.dirname(store.directory), path.join(root, "NamiCut Projects"));
  // Both folders must be discoverable even without the cached project registry.
  await fs.rm(path.join(root, ".nami-editor", "projects.json"));
  const reopened = new ProjectStore();
  await reopened.setWorkspace(root);
  assert.deepEqual(new Set((await reopened.list()).map(p => p.id)), new Set([legacy.id, modernId]));
  await reopened.open(legacy.id);
  assert.equal(reopened.directory, oldDirectory);
  assert.deepEqual(await fs.readFile(oldFile), original);
  await reopened.open(modernId);
  assert.equal(path.dirname(reopened.directory), path.join(root, "NamiCut Projects"));
});
test("folder registration and creation reject outside parents and symlinked workspace metadata", async (t) => {
  const { root, store } = await fixture(t);
  const outside = await fs.mkdtemp(path.join(os.tmpdir(), "nami-outside-"));
  t.after(() => fs.rm(outside, { recursive: true, force: true }));
  await assert.rejects(store.create("Escape", outside), /outside/);
  await fs.symlink(outside, path.join(root, "escape"));
  await assert.rejects(
    store.create("Escape", path.join(root, "escape")),
    /outside/,
  );
  await fs.rm(path.join(root, ".nami-editor"), { recursive: true });
  await fs.symlink(outside, path.join(root, ".nami-editor"));
  await assert.rejects(new ProjectStore().setWorkspace(root), /outside/);
  assert.deepEqual(await fs.readdir(outside), []);
});
test("malformed registry is surfaced rather than replacing project locations", async (t) => {
  const { root, store } = await fixture(t);
  await atomic(path.join(root, ".nami-editor", "projects.json"), {
    schemaVersion: 1,
    projects: { safe: "../outside" },
  });
  await assert.rejects(store.list(), /Invalid project location/);
});
test("publishing draft rejects stale saves and never changes editable project content", async (t) => {
  const { store } = await fixture(t);
  await store.create("Draft");
  const before = store.snapshot();
  const d = await readDraft(store.directory);
  const next = await saveDraft(
    store.directory,
    { title: "A title", stage: "Editing", checklist: ["Reviewed"] },
    d.version,
  );
  assert.equal(next.version, 1);
  await assert.rejects(
    saveDraft(store.directory, { title: "Old tab" }, 0),
    /changed/,
  );
  assert.equal((await readDraft(store.directory)).title, "A title");
  assert.deepEqual(store.snapshot(), before);
});
test("render identity ignores project rename and comments but detects edited visuals", () => {
  const p = createProject("Before"),
    hash = renderIdentity(p);
  const renamed = apply(p, { type: "rename", name: "After" }, p.revision);
  assert.equal(renderIdentity(renamed), hash);
  const changed = apply(
    renamed,
    { type: "canvas", value: { background: "#123456" } },
    renamed.revision,
  );
  assert.notEqual(renderIdentity(changed), hash);
});
test("output profiles bound both dimensions, preserve canvas ratio and pad odd pixels", () => {
  const p = createProject("Profile");
  p.canvas = { ...p.canvas, width: 3840, height: 2160 };
  const o = resolveOutput(p, { kind: "video", preset: "fast" });
  assert.deepEqual([o.width, o.height, o.fps], [1280, 720, 30]);
  assert.equal(p.canvas.width, 3840);
  p.canvas.width = 2160;
  p.canvas.height = 3840;
  assert.deepEqual(
    [
      resolveOutput(p, { kind: "video", size: "720" }).width,
      resolveOutput(p, { kind: "video", size: "720" }).height,
    ],
    [720, 1280],
  );
  p.canvas.width = p.canvas.height = 2160;
  assert.equal(resolveOutput(p, { kind: "video", size: "720" }).width, 720);
  p.canvas.width = 641;
  p.canvas.height = 361;
  const odd = resolveOutput(p, { kind: "video", size: "original" });
  assert.deepEqual(
    [odd.width, odd.height, odd.encodedWidth, odd.encodedHeight],
    [641, 361, 642, 362],
  );
  for (const fps of [24, 25, 30, 60]) {
    p.canvas.fps = fps;
    for (const preset of ["fast", "balanced", "best", "custom", undefined] as const)
      assert.equal(resolveOutput(p, { kind: "video", preset }).fps, fps, `${preset} keeps the project's ${fps} fps`);
    assert.equal(resolveOutput(p, { kind: "video", preset: "custom", fps: 25 }).fps, 25, "a chosen frame rate wins");
  }
  assert.throws(
    () => resolveOutput(p, { kind: "video", fps: 120 }),
    /Frame rate/,
  );
  assert.throws(
    () => resolveOutput(p, { kind: "audio", format: "mp4" }),
    /WAV or M4A/,
  );
});
test("SRT preserves manual wording and exact silent intervals; TXT requires actual transcript", () => {
  const p = createProject("Text");
  p.captions = [
    { id: "one", text: "Manual wording", start: 500000, duration: 200000 },
    { id: "two", text: "After the pause", start: 2000000, duration: 300000 },
  ];
  const text = exportText(p, "srt");
  assert.match(text, /00:00:00,500 --> 00:00:00,700\nManual wording/);
  assert.match(text, /00:00:02,000 --> 00:00:02,300/);
  assert.throws(() => exportText(p, "txt"), /No edited transcript/);
});
test("capture regions use source-local points and report even physical pixels", () => {
  const source = {
    width: 2880,
    height: 1800,
    logicalWidth: 1440,
    logicalHeight: 900,
  };
  assert.deepEqual(
    captureDimensions(source, { x: 20, y: 30, width: 401, height: 201 }),
    { width: 802, height: 402, logicalWidth: 1440, logicalHeight: 900 },
  );
  assert.ok(
    validRegion({ x: 100, y: 100, width: 400, height: 200 }, 1440, 900),
  );
  assert.equal(
    validRegion({ x: -1, y: 0, width: 30, height: 30 }, 1440, 900),
    false,
  );
  assert.equal(
    validRegion({ x: 1400, y: 0, width: 60, height: 30 }, 1440, 900),
    false,
  );
});
test("typed audio history cannot replace a video final and legacy entries remain valid", async (t) => {
  const { store } = await fixture(t);
  await store.create("History");
  const file = path.join(store.directory, "exports", "audio.wav");
  await fs.writeFile(file, "audio");
  const d = await recordExport(store.directory, {
    kind: "audio",
    format: "wav",
    path: file,
    revision: 0,
    duration: 1000000,
    width: 0,
    height: 0,
    fps: 0,
  });
  await assert.rejects(
    setFinalExport(store.directory, d.exports[0].id),
    /Only a video/,
  );
  assert.equal((await readDelivery(store.directory)).exports[0].kind, "audio");
});
test("actual audio exports retain timeline gaps, speed and mute without rendering video", async (t) => {
  const { root, store } = await fixture(t);
  await store.create("Audio mix");
  const source = path.join(root, "tone.wav");
  await run(binary("ffmpeg"), [
    "-v",
    "error",
    "-f",
    "lavfi",
    "-i",
    "sine=frequency=440:duration=3",
    "-c:a",
    "pcm_s16le",
    source,
  ]);
  await store.importFiles([source], 0, { trusted: true });
  const p = store.snapshot()!,
    c = p.clips[0];
  c.start = ticks(0.4);
  c.in = ticks(0.2);
  c.duration = ticks(0.8);
  c.speed = 2;
  p.clips.push({
    ...c,
    id: "muted",
    start: ticks(1.4),
    duration: ticks(0.4),
    muted: true,
  });
  for (const format of ["wav", "m4a"] as const) {
    const out = path.join(store.directory, "exports", `mix.${format}`);
    await exportAudio(p, store.directory, out, format, 2);
    const raw = path.join(root, `${format}.f32`);
    await run(binary("ffmpeg"), [
      "-v",
      "error",
      "-i",
      out,
      "-f",
      "f32le",
      "-ac",
      "1",
      "-ar",
      "48000",
      raw,
    ]);
    const b = await fs.readFile(raw);
    assert.ok(
      Math.abs(b.length / 4 / 48000 - 1.8) < 0.04,
      "Audio length must match the edited timeline",
    );
    const probe = JSON.parse(
      await run(binary("ffprobe"), [
        "-v",
        "error",
        "-show_streams",
        "-of",
        "json",
        out,
      ]),
    );
    assert.equal(probe.streams[0].sample_rate, "48000");
    assert.equal(probe.streams[0].channels, 2);
    const rms = (from: number, to: number) => {
      let sum = 0,
        n = 0;
      for (
        let i = Math.floor(from * 48000);
        i < Math.min(Math.floor(to * 48000), b.length / 4);
        i++
      ) {
        sum += b.readFloatLE(i * 4) ** 2;
        n++;
      }
      return Math.sqrt(sum / n);
    };
    assert.ok(rms(0.05, 0.3) < 0.001);
    assert.ok(rms(0.5, 1) > 0.03);
    assert.ok(rms(1.45, 1.7) < 0.001);
  }
  const controller = new AbortController();
  controller.abort();
  await assert.rejects(
    exportAudio(
      p,
      store.directory,
      path.join(root, "canceled.wav"),
      "wav",
      2,
      controller.signal,
    ),
    /canceled/,
  );
});

test("Home reads at most the visible first MP4 header without opening a project", async (t) => {
  const { root, store } = await fixture(t);
  const project = createProject("Video");
  const dir = path.join(root, "NamiCut Projects", project.id);
  await fs.mkdir(dir);
  const file = path.join(dir, "clip.mp4");
  const data = Buffer.alloc(100_000, 9);
  await fs.writeFile(file, data);
  const clip = { id: "clip", kind: "video" as const, name: "clip.mp4", path: "clip.mp4", hasAudio: false, duration: ticks(1) };
  project.assets.push(clip);
  const manifest = path.join(dir, "project.nami.json");
  await atomic(manifest, project);
  const rows = await store.list();
  assert.equal(rows[0].hasPreview, true);
  assert.equal(await store.warmHomeCover(rows), 64 * 1024);
  assert.equal(store.displayedId, "");
  assert.deepEqual(await fs.readFile(file), data);
  assert.equal(await store.warmHomeCover([{ ...rows[0], draft: true }]), 0);
  assert.equal(await store.warmHomeCover([{ ...rows[0], stage: "Archived" as const }]), 0);
  assert.equal(await store.warmHomeCover([{ ...rows[0], exportCount: 1 }, ...rows]), 0);
  project.assets.unshift({ ...clip, id: "cover", kind: "image", path: "cover.png" });
  await atomic(manifest, project);
  assert.equal(await store.warmHomeCover(rows), 0);
  project.assets.splice(0, 1);
  project.assets[0] = { ...clip, linked: { rootId: "external", relative: "clip.mp4", realPath: file, size: data.length, mtimeMs: 1, hash: "0".repeat(64) } };
  await atomic(manifest, project);
  assert.equal(await store.warmHomeCover(rows), 0);
  project.assets[0] = clip;
  await atomic(manifest, project);
  await fs.unlink(file);
  await fs.symlink(path.join(root, ".nami-editor", "workspace.json"), file);
  await assert.rejects(store.warmHomeCover(rows), /outside/);
});
