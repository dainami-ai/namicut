import test from "node:test";
import assert from "node:assert/strict";
import { apply, createProject, ticks, type Command, type Project, upgradeProject } from "../packages/project-core/index";
import { activeCaption, captionSegments } from "../packages/project-core/captions";
import { transcriptGaps, transcriptPlayback, type SpeechAnalysis } from "../packages/project-core/speech";

const edit = (p: Project, c: Command) => apply(p, c, p.revision);
function fixture() {
  let p = edit(createProject("Word gaps"), { type: "import", assets: [{
    id: "voice", name: "voice.wav", path: "voice.wav", kind: "audio", hasAudio: true, duration: ticks(4),
  }] });
  p = edit(p, { type: "transcript", assetId: "voice", words: [
    { id: "hello", assetId: "voice", text: "Hello", start: ticks(.5), end: ticks(.9) },
    { id: "there", assetId: "voice", text: "there", start: ticks(2.5), end: ticks(2.85) },
  ] });
  return p;
}
const analysis: SpeechAnalysis = {
  version: 1, method: "conservative-energy", duration: ticks(4),
  quiet: [{ start: ticks(.9), end: ticks(2.5) }],
  activity: [{ start: 0, end: ticks(.9) }, { start: ticks(2.5), end: ticks(4) }],
};
test("legacy timestamps show leading, interior and trailing gaps with exact word boundaries", () => {
  const p = fixture();
  assert.deepEqual(transcriptGaps(p), [
    { start: 0, end: ticks(.5), kind: "untranscribed" },
    { start: ticks(.9), end: ticks(2.5), kind: "untranscribed" },
    { start: ticks(2.85), end: ticks(4), kind: "untranscribed" },
  ]);
  const active = (time: number) => transcriptPlayback(p).filter(w => w.intervals.some(r => time >= r.start && time < r.end)).map(w => w.text);
  assert.deepEqual(active(ticks(.5)), ["Hello"]);
  assert.deepEqual(active(ticks(.9)), []);
  assert.deepEqual(active(ticks(2)), []);
  assert.deepEqual(active(ticks(2.5)), ["there"]);
  assert.deepEqual(active(ticks(2.85)), []);
});
test("default captions reveal one word, blank gaps, and survive save/reopen", () => {
  const p = edit(fixture(), { type: "captions" });
  assert.deepEqual(p.captions!.map(c => c.text), ["Hello", "there"]);
  for (const q of [p, upgradeProject(JSON.parse(JSON.stringify(p)))]) {
    assert.equal(activeCaption(q, ticks(.5))?.text, "Hello");
    assert.equal(activeCaption(q, ticks(.9)), undefined);
    assert.equal(activeCaption(q, ticks(2.49)), undefined);
    assert.equal(activeCaption(q, ticks(2.5))?.text, "there");
    assert.equal(activeCaption(q, ticks(2.85)), undefined);
  }
});
test("short uncovered gaps blank captions without an ellipsis and grouped captions remain opt-in", () => {
  let p = fixture();
  p.transcript[1].start = ticks(1.1);
  p.transcript[1].end = ticks(1.4);
  p = edit(p, { type: "captions", wordsPerCaption: 5 });
  assert.equal(p.captions!.length, 1);
  assert.equal(activeCaption(p, ticks(.7))?.text, "Hello there");
  assert.equal(activeCaption(p, ticks(1)), undefined);
  assert.ok(!transcriptGaps(p).some(g => g.start === ticks(.9)));
});
test("word corrections update generated cue labels while manual captions keep their wording", () => {
  let p = edit(fixture(), { type: "captions" });
  p = edit(p, { type: "caption", id: p.captions![1].id, value: { text: "Manually edited" } });
  p = edit(p, { type: "wordText", id: "hello", text: "Hi" });
  p = edit(p, { type: "wordText", id: "there", text: "everyone" });
  assert.deepEqual(p.captions!.map(c => c.text), ["Hi", "Manually edited"]);
  assert.equal(activeCaption(p, ticks(.7))?.text, "Hi");
  assert.equal(activeCaption(p, ticks(2.6))?.text, "Manually edited");
});
test("repair resolves phrase text on either side of silence without copying the whole phrase", () => {
  let p = fixture();
  p.transcript[0].end = ticks(2.4);
  p = edit(p, { type: "captions", wordsPerCaption: 5 });
  assert.equal(p.captions!.length, 1);
  p = edit(p, { type: "transcript", assetId: "voice", words: p.transcript, analysis });
  assert.equal(activeCaption(p, ticks(.7))?.text, "Hello");
  assert.equal(activeCaption(p, ticks(2)), undefined);
  assert.equal(activeCaption(p, ticks(2.6))?.text, "there");
  assert.deepEqual(captionSegments(p).map(c => [c.start, c.duration]), [[ticks(.5), ticks(.4)], [ticks(2.5), ticks(.35)]]);
});
test("manual and legacy wording survives timing repair and explicit rebuild returns word timing", () => {
  let p = fixture();
  p.transcript[0].end = ticks(2.4);
  p = edit(p, { type: "captions", wordsPerCaption: 5 });
  p = edit(p, { type: "caption", id: p.captions![0].id, value: { text: "My edited phrase" } });
  assert.equal(p.captions![0].wordIds, undefined);
  p = edit(p, { type: "transcript", assetId: "voice", words: p.transcript, analysis });
  assert.equal(p.captions![0].text, "My edited phrase");
  assert.equal(activeCaption(p, ticks(2)), undefined);
  assert.equal(activeCaption(p, ticks(2.6))?.text, "My edited phrase");
  p = edit(p, { type: "captions" });
  assert.equal(activeCaption(p, ticks(2.6))?.text, "there");
});
test("quiet in one repeated source occurrence does not suppress another occurrence", () => {
  let p = fixture();
  p.transcript[0].end = ticks(2.4);
  p = edit(p, { type: "transcript", assetId: "voice", words: p.transcript, analysis });
  const first = p.clips[0];
  p = edit(p, { type: "duplicate", id: first.id });
  const second = p.clips.find(c => c.id !== first.id)!;
  p = edit(p, { type: "patch", id: second.id, value: { start: ticks(1) } });
  p = edit(p, { type: "captions" });
  assert.equal(activeCaption(p, ticks(1.7))?.text, "Hello");
  assert.ok(!transcriptGaps(p).some(g => ticks(1.7) >= g.start && ticks(1.7) < g.end));
  p = edit(p, { type: "patch", id: second.id, value: { muted: true } });
  assert.equal(activeCaption(p, ticks(1.7)), undefined);
});
test("uncertain bridging and silent tokens stay editable but measured silence is never active", () => {
  let p = fixture();
  p.transcript[0].end = ticks(2.6);
  p.transcript.push({ id: "uncertain", assetId: "voice", text: "hmm", start: ticks(1), end: ticks(2) });
  p = edit(p, { type: "transcript", assetId: "voice", words: p.transcript, analysis });
  assert.deepEqual(transcriptPlayback(p).filter(w => w.uncertain).map(w => w.id), ["hello", "uncertain"]);
  p = edit(p, { type: "captions" });
  assert.equal(activeCaption(p, ticks(1.5)), undefined);
  assert.equal(p.transcript.length, 3);
});
test("trims and speed map quiet and words together; zero-volume sources are omitted", () => {
  let p = fixture();
  p = edit(p, { type: "transcript", assetId: "voice", words: p.transcript, analysis });
  const id = p.clips[0].id;
  p = edit(p, { type: "patch", id, value: { in: ticks(.5), duration: ticks(3) } });
  p = edit(p, { type: "patch", id, value: { start: ticks(3) } });
  p = edit(p, { type: "speed", id, speed: 2 });
  p = edit(p, { type: "captions" });
  assert.equal(activeCaption(p, ticks(3.1))?.text, "Hello");
  assert.equal(activeCaption(p, ticks(3.2)), undefined);
  assert.equal(activeCaption(p, ticks(4))?.text, "there");
  p = edit(p, { type: "patch", id, value: { volume: 0 } });
  assert.deepEqual(transcriptPlayback(p), []);
  assert.equal(activeCaption(p, ticks(4)), undefined);
});

