import test from "node:test";
import assert from "node:assert/strict";
import { readingTranscript } from "../packages/project-core/speech";
import { recordingAudio } from "../apps/desktop/renderer/timeline-view";
import { playbackAudioRuns as audioRuns } from "../packages/project-core/playback-model";
import { timelineWords, apply, createProject, duration, ticks, upgradeProject, validate, type Asset, type Command, type Project } from "../packages/project-core/index";
import { sceneSpan, sceneBoard, showTimelineSceneLabel, tableRowIds, scenesOverview } from "../packages/project-core/scenes";
import { ProjectStore } from "../packages/project-core/store";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { alignRowIds, applyPageOps, emptyPage, starter, type Page } from "../packages/project-core/page";

const edit = (p: Project, c: Command) => apply(p, c, p.revision);
const media = (id: string, seconds: number, offset = 0): Asset[] => [
  { id: `${id}-screen`, takeId: id, name: "screen.mov", path: `recordings/${id}/screen.mov`, kind: "video", duration: ticks(seconds), width: 1920, height: 1080, hasAudio: false, offset },
  { id: `${id}-camera`, takeId: id, name: "camera.mov", path: `recordings/${id}/camera.mov`, kind: "video", duration: ticks(seconds), width: 1280, height: 720, hasAudio: false, offset },
  { id: `${id}-mic`, takeId: id, name: "microphone.m4a", path: `recordings/${id}/microphone.m4a`, kind: "audio", duration: ticks(seconds), hasAudio: true, offset },
];
const record = (p: Project, sceneId: string, id: string, seconds: number) =>
  edit(p, { type: "import", takeId: id, sceneId, assets: media(id, seconds) });
function threeScenes() {
  let p = createProject("Launch");
  p = edit(p, { type: "scene", id: p.scenes![0].id, name: "Hook" });
  p = edit(p, { type: "scene", name: "Show the editor" });
  p = edit(p, { type: "scene", name: "Call to action" });
  return p;
}
const ids = (p: Project) => p.scenes!.map((s) => s.id);
const span = (p: Project, i: number) => sceneSpan(p, p.scenes![i]);
const startOf = (p: Project, assetId: string) => p.clips.find((c) => c.assetId === assetId)!.start;

test("a recording goes to its scene's place: scene 2 lands between scenes 1 and 3", () => {
  let p = threeScenes();
  const [s1, s2, s3] = ids(p);
  p = record(p, s1, "a", 10);
  p = record(p, s3, "c", 8);
  assert.deepEqual(span(p, 2), { start: ticks(10), end: ticks(18) });
  p = record(p, s2, "b", 6);
  assert.deepEqual(span(p, 1), { start: ticks(10), end: ticks(16) });
  assert.deepEqual(span(p, 2), { start: ticks(16), end: ticks(24) });
  assert.equal(p.scenes![1].selectedTakeId, "b");
  validate(p);
});

test("quick recording: the first take is used, the second is a spare", () => {
  let p = createProject("Quick");
  const scene = p.scenes![0].id;
  p = record(p, scene, "t1", 10);
  const before = structuredClone(p.clips);
  p = record(p, scene, "t2", 12);
  assert.deepEqual(p.clips, before);
  assert.equal(p.scenes![0].selectedTakeId, "t1");
  assert.deepEqual(p.takes.map((t) => t.name), ["Take 1", "Take 2"]);
});

