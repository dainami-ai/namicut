import "./portable.test";
import "./windows-media.test";
import "./community.test";
import "./own-items.test";
import "./track-order.test";
import "./export-frame-line.test";
import "./library-items.test";
import "./library-catalogue.test";
import "./portable-graphic.test";
import "./export-jobs.test";
import "./working-copy.test";
import "./style-compatibility.test";
import "./review.test";
import "./paint-loop.test";
import "./transcription-queue.test";
import "./motion-capture-audio.test";
import "./motion-bridge.test";
import "./motion-preview.test";
import "./capture-settings.test";
import "./capture-take.test";
import "./browser-import.test";
import "./browser-capture.test";
import "./recording-delivery-home.test";
import "./transcript-sources.test";
import "./visuals.test";
import "./agent-access.test";
import "./sessions.test";
import "./agent-sessions.test";
import "./change-receipts.test";
import "./undo-by-receipt.test";
import "./background-frames.test";
import "./scene-length.test";
import "./smooth-playback.test";
import "./cut-view.test";
import "./motion-runtime-assets.test";
import "./replace-media.test";
import "./motion-still.test";
import "./beside.test";
import "./page.test";
import "./publish-pack.test";
import "./scenes.test";
import "./prompt-sections.test";
import "./recording-layout.test";
import "./posts.test";
import "./publishing-senders.test";
import "./publishing-providers.test";
import "./materials.test";
import "./dedupe-assets.test";
import "./media-buckets.test";
import "./quick-capture-materials.test";
import "./record-material.test";
import "./materials-review-fixes.test";
import "./parts.test";
import "./parts-timeline.test";
import "./parts-helpers.test";
import "./place-part.test";
import "./parts-helpers-service.test";
import "./source-index.test";
import "./native-ocr.test";
import "./source-indexer.test";
import "./source-tools.test";
import "./measured-silence.test";
import "./first-cut-apply.test";
import "./first-cut-tools.test";
import "./agent-activity.test";
import "./pinned-graphics.test";
import { trimGesture } from "../packages/project-core/gestures";
import test from "node:test";
import assert from "node:assert/strict";
import {
  mkdtemp,
  readFile,
  mkdir,
  writeFile,
  symlink,
  rm,
} from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {
  createProject,
  apply,
  validate,
  ticks,
  duration,
  wordRanges,
  Asset,
} from "../packages/project-core/index";
import { ProjectStore, confined } from "../packages/project-core/store";
import { template, frameDocument } from "../packages/motion/index";
const asset: Asset = {
  id: "screen",
  name: "screen.mov",
  path: "media/screen.mov",
  duration: ticks(10),
  kind: "video",
  width: 2560,
  height: 1600,
  hasAudio: false,
};
function project() {
  return apply(
    createProject("Test"),
    {
      type: "import",
      assets: [
        asset,
        {
          ...asset,
          id: "mic",
          name: "microphone.m4a",
          kind: "audio",
          hasAudio: true,
        },
      ],
    },
    0,
  );
}
test("native source dimensions are independent of any later canvas", () => {
  let p = project();
  assert.equal(p.canvas.height, 1600);
  p = apply(
    p,
    { type: "canvas", value: { width: 1080, height: 1920 } },
    p.revision,
  );
  assert.equal(p.assets[0].height, 1600);
  assert.equal(p.clips[0].duration, ticks(10));
  p = apply(
    p,
    { type: "canvas", value: { width: 1400, height: 1100 } },
    p.revision,
  );
  assert.equal(p.canvas.width, 1400);
});
test("cuts keep source time and ripple all synchronized tracks", () => {
  const p = apply(
    project(),
    { type: "cutRange", start: ticks(2), end: ticks(4), ripple: true },
    1,
  );
  assert.equal(duration(p), ticks(8));
  for (const id of ["screen", "mic"]) {
    const clips = p.clips.filter((c) => c.assetId === id);
    assert.deepEqual(
      clips.map((c) => [c.start, c.in, c.duration]),
      [
        [0, 0, ticks(2)],
        [ticks(2), ticks(4), ticks(6)],
      ],
    );
  }
  assert.equal(p.assets[0].duration, ticks(10));
});
test("transcript cuts map original words through previous edits without double cutting", () => {
  let p = apply(
    project(),
    {
      type: "transcript",
      assetId: "mic",
      words: [
        {
          id: "one",
          assetId: "mic",
          text: "hello",
          start: ticks(5),
          end: ticks(6),
        },
        {
          id: "two",
          assetId: "mic",
          text: "world",
          start: ticks(6),
          end: ticks(7),
        },
      ],
    },
    1,
  );
  p = apply(
    p,
    { type: "cutRange", start: ticks(1), end: ticks(3), ripple: true },
    p.revision,
  );
  assert.deepEqual(wordRanges(p, ["one", "two"]), [
    { start: ticks(3), end: ticks(5) },
  ]);
  p = apply(p, { type: "cutWords", ids: ["one", "two"] }, p.revision);
  assert.equal(duration(p), ticks(6));
  assert.deepEqual(wordRanges(p, ["one", "two"]), []);
});
test("stale agent edits cannot replace newer human changes", () => {
  const p = project();
  const human = apply(
    p,
    { type: "canvas", value: { width: 1000, height: 1000 } },
    1,
  );
  assert.throws(
    () => apply(human, { type: "remove", id: human.clips[0].id }, 1),
    /Project changed/,
  );
});
test("a graphic placed with a length keeps it, and holds its last picture when that is longer", () => {
  const m = template("clear-title"), before = project();
  const place = (duration?: number) => {
    const p = apply(before, { type: "motion", motion: m, start: ticks(2), duration }, before.revision);
    return { clip: p.clips.at(-1)!, motion: p.motions.at(-1)! };
  };
  assert.deepEqual([place().clip.duration, place().motion.duration], [m.duration, m.duration]);
  assert.deepEqual([place(ticks(1)).clip.duration, place(ticks(1)).motion.duration], [ticks(1), m.duration]);
  const long = m.duration + ticks(6);
  assert.deepEqual([place(long).clip.duration, place(long).motion.duration], [long, long]);
  assert.throws(() => place(0), /Invalid graphic length/);
  const sound = { ...m, media: [{ id: "a", path: "a.wav", start: 0, in: 0, duration: ticks(1), rate: 1, volume: 1, hasAudio: true }] };
  assert.throws(() => apply(before, { type: "motion", motion: sound, start: 0, duration: long }, before.revision), /cannot be held longer/);
});
test("motion keeps editable source, parameters, version and correct source time after splitting", () => {
  const m = template("clear-title");
  let p = apply(project(), { type: "motion", motion: m, start: ticks(2) }, 1);
  const clip = p.clips.at(-1)!;
  p = apply(p, { type: "split", id: clip.id, at: ticks(4) }, 2);
  const right = p.clips.find(
    (c) => c.motionId === m.id && c.start === ticks(4),
  )!;
  assert.equal(right.in, ticks(2));
  p = apply(
    p,
    { type: "motionUpdate", id: m.id, parameters: { title: "Changed" } },
    3,
  );
  assert.equal(p.motions[0].parameters.title, "Changed");
  assert.equal(p.motions[0].templateVersion, "1.0.0");
  assert.equal(p.motions[0].revision, 2);
  assert.match(frameDocument(p.motions[0]), /connect-src 'none'/);
});
test("out of bounds trims and invalid rectangles fail atomically", () => {
  const p = project();
  assert.throws(
    () =>
      apply(
        p,
        {
          type: "patch",
          id: p.clips[0].id,
          value: { in: ticks(8), duration: ticks(9) },
        },
        1,
      ),
    /extends past/,
  );
  assert.throws(
    () =>
      apply(
        p,
        {
          type: "patch",
          id: p.clips[0].id,
          value: { rect: { x: 0, y: 0, width: NaN, height: 1 } },
        },
        1,
      ),
    /layout/,
  );
  assert.equal(p.revision, 1);
  assert.equal(p.clips[0].in, 0);
});
test("separate take sources preserve their captured offsets", () => {
  const p = apply(
    createProject(),
    {
      type: "import",
      takeId: "take",
      assets: [
        asset,
        { ...asset, id: "camera", name: "camera.mov", offset: ticks(0.12) },
      ],
    },
    0,
  );
  assert.equal(p.takes[0].assetIds.length, 2);
  assert.equal(p.clips[1].start, ticks(0.12));
  assert.equal(p.clips[1].trackId, "camera");
});
test("comments retain normalized position and originating revision", () => {
  let p = project();
  p = apply(
    p,
    {
      type: "comment",
      comment: { text: "Move here", time: ticks(3), point: { x: 0.2, y: 0.3 } },
    },
    1,
  );
  assert.equal(p.comments[0].revision, 1);
  assert.equal(p.comments[0].point?.x, 0.2);
});
test("atomic persistence, concurrent revision checks, undo/redo and reopen", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "nami-core-"));
  try {
    const s = new ProjectStore();
    await s.setWorkspace(root);
    await s.create("Persistence");
    const outcomes = await Promise.allSettled([
      s.commit({ type: "canvas", value: { width: 1080, height: 1920 } }, 0),
      s.commit({ type: "canvas", value: { width: 720 } }, 0),
    ]);
    // Both read revision 0 and change the same setting: the second is refused (different things would both land).
    assert.equal(outcomes.filter((x) => x.status === "fulfilled").length, 1);
    assert.match(String((outcomes[1] as PromiseRejectedResult).reason), /changed since revision 0/);
    await s.history("undo", 1);
    assert.equal(s.project!.canvas.width, 1920);
    assert.equal(s.project!.revision, 2);
    await s.history("redo", 2);
    assert.equal(s.project!.canvas.width, 1080);
    const id = s.project!.id;
    const again = new ProjectStore();
    await again.setWorkspace(root);
    await again.open(id);
    assert.equal(again.project!.revision, 3);
    assert.equal(
      JSON.parse(
        await readFile(path.join(again.directory, "project.nami.json"), "utf8"),
      ).canvas.height,
      1920,
    );
    validate(again.project!);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
test("workspace confinement rejects traversal and symlink escapes", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "nami-path-")),
    outside = await mkdtemp(path.join(os.tmpdir(), "nami-out-"));
  try {
    await writeFile(path.join(outside, "secret"), "x");
    await symlink(outside, path.join(root, "link"));
    await assert.rejects(
      confined(root, path.join(root, "link", "secret")),
      /outside/,
    );
    await mkdir(path.join(root, "safe"));
    await writeFile(path.join(root, "safe", "ok"), "x");
    assert.equal(
      await confined(root, path.join(root, "safe", "ok")),
      await confined(root, path.join(root, "safe", "ok")),
    );
  } finally {
    await rm(root, { recursive: true, force: true });
    await rm(outside, { recursive: true, force: true });
  }
});

