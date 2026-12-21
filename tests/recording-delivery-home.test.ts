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
  // A project made by an older version inside a content subfolder (the removed "project location").
  const parent = path.join(root, "content", "my-video", "_assets", "edit");
  await fs.mkdir(parent, { recursive: true });
  const nested = createProject("My video");
  const dir = path.join(parent, "NamiCut Project");
  await fs.mkdir(dir);
  await atomic(path.join(dir, "project.nami.json"), nested);
  await registerLocation(root, nested.id, dir);
  const id = nested.id;
  await store.open(id);
  assert.equal(store.directory, dir);
  await store.commit({ type: "rename", name: "New name" }, 0);
  await store.open(id);
  assert.equal(store.project!.name, "New name");
  assert.equal(store.directory, dir, "it stays where it is");
  await store.create("Fresh");
  assert.equal(path.dirname(store.directory), path.join(root, "NamiCut Projects"), "new projects go to the workspace default");
  assert.ok((await store.list()).some((r) => r.id === legacy.id));
  assert.ok((await store.list()).some((r) => r.id === id));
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
test("a workspace with symlinked metadata is rejected", async (t) => {
  const { root } = await fixture(t);
  const outside = await fs.mkdtemp(path.join(os.tmpdir(), "nami-outside-"));
  t.after(() => fs.rm(outside, { recursive: true, force: true }));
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

test("Home pictures skip dark opening frames, switch to the picked cover and never open the project", async (t) => {
  const ffmpeg = binary("ffmpeg");
  try { await run(ffmpeg, ["-version"]); } catch { return t.skip("ffmpeg not available"); }
  const { root, store } = await fixture(t);
  const { homeThumbnail, DARK_LUMA, lumaSamples } = await import("../packages/project-core/home-thumbnail");
  const luma = async (file: string) => lumaSamples(await run(ffmpeg, ["-v", "error", "-i", file, "-vf", "signalstats,metadata=print:key=lavfi.signalstats.YAVG:file=-", "-f", "null", "-"]))[0].luma;
  const dir = path.join(root, "NamiCut Projects", "pictures");
  await fs.mkdir(dir, { recursive: true });
  // 1.5 s of black, then a bright picture: the card shows the picture, not the black opening.
  const fade = path.join(dir, "fade.mp4");
  await run(ffmpeg, ["-v", "error", "-f", "lavfi", "-i", "color=black:s=320x180:d=1.5:r=30", "-f", "lavfi", "-i", "color=0xd0d0d0:s=320x180:d=1.5:r=30",
    "-filter_complex", "[0][1]concat=n=2:v=1", "-c:v", "libx264", "-pix_fmt", "yuv420p", fade]);
  const jpg = await homeThumbnail(dir, { file: fade, kind: "video" });
  assert.ok((await luma(jpg)) > DARK_LUMA, "a bright frame, not the black first frame");
  assert.equal(store.displayedId, "");
  // A 9:16 video keeps its shape (the card shows it whole).
  const tall = path.join(dir, "tall.mp4");
  await run(ffmpeg, ["-v", "error", "-f", "lavfi", "-i", "color=0xd0d0d0:s=360x640:d=1:r=30", "-c:v", "libx264", "-pix_fmt", "yuv420p", tall]);
  const tallDir = path.join(dir, "tall");
  await fs.mkdir(tallDir);
  const probe = await run(binary("ffprobe"), ["-v", "error", "-show_entries", "stream=width,height", "-of", "csv=p=0", await homeThumbnail(tallDir, { file: tall, kind: "video" })]);
  const [w, h] = probe.trim().split(",").map(Number);
  assert.ok(h > w, "portrait stays portrait");
  // A picked Post cover replaces the video's frame in the same project, without a restart (the source changed).
  const black = path.join(dir, "black.mp4"), cover = path.join(dir, "cover.png");
  await run(ffmpeg, ["-v", "error", "-f", "lavfi", "-i", "color=black:s=320x180:d=2:r=30", "-c:v", "libx264", "-pix_fmt", "yuv420p", black]);
  await run(ffmpeg, ["-v", "error", "-f", "lavfi", "-i", "color=white:s=320x180", "-frames:v", "1", cover]);
  const darkDir = path.join(dir, "dark");
  await fs.mkdir(darkDir);
  assert.ok((await luma(await homeThumbnail(darkDir, { file: black, kind: "video" }))) < DARK_LUMA, "all dark and no cover: the brightest frame");
  assert.ok((await luma(await homeThumbnail(darkDir, { file: cover, kind: "image" }))) > 200, "the cover, not the video");
  // Made once: a second ask reuses the file.
  const first = await fs.stat(jpg);
  await homeThumbnail(dir, { file: fade, kind: "video" });
  assert.equal((await fs.stat(jpg)).mtimeMs, first.mtimeMs);
});