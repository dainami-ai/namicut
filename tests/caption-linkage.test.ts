import test from "node:test";
import assert from "node:assert/strict";
import {
  apply,
  createProject,
  ticks,
  duration,
  validate,
  type Project,
  type Command,
  type Asset,
} from "../packages/project-core/index";
const edit = (p: Project, c: Command) => apply(p, c, p.revision);
function captionedRecording() {
  const screen: Asset = {
    id: "recording-screen",
    name: "screen.mov",
    path: "media/screen.mov",
    kind: "video",
    duration: ticks(10),
    hasAudio: false,
    takeId: "recording",
  };
  let p = edit(createProject("Caption linkage"), {
    type: "import",
    takeId: "recording",
    assets: [
      screen,
      {
        ...screen,
        id: "recording-mic",
        name: "microphone.m4a",
        kind: "audio",
        hasAudio: true,
      },
    ],
  });
  p = edit(p, {
    type: "transcript",
    assetId: "recording-mic",
    words: [
      {
        id: "spoken-word",
        assetId: "recording-mic",
        text: "spoken passage",
        start: ticks(2),
        end: ticks(6),
      },
    ],
  });
  return edit(p, { type: "captions", assetId: "recording-mic" });
}
const screenClip = (p: Project) =>
  p.clips.find((c) => c.assetId === "recording-screen")!;

test("captions move with their linked source occurrence without moving another take's captions", () => {
  let p = captionedRecording();
  p = edit(p, { type: "useTake", takeId: "recording", start: duration(p) });
  p = edit(p, { type: "captions", assetId: "recording-mic" });
  const later = structuredClone(p.captions![1]);
  p = edit(p, {
    type: "patch",
    id: screenClip(p).id,
    value: { start: ticks(1) },
  });
  assert.equal(p.captions![0].start, ticks(3));
  assert.equal(p.captions![0].duration, ticks(4));
  assert.deepEqual(p.captions![1], later);
});

test("linked source trims clip caption boundaries and remove fully trimmed cues", () => {
  let p = captionedRecording();
  const id = screenClip(p).id;
  p = edit(p, {
    type: "patch",
    id,
    value: { start: ticks(3), in: ticks(3), duration: ticks(7) },
  });
  // The main footage trims ripple: the clip stays at 0 s and the caption keeps its words (source 3–6 s).
  assert.equal(p.captions![0].start, 0);
  assert.equal(p.captions![0].duration, ticks(3));
  p = edit(p, { type: "patch", id, value: { duration: ticks(1) } });
  assert.equal(p.captions![0].duration, ticks(1));
  let q = captionedRecording();
  q = edit(q, {
    type: "patch",
    id: screenClip(q).id,
    value: { duration: ticks(1) },
  });
  assert.equal(q.captions!.length, 0);
});

test("split caption halves follow only their corresponding linked clip halves", () => {
  let p = captionedRecording();
  const left = screenClip(p).id;
  p = edit(p, { type: "split", id: left, at: ticks(4) });
  assert.deepEqual(
    p.captions!.map((c) => [c.start, c.duration]),
    [
      [ticks(2), ticks(2)],
      [ticks(4), ticks(2)],
    ],
  );
  const right = p.clips.find(
    (c) => c.assetId === "recording-screen" && c.start === ticks(4),
  )!;
  p = edit(p, { type: "patch", id: right.id, value: { start: ticks(8) } });
  assert.deepEqual(
    p.captions!.map((c) => [c.start, c.duration]),
    [
      [ticks(2), ticks(2)],
      [ticks(8), ticks(2)],
    ],
  );
  p = edit(p, { type: "remove", id: left });
  assert.equal(p.captions!.length, 1);
  assert.equal(p.captions![0].start, ticks(8));
  assert.ok(p.clips.some((c) => c.id === p.captions![0].clipId));
  validate(p);
});

test("deleting a repeated take occurrence preserves captions belonging to the original", () => {
  let p = captionedRecording();
  p = edit(p, { type: "useTake", takeId: "recording", start: duration(p) });
  p = edit(p, { type: "captions", assetId: "recording-mic" });
  const original = structuredClone(p.captions![0]);
  const copy = p.clips.find(
    (c) => c.assetId === "recording-screen" && c.start === ticks(10),
  )!;
  p = edit(p, { type: "remove", id: copy.id });
  assert.deepEqual(p.captions, [original]);
});