test("silent selected sources do not create a full-length phantom pause", () => {
  let p = fixture();
  p = edit(p, { type: "import", assets: [{ id: "system", name: "system.wav", path: "system.wav", kind: "audio", hasAudio: true, duration: ticks(4) }] });
  p = edit(p, { type: "transcript", assetId: "system", words: [], analysis: {
    version: 1, method: "silero-vad", duration: ticks(4), activity: [], quiet: [{ start: 0, end: ticks(4) }],
  } });
  assert.deepEqual(transcriptGaps(p, ["system"]), []);
  assert.equal(transcriptPlayback(p).length, 2);
});

test("edited and older source captions blank untranscribed gaps after reopening", () => {
  let p = edit(fixture(), { type: "captions" });
  p = edit(p, { type: "caption", id: p.captions![0].id,
    value: { text: "Edited phrase", start: 0, duration: ticks(4) } });
  p.captions = [p.captions![0]];
  for (const q of [p, upgradeProject(JSON.parse(JSON.stringify(p)))]) {
    for (const gap of transcriptGaps(q)) {
      assert.equal(activeCaption(q, gap.start), undefined);
      assert.equal(activeCaption(q, Math.floor((gap.start + gap.end) / 2)), undefined);
      assert.equal(activeCaption(q, gap.end - 1), undefined);
    }
    assert.equal(activeCaption(q, ticks(.6))?.text, "Edited phrase");
    assert.equal(activeCaption(q, ticks(2.6))?.text, "Edited phrase");
  }
});

