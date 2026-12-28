import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { ticks, type Asset } from "../packages/project-core/index";
import { ProjectStore } from "../packages/project-core/store";
import { recordChange, type ChangeEntry } from "../packages/project-core/change-log";
import { recordExport, setFinalExport } from "../packages/project-core/delivery";
import { readDraft, readPosts, recordPostedByHand, setStage } from "../packages/project-core/project-home";
import { deriveStage, shownStage, stageChanges, emptyDraft, archiveChanges, unarchiveChanges } from "../packages/project-core/home-types";
import { hasMedia, timelineEdited } from "../packages/project-core/project-stage";

// What app versions before "Posted" accept in publish.nami.json `stage` (anything else fails their read).
const OLD_STAGES = ["Planning", "Recording", "Editing", "Ready", "Archived"];
const facts = { media: false, edited: false, final: false, scheduled: false, posted: false };

test("the automatic stage moves forward with the files; a pick wins until Auto; Archived beats both", () => {
  assert.equal(deriveStage(facts), "Planning");
  assert.equal(deriveStage({ ...facts, media: true }), "Recording");
  assert.equal(deriveStage({ ...facts, media: true, edited: true }), "Editing");
  assert.equal(deriveStage({ ...facts, media: true, edited: true, final: true }), "Ready");
  assert.equal(deriveStage({ ...facts, scheduled: true }), "Ready", "a scheduled post is ready to go");
  assert.equal(deriveStage({ ...facts, final: true, posted: true }), "Posted");
  // Today's stored "Planning" (no pick) never pins a project.
  assert.equal(shownStage(emptyDraft(), "Editing"), "Editing");
  const picked = { ...emptyDraft(), ...stageChanges(emptyDraft(), "Ready", "user") };
  assert.equal(shownStage(picked, "Posted"), "Ready");
  assert.equal(shownStage({ ...picked, ...stageChanges(picked, "Auto", "user") }, "Posted"), "Posted");
  const archived = { ...picked, ...archiveChanges(picked) };
  assert.equal(shownStage(archived, "Editing"), "Archived");
  assert.equal(shownStage({ ...archived, ...unarchiveChanges(archived) }, "Editing"), "Ready", "Unarchive brings the pick back");
  assert.throws(() => stageChanges(emptyDraft(), "Archived" as any, "user"));
});

test("a picked Posted stays readable by older builds: the old stage field only ever holds a stage they know", () => {
  const posted = stageChanges(emptyDraft(), "Posted", "agent");
  assert.deepEqual(posted, { stageOverride: "Posted", stageSetBy: "agent", stage: "Ready" });
  for (const s of ["Planning", "Recording", "Editing", "Ready", "Posted", "Auto"] as const)
    assert.ok(OLD_STAGES.includes(stageChanges(emptyDraft(), s, "user").stage ?? "Planning"), s);
});

test("media: a take or an import counts, the default background does not", () => {
  const wallpaper = { id: "w", kind: "image" };
  assert.equal(hasMedia({ takes: [], assets: [wallpaper], canvas: { wallpaperSet: { assets: { landscape: "w" } } } }), false);
  assert.equal(hasMedia({ takes: [], assets: [wallpaper, { id: "v", kind: "video" }], canvas: { wallpaperSet: { assets: { landscape: "w" } } } }), true);
  assert.equal(hasMedia({ takes: [{}], assets: [] }), true);
});

test("an edit is a kept timeline change that brought no media; transcripts and undone changes don't count", () => {
  const entry = (kinds: string[], extra: Partial<ChangeEntry> = {}): ChangeEntry => ({
    revision: 1, at: "", author: { kind: "user" }, summary: "",
    touches: { objects: kinds.map((kind, i) => ({ kind: kind as any, id: String(i) })), wholeVideo: false }, ...extra,
  });
  assert.equal(timelineEdited([entry(["asset", "take", "clip", "scene"])]), false, "recording or import");
  assert.equal(timelineEdited([entry(["word", "caption"])]), false, "a transcript rebuilds its captions");
  assert.equal(timelineEdited([entry(["clip"], { undone: true })]), false);
  assert.equal(timelineEdited([entry(["clip"], { kind: "undo", targets: [] })]), false);
  assert.equal(timelineEdited([entry(["clip"])]), true);
  assert.equal(timelineEdited([entry(["caption"])]), true, "a caption edit");
  assert.equal(timelineEdited([entry(["zoom"])]), true);
});

