// Background presets, saved looks and lanes by role (portable: no media tools).
import test from "node:test";
import assert from "node:assert/strict";
import { apply, createProject, fullRect, ticks, uid, validate, type Command, type Motion, type Project } from "../packages/project-core/index";
import { backgroundOf, cutoutOf, looksGuide, type BackgroundStyle } from "../packages/project-core/looks";
import { touchedValues, touches, type Receipt } from "../packages/project-core/change-touch";
import { takeBack } from "../packages/project-core/selective-undo";
import { graphicFootage, resolveMotion } from "../packages/project-core/motion-bindings";
import { compositeSpans } from "../packages/project-core/playback-model";
import { evaluatedClip } from "../packages/project-core/layouts";
import { template } from "../packages/motion/index";

function project(): Project {
  const p = createProject();
  const video = (id: string, name: string, path: string) => ({ id, name, path, kind: "video" as const, duration: ticks(60), width: 1920, height: 1080, hasAudio: false });
  p.assets.push({ ...video("cam", "cam.mp4", "media/cam.mp4"), hasAudio: true });
  p.assets.push(video("cut", "cam · cut-out.webm", "media/cut-outs/abc/cam · cut-out.webm"));
  p.assets.push({ ...video("cam2", "cam2.mov", "media/cam2.mov"), hasAudio: true });
  p.assets.push(video("cut2", "cam2 · cut-out.webm", "media/cut-outs/def/cam2 · cut-out.webm"));
  p.assets.push({ id: "wall", name: "wall.png", path: "media/wall.png", kind: "image", duration: ticks(5), width: 1920, height: 1080, hasAudio: false });
  const clip = (id: string, assetId: string, start: number) =>
    ({ id, trackId: "camera", name: id, assetId, start, in: ticks(10), duration: ticks(10), rect: fullRect(), fit: "cover" as const, volume: 1, muted: false });
  p.clips.push(clip("c1", "cam", 0), clip("c2", "cam2", ticks(10)));
  if (!p.tracks.some((t) => t.id === "camera")) p.tracks.splice(1, 0, { id: "camera", name: "Camera", kind: "video" });
  validate(p);
  return p;
}
const run = (p: Project, c: Command) => apply(structuredClone(p), c, p.revision);
const clipOf = (p: Project, id = "c1") => p.clips.find((c) => c.id === id)!;
const undo = (p0: Project, p1: Project) => {
  const t = touches(p0, p1);
  const receipt: Receipt = { id: uid(), revision: p1.revision, kind: "commit", at: "", owner: { kind: "user" }, summary: "", touches: t };
  return takeBack(p1, receipt, { before: touchedValues(p0, t), after: touchedValues(p1, t) }, []);
};
const bg = (style: BackgroundStyle, more = {}): Command => ({ type: "background", clipId: "c1", style, ...more });
/** A project minus the parts a picture preset may write: the clip's effects and masks, and a backdrop clip. */
const rest = (p: Project) => ({ ...p, revision: 0, updatedAt: "", clips: p.clips.filter((c) => c.assetId !== "wall").map(({ effects, masks, ...c }) => c), tracks: p.tracks.filter((t) => t.name !== "Background") });

test("background: each preset writes only effects and masks (Replace adds one clip behind), read back as its tile, one undo step", () => {
  const p0 = project();
  assert.equal(backgroundOf(p0, clipOf(p0)), "none");
  assert.equal(cutoutOf(p0, "cam")?.id, "cut");
  for (const style of ["blur", "remove", "replace"] as const) {
    const p1 = run(p0, bg(style, style === "replace" ? { mediaId: "wall" } : {}));
    assert.equal(p1.revision, p0.revision + 1);
    assert.deepEqual(rest(p1), rest(p0), style);
    assert.equal(backgroundOf(p1, clipOf(p1)), style);
    if (style === "replace") {
      const back = p1.clips.find((c) => c.assetId === "wall")!;
      assert.equal(back.start, 0);
      assert.equal(back.duration, ticks(10));
      // The lane just behind (Screen) is free there: no new lane.
      assert.equal(back.trackId, "video");
    }
    const p2 = undo(p0, p1);
    assert.deepEqual(p2.clips, p0.clips, style);
    assert.equal(backgroundOf(p2, clipOf(p2)), "none");
    // Switching tiles replaces the preset; None clears it.
    const p3 = run(run(p1, bg("blur", { amount: 30 })), bg("none"));
    assert.deepEqual(rest(p3), rest(p0));
    assert.deepEqual(p3.clips.find((c) => c.id === "c1"), p0.clips.find((c) => c.id === "c1"));
  }
  // A hand-edited clip matches no tile.
  const hand = run(run(p0, bg("remove")), { type: "maskAdd", target: "c1", mask: { mode: "keep", softness: 0, grow: 0, source: { kind: "shape", shape: "rounded", box: { x: 0.1, y: 0.5, width: 0.8, height: 0.4 } } } });
  assert.equal(backgroundOf(hand, clipOf(hand)), null);
  // No cut-out yet: a plain error that names the job.
  const bare = project();
  bare.assets = bare.assets.filter((a) => a.id !== "cut");
  assert.throws(() => run(bare, bg("blur")), /editor_cutout/);
  // Replace over a taken Screen lane gets a new lane just behind the speaker.
  const taken = project();
  taken.assets.push({ id: "scr", name: "screen.mov", path: "media/screen.mov", kind: "video", duration: ticks(60), width: 1920, height: 1080, hasAudio: false });
  taken.clips.push({ id: "s1", trackId: "video", name: "s", assetId: "scr", start: 0, in: 0, duration: ticks(20), rect: fullRect(), fit: "contain", volume: 0, muted: true });
  const t1 = run(taken, bg("replace", { mediaId: "wall" }));
  const lane = t1.clips.find((c) => c.assetId === "wall")!.trackId;
  assert.equal(t1.tracks[t1.tracks.findIndex((t) => t.id === "camera") - 1].id, lane);
  assert.equal(backgroundOf(t1, clipOf(t1)), "replace");
});