for (const ripple of [true, false])
  test(`captions remain bound to cut descendants after ${ripple ? "ripple" : "non-ripple"} cuts`, () => {
    let p = captionedRecording();
    p = edit(p, { type: "cutRange", start: ticks(3), end: ticks(4), ripple });
    const rightStart = ticks(ripple ? 3 : 4);
    assert.deepEqual(
      p.captions!.map((c) => [c.start, c.duration]),
      [
        [ticks(2), ticks(1)],
        [rightStart, ticks(2)],
      ],
    );
    const right = p.clips.find(
      (c) => c.assetId === "recording-screen" && c.start === rightStart,
    )!;
    p = edit(p, {
      type: "patch",
      id: right.id,
      value: { start: rightStart + ticks(2) },
    });
    assert.deepEqual(
      p.captions!.map((c) => [c.start, c.duration]),
      [
        [ticks(2), ticks(1)],
        [rightStart + ticks(2), ticks(2)],
      ],
    );
    validate(p);
  });

test("duplicate linked clips receive independent caption occurrences", () => {
  let p = captionedRecording();
  p = edit(p, { type: "duplicate", id: screenClip(p).id });
  assert.equal(p.captions!.length, 2);
  assert.equal(p.captions![1].start, ticks(12));
  assert.notEqual(p.captions![0].instanceId, p.captions![1].instanceId);
  assert.notEqual(p.captions![0].clipId, p.captions![1].clipId);
  const duplicate = p.clips.find(
    (c) => c.assetId === "recording-screen" && c.start === ticks(10),
  )!;
  p = edit(p, { type: "remove", id: duplicate.id });
  assert.equal(p.captions!.length, 1);
  assert.equal(p.captions![0].start, ticks(2));
});

test("unlinked video and unrelated overlay edits cannot remove microphone captions", () => {
  let p = captionedRecording();
  const screen = screenClip(p);
  p = edit(p, { type: "link", ids: [screen.id], linked: false });
  const captions = structuredClone(p.captions);
  p = edit(p, { type: "remove", id: screen.id });
  assert.deepEqual(p.captions, captions);
  p = edit(p, {
    type: "import",
    assets: [
      {
        id: "overlay-video",
        name: "Overlay.mp4",
        path: "media/overlay.mp4",
        duration: ticks(10),
        kind: "video",
        hasAudio: false,
      },
    ],
  });
  const overlay = p.clips.find((c) => c.assetId === "overlay-video")!;
  p = edit(p, { type: "patch", id: overlay.id, value: { start: 0 } });
  p = edit(p, { type: "speed", id: overlay.id, speed: 2 });
  p = edit(p, { type: "remove", id: overlay.id });
  assert.deepEqual(p.captions, captions);
});

test("source slip trims retime captions using source time and speed", () => {
  let p = captionedRecording();
  const id = screenClip(p).id;
  p = edit(p, { type: "speed", id, speed: 2 });
  assert.deepEqual(
    p.captions!.map((c) => [c.start, c.duration]),
    [[ticks(1), ticks(2)]],
  );
  p = edit(p, {
    type: "patch",
    id,
    value: { start: ticks(0.5), in: ticks(1), duration: ticks(4.5) },
  });
  // Ripple: the clip stays at 0 s, so the caption (source 2–6 s at 2×) slides 0.5 s earlier.
  assert.deepEqual(
    p.captions!.map((c) => [c.start, c.duration]),
    [[ticks(0.5), ticks(2)]],
  );
  p = edit(p, { type: "patch", id, value: { duration: ticks(1.5) } });
  assert.deepEqual(
    p.captions!.map((c) => [c.start, c.duration]),
    [[ticks(0.5), ticks(1)]],
  );
});

test("take reordering carries captions for each source instance to its new position", () => {
  let p = captionedRecording();
  p = edit(p, {
    type: "import",
    takeId: "second-take",
    assets: [
      {
        id: "second-mic",
        takeId: "second-take",
        name: "microphone.m4a",
        path: "media/second-mic.m4a",
        kind: "audio",
        hasAudio: true,
        duration: ticks(6),
      },
    ],
  });
  p = edit(p, { type: "useTake", takeId: "second-take", start: duration(p) });
  p = edit(p, {
    type: "transcript",
    assetId: "second-mic",
    words: [
      {
        id: "second-word",
        assetId: "second-mic",
        text: "second",
        start: ticks(1),
        end: ticks(3),
      },
    ],
  });
  p = edit(p, { type: "captions", assetIds: ["recording-mic", "second-mic"] });
  p = edit(p, {
    type: "moveTake",
    takeId: "second-take",
    direction: "earlier",
  });
  assert.equal(
    p.captions!.find((c) => c.assetId === "second-mic")!.start,
    ticks(1),
  );
  assert.equal(
    p.captions!.find((c) => c.assetId === "recording-mic")!.start,
    ticks(8),
  );
  validate(p);
});