test("a fresh project moves Planning → Recording → Editing → Ready → Posted from its files; picks stick until Auto", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "namicut-stages-"));
  const store = new ProjectStore();
  try {
    await store.setWorkspace(root);
    store.onSessionChange = (s, change) => { if (change) void s.exclusive(() => recordChange(s.directory, change)); };
    const project = (await store.create("Stages"))!;
    const id = project.id, dir = store.directory;
    const stage = async () => { await store.session!.exclusive(async () => {}); return (await store.list()).find((r) => r.id === id)!; };
    // A page-only project with no media is still being planned (`draft` rows are hidden by the app, not here).
    assert.equal((await stage()).stage, "Planning");
    assert.equal((await stage()).hasPreview, false, "no media yet: no Home picture");
    const clip: Asset = { id: "cam", name: "cam.mov", path: "media/cam.mov", kind: "video", duration: ticks(10), hasAudio: true, width: 1920, height: 1080 };
    let p = await store.commit({ type: "import", assets: [clip] }, project.revision);
    assert.equal((await stage()).stage, "Recording");
    assert.equal((await stage()).hasPreview, true);
    p = await store.commit({ type: "transcript", assetId: "cam", words: [{ id: "w1", assetId: "cam", text: "hi", start: 0, end: ticks(1) }] }, p.revision);
    assert.equal((await stage()).stage, "Recording", "a transcript is not an edit");
    p = await store.commit({ type: "split", id: p.clips[0].id, at: ticks(4) }, p.revision);
    assert.equal((await stage()).stage, "Editing");
    await writeFile(path.join(dir, "exports", "final.mp4"), "x");
    const manifest = await recordExport(dir, { path: "exports/final.mp4", revision: p.revision, duration: ticks(10), width: 1920, height: 1080, fps: 30 });
    await setFinalExport(dir, manifest.exports[0].id);
    assert.equal((await stage()).stage, "Ready");
    // A drag to Editing sticks, even after the project is posted, until Auto.
    await setStage(dir, "Editing", "user");
    let row = await stage();
    assert.equal(row.stage, "Editing");
    assert.equal(row.stageSetBy, "user");
    // Mark posted with no connection: a by-hand post record, and the pick goes back to Auto.
    const posts = await recordPostedByHand(dir, []);
    assert.deepEqual(posts.map((x) => [x.app, x.status, x.senderKind, x.by, x.exportId]), [["youtube", "live", "manual", "user", manifest.exports[0].id]]);
    row = await stage();
    assert.equal(row.stage, "Posted");
    assert.equal(row.stageSetBy, undefined);
    assert.equal((await readPosts(dir)).posts.length, 1);
    assert.deepEqual(await recordPostedByHand(dir, []), [], "an app that went out is not recorded twice");
    // An agent's pick.
    await setStage(dir, "Ready", "agent");
    row = await stage();
    assert.equal(row.stage, "Ready");
    assert.equal(row.stageSetBy, "agent");
    await setStage(dir, "Auto", "user");
    assert.equal((await stage()).stage, "Posted");
    // The file older builds read: only a stage they know.
    await setStage(dir, "Posted", "user");
    const raw = JSON.parse(await readFile(path.join(dir, "publish.nami.json"), "utf8"));
    assert.ok(OLD_STAGES.includes(raw.stage), raw.stage);
    assert.equal(raw.stageOverride, "Posted");
    // A stage from a newer build reads as Planning instead of failing the project.
    await writeFile(path.join(dir, "publish.nami.json"), JSON.stringify({ ...raw, stage: "Published", stageOverride: "Someday" }));
    const draft = await readDraft(dir);
    assert.equal(draft.stage, "Planning");
    assert.equal(draft.stageOverride, undefined);
    assert.equal((await stage()).unavailable, undefined);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