test("looks: save the WorkBuddy look, apply it to another speaker clip = same result", () => {
  let p = project();
  p = run(p, { type: "batch", commands: [
    { type: "maskAdd", target: "c1", mask: { mode: "keep", softness: 0, grow: 0, source: { kind: "file", assetId: "cut" } } },
    { type: "maskAdd", target: "c1", mask: { mode: "keep", softness: 0.01, grow: 0, source: { kind: "shape", shape: "rounded", box: { x: 0.1, y: 0.55, width: 0.8, height: 0.4 }, radius: 0.1 } } },
    { type: "effectAdd", clipId: "c1", effect: { type: "colour", from: ticks(10), to: ticks(20), params: { saturation: 1.2 } } },
    { type: "effectAdd", clipId: "c1", effect: { type: "zoom", from: ticks(12), to: ticks(14), params: { scale: 1.3 } } },
    { type: "patch", id: "c1", value: { rect: { x: 0.6, y: 0.5, width: 0.35, height: 0.45 }, appearance: { shape: "rounded", cornerRadius: 0.1 } } },
  ] } as Command);
  p = run(p, { type: "lookSave", clipId: "c1", name: "WorkBuddy" });
  assert.equal(p.looks!.length, 1);
  assert.equal(p.looks![0].masks![0].source.kind === "file" && p.looks![0].masks![0].source.assetId, "@cut-out");
  const p1 = run(p, { type: "lookApply", name: "WorkBuddy", clipIds: ["c2"] });
  const a = clipOf(p1, "c1"), b = clipOf(p1, "c2");
  const shape = (c: typeof a) => JSON.parse(JSON.stringify({ rect: c.rect, appearance: c.appearance,
    masks: c.masks!.map(({ id, ...m }) => m), effects: c.effects!.map(({ id, masks, ...e }) => e) }));
  // Same look; the file mask follows each clip's own source cut-out.
  const sa = shape(a), sb = shape(b);
  assert.equal(sb.masks[0].source.assetId, "cut2");
  sb.masks[0].source.assetId = "cut";
  assert.deepEqual(sb, { ...sa, effects: sa.effects.filter((e: any) => e.type !== "zoom") });
  // Every speaker clip at once, in one step; new ids per clip.
  const p2 = run(p, { type: "lookApply", name: "WorkBuddy", speakers: true });
  assert.equal(p2.revision, p.revision + 1);
  assert.notEqual(clipOf(p2, "c2").masks![0].id, clipOf(p2, "c1").masks![0].id);
  assert.deepEqual(undo(p, p2).clips, p.clips);
});

