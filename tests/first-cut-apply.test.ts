import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { apply, createProject, duration, ticks, type Asset } from "../packages/project-core/index";
import { ProjectStore, binary } from "../packages/project-core/store";
import { readPage, editPage } from "../packages/project-core/project-home";
import { ENVELOPE_SAMPLE_RATE } from "../packages/project-core/measured-silence";
import { loadOrBuildAudioEnvelope, rebuildKeptAudioWav } from "../apps/desktop/first-cut-audio";
import { FirstCutService } from "../apps/desktop/first-cut-service";

const S = 1_000_000;

/** Write a valid 16 kHz mono 16-bit PCM WAV file from tone segments. */
async function writeSynthWav(
  filePath: string,
  durationS: number,
  baseDb: number,
  segments: { startS: number; endS: number; db: number }[],
) {
  const n = Math.round(durationS * ENVELOPE_SAMPLE_RATE);
  const pcm = Buffer.alloc(n * 2);
  const amp = (db: number) => Math.pow(10, db / 20) * Math.SQRT2;
  const baseAmp = amp(baseDb);
  for (let i = 0; i < n; i++) {
    const t = i / ENVELOPE_SAMPLE_RATE;
    let a = baseAmp;
    for (const seg of segments) {
      if (t >= seg.startS && t < seg.endS) a = Math.max(a, amp(seg.db));
    }
    const v = Math.max(-1, Math.min(1, a * Math.sin(2 * Math.PI * 440 * t)));
    pcm.writeInt16LE(Math.round(v * 32767), i * 2);
  }
  const header = Buffer.alloc(44);
  header.write("RIFF", 0);
  header.writeUInt32LE(36 + pcm.length, 4);
  header.write("WAVE", 8);
  header.write("fmt ", 12);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(1, 22);
  header.writeUInt32LE(ENVELOPE_SAMPLE_RATE, 24);
  header.writeUInt32LE(ENVELOPE_SAMPLE_RATE * 2, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write("data", 36);
  header.writeUInt32LE(pcm.length, 40);
  await writeFile(filePath, Buffer.concat([header, pcm]));
}

test("batch command: groups cutRange and wordText into one undoable revision and rejects nesting", () => {
  const asset: Asset = {
    id: "a1",
    name: "film.mp4",
    path: "media/film.mp4",
    kind: "video",
    duration: ticks(10),
    width: 1920,
    height: 1080,
    hasAudio: true,
  };
  let p = createProject("Batch test");
  p = apply(p, { type: "import", assets: [asset] }, p.revision);
  p = apply(
    p,
    {
      type: "transcript",
      assetId: "a1",
      words: [
        { id: "w1", assetId: "a1", text: "Cloud", start: ticks(1), end: ticks(1.5) },
        { id: "w2", assetId: "a1", text: "works.", start: ticks(5), end: ticks(5.5) },
      ],
    },
    p.revision,
  );
  const revBefore = p.revision;
  const batched = apply(
    p,
    {
      type: "batch",
      commands: [
        { type: "wordText", id: "w1", text: "Claude" },
        { type: "cutRange", start: ticks(6), end: ticks(8), ripple: true },
        { type: "cutRange", start: ticks(2), end: ticks(4), ripple: true },
      ],
    },
    revBefore,
  );
  assert.equal(batched.revision, revBefore + 1, "batch must produce exactly one revision");
  assert.equal(duration(batched), ticks(6), "two 2s ripple cuts leave 6s");
  assert.equal(batched.removedMedia?.length, 2, "each cut stays individually restorable in removedMedia");
  assert.equal(batched.transcript.find((w) => w.id === "w1")?.text, "Claude");
  assert.equal(batched.transcript.find((w) => w.id === "w1")?.start, ticks(1), "wordText keeps timing");

  // Restoring one cut individually still works!
  const restored = apply(batched, { type: "restoreMedia", id: batched.removedMedia![0].id }, batched.revision);
  assert.equal(duration(restored), ticks(8));

  // Nested batch and disallowed commands are refused.
  assert.throws(
    () => apply(batched, { type: "batch", commands: [{ type: "batch", commands: [] } as any] }, batched.revision),
    /Batch/,
  );
  assert.throws(
    () => apply(batched, { type: "batch", commands: [{ type: "rename", name: "x" } as any] }, batched.revision),
    /Batch/,
  );
});

test("first cut service: plans, applies one undo step per section, writes Page report, rebuilds kept audio, undoes cleanly", async () => {
  const ws = await mkdtemp(path.join(os.tmpdir(), "nami-first-cut-"));
  try {
    const store = new ProjectStore();
    await store.setWorkspace(ws);
    await store.create("First cut demo");
    // Build a 12 s WAV:
    //   0.0-1.0 dead air
    //   1.0-2.0 "Using Cloud today." (2 words -> name fix Cloud -> Claude)
    //   2.0-3.8 pause (1.8 s -> shrink to 0.5 s)
    //   3.8-5.0 "And just like that, yeah." (retake 1 -> cut)
    //   5.0-5.4 silence
    //   5.4-7.0 "And just like that, it works." (retake 2 -> keep)
    //   7.0-9.0 silence (2.0 s -> shrink to 0.5 s)
    //   9.0-10.2 "Thanks for watching."
    //   10.2-12.0 dead air
    const wavPath = path.join(ws, "source.wav");
    const wordSpec = [
      { id: "w1", text: "Using", start: 1.0, end: 1.3 },
      { id: "w2", text: "Cloud", start: 1.35, end: 1.65 },
      { id: "w3", text: "today.", start: 1.7, end: 2.0 },
      { id: "w4", text: "And", start: 3.8, end: 4.0 },
      { id: "w5", text: "just", start: 4.05, end: 4.25 },
      { id: "w6", text: "like", start: 4.3, end: 4.5 },
      { id: "w7", text: "that,", start: 4.55, end: 4.75 },
      { id: "w8", text: "yeah.", start: 4.8, end: 5.0 },
      { id: "w9", text: "And", start: 5.4, end: 5.6 },
      { id: "w10", text: "just", start: 5.65, end: 5.85 },
      { id: "w11", text: "like", start: 5.9, end: 6.1 },
      { id: "w12", text: "that,", start: 6.15, end: 6.35 },
      { id: "w13", text: "it", start: 6.4, end: 6.6 },
      { id: "w14", text: "works.", start: 6.65, end: 7.0 },
      { id: "w15", text: "Thanks", start: 9.0, end: 9.35 },
      { id: "w16", text: "for", start: 9.4, end: 9.65 },
      { id: "w17", text: "watching.", start: 9.7, end: 10.2 },
    ];
    await writeSynthWav(
      wavPath,
      12.0,
      -52,
      wordSpec.map((w) => ({ startS: w.start, endS: w.end, db: -18 })),
    );

    const imported = await store.readMedia(wavPath, { trusted: true, mode: "copy" });
    await store.commit({ type: "import", assets: [imported] }, store.project!.revision);
    await store.commit(
      {
        type: "transcript",
        assetId: imported.id,
        words: wordSpec.map((w) => ({
          id: w.id,
          assetId: imported.id,
          text: w.text,
          start: Math.round(w.start * S),
          end: Math.round(w.end * S),
        })),
      },
      store.project!.revision,
    );
    // Add a user script block on the Page so we prove the report never overwrites user text.
    const p0 = await readPage(store.directory);
    await editPage(store.directory, [{ op: "add", block: { type: "text", text: "User script stays untouched." } }], p0.version, { by: "user" });

    const originalDur = duration(store.project!);
    const originalRev = store.project!.revision;
    const events: any[] = [];
    const svc = new FirstCutService({ ffmpeg: binary("ffmpeg"), emit: (e) => events.push(e) });

    // 1. Plan does not mutate the project.
    const plan = await svc.plan(store, { options: { sectionDurationUs: 5 * S } });
    assert.equal(store.project!.revision, originalRev);
    assert.equal(plan.gluedCount, 0);
    assert.equal(plan.nameFixes.length, 1);
    assert.equal(plan.nameFixes[0].to, "Claude");
    assert.ok(plan.cuts.length >= 4, `expected >= 4 cuts, got ${plan.cuts.length}`);

    // Cached envelope should exist and reload without error.
    const envAgain = await loadOrBuildAudioEnvelope(
      binary("ffmpeg"),
      await store.assetPath(imported.id),
      path.join(store.directory, ".cache", "first-cut"),
      imported.id,
    );
    assert.ok(envAgain.db.length > 1000);

    // 2. Stale revision refused on apply.
    await assert.rejects(
      () => svc.apply(store, { options: { sectionDurationUs: 5 * S } }, originalRev - 1, { author: { kind: "agent", client: "Test" } }),
      /Project changed/,
    );

    // 3. Apply commits name fixes + 1 undo step per section + writes Page report.
    const applied = await svc.apply(
      store,
      { options: { sectionDurationUs: 5 * S } },
      originalRev,
      { author: { kind: "agent", client: "Test" }, summary: "First cut" },
    );
    assert.equal(applied.applied, true);
    assert.equal(applied.nameFixesApplied, 1);
    assert.ok(applied.sectionsApplied >= 1);
    assert.equal(applied.undoSteps, applied.sectionsApplied + 1);
    assert.equal(store.project!.transcript.find((w) => w.id === "w2")?.text, "Claude");
    assert.equal(store.project!.transcript.find((w) => w.id === "w2")?.start, Math.round(1.35 * S));
    assert.equal(store.project!.motions.length, 0, "no effects added during first cut");
    assert.equal(store.project!.layouts?.length ?? 0, 0, "no layouts invented when Page has none");
    assert.ok(duration(store.project!) < originalDur - 4 * S);

    // 4. Rebuild kept audio WAV and verify duration parity with post-cut timeline.
    const keptWav = path.join(ws, "rebuilt.wav");
    const assetFile = await store.assetPath(imported.id);
    const audioClips = store.project!.clips
      .filter((c) => c.assetId === imported.id)
      .sort((a, b) => a.start - b.start);
    const rebuilt = await rebuildKeptAudioWav(
      binary("ffmpeg"),
      audioClips.map((c) => ({ file: assetFile, inUs: c.in, durationUs: c.duration, speed: c.speed })),
      keptWav,
    );
    assert.ok(
      Math.abs(rebuilt.durationUs - duration(store.project!)) < 40_000,
      `rebuilt ${rebuilt.durationUs} vs timeline ${duration(store.project!)}`,
    );

    // 5. Page report written without touching user block; page event emitted.
    const pageAfter = await readPage(store.directory);
    assert.ok(pageAfter.blocks.some((b) => b.text === "User script stays untouched."));
    assert.ok(pageAfter.blocks.some((b) => b.type === "heading" && b.text === "First cut report"));
    assert.ok(events.some((e) => e.type === "page"));

    // 6. Undo every step restores exact original duration & original word text!
    for (let u = 0; u < applied.undoSteps; u++) {
      await store.history("undo", store.project!.revision);
    }
    assert.equal(duration(store.project!), originalDur, "undo must restore exact original duration");
    assert.equal(store.project!.transcript.find((w) => w.id === "w2")?.text, "Cloud");

    // 7. Re-applying replaces the existing Page report cleanly (no duplicate headings).
    const applied2 = await svc.apply(
      store,
      { options: { sectionDurationUs: 5 * S } },
      store.project!.revision,
      { author: { kind: "agent", client: "Test" }, summary: "First cut rerun" },
    );
    assert.equal(applied2.applied, true);
    const pageFinal = await readPage(store.directory);
    const reportHeadings = pageFinal.blocks.filter((b) => b.type === "heading" && b.text === "First cut report");
    assert.equal(reportHeadings.length, 1, "re-running first cut updates report without duplicating it");
    assert.ok(pageFinal.blocks.some((b) => b.text === "User script stays untouched."));
  } finally {
    await rm(ws, { recursive: true, force: true });
  }
});

test("First Cut uses the film by default, respects an explicit mic and isolates the comparison policy", async t => {
  const directory = await mkdtemp(path.join(os.tmpdir(), "first-cut-target-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const project = createProject();
  for (const id of ["film", "mic"]) {
    project.assets.push({ id, name: id, path: id, kind: id === "mic" ? "audio" : "video", hasAudio: true, duration: S });
    project.transcript.push({ id, assetId: id, start: 0, end: S, text: id });
  }
  project.clips.push({ id: "voice", trackId: "microphone", assetId: "mic", name: "External mic", muted: false, volume: 1,
    start: 0, in: 0, duration: S, rect: { x: 0, y: 0, width: 1, height: 1 }, fit: "contain" });
  project.takes.push({ id: "pair", name: "Interview", assetIds: ["film", "mic"] });
  const { updateMaterials } = await import("../packages/project-core/materials");
  await updateMaterials(directory, [{ op: "film", assetId: "film" }]);
  const view = { directory, project } as ProjectStore;
  const service = (compareLibraryPolicy = false) => new FirstCutService({ ffmpeg: "", emit() {}, compareLibraryPolicy });
  assert.equal((await service().prepare(view, { action: "prepare" })).assetId, "film");
  assert.equal((await service().prepare(view, { action: "status", assetId: "mic" })).assetId, "mic");
  assert.equal((await service(true).prepare(view, { action: "prepare" })).assetId, "mic");
  project.assets.find(a => a.id === "film")!.hasAudio = false;
  assert.equal((await service().prepare(view, { action: "prepare" })).assetId, "mic");
});