test("useTake swaps in place, ripples what follows, keeps layout sections, and is one exact undo step", () => {
  let p = threeScenes();
  const [s1, s2, s3] = ids(p);
  p = record(p, s1, "a", 5);
  p = record(p, s2, "b1", 10);
  p = record(p, s3, "c", 6);
  p = record(p, s2, "b2", 14); // spare
  // A section inside scene 2, one on scene 3, and an overlay on scene 3.
  p = edit(p, { type: "layoutAdd", layout: { start: ticks(5), duration: ticks(10), kind: "side" } as any });
  p = edit(p, { type: "layoutAdd", layout: { start: ticks(15), duration: ticks(6), kind: "camera" } as any });
  p = edit(p, { type: "motion", start: ticks(16), motion: { id: "title", name: "Title", engine: "hyperframes/1", revision: 1, source: "<div></div>", parameters: {}, duration: ticks(2) } });
  const before = structuredClone(p);
  const next = edit(p, { type: "useTake", takeId: "b2" });
  assert.deepEqual(p, before, "the input project is never changed (undo restores it exactly)");
  p = next;
  assert.equal(startOf(p, "b2-screen"), ticks(5));
  assert.ok(!p.clips.some((c) => c.assetId?.startsWith("b1")));
  assert.equal(startOf(p, "c-screen"), ticks(15) + ticks(4));
  assert.equal(p.clips.find((c) => c.motionId === "title")!.start, ticks(20));
  const sections = p.layouts!.map((l) => [l.kind, l.start, l.duration]).sort((a: any, b: any) => a[1] - b[1]);
  assert.deepEqual(sections, [["side", ticks(5), ticks(14)], ["camera", ticks(19), ticks(6)]]);
  assert.equal(p.scenes![1].selectedTakeId, "b2");
  assert.ok(p.takes.find((t) => t.id === "b1")!.edit, "the old take keeps its edit");
  assert.throws(() => edit(p, { type: "useTake", takeId: "b2" }), /already in the video/);
  validate(p);
});

test("option A: each take keeps its own cuts, layouts and captions", () => {
  let p = threeScenes();
  const [s1] = ids(p);
  p = record(p, s1, "t1", 10);
  p = record(p, s1, "t2", 8);
  p = edit(p, { type: "transcript", assetId: "t1-mic", words: [
    { id: "w1", assetId: "t1-mic", text: "hello", start: ticks(1), end: ticks(2) },
    { id: "w2", assetId: "t1-mic", text: "world", start: ticks(7), end: ticks(8) },
  ] });
  p = edit(p, { type: "captions", assetId: "t1-mic" });
  p = edit(p, { type: "cutRange", start: ticks(4), end: ticks(6), ripple: true });
  p = edit(p, { type: "layoutAdd", layout: { start: 0, duration: ticks(3), kind: "camera" } as any });
  p = edit(p, { type: "layoutAdd", layout: { start: ticks(3), duration: ticks(5), kind: "side" } as any });
  const take1 = { clips: structuredClone(p.clips), layouts: structuredClone(p.layouts), captions: structuredClone(p.captions) };
  p = edit(p, { type: "useTake", takeId: "t2" });
  assert.deepEqual(sceneSpan(p, p.scenes![0]), { start: 0, end: ticks(8) }, "Take 2 starts uncut");
  assert.equal(p.clips.filter((c) => c.assetId?.startsWith("t2")).length, 3);
  assert.equal(p.captions!.length, 0, "a first-time take has no captions yet");
  assert.deepEqual(p.layouts!.map((l) => [l.kind, l.start, l.duration]), [["camera", 0, ticks(3)], ["side", ticks(3), ticks(5)]],
    "the scene's layout pattern carries over");
  p = edit(p, { type: "useTake", takeId: "t1" });
  const sort = <T extends { id: string }>(v: T[]) => [...v].sort((a, b) => a.id.localeCompare(b.id));
  assert.deepEqual(sort(p.clips), sort(take1.clips));
  assert.deepEqual(sort(p.layouts!), sort(take1.layouts!));
  assert.deepEqual(sort(p.captions!), sort(take1.captions!));
  assert.equal(p.takes.find((t) => t.id === "t1")!.edit, undefined);
  assert.ok(p.takes.find((t) => t.id === "t2")!.edit);
  p = edit(p, { type: "takeEditReset", takeId: "t2" });
  assert.equal(p.takes.find((t) => t.id === "t2")!.edit, undefined);
  assert.throws(() => edit(p, { type: "takeEditReset", takeId: "t1" }), /in the video/);
  validate(p);
});

