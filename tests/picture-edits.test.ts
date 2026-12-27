import test from "node:test";
import assert from "node:assert/strict";
import { apply, createProject, EditProblem, fullRect, ticks, validate, type Command, type Project } from "../packages/project-core";
import { evaluateEffects } from "../packages/project-core/effects";
import { layerBlend, slowZoom, zoomRepair } from "../packages/project-core/picture-edits";
import { describeView, pictureStack } from "../packages/project-core/picture-view";
import { zoomStateAt } from "../packages/project-core/zooms";
import { cutTransition } from "../packages/project-core/cut-transition";
import { editDetails } from "../apps/desktop/agent-production";

const edit = (p: Project, c: Command) => apply(p, c, p.revision);
const s = ticks;
/** 0–10 s camera full screen (cut at 4 s), 10–20 s screen with the camera bubble. B-roll over 6–9 s. */
function film() {
  const p = createProject();
  p.layoutStyle = { ...p.layoutStyle, auto: true };
  for (const id of ["screen", "cam", "broll"])
    p.assets.push({ id, name: id, path: `media/${id}.mov`, kind: "video", hasAudio: false, duration: s(60), width: 1920, height: 1080 });
  p.tracks.push({ id: "over", name: "Overlay 2", kind: "motion" });
  const clip = (id: string, trackId: string, assetId: string, start: number, end: number, from = start) =>
    p.clips.push({ id, trackId, assetId, name: id, start: s(start), in: s(from), duration: s(end - start), rect: fullRect(), fit: "cover", muted: true, volume: 1 });
  clip("s1", "video", "screen", 0, 20);
  clip("c1", "camera", "cam", 0, 4);
  clip("c2", "camera", "cam", 4, 20, 6);
  clip("b1", "over", "broll", 6, 9, 0);
  p.layouts = [{ id: "talk", start: 0, duration: s(10), kind: "camera" }];
  validate(p);
  return p;
}
const zoomAt = (p: Project, id: string, t: number) => Math.round(evaluateEffects(p.clips.find(c => c.id === id)!, s(t)).zoom.scale * 1000) / 1000;

test("view names the picture on screen, front first, and says what hides the rest", () => {
  const p = film();
  const talking = pictureStack(p, s(2));
  assert.deepEqual(talking.map(l => [l.clipId, l.role, l.visible]), [["c1", "camera", true], ["s1", "screen", false]]);
  assert.match(talking[1].why!, /layout/);
  const insert = pictureStack(p, s(7));
  assert.deepEqual(insert.filter(l => l.visible).map(l => l.clipId), ["b1"]);
  assert.match(insert.find(l => l.clipId === "c2")!.why!, /b1/);
  assert.deepEqual(pictureStack(p, s(15)).filter(l => l.visible).map(l => l.role).sort(), ["camera", "screen"]);
  const range = describeView(p, { start: 0, end: s(20) });
  assert.ok("layouts" in range);
  assert.equal(range.layouts[0].id, "talk");
  assert.equal(range.layouts.at(-1)!.kind, "bubble");
  assert.deepEqual(range.clips.map(c => [c.id, c.visible]), [["s1", "part"], ["c1", "all"], ["c2", "part"], ["b1", "all"]]);
  assert.deepEqual(range.clips[2].hidden!.map(h => [h.start, h.end]), [[s(6), s(9)]]);
  assert.ok(!JSON.stringify(range).includes("media/"));
  for (const query of [{}, { at: s(99) }, { at: 0, start: 0 }, { start: s(5), end: s(5) }])
    assert.throws(() => describeView(p, query), EditProblem);
});