test("transcribing again replaces generated caption words and timing in one revision", () => {
  let p = edit(fixture(), { type: "captions" });
  const before = structuredClone(p);
  p = edit(p, { type: "transcript", assetId: "voice", words: [
    { id: "new-a", assetId: "voice", text: "Fresh", start: ticks(1), end: ticks(1.3) },
    { id: "new-b", assetId: "voice", text: "words", start: ticks(2), end: ticks(2.2) },
    { id: "new-c", assetId: "voice", text: "here", start: ticks(3), end: ticks(3.2) },
  ] });
  assert.equal(p.revision, before.revision + 1);
  assert.deepEqual(p.captions!.map(c => c.text), ["Fresh", "words", "here"]);
  assert.deepEqual(before.captions!.map(c => c.text), ["Hello", "there"]);
  const reopened = upgradeProject(JSON.parse(JSON.stringify(p)));
  for (const q of [p, reopened]) {
    for (const [at, text] of [[1.1, "Fresh"], [2.1, "words"], [3.1, "here"]] as const)
      assert.equal(activeCaption(q, ticks(at))?.text, text);
    for (const at of [0, 1.5, 2.5, 3.5]) assert.equal(activeCaption(q, ticks(at)), undefined);
    assert(q.captions!.every(c => c.wordIds!.every(id => id.startsWith("new-"))));
  }
  p = edit(p, { type: "transcript", assetId: "voice", words: [] });
  assert.deepEqual(p.captions, []);
});

test("transcribing again respects repeated clips, grouping, manual edits and disabled captions", () => {
  let p = fixture();
  p.transcript[1].start = ticks(1.1);
  p = edit(p, { type: "duplicate", id: p.clips[0].id });
  p = edit(p, { type: "captions", wordsPerCaption: 3 });
  assert.equal(p.captions!.length, 2);
  p = edit(p, { type: "caption", id: p.captions![1].id, value: { text: "My wording" } });
  const manual = structuredClone(p.captions![1]);
  p = edit(p, { type: "captionsEnabled", enabled: false });
  p = edit(p, { type: "transcript", assetId: "voice", words: [
    { id: "new-a", assetId: "voice", text: "New", start: ticks(.5), end: ticks(.9) },
    { id: "new-b", assetId: "voice", text: "phrase", start: ticks(1.1), end: ticks(1.5) },
  ] });
  assert.equal(p.captionsEnabled, false);
  assert.deepEqual(p.captions!.find(c => c.id === manual.id), manual);
  assert.equal(p.captions!.find(c => c.wordIds)?.text, "New phrase");
  assert.equal(p.captions!.filter(c => c.wordIds).length, 1);
});
