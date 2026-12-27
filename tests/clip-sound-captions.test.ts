import { sameParts } from "../packages/project-core/same-parts";
import { planMoves } from "../apps/desktop/renderer/agent-moves";
import { timelineWordIndex } from "../apps/desktop/renderer/timeline-view";
import { editDetails } from "../apps/desktop/agent-production";
import { promises as fs } from "node:fs";
import path from "node:path";
import os from "node:os";
import { planSnapshot } from "../packages/export/snapshot";
import test from "node:test";
import assert from "node:assert/strict";
import { apply, captionGaps, captionSize, createProject, ticks, timelineTranscript, validate, type Asset, type Command, type Project } from "../packages/project-core";
import { soundParts } from "../packages/project-core/sound";
import { playbackAudioRuns } from "../packages/project-core/playback-model";
import { captionSegments } from "../packages/project-core/captions";
import { voicePlacement, AudioProcessing } from "../apps/desktop/process-audio";
import type { ProjectStore } from "../packages/project-core/store";

const edit = (p: Project, c: Command) => apply(p, c, p.revision);
function speech() {
  const p = edit(createProject(), { type: "import", assets: [
    { id: "camera", name: "camera.mov", kind: "video", hasAudio: true, duration: ticks(4), path: "media/camera.mov" },
  ] });
  p.transcript = Array.from({ length: 12 }, (_, i) => ({
    id: "w" + i, assetId: "camera", text: "word" + i, start: i * 250000, end: i * 250000 + 210000,
  }));
  return edit(p, { type: "captions", wordsPerCaption: 1 });
}

test("regroup leaves deleted words empty, and filling one gap keeps its neighbours and manual text", () => {
  let p = speech();
  const [, first, manual, , second] = p.captions!;
  p = edit(p, { type: "caption", id: manual.id, value: { text: "Custom" } });
  for (const c of [first, second]) p = edit(p, { type: "removeCaption", id: c.id });
  for (const enabled of [false, true]) p = edit(p, { type: "captionsEnabled", enabled });
  const gaps = captionGaps(p);
  assert.deepEqual(captionGaps(p, ["camera"], timelineWordIndex(p)), gaps);
  assert.deepEqual(captionGaps(p, [], timelineWordIndex(p)), []);
  assert.deepEqual(gaps, [{ start: 250000, end: 460000 }, { start: 1000000, end: 1210000 }]);
  for (const n of [5, 1, 3]) {
    p = edit(p, { type: "captions", mode: "regroup", wordsPerCaption: n });
    assert.equal(captionSize(p), n);
    assert.deepEqual(captionGaps(p), gaps);
    for (const gap of gaps) assert(!p.captions!.some(c => c.start < gap.end && c.start + c.duration > gap.start));
  }
  const details = editDetails(p, { revision: p.revision, captionOffset: 0 });
  assert.deepEqual(details.captions?.gaps.items, gaps);
  assert.equal(details.captions?.enabled, true);
  const kept = structuredClone(p.captions!);
  p = edit(p, { type: "captions", mode: "fill", range: gaps[0] });
  assert.deepEqual(captionGaps(p), gaps.slice(1));
  p = edit(p, { type: "captions", mode: "fill" });
  assert.deepEqual(captionGaps(p), []);
  assert.equal(p.captions!.find(c => c.id === manual.id)?.text, "Custom");
  for (const c of kept) assert.deepEqual(p.captions!.find(x => x.id === c.id), c);
  assert.throws(() => edit(p, { type: "captions", mode: "fill", range: { start: 10, end: 0 } }), /range/);
});

test("a manual caption inside a pause splits regrouped and filled captions without losing words", () => {
  let p = speech();
  const manual = p.captions!.at(-1)!;
  p = edit(p, { type: "caption", id: manual.id, value: { text: "Pause", start: 215000, duration: 30000 } });
  const expected = p.transcript.map(w => w.id);
  const generated = () => p.captions!.flatMap(c => c.wordIds ?? []);
  for (const size of [3, 5]) {
    p = edit(p, { type: "captions", mode: "regroup", wordsPerCaption: size });
    assert.deepEqual(generated(), expected.slice(0, -1));
  }
  for (const cue of p.captions!.filter(c => c.wordIds))
    p = edit(p, { type: "removeCaption", id: cue.id });
  p = edit(p, { type: "captions", mode: "fill" });
  assert.deepEqual(generated(), expected);
  assert.equal(p.captions![1].text, "Pause");
  assert.equal(p.captions![0].duration, 210000);
  assert.equal(p.captions![2].start, 250000);
});

test("a repeated recording has its own gaps even when word IDs are identical", () => {
  let p = speech();
  p = edit(p, { type: "insert", assetId: "camera", trackId: p.clips[0].trackId, start: ticks(4) });
  p = edit(p, { type: "captions", mode: "regroup", wordsPerCaption: 5 });
  assert.deepEqual(captionGaps(p), [{ start: ticks(4), end: ticks(6.96) }]);
  p = edit(p, { type: "captions", mode: "fill" });
  assert.equal(p.captions!.length, 6);
  assert.deepEqual(captionGaps(p), []);
});

const voice: Asset = { id: "voice", kind: "audio", duration: ticks(4), name: "Voice", hasAudio: true, path: "media/v.wav",
  processed: { sourceId: "camera", stem: "voice", action: "denoise", humHz: 0, fingerprint: "f", run: "r" } };