test("lanes by role: voice, music and sound effects land on their lane; graphics reuse a free overlay lane", () => {
  let p = createProject();
  const sound = (id: string) => ({ id, name: id + ".mp3", path: `media/${id}.mp3`, kind: "audio" as const, duration: ticks(30), hasAudio: true });
  p.assets.push(sound("vo"), sound("song"), sound("song2"), sound("hit"));
  p = run(p, { type: "insert", assetId: "vo", start: 0, role: "voice" });
  p = run(p, { type: "insert", assetId: "song", start: 0, role: "music" });
  p = run(p, { type: "insert", assetId: "song2", start: ticks(40), role: "music" });
  p = run(p, { type: "insert", assetId: "hit", start: ticks(2), role: "sfx" });
  const lane = (id: string) => p.tracks.find((t) => t.id === p.clips.find((c) => c.assetId === id)!.trackId)!;
  assert.equal(lane("vo").id, "audio");
  assert.equal(lane("song").role, "music");
  assert.equal(lane("song2").id, lane("song").id);
  assert.equal(lane("hit").role, "sfx");
  assert.equal(p.tracks.filter((t) => t.kind === "audio").length, 3);
  // Graphics: a free overlay lane is reused; a new lane only on overlap.
  const motion = (id: string): Motion => ({ ...template("clear-title"), id, duration: ticks(3) });
  const overlays = (q: Project) => q.tracks.filter((t) => t.kind === "motion").length;
  const before = overlays(p);
  p = run(p, { type: "motion", motion: motion("g1"), start: 0 });
  p = run(p, { type: "motion", motion: motion("g2"), start: ticks(5) });
  assert.equal(overlays(p), before);
  p = run(p, { type: "motion", motion: motion("g3"), start: ticks(1) });
  assert.equal(overlays(p), before + 1);
  assert.notEqual(p.clips.find((c) => c.motionId === "g3")!.trackId, p.clips.find((c) => c.motionId === "g1")!.trackId);
  // Empty lanes stay during an edit: removing the last clip on a lane keeps the lane.
  const g3 = p.clips.find((c) => c.motionId === "g3")!;
  const hit = p.clips.find((c) => c.assetId === "hit")!;
  const q = run(run(p, { type: "remove", id: g3.id }), { type: "remove", id: hit.id });
  assert.deepEqual(q.tracks.map((t) => t.id), p.tracks.map((t) => t.id));
  assert.match(looksGuide(), /role:voice\|music\|sfx/);
});

test("changing background preserves unrelated footage with the same start and duration", () => {
  const p = project();
  const screen = { ...clipOf(p), trackId: "video", id: "screen", assetId: "cam2" };
  p.clips.push(screen);
  const result = run(p, bg("remove"));
  assert.deepEqual(clipOf(result, "screen"), screen);
  assert.equal(backgroundOf(result, clipOf(result)), "remove");
});

test("a free placement and fast cut-out look follow the new speaker, not the old source", () => {
  let p = project();
  for (const a of p.assets.filter(a => a.id.startsWith("cut")))
    p.assets.push({ ...a, id: a.id + "-fast", path: a.path.replace("cut-outs/", "cut-outs/fast-") });
  assert.equal(cutoutOf(p, "cam")?.id, "cut");
  assert.equal(cutoutOf(p, "cam", true)?.id, "cut-fast");
  const duplicate = structuredClone(p);
  duplicate.assets.find(a => a.id === "cam2")!.name = "cam.mp4";
  assert.equal(cutoutOf(duplicate, "cam"), undefined);
  duplicate.assets.find(a => a.id === "cut")!.cutoutFor = "cam";
  assert.equal(cutoutOf(duplicate, "cam")?.id, "cut");
  assert.equal(cutoutOf(duplicate, "cam2"), undefined);
  p = run(p, bg("remove", { cutoutId: "cut-fast" }));
  const rect = { x: 0.35, y: 0.2, width: 0.5, height: 0.6 };
  p = run(p, {type:"patch", id:"c1", value:{rect, freePlacement:true, appearance:{shadow:0.3}}});
  p = run(p, {type:"lookSave", clipId:"c1", name:"Small"});
  p = run(p, {type:"lookApply", name:"Small", clipIds:["c2"]});
  const result = evaluatedClip(p, clipOf(p, "c2"), ticks(11));
  assert.equal(result.freePlacement, true);
  assert.deepEqual(result.rect, rect);
  assert.equal(result.appearance?.shadow, 0.3);
  assert.deepEqual(result.masks?.[0].source, {kind:"file",assetId:"cut2-fast"});
});

test("HTML footage follows source edits and mixed adjustments stop at the edge", () => {
  const p = project(), m = template("clear-title");
  m.source = '<video data-nami-clip="c1"></video>';
  p.motions.push(m);
  const g = { ...clipOf(p), trackId:"motion", assetId:undefined, motionId:m.id, id:"graphic" };
  const adj = { ...g, motionId:undefined, adjust:true as const, id:"adjust" };
  p.clips.push(g, adj);
  const linked = () => resolveMotion(p, g);
  const first = linked().motion!;
  assert.equal(graphicFootage(first)[0].start, 10);
  clipOf(p).in = ticks(12);
  clipOf(p).speed = 1.5;
  const next = linked().motion!;
  assert.notEqual(first.source, next.source);
  assert.equal(graphicFootage(next)[0].start, 12);
  assert.equal(graphicFootage(next)[0].speed, 1.5);
  assert.deepEqual(compositeSpans(p), [{start:0,end:ticks(6)},{start:ticks(6),end:ticks(10)}]);
  p.clips = p.clips.filter(c => c !== g);
  assert.deepEqual(compositeSpans(p), []);
  m.source = '<video data-nami-clip="missing"></video>';
  assert.match(linked().issues[0], /unavailable/);
  assert.deepEqual(graphicFootage(linked().motion!), []);
});