test("removing an overlay track removes only that track's source captions", () => {
  let p = captionedRecording();
  p = edit(p, { type: "overlayTrack" });
  const track = p.tracks.findLast((t) => t.kind === "motion")!;
  p = edit(p, {
    type: "import",
    assets: [
      {
        id: "overlay-speaker",
        name: "speaker.mp4",
        path: "media/speaker.mp4",
        kind: "video",
        hasAudio: true,
        duration: ticks(5),
      },
    ],
  });
  const clip = p.clips.find((c) => c.assetId === "overlay-speaker")!;
  p = edit(p, {
    type: "patch",
    id: clip.id,
    value: { start: 0, trackId: track.id },
  });
  p = edit(p, {
    type: "transcript",
    assetId: "overlay-speaker",
    words: [
      {
        id: "overlay-word",
        assetId: "overlay-speaker",
        text: "overlay speech",
        start: ticks(1),
        end: ticks(3),
      },
    ],
  });
  p = edit(p, {
    type: "captions",
    assetIds: ["recording-mic", "overlay-speaker"],
  });
  const original = structuredClone(
    p.captions!.find((c) => c.assetId === "recording-mic"),
  );
  p = edit(p, { type: "removeTrack", id: track.id });
  assert.deepEqual(p.captions, [original]);
  assert.ok(p.assets.some((a) => a.id === "overlay-speaker"));
});

test("legacy split recordings migrate as independent pieces instead of one destructive link group", () => {
  let p = captionedRecording();
  p = edit(p, { type: "split", id: screenClip(p).id, at: ticks(4) });
  for (const clip of p.clips) {
    delete clip.linkId;
    delete clip.instanceId;
  }
  p.captions = [];
  const left = screenClip(p).id;
  const untouched = p.clips
    .filter((c) => c.id !== left)
    .map((c) => ({ id: c.id, start: c.start }));
  p = edit(p, { type: "patch", id: left, value: { start: ticks(1) } });
  assert.ok(p.clips.every((c) => c.linkId === null));
  assert.deepEqual(
    p.clips
      .filter((c) => c.id !== left)
      .map((c) => ({ id: c.id, start: c.start })),
    untouched,
  );
  p = edit(p, { type: "remove", id: left });
  assert.equal(p.clips.length, 3);
  assert.deepEqual(
    p.clips.map((c) => c.id),
    untouched.map((c) => c.id),
  );
});

test("aligned unsplit legacy sources retain their default synchronized link", () => {
  let p = captionedRecording();
  for (const clip of p.clips) {
    delete clip.linkId;
    delete clip.instanceId;
  }
  p = edit(p, {
    type: "patch",
    id: screenClip(p).id,
    value: { start: ticks(1) },
  });
  assert.ok(p.clips.every((c) => c.linkId === "recording"));
  assert.ok(p.clips.every((c) => c.start === ticks(1)));
});

test("independently moved legacy sources are not automatically linked", () => {
  let p = captionedRecording();
  for (const clip of p.clips) {
    delete clip.linkId;
    delete clip.instanceId;
  }
  const screen = screenClip(p);
  screen.start = ticks(2);
  p = edit(p, { type: "remove", id: screen.id });
  assert.equal(p.clips.length, 1);
  assert.equal(p.clips[0].assetId, "recording-mic");
  assert.equal(p.clips[0].start, 0);
  assert.equal(p.clips[0].linkId, null);
});

test("automatic captions ignore tiny cut remnants but retain complete short words", () => {
  const assetId = "camera";
  const p0 = createProject();
  p0.assets.push({ id: assetId, kind: "video", name: "take.mp4", path: "media/take.mp4",
    duration: ticks(10), hasAudio: true });
  let p = edit(p0, { type: "insert", assetId, trackId: "video", start: 0, in: 4300000, duration: 700000 });
  p = edit(p, {
    type: "transcript", assetId,
    words: [
      { id: "prior", assetId, text: "groceries.", start: 3630000, end: 4350000 },
      { id: "short", assetId, text: "A", start: 4350000, end: 4430000 },
      { id: "keep", assetId, text: "business.", start: 4430000, end: 4980000 },
      { id: "next", assetId, text: "Next", start: 4980000, end: 5500000 },
    ],
  });
  p = edit(p, { type: "captions", assetId, wordsPerCaption: 6 });
  assert.deepEqual(p.captions!.map(c => c.text), ["A business."]);
  assert.deepEqual(p.captions![0].wordIds, ["short", "keep"]);
  assert.equal(p.transcript.length, 4);

  // The threshold is in source time. At 2x, 100 ms of "Next" plays for 50 ms.
  const clip = p.clips[0];
  const extended = edit(p, { type: "patch", id: clip.id, value: { duration: 780000 } });
  const fast = edit(extended, { type: "speed", id: clip.id, speed: 2 });
  const regenerated = edit(fast, { type: "captions", assetId, wordsPerCaption: 6 });
  assert.deepEqual(regenerated.captions!.map(c => c.text), ["A business.", "Next"]);

  const fragment = edit(p, { type: "patch", id: clip.id, value: { duration: 50000 } });
  assert.throws(() => edit(fragment, { type: "captions", assetId }), /Only short word fragments/);
});