test("trim gestures clamp both edges and retain valid source bounds", async () => {
  const { trimGesture } = await import("../packages/project-core/gestures");
  const p = project(),
    c = p.clips[0];
  c.in = ticks(2);
  c.start = ticks(3);
  c.duration = ticks(4);
  assert.deepEqual(trimGesture(c, "right", ticks(100), ticks(10)), {
    duration: ticks(8),
  });
  assert.deepEqual(trimGesture(c, "left", -ticks(100), ticks(10)), {
    start: ticks(1),
    in: 0,
    duration: ticks(6),
  });
  assert.equal(trimGesture(c, "move", -ticks(100)).start, 0);
  assert.equal(
    trimGesture(c, "right", ticks(100), Infinity).duration,
    ticks(104),
  );
  assert.equal(trimGesture(c, "left", ticks(100), ticks(10)).duration, 10000);
});

test("audio envelopes measure source samples and cache without changing media", async () => {
  const { waveform } = await import("../packages/project-core/waveform");
  const { run, binary } = await import("../packages/project-core/store");
  const folder = await mkdtemp(path.join(os.tmpdir(), "nami-waveform-"));
  try {
    const file = path.join(folder, "test.wav");
    await run(binary("ffmpeg"), [
      "-v",
      "error",
      "-f",
      "lavfi",
      "-i",
      "aevalsrc=if(lt(t\\,1)\\,0\\,0.5*sin(440*2*PI*t)):s=8000:d=2",
      file,
    ]);
    const before = await readFile(file),
      peaks = await waveform(file, folder, ticks(2));
    assert.equal(peaks.length, 400);
    assert.ok(peaks.slice(0, 190).every((v) => v === 0));
    assert.ok(peaks.slice(210).some((v) => v > 0.4));
    assert.deepEqual(await waveform(file, folder, ticks(2)), peaks);
    assert.deepEqual(await readFile(file), before);
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
});

test("speed preserves the source interval through split, trim and transcript cuts", () => {
  let p = project();
  const id = p.clips[0].id;
  p = apply(p, { type: "speed", id, speed: 2 }, p.revision);
  assert.equal(p.clips[0].duration, ticks(5));
  p = apply(
    p,
    {
      type: "transcript",
      assetId: "screen",
      words: [
        {
          id: "fast-word",
          assetId: "screen",
          text: "example",
          start: ticks(6),
          end: ticks(8),
        },
      ],
    },
    p.revision,
  );
  assert.deepEqual(wordRanges(p, ["fast-word"]), [
    { start: ticks(3), end: ticks(4) },
  ]);
  p = apply(p, { type: "split", id, at: ticks(2) }, p.revision);
  const right = p.clips.find((c) => c.assetId === "screen" && c.id !== id)!;
  assert.equal(right.in, ticks(4));
  assert.deepEqual(trimGesture(right, "right", ticks(30), ticks(10)), {
    duration: ticks(3),
  });
  assert.deepEqual(trimGesture(right, "left", -ticks(9), ticks(10)), {
    start: 0,
    in: 0,
    duration: ticks(5),
  });
  p = apply(p, { type: "cutWords", ids: ["fast-word"] }, p.revision);
  assert.equal(wordRanges(p, ["fast-word"]).length, 0);
  assert.equal(
    p.clips.filter((c) => c.assetId === "screen").at(-1)!.in,
    ticks(8),
  );
  validate(p);
});
test("layout is one undoable revision and invalid crops or speed cannot persist", () => {
  let p = project();
  const before = structuredClone(p);
  const rect = { x: 0.1, y: 0.1, width: 0.8, height: 0.8 };
  p = apply(
    p,
    { type: "layout", screen: rect, camera: rect, background: "#e8e0d4" },
    p.revision,
  );
  assert.equal(p.revision, before.revision + 1);
  assert.deepEqual(p.clips[0].rect, rect);
  assert.equal(p.canvas.background, "#e8e0d4");
  assert.throws(
    () =>
      apply(
        p,
        {
          type: "patch",
          id: p.clips[0].id,
          value: { crop: { x: 0.8, y: 0, width: 0.5, height: 1 } },
        },
        p.revision,
      ),
    /crop/,
  );
  assert.throws(
    () => apply(p, { type: "speed", id: p.clips[0].id, speed: 0 }, p.revision),
    /Speed/,
  );
  const d = apply(p, { type: "duplicate", id: p.clips[0].id }, p.revision);
  assert.equal(d.clips.at(-1)!.start, ticks(10));
  assert.equal(d.assets.length, p.assets.length);
});

test("media range responses support repeated previews, suffixes and invalid seeks", async () => {
  const { mediaResponse } = await import(
    "../packages/project-core/media-response"
  );
  const dir = await mkdtemp(path.join(os.tmpdir(), "nami-ranges-"));
  const file = path.join(dir, "sample.mp4");
  await writeFile(file, Buffer.from("0123456789"));
  try {
    for (let i = 0; i < 2; i++) {
      const r = await mediaResponse(
        file,
        new Request("https://media.test/file", {
          headers: { Range: "bytes=2-5" },
        }),
      );
      assert.equal(r.status, 206);
      assert.equal(r.headers.get("content-range"), "bytes 2-5/10");
      assert.equal(await r.text(), "2345");
    }
    const tail = await mediaResponse(
      file,
      new Request("https://media.test/file", {
        headers: { Range: "bytes=-3" },
      }),
    );
    assert.equal(await tail.text(), "789");
    const invalid = await mediaResponse(
      file,
      new Request("https://media.test/file", {
        headers: { Range: "bytes=20-" },
      }),
    );
    assert.equal(invalid.status, 416);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("whole-take speed retimes camera and microphone offsets together", () => {
  let p = apply(
    createProject(),
    {
      type: "import",
      takeId: "take",
      assets: [
        { ...asset, takeId: "take" },
        {
          ...asset,
          id: "camera",
          name: "camera.mov",
          takeId: "take",
          offset: ticks(0.1),
          duration: ticks(9.9),
        },
        {
          ...asset,
          id: "mic",
          name: "mic.m4a",
          kind: "audio",
          takeId: "take",
          offset: ticks(0.05),
          duration: ticks(9.95),
        },
      ],
    },
    0,
  );
  p = apply(
    p,
    { type: "speed", id: p.clips[0].id, speed: 2, wholeTake: true },
    p.revision,
  );
  assert.deepEqual(
    p.clips.map((c) => c.start),
    [0, ticks(0.05), ticks(0.025)],
  );
  assert(p.clips.every((c) => c.speed === 2));
  assert(p.clips.every((c) => c.start + c.duration === ticks(5)));
  validate(p);
});

test("legacy recording audio lanes migrate without moving source timing", async () => {
  const { upgradeProject } = await import("../packages/project-core/index");
  let p = createProject();
  p = apply(
    p,
    {
      type: "import",
      takeId: "take",
      assets: [
        {
          ...asset,
          id: "mic",
          name: "microphone.m4a",
          kind: "audio",
          hasAudio: true,
          takeId: "take",
        },
        {
          ...asset,
          id: "system",
          name: "system-audio.m4a",
          kind: "audio",
          hasAudio: true,
          takeId: "take",
          offset: 21000,
        },
      ],
    },
    p.revision,
  );
  for (const c of p.clips) c.trackId = "audio";
  const migrated = upgradeProject(p);
  assert.deepEqual(
    migrated.clips.map((c) => c.trackId),
    ["microphone", "system-audio"],
  );
  assert.deepEqual(
    migrated.clips.map((c) => [c.start, c.in, c.duration]),
    p.clips.map((c) => [c.start, c.in, c.duration]),
  );
  assert.equal(p.clips[0].trackId, "audio");
  validate(migrated);
});
test("scene takes append independently and can be reordered without replacing originals", () => {
  let p = createProject();
  const scene = p.scenes![0].id;
  p = apply(
    p,
    {
      type: "import",
      takeId: "one",
      sceneId: scene,
      assets: [{ ...asset, id: "one-video", takeId: "one" }],
    },
    p.revision,
  );
  p = apply(
    p,
    {
      type: "import",
      takeId: "two",
      sceneId: scene,
      assets: [
        { ...asset, id: "two-video", takeId: "two", duration: ticks(6) },
        {
          ...asset,
          id: "two-mic",
          takeId: "two",
          kind: "audio",
          name: "microphone.m4a",
          hasAudio: true,
          offset: 20000,
          duration: ticks(5.98),
        },
      ],
    },
    p.revision,
  );
  assert.equal(p.clips.length, 1);
  assert.equal(p.takes.length, 2);
  p = apply(p, { type: "scene", name: "Scene 2" }, p.revision);
  p = apply(
    p,
    {
      type: "import",
      takeId: "three",
      sceneId: p.scenes![1].id,
      assets: [{ ...asset, id: "three-video", takeId: "three" }],
    },
    p.revision,
  );
  p = apply(p, { type: "useTake", takeId: "two", start: duration(p) }, p.revision);
  assert.equal(
    p.clips.find((c) => c.assetId === "two-mic")!.start,
    ticks(20) + 20000,
  );
  assert.equal(
    p.clips.find((c) => c.assetId === "three-video")!.start,
    ticks(10),
  );
  p = apply(
    p,
    { type: "moveTake", takeId: "two", direction: "earlier" },
    p.revision,
  );
  assert.equal(
    p.clips.find((c) => c.assetId === "two-video")!.start,
    ticks(10),
  );
  assert.equal(
    p.clips.find((c) => c.assetId === "three-video")!.start,
    ticks(16),
  );
  assert.ok(p.clips.some((c) => c.assetId === "one-video"));
  assert.ok(p.assets.some((a) => a.id === "one-video"));
  validate(p);
});
test("captions map trimmed sped-up transcript and follow ripple cuts", () => {
  let p = project();
  const c = p.clips[0];
  p = apply(
    p,
    { type: "patch", id: c.id, value: { in: ticks(2), duration: ticks(8) } },
    p.revision,
  );
  p = apply(p, { type: "speed", id: c.id, speed: 2 }, p.revision);
  p = apply(
    p,
    {
      type: "transcript",
      assetId: asset.id,
      words: [
        {
          id: "w1",
          assetId: asset.id,
          text: "Hello",
          start: ticks(2),
          end: ticks(3),
        },
        {
          id: "w2",
          assetId: asset.id,
          text: "world.",
          start: ticks(3),
          end: ticks(4),
        },
        {
          id: "w3",
          assetId: asset.id,
          text: "Again",
          start: ticks(6),
          end: ticks(7),
        },
      ],
    },
    p.revision,
  );
  p = apply(p, { type: "captions", assetId: asset.id, wordsPerCaption: 5 }, p.revision);
  assert.equal(p.captions![0].text, "Hello world.");
  assert.equal(p.captions![0].duration, ticks(1));
  assert.equal(p.captions![1].start, ticks(2));
  p = apply(
    p,
    { type: "cutRange", start: 0, end: ticks(1), ripple: true },
    p.revision,
  );
  assert.equal(p.captions!.length, 1);
  assert.equal(p.captions![0].start, ticks(1));
  p = apply(
    p,
    { type: "caption", id: p.captions![0].id, value: { text: "Edited" } },
    p.revision,
  );
  assert.equal(p.captions![0].text, "Edited");
});
test("overlay tracks stay ordered and accept editable motions", () => {
  let p = project();
  p = apply(p, { type: "overlayTrack" }, p.revision);
  const track = p.tracks.find((t) => t.name === "Overlay 2")!;
  p = apply(
    p,
    {
      type: "motion",
      motion: template("lower-third"),
      start: 0,
      trackId: track.id,
    },
    p.revision,
  );
  assert.equal(p.clips.at(-1)!.trackId, track.id);
  validate(p);
});
test("workspace folders persist mapping and reject recursive hierarchy", async () => {
  const { updateCatalog } = await import("../packages/project-core/catalog");
  let c = updateCatalog(
    { folders: [], projects: {} },
    { type: "folder", name: "YouTube" },
    ["p"],
  );
  const root = c.folders[0].id;
  c = updateCatalog(c, { type: "folder", name: "Series", parentId: root }, [
    "p",
  ]);
  const sub = c.folders[1].id;
  c = updateCatalog(c, { type: "moveProject", id: "p", parentId: sub }, ["p"]);
  assert.equal(c.projects.p, sub);
  assert.throws(
    () =>
      updateCatalog(
        c,
        { type: "folder", id: root, name: "Oops", parentId: sub },
        ["p"],
      ),
    /itself/,
  );
  assert.throws(
    () =>
      updateCatalog(c, { type: "moveProject", id: "outside", parentId: sub }, [
        "p",
      ]),
    /not found/,
  );
});

function recording() {
  let p = createProject();
  return apply(
    p,
    {
      type: "import",
      takeId: "take",
      assets: [
        { ...asset, id: "s", takeId: "take" },
        {
          ...asset,
          id: "m",
          takeId: "take",
          kind: "audio",
          name: "microphone.m4a",
          hasAudio: true,
          offset: 20000,
          duration: ticks(9.98),
        },
      ],
    },
    p.revision,
  );
}
test("linked recording split, move, trim, speed and unlink preserve source offsets", () => {
  let p = recording(),
    id = p.clips[0].id;
  p = apply(p, { type: "split", id, at: ticks(4) }, p.revision);
  assert.equal(p.clips.length, 4);
  const left = p.clips.filter((c) => c.start < ticks(4)),
    right = p.clips.filter((c) => c.start === ticks(4));
  assert.equal(left[0].linkId, left[1].linkId);
  assert.equal(right[0].linkId, right[1].linkId);
  assert.notEqual(left[0].linkId, right[0].linkId);
  p = apply(p, { type: "patch", id, value: { start: ticks(1) } }, p.revision);
  assert.equal(
    p.clips.find((c) => c.assetId === "m" && c.start < ticks(4))!.start,
    ticks(1.02),
  );
  p = apply(
    p,
    { type: "patch", id, value: { duration: ticks(2) } },
    p.revision,
  );
  assert.equal(p.clips.find((c) => c.id === id)!.duration, ticks(2));
  assert.equal(
    p.clips.find((c) => c.assetId === "m" && c.start < ticks(4))!.duration,
    ticks(1.98),
  );
  p = apply(p, { type: "link", ids: [id], linked: false }, p.revision);
  p = apply(p, { type: "remove", id }, p.revision);
  assert.equal(p.clips.length, 3);
  assert.ok(p.clips.some((c) => c.assetId === "m" && c.start < ticks(4)));
  validate(p);
});
test("repeated take instances have independent link groups and transcript cuts", () => {
  let p = recording();
  p = apply(p, { type: "useTake", takeId: "take", start: duration(p) }, p.revision);
  const second = p.clips.find(
    (c) => c.assetId === "s" && c.start === ticks(10),
  )!;
  p = apply(p, { type: "speed", id: second.id, speed: 2 }, p.revision);
  assert.equal(p.clips[0].duration, ticks(10));
  assert.equal(p.clips.find((c) => c.id === second.id)!.duration, ticks(5));
  p = apply(
    p,
    {
      type: "transcript",
      assetId: "s",
      words: [
        {
          id: "word",
          assetId: "s",
          start: ticks(1),
          end: ticks(2),
          text: "hello",
        },
      ],
    },
    p.revision,
  );
  p = apply(p, { type: "cutWords", ids: [`${second.id}-word`] }, p.revision);
  assert.equal(p.clips[0].duration, ticks(10));
  assert.equal(duration(p), ticks(14.5));
  validate(p);
});
test("linked untrim clamps to the shortest available source handle", () => {
  let p = recording(),
    c = p.clips[0];
  p = apply(
    p,
    { type: "patch", id: c.id, value: { duration: ticks(8) } },
    p.revision,
  );
  p = apply(
    p,
    { type: "patch", id: c.id, value: { duration: ticks(30) } },
    p.revision,
  );
  assert.equal(p.clips[0].duration, ticks(10));
  assert.equal(p.clips[1].duration, ticks(9.98));
  validate(p);
});
test("track removal preserves sources and transcript corrections preserve timing", () => {
  let p = recording();
  p = apply(p, { type: "overlayTrack" }, p.revision);
  const track = p.tracks.find((t) => t.name === "Overlay 2")!;
  p = apply(
    p,
    {
      type: "track",
      id: track.id,
      value: { muted: true, hidden: true },
      index: 0,
    },
    p.revision,
  );
  assert.equal(p.tracks[0].id, track.id);
  p = apply(p, { type: "removeTrack", id: track.id }, p.revision);
  assert.equal(p.assets.length, 2);
  assert.throws(
    () => apply(p, { type: "removeTrack", id: "video" }, p.revision),
    /Source tracks/,
  );
  p = apply(
    p,
    {
      type: "transcript",
      assetId: "s",
      words: [
        { id: "w", assetId: "s", text: "wrong", start: 0, end: ticks(1) },
      ],
    },
    p.revision,
  );
  p = apply(p, { type: "wordText", id: "w", text: "right" }, p.revision);
  assert.deepEqual(p.transcript[0], {
    id: "w",
    assetId: "s",
    text: "right",
    start: 0,
    end: ticks(1),
  });
});

test("deleting consecutive transcript words removes pauses between them", () => {
  let p = project();
  p = apply(
    p,
    {
      type: "transcript",
      assetId: "screen",
      words: [
        {
          id: "a",
          assetId: "screen",
          text: "one",
          start: ticks(1),
          end: ticks(1.3),
        },
        {
          id: "b",
          assetId: "screen",
          text: "two",
          start: ticks(1.5),
          end: ticks(2),
        },
      ],
    },
    p.revision,
  );
  assert.deepEqual(wordRanges(p, ["a", "b"]), [
    { start: ticks(1), end: ticks(2) },
  ]);
});

test("manually inserting a recording source cannot relink or delete its original take", () => {
  let p = recording();
  p = apply(p, { type: "insert", assetId: "s" }, p.revision);
  const id = p.clips.at(-1)!.id;
  p = apply(p, { type: "patch", id, value: { start: ticks(12) } }, p.revision);
  assert.equal(p.clips[0].start, 0);
  p = apply(p, { type: "remove", id }, p.revision);
  assert.equal(p.clips.length, 2);
});

test("speeding unrelated overlays cannot retime speech captions", () => {
  let p = recording();
  p = apply(
    p,
    {
      type: "transcript",
      assetId: "m",
      words: [
        {
          id: "caption-word",
          assetId: "m",
          text: "speech",
          start: ticks(2),
          end: ticks(4),
        },
      ],
    },
    p.revision,
  );
  p = apply(p, { type: "captions", assetId: "m" }, p.revision);
  const original = structuredClone(p.captions);
  p = apply(
    p,
    { type: "import", assets: [{ ...asset, id: "broll" }] },
    p.revision,
  );
  const c = p.clips.at(-1)!;
  p = apply(p, { type: "patch", id: c.id, value: { start: 0 } }, p.revision);
  p = apply(p, { type: "speed", id: c.id, speed: 2 }, p.revision);
  assert.deepEqual(p.captions, original);
});

import "./delivery.test";
import "./speech.test";
import "./transcript-gaps.test";
import "./caption-export-timing.test";

import "./layouts.test";
import "./layout-kinds.test";
import "./zooms.test";
import "./export-zoom.test";
import "./export-background-fade.test";

import "./static-render.test";

import "./backgrounds.test";
import "./export-parity.test";
import "./effects-export.test";
import "./export-clip-edges.test";
import "./export-dock.test";
import "./export-source-frames.test";
import './library-instructions.test';
import "./panel-controls.test";
import "./style-pack.test";
import "./preview-copies.test";
import "./updates.test";
import "./agent-preview.test";
import "./project-trash.test";
import "./undo-steps.test";
import "./player-layers.test";
import "./home-index.test";

test("speech compressor measures the same true peaks as its 48 kHz render", async () => {
  const { execFileSync } = await import("node:child_process");
  const { binary } = await import("../packages/project-core/store");
  const { speechFilters, loudnessGain } = await import("../apps/desktop/process-audio");
  const ffmpeg = binary("ffmpeg");
  const filters = speechFilters({action:"enhance",humHz:0,reductionDb:14}, 96000).join(",");
  // A short, loud onset against a quieter sustained tone exercises the attack.
  const source = ["-f","lavfi","-i","aevalsrc='sin(440*2*PI*t)*if(lt(mod(t,0.4),0.004),0.85,0.055)':s=48000:d=2"];
  const { spawnSync } = await import("node:child_process");
  function report(args: string[], input?:Buffer) {
    const p = spawnSync(ffmpeg, ["-nostats",...args,"-f","null","-"], {input,encoding:"utf8"});
    assert.equal(p.status,0,p.stderr);
    return JSON.parse(p.stderr.slice(p.stderr.lastIndexOf("{"),p.stderr.lastIndexOf("}")+1));
  }
  const meter = "loudnorm=print_format=json";
  const before = report([...source,"-af",filters+","+meter]);
  const gain = loudnessGain(+before.input_i,+before.input_tp,-10);
  const pcm = execFileSync(ffmpeg, ["-v","error",...source,"-af",filters+",volume="+gain.gainDb+"dB","-f","f32le","-"]);
  assert.equal(pcm.length,96000*4);
  const after = report(["-f","f32le","-ar","48000","-ac","1","-i","-","-af",meter],pcm);
  assert.ok(Math.abs(+after.input_tp+1.5)<.05,after.input_tp);
});
