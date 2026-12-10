import test from "node:test";
import assert from "node:assert/strict";
import {
  TranscriptionQueue,
  takeSpeechAssets,
  cameraImportSpeechAssets,
  type TranscriptionQueueSnapshot,
} from "../apps/desktop/transcription-queue";
import { createProject, apply, type Command, type Project } from "../packages/project-core/index";

function makeStore(project: Project) {
  let busy = "";
  const commits: Command[] = [];
  const store = {
    project,
    directory: "/tmp/test-project",
    get busy() {
      return busy;
    },
    set busy(v: string) {
      busy = v;
    },
    async assetPath(id: string) {
      return `/tmp/test-project/media/${id}.mov`;
    },
    async commit(cmd: Command, rev: number) {
      if (rev !== store.project.revision) throw new Error("Project changed");
      commits.push(cmd);
      store.project = apply(store.project, cmd, rev);
      return store.project;
    },
  };
  return { store, commits };
}

test("TranscriptionQueue runs sequentially without blocking busy, skips already-transcribed on onlyMissing, and commits on latest revision", async () => {
  const p = createProject("Queue Test");
  p.assets.push(
    { id: "a1", name: "scene1.mov", kind: "video", path: "media/a1.mov", duration: 5_000_000, hasAudio: true },
    { id: "a2", name: "scene2.mov", kind: "video", path: "media/a2.mov", duration: 6_000_000, hasAudio: true },
    { id: "a3", name: "silent.png", kind: "image", path: "media/a3.png", duration: 3_000_000, hasAudio: false },
  );
  p.transcript.push({ id: "w0", assetId: "a1", text: "Existing", start: 0, end: 500_000 });

  const { store } = makeStore(p);
  const events: TranscriptionQueueSnapshot[] = [];
  const ran: string[] = [];
  let releaseSecond!: () => void;
  const secondGate = new Promise<void>((r) => { releaseSecond = r; });

  const queue = new TranscriptionQueue({
    viewFor: async () => store as any,
    resolveModel: async (pref) => pref || "small",
    transcribe: async (file, _model, _cache, notify) => {
      ran.push(file);
      notify("Transcribing 50%");
      // Simulate concurrent user edit while transcribing (bumps revision!)
      store.project = { ...store.project, revision: store.project.revision + 1 };
      await secondGate;
      notify("Transcribing 100%");
      return { words: [{ text: "Hello", start: 0.2, end: 0.6 }] };
    },
    cancelCurrent: () => {},
    emit: (e: any) => {
      if (e.type === "transcriptionQueue") events.push(e.queue);
    },
  });

  // onlyMissing should skip a1 (already transcribed) and a3 (no audio), queuing only a2.
  const res = await queue.enqueue(p.id, ["a1", "a2", "a3"], { onlyMissing: true });
  assert.equal(res.queued, 1);
  assert.equal(store.busy, ""); // Editor is NOT locked!

  // Dedupe: enqueuing a2 again while active adds 0.
  const dup = await queue.enqueue(p.id, ["a2"], { onlyMissing: true });
  assert.equal(dup.queued, 0);

  releaseSecond();
  await new Promise((r) => setTimeout(r, 20));

  assert.deepEqual(ran, ["/tmp/test-project/media/a2.mov"]);
  // Existing a1 transcript untouched, new a2 word added cleanly despite concurrent revision bump.
  assert.equal(store.project.transcript.filter((w) => w.assetId === "a1").length, 1);
  assert.equal(store.project.transcript.filter((w) => w.assetId === "a2").length, 1);
  assert.equal(store.project.transcript.find((w) => w.assetId === "a2")?.text, "Hello");
  assert.equal(queue.status(p.id).active, null);
  assert.ok(events.some((s) => s.active?.assetId === "a2"));
});

test("auto mode skips silently when no local model is installed; manual mode throws clearly", async () => {
  const p = createProject("No Model");
  p.assets.push({ id: "a1", name: "scene1.mov", kind: "video", path: "media/a1.mov", duration: 4_000_000, hasAudio: true });
  const { store } = makeStore(p);
  const queue = new TranscriptionQueue({
    viewFor: async () => store as any,
    resolveModel: async () => null,
    transcribe: async () => ({ words: [] }),
    cancelCurrent: () => {},
    emit: () => {},
  });

  const autoRes = await queue.enqueue(p.id, ["a1"], { onlyMissing: true, auto: true });
  assert.equal(autoRes.queued, 0);
  assert.equal(autoRes.skipped, "no-model");

  await assert.rejects(() => queue.enqueue(p.id, ["a1"], { onlyMissing: true }), /Download a local transcription model/);
});

test("takeSpeechAssets and cameraImportSpeechAssets pick speech sources and skip music/B-roll", () => {
  const p = createProject("Auto Pick");
  p.assets.push(
    { id: "mic", name: "mic.m4a", kind: "audio", path: "media/mic.m4a", duration: 5_000_000, hasAudio: true },
    { id: "cam", name: "cam.mov", kind: "video", path: "media/cam.mov", duration: 5_000_000, hasAudio: true },
    { id: "broll", name: "broll.mov", kind: "video", path: "media/broll.mov", duration: 5_000_000, hasAudio: true },
    { id: "music", name: "bed.wav", kind: "audio", path: "media/bed.wav", duration: 5_000_000, hasAudio: true },
  );
  p.clips.push(
    { id: "c1", assetId: "cam", trackId: "camera", name: "cam", start: 0, in: 0, duration: 5_000_000, rect: { x: 0, y: 0, width: 1, height: 1 }, fit: "cover", volume: 1, muted: false },
    { id: "c2", assetId: "broll", trackId: "video", name: "broll", start: 0, in: 0, duration: 5_000_000, rect: { x: 0, y: 0, width: 1, height: 1 }, fit: "cover", volume: 1, muted: false },
    { id: "c3", assetId: "music", trackId: "audio", name: "bed", start: 0, in: 0, duration: 5_000_000, rect: { x: 0, y: 0, width: 1, height: 1 }, fit: "cover", volume: 1, muted: false },
  );

  // Take with separate mic prefers mic over camera
  assert.deepEqual(
    takeSpeechAssets(p, {
      id: "t1",
      name: "Take 1",
      createdAt: "",
      assetIds: ["cam", "mic"],
      capture: {
        clock: "host",
        sources: [
          { role: "camera", assetId: "cam", startOffset: 0 },
          { role: "microphone", assetId: "mic", startOffset: 0 },
        ],
      },
    }),
    ["mic"],
  );

  // Camera import auto-picks ONLY camera track video with audio, never video/B-roll or audio/music
  assert.deepEqual(cameraImportSpeechAssets(p, ["cam", "broll", "music"]), ["cam"]);
});