test("a slow zoom pushes the speaker gradually, across a cut, and changes nothing outside the range", () => {
  const p = film(), q = edit(p, slowZoom(p, { type: "slowZoom", start: s(1), end: s(5), level: 1.2 }));
  assert.equal(zoomAt(q, "c1", 0.9), 1);
  assert.equal(zoomAt(q, "c1", 1), 1);
  const across = [1.5, 2.5, 3.9].map(t => zoomAt(q, "c1", t)).concat([4.1, 4.5].map(t => zoomAt(q, "c2", t)));
  assert.deepEqual(across, [...across].sort((a, b) => a - b));
  assert.ok(Math.abs(zoomAt(q, "c1", 3.999) - zoomAt(q, "c2", 4)) < 0.005, "no jump at the cut");
  assert.equal(zoomAt(q, "c2", 4.6), 1.2);
  assert.equal(zoomAt(q, "c2", 5.1), 1);
  assert.equal(q.zooms?.length ?? 0, 0);
  // Asking again replaces the level. It never stacks.
  const again = edit(q, slowZoom(q, { type: "slowZoom", start: s(1), end: s(5), level: 1.3 }));
  assert.equal(again.clips.find(c => c.id === "c1")!.effects!.length, 1);
  assert.equal(zoomAt(again, "c2", 4.6), 1.3);
  assert.throws(() => slowZoom(q, { type: "slowZoom", start: s(2), end: s(5) }), /already has a zoom/);
});

test("a push that ends at the end of a shot stays at its level", () => {
  const p = film(), q = edit(p, slowZoom(p, { type: "slowZoom", start: s(1), end: s(4), level: 1.2 }));
  assert.ok(zoomAt(q, "c1", 3.99) > 1.195);
});

test("a slow zoom follows the insert or the screen when that is what shows", () => {
  const p = film();
  const insert = edit(p, slowZoom(p, { type: "slowZoom", start: s(6.5), end: s(8.5) }));
  assert.ok(insert.clips.find(c => c.id === "b1")!.effects?.length);
  assert.ok(!insert.clips.find(c => c.id === "c2")!.effects?.length);
  const screen = edit(p, slowZoom(p, { type: "slowZoom", start: s(12), end: s(16), level: 1.6, focus: { x: 0.3, y: 0.3 } }));
  assert.equal(screen.zooms!.length, 1);
  assert.ok(zoomStateAt(screen, s(15)).level > 1.55);
  assert.equal(edit(screen, slowZoom(screen, { type: "slowZoom", start: s(12), end: s(16), level: 2 })).zooms!.length, 1);
  assert.throws(() => slowZoom(p, { type: "slowZoom", start: s(5), end: s(7) }), /changes from camera to overlay at 6s/);
  assert.throws(() => slowZoom(p, { type: "slowZoom", start: s(6), end: s(8), clipId: "c2" }), /Covered by clip b1/);
  assert.throws(() => slowZoom(p, { type: "slowZoom", start: s(12), end: s(16), level: 9 }), /1.1 to 4/);
});

test("a screen zoom is refused where reused footage would repeat it", () => {
  const p = film(), screen = p.clips.find(c => c.id === "s1")!;
  screen.duration = s(16);
  p.clips.push({ ...screen, id: "s2", start: s(16), in: s(12), duration: s(4) });
  assert.throws(() => slowZoom(p, { type: "slowZoom", start: s(12), end: s(15) }), /repeat/);
});

test("zoom blocks on a camera are refused, and old ones are reported and repaired in one step", () => {
  const p = film(), zoom = { assetId: "cam", start: s(1), end: s(3), level: 1.16, focus: { kind: "point" as const, x: 0.49, y: 0.4 }, animation: "smooth" as const };
  assert.throws(() => edit(p, { type: "zoomAdd", zoom }), /never show.*slowZoom/);
  p.zooms = [{ ...zoom, id: "dead", origin: "manual" }];
  const view = describeView(p, { start: 0, end: s(20) });
  assert.ok("ineffectiveZooms" in view);
  assert.deepEqual(view.ineffectiveZooms, ["dead"]);
  assert.equal(editDetails(p, { revision: p.revision, clipIds: ["c1"] }).clips[0].zooms, undefined);
  const q = edit(p, zoomRepair(p));
  assert.equal(q.revision, p.revision + 1);
  assert.deepEqual(q.zooms, []);
  assert.ok(zoomAt(q, "c1", 1.5) > 1 && zoomAt(q, "c1", 2.5) > zoomAt(q, "c1", 1.5));
  assert.throws(() => zoomRepair(q), /Nothing to repair/);
});