test("moveScene moves the whole span: clips, sections, overlays and captions", () => {
  let p = threeScenes();
  const [s1, s2, s3] = ids(p);
  p = record(p, s1, "a", 5);
  p = record(p, s2, "b", 6);
  p = record(p, s3, "c", 4);
  p = edit(p, { type: "layoutAdd", layout: { start: 0, duration: ticks(15), kind: "side" } as any });
  p = edit(p, { type: "motion", start: ticks(12), motion: { id: "cta", name: "CTA", engine: "hyperframes/1", revision: 1, source: "<div></div>", parameters: {}, duration: ticks(2) } });
  p = edit(p, { type: "transcript", assetId: "c-mic", words: [{ id: "cw", assetId: "c-mic", text: "buy", start: ticks(1), end: ticks(2) }] });
  p = edit(p, { type: "captions", assetId: "c-mic" });
  const before = structuredClone(p);
  p = edit(p, { type: "moveScene", id: s3, index: 0 });
  assert.deepEqual(ids(p), [s3, s1, s2]);
  assert.deepEqual(span(p, 0), { start: 0, end: ticks(4) });
  assert.deepEqual(span(p, 1), { start: ticks(4), end: ticks(9) });
  assert.deepEqual(span(p, 2), { start: ticks(9), end: ticks(15) });
  assert.equal(p.clips.find((c) => c.motionId === "cta")!.start, ticks(1));
  assert.equal(p.captions![0].start, ticks(1));
  assert.equal(p.layouts!.reduce((n, l) => n + l.duration, 0), ticks(15));
  assert.equal(duration(p), duration(before));
  p = edit(p, { type: "moveScene", id: s3, index: 2 });
  assert.deepEqual(span(p, 2), { start: ticks(11), end: ticks(15) });
  // Overlapping spans are refused with a clear message.
  const clip = p.clips.find((c) => c.assetId === "b-screen")!;
  const overlap = edit(p, { type: "patch", id: clip.id, value: { start: ticks(1) } });
  assert.throws(() => edit(overlap, { type: "moveScene", id: s1, index: 2 }), /overlap/);
  validate(p);
});

test("archive hides a spare take, refuses the active one, and restore brings it back", () => {
  let p = createProject("A");
  const scene = p.scenes![0].id;
  p = record(p, scene, "t1", 4);
  p = record(p, scene, "t2", 4);
  assert.throws(() => edit(p, { type: "takeArchive", id: "t1", archived: true }), /Use another take first/);
  p = edit(p, { type: "takeArchive", id: "t2", archived: true });
  assert.equal(p.takes.find((t) => t.id === "t2")!.archived, true);
  assert.equal(p.assets.length, 6, "archiving never removes media");
  assert.throws(() => edit(p, { type: "useTake", takeId: "t2" }), /Restore/);
  p = edit(p, { type: "takeArchive", id: "t2", archived: false });
  assert.equal(p.takes.find((t) => t.id === "t2")!.archived, undefined);
  assert.throws(() => edit(p, { type: "sceneRemove", id: scene }), /Archive its takes first/);
});

test("rename: scenes and takes, trimmed, never empty", () => {
  let p = createProject("R");
  p = record(p, p.scenes![0].id, "t1", 3);
  p = edit(p, { type: "takeRename", id: "t1", name: "  Best energy " });
  assert.equal(p.takes[0].name, "Best energy");
  assert.throws(() => edit(p, { type: "takeRename", id: "t1", name: "  " }), /empty/);
  assert.throws(() => edit(p, { type: "scene", id: p.scenes![0].id, name: "" }), /empty/);
  assert.throws(() => edit(p, { type: "scene", id: p.scenes![0].id, name: "x".repeat(81) }), /80/);
});

test("old projects open unchanged: the earliest take instance becomes the active take", () => {
  let p = createProject("Old");
  const scene = p.scenes![0].id;
  p = record(p, scene, "t1", 4);
  p = record(p, scene, "t2", 5);
  p = edit(p, { type: "useTake", takeId: "t2", start: ticks(4) }); // an "Add again" copy
  p = edit(p, { type: "useTake", takeId: "t1", start: ticks(9) });
  const old: any = structuredClone(p);
  for (const s of old.scenes) { delete s.selectedTakeId; delete s.instanceId; }
  const up = upgradeProject(old);
  assert.deepEqual(up.clips, p.clips);
  assert.equal(up.scenes![0].selectedTakeId, "t1");
  assert.deepEqual(sceneSpan(up, up.scenes![0]), { start: 0, end: ticks(4) });
  validate(up);
});

