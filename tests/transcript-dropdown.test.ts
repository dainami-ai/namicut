import test from "node:test";
import assert from "node:assert/strict";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server.edge";
import { apply, createProject, ticks, type Asset } from "../packages/project-core/index";
import {
  clipTranscribeLabel,
  footerState,
  laneGroups,
  laneTranscription,
  rowState,
  sourceStatus,
  transcriptSources,
} from "../apps/desktop/renderer/transcript-status";
import { EMPTY_QUEUE, type TranscriptionQueueState } from "../apps/desktop/renderer/transcription-ui";
import { TimelineMenu } from "../apps/desktop/renderer/timeline-menu";
import { SPEECH_TOOLS_PROBLEM } from "../packages/project-core/speech-policy";

/** Camera footage, a voice-over, two music beds and three effects, each on its own named lane. */
function lanesProject() {
  let p = createProject("Lanes");
  const sound = (id: string, name: string, seconds: number, kind: Asset["kind"] = "audio"): Asset =>
    ({ id, name, kind, path: `media/${id}`, duration: ticks(seconds), hasAudio: true });
  p = apply(p, { type: "import", assets: [sound("cam", "Camera A.mp4", 20, "video")] }, p.revision);
  const lanes: [string, Asset[]][] = [
    ["Voice", [sound("vo", "Voice over.m4a", 9)]],
    ["Music", [sound("drift", "Neon Drift.mp3", 40), sound("bed", "Background music.mp3", 40)]],
    ["Sound effects", [sound("hit", "Hit.wav", 0.4), sound("swoosh", "Swoosh.wav", 1.2), sound("pop", "Pop.wav", 0.3)]],
    ["Other", [sound("call", "Phone call.m4a", 12)]],
  ];
  for (const [name, assets] of lanes) {
    p = apply(p, { type: "import", assets }, p.revision);
    const role = ({ Music: "music", "Sound effects": "sfx" } as const)[name as "Music"];
    const track = { id: name.toLowerCase().replace(/ /g, "-"), name, kind: "audio" as const, ...(role ? { role } : {}), muted: false, hidden: false };
    p.tracks.push(track);
    for (const c of p.clips) if (assets.some((a) => a.id === c.assetId)) c.trackId = track.id;
  }
  p = apply(p, { type: "transcript", assetId: "cam", words: [{ id: "w1", assetId: "cam", text: "Hello", start: 0, end: ticks(1) }] }, p.revision);
  p = apply(p, { type: "transcript", assetId: "vo", words: [{ id: "w2", assetId: "vo", text: "Plan", start: 0, end: ticks(1) }] }, p.revision);
  p.assets.find((a) => a.id === "drift")!.speech = { method: "silero-vad", activity: [] } as any;
  return p;
}
const rowsOf = (p: ReturnType<typeof lanesProject>, queue: TranscriptionQueueState = EMPTY_QUEUE, excluded: string[] = []) =>
  transcriptSources(p).map((s) => ({ ...s, status: sourceStatus(s, queue, excluded, true) }));

test("Details groups each sound under the lane the timeline shows it on", () => {
  const p = lanesProject();
  const groups = laneGroups(p, rowsOf(p));
  const camLane = p.tracks.find((t) => t.id === p.clips.find((c) => c.assetId === "cam")!.trackId)!.name;
  assert.deepEqual(
    groups.map((g) => [g.name, g.rows.map((r) => r.id)]),
    [
      [camLane, ["cam"]],
      ["Voice", ["vo"]],
      ["Music", ["drift", "bed"]],
      ["Sound effects", ["hit", "swoosh", "pop"]],
      ["Other", ["call"]],
    ],
  );
});

test("music and sound-effect lanes start folded; speech lanes start open", () => {
  const p = lanesProject();
  const folded = Object.fromEntries(laneGroups(p, rowsOf(p)).map((g) => [g.name, g.folded]));
  assert.equal(folded.Music, true);
  assert.equal(folded["Sound effects"], true);
  assert.equal(folded.Voice, false);
  assert.equal(folded.Other, false);
  // A lane with a failed or running sound opens so it can be seen.
  const queue = { ...EMPTY_QUEUE, errors: { hit: "Couldn't transcribe this sound." } };
  assert.equal(laneGroups(p, rowsOf(p, queue)).find((g) => g.name === "Sound effects")!.folded, false);
});

