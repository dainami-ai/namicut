import test from "node:test";
import assert from "node:assert/strict";
import { createProject, apply, ticks, timelineTranscript, Asset } from "../packages/project-core/index";
import { activeCaption } from "../packages/project-core/captions";
import { projectStatus, sourceStatus, transcriptSources } from "../apps/desktop/renderer/transcript-status";
function fixture() {
  let p = createProject("Mixed voices");
  const assets: Asset[] = ["microphone", "system-audio"].map((id) => ({
    id,
    name: id + ".m4a",
    path: "media/" + id + ".m4a",
    duration: ticks(10),
    kind: "audio",
    hasAudio: true,
  }));
  p = apply(p, { type: "import", assets }, p.revision);
  for (const c of [...p.clips]) p = apply(p, { type: "patch", id: c.id, value: { start: 0 } }, p.revision);
  for (const [assetId, words] of [
    [
      "microphone",
      [
        { id: "m1", text: "Opening", start: 0, end: ticks(1) },
        { id: "m2", text: "Return", start: ticks(5), end: ticks(6) },
      ],
    ],
    ["system-audio", [{ id: "s1", text: "Demo", start: ticks(2), end: ticks(3) }]],
  ] as const)
    p = apply(
      p,
      {
        type: "transcript",
        assetId,
        words: words.map((w) => ({ ...w, assetId })),
      },
      p.revision,
    );
  return p;
}
test("unified transcript follows microphone, system audio, and microphone again", () => {
  const p = fixture();
  assert.deepEqual(
    timelineTranscript(p).map((w) => [w.text, w.assetId]),
    [
      ["Opening", "microphone"],
      ["Demo", "system-audio"],
      ["Return", "microphone"],
    ],
  );
  assert.equal(timelineTranscript(p, ["microphone"]).length, 2);
});
test("muted source tracks are omitted from unified transcript and generated captions", () => {
  let p = fixture();
  const track = p.clips.find((c) => c.assetId === "system-audio")!.trackId;
  p = apply(p, { type: "track", id: track, value: { muted: true } }, p.revision);
  assert.deepEqual(
    timelineTranscript(p).map((w) => w.text),
    ["Opening", "Return"],
  );
  p = apply(p, { type: "captions" }, p.revision);
  assert.ok(p.captions!.every((c) => c.assetId === "microphone"));
});
test("mixed-source captions preserve occurrence ownership and source timing", () => {
  let p = fixture();
  p = apply(p, { type: "captions" }, p.revision);
  assert.deepEqual(
    p.captions!.map((c) => [c.text, c.assetId, c.start]),
    [
      ["Opening", "microphone", 0],
      ["Demo", "system-audio", ticks(2)],
      ["Return", "microphone", ticks(5)],
    ],
  );
  assert.ok(p.captions!.every((c) => c.instanceId));
});

test("simultaneous speakers render on separate caption lines", () => {
  let p = fixture();
  p.captions = [
    { id: "a", text: "Mic voice", start: 0, duration: ticks(2) },
    { id: "b", text: "System voice", start: ticks(1), duration: ticks(2) },
  ];
  assert.equal(activeCaption(p, ticks(1.5))?.text, "Mic voice\nSystem voice");
  p.captionsEnabled = false;
  assert.equal(activeCaption(p, ticks(1.5)), undefined);
});

test("updating one source keeps other generated captions and protected manual cues", () => {
  let p = fixture();
  p = apply(p, { type: "captions" }, p.revision);
  const other = p.captions!.find((c) => c.assetId === "system-audio")!;
  const first = p.captions![0];
  p = apply(p, { type: "caption", id: first.id, value: { text: "Correction" } }, p.revision);
  p = apply(p, { type: "captions", assetIds: ["microphone"], preserveManual: true }, p.revision);
  assert.deepEqual(
    p.captions!.map((c) => c.text),
    ["Correction", "Demo", "Return"],
  );
  assert.deepEqual(p.captions![1], other);
});

test("transcript status is project-wide while the reader can show one finished source", () => {
  const p = fixture();
  p.transcript = p.transcript.filter((w) => w.assetId === "microphone");
  const sources = transcriptSources(p);
  const mic = sources.find((a) => a.id === "microphone")!;
  const other = sources.find((a) => a.id === "system-audio")!;
  const idle = { active: null, queued: [], errors: {} };
  assert.equal(mic.count, 2);
  assert.equal(sourceStatus(mic, idle, [], false), "ready");
  assert.equal(sourceStatus(other, idle, [], false), "setup");
  assert.equal(sourceStatus(other, idle, [], true), "missing");
  assert.equal(sourceStatus(other, idle, [other.id], true), "skipped");
  const failed = { ...idle, errors: { [other.id]: "Read failed" } };
  assert.equal(projectStatus(sources.map((a) => sourceStatus(a, failed, [], true))), "failed");
  const retry = { ...failed, queued: [{ assetId: other.id, projectId: p.id, name: other.name }] };
  assert.equal(projectStatus(sources.map((a) => sourceStatus(a, retry, [], true))), "queued");
  assert.equal(sourceStatus({ ...other, silent: true }, idle, [], true), "silent");
  assert.equal(sourceStatus({ ...mic, audible: false }, idle, [], true), "muted");
});