test("bad saved take edits are dropped on load, never block opening", () => {
  let p = createProject("Bad");
  const scene = p.scenes![0].id;
  p = record(p, scene, "t1", 4);
  p = record(p, scene, "t2", 4);
  const bad: any = structuredClone(p);
  bad.takes[1].edit = { length: ticks(4), clips: [{ ...bad.clips[0], assetId: "nope" }], layouts: [], captions: [], savedAt: "" };
  const warn = console.warn;
  console.warn = () => {};
  const up = upgradeProject(bad);
  console.warn = warn;
  assert.equal(up.takes[1].edit, undefined);
  validate(up);
});

test("scene board: rows become scenes in order, text refreshes, rows removed keep their scene, sync is idempotent", () => {
  let page: Page = applyPageOps(emptyPage(), starter("scenes"), { by: "user" });
  const table = page.blocks.find((b) => b.type === "table")!;
  page = applyPageOps(page, [{ op: "update", id: table.id, patch: { rows: [["#", "Spoken", "On screen", "Layout"], ["1", "Hi there", "Face", ""], ["2", "Look at this", "Editor", ""], ["3", "", "", ""]] } }], { by: "user" });
  const board = sceneBoard(page)!;
  assert.equal(board.rows.length, 3);
  let p = createProject("Board");
  p = edit(p, { type: "scenesSync", board });
  assert.equal(p.scenes!.length, 3);
  assert.deepEqual(p.scenes!.map((s) => s.script), ["Hi there", "Look at this", undefined]);
  assert.equal(p.scenes![0].name, "Scene 1", "the first scene is adopted, not duplicated");
  const same = apply(p, { type: "scenesSync", board }, p.revision);
  assert.equal(same, p, "no change, no new revision");
  const t = page.blocks.find((b) => b.type === "table")!;
  page = applyPageOps(page, [{ op: "update", id: t.id, patch: { rows: [t.rows![0], t.rows![2], ["1b", "New line", "", ""], t.rows![1]] } }], { by: "agent", agent: "Codex" });
  const moved = page.blocks.find((b) => b.type === "table")!;
  assert.deepEqual(tableRowIds(moved).filter((id) => tableRowIds(t).includes(id)).length, 2, "reordered rows keep their ids");
  p = edit(p, { type: "scenesSync", board: sceneBoard(page)! });
  assert.equal(p.scenes!.length, 4);
  const shorter = applyPageOps(page, [{ op: "update", id: t.id, patch: { rows: moved.rows!.slice(0, 2) } }], { by: "user" });
  const kept = edit(p, { type: "scenesSync", board: sceneBoard(shorter)! });
  assert.equal(kept.scenes!.length, 4, "never deletes scenes");
});

test("row ids follow an added row in the app's whole-table save", () => {
  const before = { id: "t", type: "table" as const, header: true, rows: [["#", "Spoken"], ["1", "a"], ["2", "b"]], rowIds: ["x1", "x2"] };
  const added = alignRowIds(before, { ...before, rows: [...before.rows, ["", ""]] });
  assert.deepEqual(added.rowIds!.slice(0, 2), ["x1", "x2"]);
  assert.equal(added.rowIds!.length, 3);
  const edited = alignRowIds(before, { ...before, rows: [["#", "Spoken"], ["1", "a!"], ["2", "b"]] });
  assert.deepEqual(edited.rowIds, ["x1", "x2"]);
});

test("teleprompter setting validates speed", () => {
  let p = createProject("T");
  p = edit(p, { type: "teleprompter", on: false });
  assert.deepEqual(p.teleprompter, { on: false, wpm: 150 });
  p = edit(p, { type: "teleprompter", wpm: 180 });
  assert.deepEqual(p.teleprompter, { on: false, wpm: 180 });
  assert.throws(() => edit(p, { type: "teleprompter", wpm: 500 }), /80 to 240/);
});