test("each row is one word, one button, or a word and a button", () => {
  const p = lanesProject();
  const queue = { ...EMPTY_QUEUE, errors: { call: "Couldn't transcribe this sound." } };
  const state = Object.fromEntries(rowsOf(p, queue).map((r) => [r.id, rowState(r, queue)]));
  assert.deepEqual(state.vo, { word: "Done" });
  assert.deepEqual(state.drift, { word: "No speech" });
  assert.deepEqual(state.bed, { action: "transcribe" });
  assert.deepEqual(state.call, { word: "Couldn't transcribe", action: "retry" });
});

test("footer counts speech to transcribe, and a broken speech tool replaces the count", () => {
  const p = lanesProject();
  assert.equal(footerState(rowsOf(p), EMPTY_QUEUE).text, "1 to transcribe");
  const failed = { ...EMPTY_QUEUE, errors: { call: "Couldn't transcribe this sound." } };
  assert.equal(footerState(rowsOf(p, failed), failed).text, "1 couldn't transcribe");
  const broken = { ...EMPTY_QUEUE, problem: SPEECH_TOOLS_PROBLEM };
  const footer = footerState(rowsOf(p, broken), broken);
  assert.deepEqual([footer.text, footer.problem], ["Speech tools not working", true]);
});

test("Transcribe lane sends the lane's sounds that have no words yet", () => {
  const p = lanesProject();
  const lane = (name: string) => laneTranscription(p, p.tracks.find((t) => t.name === name)!.id);
  assert.deepEqual(lane("Music"), { show: true, todo: ["bed"] });
  assert.deepEqual(lane("Voice"), { show: true, todo: [] });
  assert.deepEqual(lane("Sound effects").todo, ["hit", "swoosh", "pop"]);
  assert.deepEqual(laneTranscription(p, p.tracks.find((t) => t.name === "Sound effects")!.id, ["pop"]).todo, ["hit", "swoosh"]);
});

test("clip menu says Transcribe, or Transcribe again when the sound has words", () => {
  const p = lanesProject();
  assert.equal(clipTranscribeLabel(p, "call", EMPTY_QUEUE), "Transcribe");
  assert.equal(clipTranscribeLabel(p, "vo", EMPTY_QUEUE), "Transcribe again");
  assert.equal(clipTranscribeLabel(p, "call", { ...EMPTY_QUEUE, queued: [{ projectId: p.id, assetId: "call", name: "Phone call" }] }), "Cancel transcription");
});

test("menus: clip menu has Transcribe and Skip source; lane menu starts with Transcribe lane", (t) => {
  const p = lanesProject();
  // The menu reads the window size to place itself; give it one for this test only.
  const stub = !("window" in globalThis);
  if (stub) (globalThis as any).window = { innerWidth: 1440, innerHeight: 900 };
  t.after(() => { if (stub) delete (globalThis as any).window; });
  const transcription = { excluded: [], queue: EMPTY_QUEUE, toggleSource() {}, cancel() {} } as any;
  const menu = (context: { x: number; y: number; clipId?: string; trackId?: string }) =>
    renderToStaticMarkup(
      React.createElement(TimelineMenu, {
        context, project: p, selectedIds: [], time: 0, edit: async () => null, transcription,
        onTranscribeAsset: () => {}, onTranscribeLane: () => {}, close: () => {}, openClip: () => {},
      }),
    ).match(/<(?:button|strong)[^>]*>[^<]*/g)!.map((s) => s.replace(/<[^>]*>/, "").trim());
  const call = p.clips.find((c) => c.assetId === "call")!;
  const clipItems = menu({ x: 0, y: 0, clipId: call.id });
  assert.deepEqual(clipItems.slice(0, 3), [call.name, "Transcribe", "Skip source in transcript"]);
  assert.ok(!clipItems.some((t) => /this clip|Retry transcription|Force transcription/.test(t)));
  const vo = p.clips.find((c) => c.assetId === "vo")!;
  assert.equal(menu({ x: 0, y: 0, clipId: vo.id })[1], "Transcribe again");
  const music = p.tracks.find((t) => t.name === "Music")!;
  assert.deepEqual(menu({ x: 0, y: 0, trackId: music.id }).slice(0, 3), ["Music", "Transcribe lane", "Mute track"]);
  // A lane with no sound on it has no Transcribe lane.
  assert.ok(!menu({ x: 0, y: 0, trackId: "motion" }).includes("Transcribe lane"));
});
