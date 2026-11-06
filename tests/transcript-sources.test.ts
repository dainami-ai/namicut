import test from "node:test";
import assert from "node:assert/strict";
import {
  createProject,
  apply,
  ticks,
  timelineTranscript,
  Asset,
} from "../packages/project-core/index";
import { activeCaption } from "../packages/project-core/captions";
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
  for (const c of [...p.clips])
    p = apply(p, { type: "patch", id: c.id, value: { start: 0 } }, p.revision);
  for (const [assetId, words] of [
    [
      "microphone",
      [
        { id: "m1", text: "Opening", start: 0, end: ticks(1) },
        { id: "m2", text: "Return", start: ticks(5), end: ticks(6) },
      ],
    ],
    [
      "system-audio",
      [{ id: "s1", text: "Demo", start: ticks(2), end: ticks(3) }],
    ],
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
  p = apply(
    p,
    { type: "track", id: track, value: { muted: true } },
    p.revision,
  );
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