test("zooms belong to their recording: they leave with the old take and come back with it", () => {
  let p = createProject("Z");
  const scene = p.scenes![0].id;
  p = record(p, scene, "t1", 6);
  p = record(p, scene, "t2", 6);
  p = edit(p, { type: "zoomAdd", zoom: { assetId: "t1-screen", start: ticks(1), end: ticks(3), level: 2, focus: { kind: "cursor" }, animation: "smooth" } as any });
  const zooms = structuredClone(p.zooms);
  p = edit(p, { type: "useTake", takeId: "t2" });
  assert.ok(!p.clips.some((c) => c.assetId === "t1-screen"), "Take 1's screen is off the timeline, so its zoom shows nowhere");
  assert.deepEqual(p.zooms, zooms, "the zoom is kept on Take 1's own time");
  p = edit(p, { type: "useTake", takeId: "t1" });
  assert.ok(p.clips.some((c) => c.assetId === "t1-screen"));
  assert.deepEqual(p.zooms, zooms);
  validate(p);
});

test("agents' path: the store refuses stale revisions, undo of a swap or a move is exact, state shows spans", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "nami-scenes-"));
  try {
    const s = new ProjectStore();
    await s.setWorkspace(root);
    await s.create("MCP");
    const scene = s.project!.scenes![0].id;
    await s.commit({ type: "import", takeId: "t1", sceneId: scene, assets: media("t1", 4) }, s.project!.revision);
    await s.commit({ type: "scene", name: "Two" }, s.project!.revision);
    await s.commit({ type: "import", takeId: "t2", sceneId: s.project!.scenes![1].id, assets: media("t2", 3) }, s.project!.revision);
    await s.commit({ type: "import", takeId: "t3", sceneId: scene, assets: media("t3", 6) }, s.project!.revision);
    const stale = s.project!.revision - 1;
    await assert.rejects(s.commit({ type: "takeRename", id: "t3", name: "Old read" }, stale), /changed since revision/);
    const before = structuredClone(s.project!);
    await s.commit({ type: "useTake", takeId: "t3" }, s.project!.revision);
    assert.deepEqual(scenesOverview(s.project!).map((v) => v.span), [{ start: 0, end: ticks(6) }, { start: ticks(6), end: ticks(9) }]);
    await s.commit({ type: "moveScene", id: s.project!.scenes![1].id, index: 0 }, s.project!.revision);
    assert.deepEqual(scenesOverview(s.project!).map((v) => v.name), ["Two", "Recording"]);
    await s.history("undo", s.project!.revision);
    await s.history("undo", s.project!.revision);
    const strip = (p: Project) => ({ ...p, revision: 0, updatedAt: "" });
    assert.deepEqual(strip(s.project!), strip(before));
    const rev = s.project!.revision;
    await s.commit({ type: "scenesSync", board: { blockId: "b", nameColumn: false, rows: [] } as any }, rev);
    assert.equal(s.project!.revision, rev, "a sync with no news adds no revision");
    await assert.rejects(s.commit({ type: "takeArchive", id: "t1", archived: true }, s.project!.revision), /Use another take first/);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("a take appended before a deleted section moves only the section's place, and it restores there", () => {
  // Real failing shape: a removed (non-ripple) clip past the end of the video, fragment 0..its length.
  let p = createProject("Deleted after the end");
  const at = 609315135, length = 21833333;
  p = edit(p, { type: "import", assets: [{ id: "main", name: "main.mov", path: "media/main.mov", kind: "video", duration: at, width: 1920, height: 1080, hasAudio: true }] });
  p = edit(p, { type: "import", assets: [{ id: "late", name: "late.mov", path: "media/late.mov", kind: "video", duration: length, width: 1920, height: 1080, hasAudio: true }] });
  const late = p.clips.find((c) => c.assetId === "late")!;
  assert.equal(late.start, at);
  p = edit(p, { type: "remove", id: late.id });
  const cut = p.removedMedia!.find((r) => r.clips.some((c) => c.assetId === "late"))!;
  assert.deepEqual([cut.at, cut.duration, cut.ripple, cut.clips[0].start, cut.clips[0].duration], [at, length, false, 0, length]);
  p = edit(p, { type: "import", chunkAction: "append", sceneId: "take-scene", takeId: "t1", assets: media("t1", 3.6) });
  const take = ticks(3.6);
  assert.equal(startOf(p, "t1-screen"), at);
  const moved = p.removedMedia!.find((r) => r.id === cut.id)!;
  assert.deepEqual([moved.at, moved.clips[0].start, moved.clips[0].duration], [at + take, 0, length]);
  validate(p);
  // Bring the deleted clip back: it lands right after the take, where its gap moved to.
  p = edit(p, { type: "restoreMedia", id: cut.id });
  assert.equal(p.clips.find((c) => c.assetId === "late")!.start, at + take);
  assert.equal(p.clips.find((c) => c.assetId === "late")!.duration, length);
  validate(p);
});

test("moving a scene carries its deleted sections (and the ones nested in them) without changing their fragments", () => {
  let p = threeScenes();
  const [s1, s2, s3] = ids(p);
  p = record(p, s1, "a", 5);
  p = record(p, s2, "b", 10);
  p = record(p, s3, "c", 6);
  p = edit(p, { type: "cutRange", start: ticks(8), end: ticks(9), ripple: true });
  p = edit(p, { type: "cutRange", start: ticks(7), end: ticks(9), ripple: true });
  const outer = p.removedMedia!.find((r) => !r.parentId)!, inner = p.removedMedia!.find((r) => r.parentId)!;
  assert.equal(inner.parentId, outer.id);
  const fragments = (id: string) => p.removedMedia!.find((r) => r.id === id)!.clips.map((c) => [c.start, c.duration, c.in]);
  const before = [fragments(outer.id), fragments(inner.id)];
  p = edit(p, { type: "moveScene", id: s2, index: 2 });
  validate(p);
  const scene = span(p, 2)!;
  assert.equal(p.removedMedia!.find((r) => r.id === outer.id)!.at, scene.start + ticks(2));
  assert.deepEqual([fragments(outer.id), fragments(inner.id)], before);
  p = edit(p, { type: "restoreMedia", id: outer.id });
  p = edit(p, { type: "restoreMedia", id: inner.id });
  assert.deepEqual(span(p, 2), { start: ticks(11), end: ticks(21) });
  assert.equal(p.removedMedia!.length, 0);
  validate(p);
});

test("sequential chunks append after imports and restore the middle take with its edits", () => {
  let p = createProject("Sequential");
  p = edit(p, {type:"import", assets:[{...media("intro",2)[0],takeId:undefined}]});
  const append = (sceneId: string, takeId: string, seconds: number) => {
    p = edit(p, {type:"import",chunkAction:"append",sceneId,takeId,assets:media(takeId, seconds)});
  };
  append("a","a1",3);
  append("b","b1",6);
  append("c","c1",4);
  assert.equal(startOf(p,"a1-screen"), ticks(2));
  assert.equal(startOf(p,"c1-screen"), ticks(11));
  p = edit(p, {type:"cutRange",start:ticks(7),end:ticks(8),ripple:true});
  const original = structuredClone(p.clips);
  p = edit(p, {type:"import",chunkAction:"replace",sceneId:"b",takeId:"b2",assets:media("b2",8)});
  assert.equal(startOf(p,"b2-screen"),ticks(5));
  assert.equal(startOf(p,"c1-screen"),ticks(13));
  assert.equal(p.takes.find(t=>t.id==="b1")?.archived,true);
  assert.throws(()=>edit(p,{type:"import",chunkAction:"append",sceneId:"b",takeId:"b2",assets:media("b2",8)}));
  p = edit(p, {type:"restoreChunkTake",takeId:"b1"});
  const byId = (a: Project["clips"]) => [...a].sort((x,y)=>x.id.localeCompare(y.id));
  assert.deepEqual(byId(p.clips),byId(original));
  assert.equal(p.takes.find(t=>t.id==="b2")?.archived,true);
  validate(p);
});

test("restoring an unarchived legacy spare swaps the active take", () => {
  let p = createProject("Legacy takes");
  const id = p.scenes![0].id;
  p = record(record(p,id,"first",3),id,"spare",4);
  p = edit(p,{type:"restoreChunkTake",takeId:"spare"});
  assert.equal(p.scenes![0].selectedTakeId,"spare");
  assert.equal(duration(p),ticks(4));
  assert.equal(p.takes.find(t=>t.id==="first")?.archived,true);
});

test("separating one microphone leaves the remaining camera and screen linked", () => {
  let p = createProject("Separate mic");
  p = record(p, p.scenes![0].id, "take", 4);
  const mic = p.clips.find(c=>c.assetId==="take-mic")!;
  const camera = p.clips.find(c=>c.assetId==="take-camera")!;
  p = edit(p,{type:"separateAudio",id:camera.id,sourceId:mic.id});
  assert.equal(p.clips.find(c=>c.id===mic.id)?.linkId,null);
  p = edit(p,{type:"split",id:camera.id,at:ticks(2)});
  assert.equal(p.clips.filter(c=>c.assetId==="take-mic").length,1);
  assert.equal(p.clips.filter(c=>c.assetId==="take-screen").length,2);
});
test("embedded audio separation keeps a single audible run and moves its words", () => {
  let p=createProject("Embedded audio");
  p=edit(p,{type:"import",assets:[{id:"av",kind:"video",hasAudio:true,name:"video.mp4",path:"media/video.mp4",duration:ticks(3)}]});
  p=edit(p,{type:"transcript",assetId:"av",words:[{id:"hello",assetId:"av",text:"Hello",start:ticks(1),end:ticks(2)}]});
  const video=p.clips[0];
  p=edit(p,{type:"separateAudio",id:video.id,sourceId:video.id});
  assert.equal(audioRuns(p).length,1);
  const audio=p.clips.find(c=>c.sourceStream==="audio")!;
  p=edit(p,{type:"patch",id:audio.id,value:{start:ticks(1)}});
  assert.deepEqual(timelineWords(p,"av").map(w=>[w.clipId,w.start]),[[audio.id,ticks(2)]]);
  assert.equal(p.clips.find(c=>c.id===video.id)?.start,0);
  assert.deepEqual(audioRuns(p).map(r=>[r.id,r.start]),[[audio.id,ticks(1)]]);
});

test("a split through speech keeps one readable word and both edit targets per placement", () => {
  let p = createProject("Split a word");
  p = edit(p, { type: "import", assets: [{id:"av", kind:"video", hasAudio:true, name:"speech.mp4", path:"media/speech.mp4", duration:ticks(3)}] });
  p = edit(p, { type:"transcript", assetId:"av", words:[{id:"hello",assetId:"av",text:"Hello",start:ticks(1),end:ticks(2)}] });
  p = edit(p, { type:"insert", assetId:"av", start:ticks(3) });
  p = edit(p, { type:"split", id:p.clips[0].id, at:ticks(1.5) });
  assert.deepEqual(readingTranscript(p).map(w=>[w.start,w.end,w.pieceKeys.length]), [[ticks(1),ticks(2),2],[ticks(4),ticks(5),1]]);
});

test("each capture picture controls its own sound, including both sounds on a single picture", () => {
  const sources = [...media("dual", 3), { ...media("dual", 3)[2], id:"dual-system", name:"system-audio.m4a", path:"recordings/dual/system-audio.m4a" }];
  const p = edit(createProject("Audio ownership"), {type:"import", takeId:"dual", assets:sources});
  const id = (trackId:string) => p.clips.find(c=>c.trackId===trackId)!.id;
  const linked = recordingAudio(p);
  assert.equal(linked.owner.get(id("microphone")),id("camera"));
  assert.equal(linked.owner.get(id("system-audio")),id("video"));
  const screenOnly = recordingAudio({...p, clips:p.clips.filter(c=>c.trackId!=="camera")});
  assert.equal(screenOnly.owner.get(id("microphone")),id("video"));
  assert.equal(screenOnly.owner.get(id("system-audio")),id("video"));
});

test("legacy recording labels stay on clips while authored timeline sections remain available", () => {
  const plan = threeScenes();
  const p = record(plan, plan.scenes![0].id, "shot", 2);
  const scene = p.scenes![0];
  const take = p.takes[0];
  take.capture = { clock: "host", sources: [{ assetId: take.assetIds[0], role: "screen", startOffset: 0 }] };
  assert.equal(showTimelineSceneLabel(p, scene), true);
  const legacy = { ...scene, name: "Clip 1" };
  assert.equal(showTimelineSceneLabel(p, legacy), false);
  assert.equal(showTimelineSceneLabel(p, { ...legacy, board: { blockId: "table", rowId: "intro" } }), true);
  assert.equal(showTimelineSceneLabel(p, { ...scene, recordingChunk: true }), false);
});

test("a linked voice can share the screen clip while the camera keeps its original microphone", () => {
  let p = edit(createProject("Linked voice"), {type:"import", takeId:"talk", assets:media("talk", 3)});
  p = edit(p, {type:"import", assets:[{id:"voice", kind:"audio", hasAudio:true, name:"voice.wav", path:"media/voice.wav", duration:ticks(3)}]});
  const id = (track:string) => p.clips.find(c=>c.trackId===track)!.id;
  const voice = id("audio"), screen = id("video");
  p = edit(p, {type:"patch", id:voice, value:{start:0}});
  assert.equal(recordingAudio(p).folded.has(voice), false);
  const before = audioRuns(p);
  p = edit(p, {type:"link", ids:[screen,voice], linked:true});
  const linked = recordingAudio(p);
  assert.equal(linked.byPicture.get(screen)?.id, voice);
  assert.equal(linked.owner.get(voice), screen);
  assert.equal(linked.byPicture.get(id("camera"))?.id, id("microphone"));
  assert.ok(linked.folded.has(voice));
  assert.deepEqual(audioRuns(p), before);
  const audio = p.clips.find(c=>c.id===voice)!;
  const extra = (props: Partial<typeof audio>) => recordingAudio({...p, clips:p.clips.map(c=>c.id===voice?{...c,...props}:c)});
  assert.equal(extra({duration:ticks(2.9)}).folded.has(voice),true);
  assert.equal(extra({duration:ticks(3.1)}).folded.has(voice),false);
  assert.equal(extra({speed:2}).folded.has(voice),false);
  assert.equal(recordingAudio({...p, clips:[...p.clips,{...audio,id:"second"}]}).folded.has(voice),false);
  p = edit(p, {type:"separateAudio", id:screen, sourceId:voice});
  assert.equal(recordingAudio(p).folded.has(voice), false);
  assert.deepEqual(audioRuns(p),before);
});

test("a sound-only take (mic and system sound, no picture) appends, keeps the canvas, and a second take follows it", () => {
  let p = createProject("Voice");
  const canvas = { ...p.canvas };
  const sound = (id: string, seconds: number): Asset[] => [
    { id: `${id}-mic`, takeId: id, name: "microphone.m4a", path: `recordings/${id}/microphone.m4a`, kind: "audio", duration: ticks(seconds), hasAudio: true, offset: 0 },
    { id: `${id}-sys`, takeId: id, name: "system-audio.m4a", path: `recordings/${id}/system-audio.m4a`, kind: "audio", duration: ticks(seconds), hasAudio: true, offset: 0 },
  ];
  const capture = (id: string) => ({ clock: "host" as const, sources: [{ assetId: `${id}-mic`, role: "microphone" as const, startOffset: 0 }, { assetId: `${id}-sys`, role: "systemAudio" as const, startOffset: 0 }] });
  p = edit(p, { type: "import", chunkAction: "append", sceneId: "s1", takeId: "a", assets: sound("a", 4), capture: capture("a") } as Command);
  assert.deepEqual(p.canvas, canvas);
  assert.equal(startOf(p, "a-mic"), 0);
  assert.equal(startOf(p, "a-sys"), 0);
  assert.equal(duration(p), ticks(4));
  p = edit(p, { type: "import", chunkAction: "append", sceneId: "s2", takeId: "b", assets: sound("b", 3), capture: capture("b") } as Command);
  assert.equal(startOf(p, "b-mic"), ticks(4));
  assert.equal(duration(p), ticks(7));
  validate(p);
});
