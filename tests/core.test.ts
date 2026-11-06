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
      s.commit({ type: "rename", name: "Stale" }, 0),
    ]);
    assert.equal(outcomes.filter((x) => x.status === "fulfilled").length, 1);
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
    assert.equal(peaks.length, 160);
    assert.ok(peaks.slice(0, 75).every((v) => v === 0));
    assert.ok(peaks.slice(85).some((v) => v > 0.4));
    assert.deepEqual(await waveform(file, folder, ticks(2)), peaks);
    assert.deepEqual(await readFile(file), before);
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
});