test("an overlay dissolves to the picture under it without touching sound or timing", () => {
  const p = film(), q = edit(p, layerBlend(p, { type: "layerBlend", clipId: "b1", edge: "both", duration: 500000 }));
  const seen = (project: Project, t: number, id: string) => pictureStack(project, s(t)).find(l => l.clipId === id)!;
  assert.equal(seen(q, 7.5, "c2").visible, false);
  for (const t of [6.25, 8.75]) assert.equal(seen(q, t, "c2").visible, true, "both pictures show during the blend");
  const b = q.clips.find(c => c.id === "b1")!;
  assert.ok(Math.abs(evaluateEffects(b, s(8.75)).opacity - 0.5) < 0.01);
  assert.equal(evaluateEffects(b, s(8)).opacity, 1);
  assert.deepEqual(q.clips.map(c => [c.start, c.duration, c.volume, c.muted]), p.clips.map(c => [c.start, c.duration, c.volume, c.muted]));
  const again = edit(q, layerBlend(q, { type: "layerBlend", clipId: "b1", edge: "both", duration: 500000 }));
  assert.equal(again.clips.find(c => c.id === "b1")!.effects!.length, 1);
  assert.throws(() => layerBlend(p, { type: "layerBlend", clipId: "c1", edge: "in" }), /layoutAdd/);
  assert.throws(() => cutTransition(p, "c1", "b1", "flash", 400000), /layerBlend/);
  const alone = film();
  alone.clips = alone.clips.filter(c => c.id === "b1");
  assert.throws(() => layerBlend(alone, { type: "layerBlend", clipId: "b1", edge: "in" }), /Nothing is under/);
});

test("repair preserves a trimmed-away zoom even when another zoom can be fixed", () => {
  const p = film();
  const z = {assetId:"cam",start:s(4),end:s(5),level:1.2,focus:{kind:"cursor" as const},animation:"smooth" as const,origin:"manual" as const};
  p.zooms = [{...z,id:"gap"}];
  assert.throws(() => zoomRepair(p), /trim|eligible/);
  p.zooms.push({...z,id:"live",start:s(1),end:s(2)});
  assert.deepEqual(edit(p,zoomRepair(p)).zooms,[p.zooms[0]]);
});

test("screen zoom rejects repeated source time across adjacent cuts", () => {
  const p=film(), c=p.clips[0];
  c.duration=s(14);
  p.clips.push({...c,id:"repeat",start:s(14),in:s(13),duration:s(6)});
  assert.throws(()=>slowZoom(p,{type:"slowZoom",start:s(11),end:s(18)}), /repeat|overlap/);
});

test("view splits the hidden interval at both edges of a dissolve", () => {
  const p=film(), q=edit(p,layerBlend(p,{type:"layerBlend",clipId:"b1",edge:"both",duration:s(.5)}));
  const view=describeView(q,{start:s(6),end:s(9)});
  assert.ok("clips" in view);
  const camera=view.clips.find(c=>c.id==="c2")!;
  assert.equal(camera.visible,"part");
  assert.deepEqual(camera.hidden?.map(h=>[h.start,h.end]),[[s(6.5),s(8.5)]]);
});

test("an unrelated screen slice cannot authorize a camera zoom", () => {
  const p=film(), c=p.clips[0];
  c.assetId="cam"; c.in=s(30);
  const zoom={assetId:"cam",start:s(1),end:s(3),level:1.2,focus:{kind:"cursor" as const},animation:"smooth" as const};
  assert.throws(()=>edit(p,{type:"zoomAdd",zoom}),/never show/);
  p.zooms=[{...zoom,id:"wrong",origin:"manual"}];
  const repaired=edit(p,zoomRepair(p));
  assert.ok(zoomAt(repaired,"c1",2)>1);
  assert.deepEqual(repaired.zooms,[]);
});
