import test from "node:test";
import assert from "node:assert/strict";
import { apply, createProject, migrateLaneRoles, ticks, type Project } from "../packages/project-core/index";
import { speechFailure, speechSources } from "../packages/project-core/speech-policy";
import { TranscriptionQueue } from "../apps/desktop/transcription-queue";
import { transcriptSources, sourceStatus } from "../apps/desktop/renderer/transcript-status";

/** An agent-made video: voice on the voice lane, music and sound effects imported with their lane role. */
function agentProject() {
  let p = createProject("Agent cut");
  const sound = (id: string, name: string, seconds: number) =>
    ({ id, name, kind: "audio" as const, path: `media/${id}.mp3`, duration: ticks(seconds), hasAudio: true });
  p = apply(p, { type: "import", assets: [sound("voice", "Sabrina take.mp3", 42)] }, p.revision);
  p = apply(p, { type: "import", role: "music", assets: [sound("music", "Background music.mp3", 60), sound("bed", "Neon Drift.mp3", 60)] }, p.revision);
  return apply(p, { type: "import", role: "sfx", assets: [sound("hit", "hit.wav", 0.4), sound("swoosh", "swoosh.wav", 1.2), sound("pop", "pop.mp3", 0.3)] }, p.revision);
}

test("speech checks use lane roles: voice is checked, music and sound effects are not", () => {
  const p = agentProject();
  const role = (id: string) => p.tracks.find((t) => t.id === p.clips.find((c) => c.assetId === id)!.trackId)!;
  assert.equal(role("voice").id, "audio");
  assert.equal(role("music").role, "music");
  assert.equal(role("bed").id, role("music").id);
  assert.equal(role("hit").role, "sfx");
  assert.equal(role("pop").name, "Sound effects");
  assert.deepEqual(speechSources(p), ["voice"]);
});

test("names and lengths never decide: a short line on a voice lane is speech, a lane set to music is not", () => {
  const p = agentProject();
  p.clips.find((c) => c.assetId === "pop")!.trackId = "audio";
  assert.deepEqual(speechSources(p).sort(), ["pop", "voice"]);
  const voice = apply(p, { type: "track", id: "audio", value: { role: "music" } }, p.revision);
  assert.deepEqual(speechSources(voice), []);
  assert.throws(() => apply(p, { type: "track", id: "camera", value: { role: "voice" } }, p.revision), /Sound lanes/);
});

test("old project: a 'Music' lane gets its role once on load, is not checked for speech, and the role is saved", () => {
  const old = agentProject();
  // As saved before lane roles: names only.
  for (const t of old.tracks) delete t.role;
  old.tracks.find((t) => t.name === "Sound effects")!.name = "SFX 2";
  const p = migrateLaneRoles(structuredClone(old));
  const role = (name: string) => p.tracks.find((t) => t.name === name)!.role;
  assert.deepEqual([role("Audio"), role("Music"), role("SFX 2")], ["voice", "music", "sfx"]);
  assert.deepEqual(speechSources(p), ["voice"]);
  // Saved with the next edit; a later rename never changes it (roles are not guessed again).
  const next = apply(p, { type: "track", id: p.tracks.find((t) => t.name === "Music")!.id, value: { name: "Narration" } }, p.revision);
  assert.equal(JSON.parse(JSON.stringify(next)).tracks.find((t: any) => t.name === "Narration").role, "music");
  assert.deepEqual(speechSources(migrateLaneRoles(next)), ["voice"]);
});

test("recordings and camera sound are speech whatever their length", () => {
  const p = agentProject();
  p.clips.find((c) => c.assetId === "hit")!.trackId = "audio";
  p.assets.find((a) => a.id === "hit")!.takeId = "take";
  assert.deepEqual(speechSources(p).sort(), ["hit", "voice"]);
});

test("sound effects and music are listed as other audio, not as missing transcripts", () => {
  const p = agentProject();
  const queue = { active: null, queued: [], errors: { hit: "Couldn't transcribe this sound." } };
  const status = Object.fromEntries(transcriptSources(p).map((s) => [s.id, sourceStatus(s, queue, [], true)]));
  assert.equal(status.voice, "missing");
  for (const id of ["music", "bed", "swoosh", "pop"]) assert.equal(status[id], "other");
});

test("failure text is one plain line with no paths or error codes", () => {
  const spawn = Object.assign(new Error("spawn /Users/x/app/native/transcription/bin/whisper-vad-speech-segments ENOENT"),
    { code: "ENOENT", syscall: "spawn /Users/x/app/native/transcription/bin/whisper-vad-speech-segments", path: "/Users/x/app/bin" });
  const tool = speechFailure(spawn);
  assert.equal(tool.app, true);
  const crash = speechFailure(new Error("ffmpeg: /tmp/abc/audio.wav: Invalid data found when processing input\n  at x"));
  assert.equal(crash.app, false);
  for (const text of [tool.text, crash.text]) {
    assert.doesNotMatch(text, /\/|\\|ENOENT|spawn|\n/);
    assert.ok(text.length < 80, text);
  }
  assert.equal(speechFailure(new Error("The audio or transcript changed. Your edits were kept.")).text,
    "The audio or transcript changed. Your edits were kept.");
  assert.equal(speechFailure(new Error("Model verification failed")).app, true);
});

test("a missing speech tool shows once for the app, not once per clip", async () => {
  let p: Project = agentProject();
  const store = { project: p, directory: "/tmp/p", busy: "", assetPath: async (id: string) => `/tmp/p/${id}.mp3`,
    commit: async () => p };
  let calls = 0;
  const q = new TranscriptionQueue({
    viewFor: async () => store as any, resolveModel: async () => "small.en", emit: () => {},
    transcribe: async () => {
      calls++;
      throw Object.assign(new Error("spawn /a/b/whisper-vad-speech-segments ENOENT"), { code: "ENOENT", syscall: "spawn /a/b/whisper-vad-speech-segments" });
    },
  });
  await q.enqueue(p.id, ["voice", "music", "hit"]);
  await assert.rejects(q.waitFor(p.id, "voice", () => {}), /Speech tools/);
  const s = q.status(p.id);
  assert.equal(calls, 1);
  assert.deepEqual(s.errors, {});
  assert.deepEqual(s.queued, []);
  assert.match(s.problem!, /^Speech tools/);
  assert.doesNotMatch(s.problem!, /\/|ENOENT|spawn/);
  // Background checks wait for the user's Retry; Retry clears the line and tries again.
  assert.equal((await q.enqueue(p.id, ["voice"], { auto: true })).queued, 0);
  await q.enqueue(p.id, ["voice"]);
  await assert.rejects(q.waitFor(p.id, "voice", () => {}));
  assert.equal(calls, 2);
});

test("restored old errors are rewritten in plain words and tool failures are not tied to clips", () => {
  const q = new TranscriptionQueue({ viewFor: async () => ({}) as any, resolveModel: async () => null, transcribe: async () => ({ words: [] }), emit: () => {} });
  q.restoreErrors("p", { a: "spawn /Users/x/whisper-vad-speech-segments ENOENT", b: "Interrupted", c: "/tmp/x.wav: Invalid data" });
  assert.deepEqual(q.status("p").errors, { b: "Interrupted", c: "Couldn't transcribe this sound." });
});