test("sound keeps captions and transcript on a single clock at 60%, 100%, muted and off", () => {
  let p = speech();
  const id = p.clips[0].id, before = captionSegments(p);
  p = edit(p, { type: "sound", clipIds: [id], denoise: 60, voiceId: voice.id, voice, agent: "Claude" });
  p = JSON.parse(JSON.stringify(p)); validate(p);
  assert.equal(p.clips.length, 1);
  assert.equal(voicePlacement(p, "camera", "voice").state, "placed");
  assert.equal(soundParts(p)[0].agent, "Claude");
  const details = editDetails(p, { revision: p.revision, clipIds: [id] });
  assert.equal(details.clips[0].denoiseAgent, "Claude");
  assert.equal(details.clips[0].denoise, 60);
  assert.deepEqual(playbackAudioRuns(p).map(r => [r.sourceId, r.volume]), [["camera", .4], ["voice", .6]]);
  assert.deepEqual(captionSegments(p), before);
  assert.equal(timelineTranscript(p).length, 12);
  p = edit(p, { type: "sound", clipIds: [id], denoise: 100, voiceId: voice.id });
  assert.deepEqual(playbackAudioRuns(p).map(r => r.sourceId), ["voice"]);
  assert.deepEqual(captionSegments(p), before);
  p = edit(p, { type: "patch", id, value: { muted: true } });
  assert.deepEqual(playbackAudioRuns(p), []);
  p = edit(p, { type: "patch", id, value: { muted: false } });
  assert.equal(soundParts(p)[0].denoise, 100);
  p = edit(p, { type: "sound", clipIds: [id], denoise: 0 });
  assert.equal(p.clips[0].denoise?.percent, 100);
  assert.deepEqual(playbackAudioRuns(p).map(r => r.sourceId), ["camera"]);
});

test("split and retime keep sound settings, adjacent equal settings group, silence stays separate", () => {
  let p = speech();
  const id = p.clips[0].id;
  p = edit(p, { type: "sound", clipIds: [id], denoise: 60, voiceId: voice.id, voice });
  p = edit(p, { type: "split", id, at: ticks(2) });
  assert.equal(soundParts(p).length, 1);
  const right = p.clips.find(c => c.start === ticks(2))!;
  p = edit(p, { type: "sound", clipIds: [right.id], denoise: 85, voiceId: voice.id });
  assert.deepEqual(soundParts(p).map(r => r.denoise), [60,85]);
  p = edit(p, { type: "speed", id: right.id, speed: 2 });
  assert.deepEqual(playbackAudioRuns(p).filter(r => r.start === ticks(2)).map(r => [r.speed,r.in,r.end]), [[2,ticks(2),ticks(3)],[2,ticks(2),ticks(3)]]);
  p = edit(p, { type: "sound", clipIds: p.clips.map(c => c.id), denoise: 85, volume: 0.8, voiceId: voice.id });
  assert.equal(soundParts(p).length, 1);
  p.clips.find(c => c.id === right.id)!.start++;
  assert.equal(soundParts(p).length, 2);
});

test("an agent changing camera audio labels the cursor Sound", () => {
  const p = speech(), id = p.clips[0].id;
  const mixed = edit(p, { type: "sound", clipIds: [id], denoise: 60, voiceId: voice.id, voice });
  const adjusted = edit(mixed, { type: "patch", id, value: { volume: 0.72 } });
  assert.deepEqual(planMoves(p, sameParts(p, mixed)).acts.map(a => a.job), ["Sound"]);
  assert.deepEqual(planMoves(mixed, sameParts(mixed, adjusted)).acts.map(a => a.job), ["Sound"]);
});

test("denoise across a recording keeps the volume and mute state of each cut", () => {
  let p = speech();
  p = edit(p, { type: "split", id: p.clips[0].id, at: ticks(2) });
  const clipIds = p.clips.map(c => c.id);
  p = edit(p, { type: "patch", id: clipIds[1], value: { volume: 0.72, muted: true } });
  p = edit(p, { type: "sound", clipIds, denoise: 60, voiceId: voice.id, voice });
  assert.deepEqual(soundParts(p).map(r => [r.denoise, r.volume, r.muted]), [[60, 1, false], [60, 0.72, true]]);
});

test("reject stale, missing or invalid mixes before starting a job", async () => {
  const project = speech(), service = new AudioProcessing(), store = { project } as ProjectStore;
  const clipIds = [project.clips[0].id], revision = project.revision;
  await assert.rejects(service.mix(store, { revision: revision - 1, clipIds, denoise: 60 }), /revision/);
  await assert.rejects(service.mix(store, { revision, clipIds: [...clipIds, "missing"], denoise: 60 }), /same recording/);
  for (const denoise of [-1, 0.3, 101, NaN]) await assert.rejects(service.mix(store, { revision, clipIds, denoise }), /percentage/);
  assert.equal(service.active(project.id), false);
});

test("the export worker receives the recording and its active denoise file together", async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "sound-export-"));
  try {
    const p = speech(), clipIds = [p.clips[0].id];
    const mixed = edit(p, { type: "sound", clipIds, denoise: 60, voiceId: voice.id, voice });
    await fs.mkdir(path.join(dir, "media"));
    for (const a of mixed.assets) await fs.writeFile(path.join(dir, a.path), "sample");
    const files = async (project: Project) => (await planSnapshot(project, dir, [], { start: 0, end: ticks(1) })).files.map(f => f.target);
    assert.deepEqual(await files(mixed), ["media/camera.mov", "media/voice.wav"]);
    assert.deepEqual(await files(edit(mixed, { type: "sound", clipIds, denoise: 0 })), ["media/camera.mov"]);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});
