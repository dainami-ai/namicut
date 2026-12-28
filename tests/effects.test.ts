// Effects list and masks: shared math, commands, compatibility (portable: no media tools).
import test from "node:test";
import assert from "node:assert/strict";
import { apply, createProject, fullRect, ticks, uid, validate, type Clip, type Command, type Project } from "../packages/project-core/index";
import { effectsOf, evaluateEffects, effectWeight, colourAdjust, maskSetsOf, effectsGuide, type ClipEffect } from "../packages/project-core/effects";
import { maskAlpha, shapeDistance, shapeCoverage, fileCoverage, type Mask } from "../packages/project-core/masks";
import { touchedValues, touches, type Receipt } from "../packages/project-core/change-touch";
import { takeBack } from "../packages/project-core/selective-undo";
import { layerFrame } from "../apps/desktop/renderer/layer-paint";
import { buildChunk, tablePlan } from "../apps/desktop/renderer/engine/layer-table";
import { playbackBands, playbackModel } from "../packages/project-core/playback-model";
import { LayerStore } from "../apps/desktop/renderer/engine/layer-store";
import { LAYER } from "../apps/desktop/renderer/engine/contract";

const W = 1920, H = 1080;
function project(): Project {
  const p = createProject();
  p.assets.push({ id: "cam", name: "cam.mp4", path: "media/cam.mp4", kind: "video", duration: ticks(60), width: 1920, height: 1080, hasAudio: true });
  p.assets.push({ id: "cut", name: "cam · cut-out.webm", path: "media/cut.webm", kind: "video", duration: ticks(60), width: 1920, height: 1080, hasAudio: false });
  p.clips.push({ id: "c1", trackId: "camera", name: "Cam", assetId: "cam", start: 0, in: ticks(10), duration: ticks(20), rect: fullRect(), fit: "cover", volume: 1, muted: false });
  if (!p.tracks.some((t) => t.id === "camera")) p.tracks.push({ id: "camera", name: "Camera", kind: "video" });
  validate(p);
  return p;
}
const run = (p: Project, c: Command) => apply(structuredClone(p), c, p.revision);
const clipOf = (p: Project, id = "c1") => p.clips.find((c) => c.id === id)!;
const zoom = (from: number, to: number, scale = 1.5, more: Partial<ClipEffect["params"]> = {}): Command =>
  ({ type: "effectAdd", clipId: "c1", effect: { type: "zoom", from, to, params: { scale, rampIn: ticks(0.3), rampOut: ticks(0.3), ...more } } });

test("effects: a zoom with its ramps beside params is refused, not turned into a jump", () => {
  const effect = { type: "zoom", from: ticks(11), to: ticks(13), rampIn: ticks(1), params: { scale: 1.12 } } as Omit<ClipEffect, "id">;
  assert.throws(() => run(project(), { type: "effectAdd", clipId: "c1", effect }), /rampIn is not an effect field.*inside params/);
});

test("effects: agent run adds 3 zooms and a slide with zero splits and zero new lanes", () => {
  const p0 = project();
  const p1 = run(p0, { type: "batch", commands: [
    zoom(ticks(11), ticks(13)), zoom(ticks(14), ticks(16), 1.3), zoom(ticks(20), ticks(22), 2),
    { type: "effectAdd", clipId: "c1", effect: { type: "slide", from: ticks(24), to: ticks(26), params: { x: 0.2, rampIn: ticks(0.5) } } },
  ] } as Command);
  assert.equal(p1.clips.length, p0.clips.length);
  assert.equal(p1.tracks.length, p0.tracks.length);
  assert.deepEqual(clipOf(p1).effects!.map((e) => e.type), ["zoom", "zoom", "zoom", "slide"]);
  // Source 12 s = timeline 2 s: the first zoom is fully in.
  assert.equal(evaluateEffects(clipOf(p1), ticks(2)).zoom.scale, 1.5);
  assert.equal(evaluateEffects(clipOf(p1), ticks(11)).zoom.scale, 2);
  assert.ok(Math.abs(evaluateEffects(clipOf(p1), ticks(15)).slide.x - 0.2) < 1e-12);
  assert.equal(evaluateEffects(clipOf(p1), ticks(0.5)).zoom.scale, 1);
});

test("effects: unknown effect round-trips untouched and draws nothing", () => {
  const p0 = project();
  const odd = { id: "x1", type: "sparkle", from: ticks(10), to: ticks(12), params: { glow: 3, mood: "warm" }, keys: [{ at: ticks(11), params: { glow: 9 } }] };
  clipOf(p0).effects = [odd];
  validate(p0);
  const p1 = run(p0, { type: "patch", id: "c1", value: { name: "Renamed" } });
  assert.deepEqual(clipOf(p1).effects, [odd]);
  assert.deepEqual(JSON.parse(JSON.stringify(clipOf(p1).effects)), [odd]);
  assert.equal(evaluateEffects(clipOf(p1), ticks(1)).zoom.scale, 1);
  assert.throws(() => run(p0, { type: "effectAdd", clipId: "c1", effect: { type: "sparkle", from: 0, to: 1, params: {} } }), /Effect type/);
});

test("effects: old punch and a new zoom never double", () => {
  const p0 = project();
  clipOf(p0).punch = { at: ticks(10), duration: ticks(0.4), scale: 1.2, originX: 0.5, originY: 0.4 };
  validate(p0);
  assert.deepEqual(effectsOf(clipOf(p0)).map((e) => [e.id, e.type]), [["punch", "zoom"]]);
  assert.ok(Math.abs(evaluateEffects(clipOf(p0), ticks(5)).zoom.scale - 1.2) < 1e-12);
  // Adding an effect of another kind keeps the punch drawing; a zoom replaces it.
  const blur = run(p0, { type: "effectAdd", clipId: "c1", effect: { type: "blur", from: ticks(10), to: ticks(30), params: { amount: 5 } } });
  assert.ok(Math.abs(evaluateEffects(clipOf(blur), ticks(5)).zoom.scale - 1.2) < 1e-12);
  const p1 = run(p0, zoom(ticks(12), ticks(14), 1.5));
  assert.equal(clipOf(p1).punch, undefined);
  assert.deepEqual(effectsOf(clipOf(p1)).map((e) => e.type), ["zoom"]);
  assert.equal(evaluateEffects(clipOf(p1), ticks(3)).zoom.scale, 1.5);
  assert.equal(evaluateEffects(clipOf(p1), ticks(0.5)).zoom.scale, 1);
  // A hand-made clip with both: the stored zoom wins, the punch is not read.
  const both = { ...clipOf(p1), punch: { at: 0, duration: 1, scale: 3, originX: 0.5, originY: 0.5 } } as Clip;
  assert.equal(evaluateEffects(both, ticks(3)).zoom.scale, 1.5);
  assert.equal(effectsOf(both).length, 1);
});

test("effects: ripple trim and undo keep effects on the same words", () => {
  const p0 = run(project(), zoom(ticks(20), ticks(22), 1.4));
  // Source 21 s shows at timeline 11 s. Cut 2 s of the clip before it (timeline 3–5 s, ripple).
  const before = evaluateEffects(clipOf(p0), ticks(11));
  const p1 = run(p0, { type: "cutRange", start: ticks(3), end: ticks(5), ripple: true });
  const after = p1.clips.find((c) => c.assetId === "cam" && c.start <= ticks(9) && c.start + c.duration > ticks(9))!;
  assert.deepEqual(evaluateEffects(after, ticks(9)), before);
  // Both halves of the cut keep the same effect id.
  assert.equal(p1.clips.filter((c) => c.effects?.some((e) => e.id === clipOf(p0).effects![0].id)).length, 2);
  // Undo as the app does it.
  const t = touches(p0, p1);
  const receipt: Receipt = { id: uid(), revision: p1.revision, kind: "commit", at: "", owner: { kind: "user" }, summary: "", touches: t };
  const p2 = takeBack(p1, receipt, { before: touchedValues(p0, t), after: touchedValues(p1, t) }, []);
  assert.deepEqual(p2.clips.map((c) => c.effects), p0.clips.map((c) => c.effects));
  // Speed 1.2×: the effect stays on the same source moment.
  const fast = run(p0, { type: "speed", id: "c1", speed: 1.2 } as Command);
  const c = clipOf(fast), at = c.start + Math.round((ticks(21) - c.in) / 1.2);
  assert.ok(Math.abs(evaluateEffects(c, at).zoom.scale - 1.4) < 1e-9);
});

test("effects: split keeps one effect on both halves; one edit changes both; join keeps them", () => {
  const p0 = run(project(), zoom(ticks(14), ticks(20), 1.5));
  const id = clipOf(p0).effects![0].id;
  const p1 = run(p0, { type: "split", id: "c1", at: ticks(6) });
  assert.equal(p1.clips.length, 2);
  const p2 = run(p1, { type: "effectUpdate", id, value: { params: { scale: 2 } } });
  assert.deepEqual(p2.clips.map((c) => c.effects![0].params.scale), [2, 2]);
  assert.notEqual(p2.clips[0].effects, p2.clips[1].effects);
  const p3 = run(p2, { type: "effectRemove", id });
  assert.deepEqual(p3.clips.map((c) => c.effects), [undefined, undefined]);
  const p4 = run(p2, { type: "join", id: "c1" });
  assert.equal(p4.clips.length, 1);
  assert.equal(clipOf(p4).effects!.length, 1);
});

test("effects: plain checks for agents", () => {
  const p = run(project(), zoom(ticks(11), ticks(13)));
  assert.throws(() => run(p, zoom(ticks(12), ticks(14))), /can't overlap/);
  assert.throws(() => run(p, { type: "effectAdd", clipId: "c1", effect: { type: "zoom", from: ticks(20), to: ticks(21), params: { size: 2 } } }), /zoom has no "size"/);
  assert.throws(() => run(p, { type: "effectAdd", clipId: "c1", effect: { type: "zoom", from: ticks(20), to: ticks(21), params: { scale: 9 } } }), /scale is 1\.\.4/);
  assert.throws(() => run(p, { type: "effectAdd", clipId: "c1", effect: { type: "zoom", from: ticks(20), to: ticks(21), params: { rampIn: ticks(1), rampOut: ticks(1) } } }), /fit inside/);
  assert.throws(() => run(p, { type: "maskAdd", target: clipOf(p).effects![0].id, mask: { mode: "keep", softness: 0, grow: 0, source: { kind: "shape", shape: "rect", box: fullRect() } } }), /Only here/);
  assert.match(effectsGuide(), /never split or copy a clip to animate it/);
});

test("effects: weights ramp with the shared curves", () => {
  const e: ClipEffect = { id: "e", type: "fade", from: 1_000_000, to: 3_000_000, params: { rampIn: 500_000, rampOut: 500_000, easing: "linear" } };
  assert.equal(effectWeight(e, 999_999), 0);
  assert.equal(effectWeight(e, 1_250_000), 0.5);
  assert.equal(effectWeight(e, 2_000_000), 1);
  assert.equal(effectWeight(e, 2_750_000), 0.5);
  assert.equal(effectWeight(e, 3_000_000), 0);
  assert.deepEqual(colourAdjust([0.5, 0.5, 0.5], { brightness: 0.1, contrast: 2, saturation: 0 }), [0.6, 0.6, 0.6]);
});

test("effects: preview layer numbers for zoom, slide, crop and fade", () => {
  const p = project(), asset = p.assets[0];
  const c: Clip = { ...clipOf(p), effects: [
    { id: "z", type: "zoom", from: ticks(10), to: ticks(20), params: { scale: 2, originX: 0.25, originY: 0.75 } },
    { id: "s", type: "slide", from: ticks(10), to: ticks(20), params: { x: 0.1, y: -0.05 } },
    { id: "k", type: "crop", from: ticks(10), to: ticks(20), params: { left: 0.1, right: 0.2, top: 0.05 } },
    { id: "f", type: "fade", from: ticks(10), to: ticks(20), params: { opacity: 0.4 } },
  ] };
  const g = layerFrame({ clip: c, time: ticks(1), hidden: false, warm: false }, asset, p.canvas);
  assert.deepEqual(g.box, { x: 0.1 * W, y: -0.05 * H, width: W, height: H });
  assert.deepEqual(g.image, { x: 0.1 * W - 0.25 * W, y: -0.05 * H - 0.75 * H, width: 2 * W, height: 2 * H });
  assert.deepEqual(g.clip, [0.1 * W + 0.1 * W, -0.05 * H + 0.05 * H, 0.1 * W + W - 0.2 * W, -0.05 * H + H]);
  assert.equal(g.opacity, 0.4);
  // Outside the effects' source range: untouched.
  const plain = layerFrame({ clip: c, time: ticks(15), hidden: false, warm: false }, asset, p.canvas);
  assert.deepEqual([plain.box.x, plain.clip, plain.opacity, plain.image.width], [0, null, 1, W]);
});

test("masks: keep minus cut; no Keep starts kept; shapes by signed distance", () => {
  const keep = { mode: "keep" as const }, cut = { mode: "cut" as const };
  assert.equal(maskAlpha([], []), 1);
  assert.equal(maskAlpha([cut], [0.25]), 0.75);
  assert.equal(maskAlpha([keep, keep, cut], [0.2, 0.9, 0.4]), 0.5);
  assert.equal(maskAlpha([keep], [0]), 0);
  const rect = { kind: "shape" as const, shape: "rect" as const, box: { x: 0.25, y: 0.25, width: 0.5, height: 0.5 } };
  assert.ok(shapeDistance(rect, 0.5, 0.5, 100, 100) < 0 && shapeDistance(rect, 0.1, 0.5, 100, 100) > 0);
  assert.ok(Math.abs(shapeDistance(rect, 0.8, 0.5, 100, 100) - 0.05) < 1e-12);
  const round = { ...rect, shape: "rounded" as const, radius: 0.5 };
  assert.ok(shapeDistance(round, 0.26, 0.26, 100, 100) > 0, "a corner outside the rounding");
  const circle = { ...rect, shape: "circle" as const };
  assert.ok(Math.abs(shapeDistance(circle, 0.5, 0.5, 100, 100) + 0.25) < 1e-12);
  const tri = { kind: "shape" as const, shape: "path" as const, box: fullRect(), path: [[0.1, 0.9], [0.5, 0.1], [0.9, 0.9]] as [number, number][] };
  assert.ok(shapeDistance(tri, 0.5, 0.6, 100, 100) < 0 && shapeDistance(tri, 0.1, 0.1, 100, 100) > 0);
  assert.equal(shapeCoverage({ softness: 0.1, grow: 0 }, 0, 0.01), 0.5);
  assert.equal(shapeCoverage({ softness: 0, grow: 0.1 }, 0.05, 0.01), 1);
  assert.equal(fileCoverage({ softness: 0, grow: 0 }, 0.3), 0.3);
  assert.equal(fileCoverage({ softness: 0.2, grow: 0 }, 0.7), 1);
});

const box: Mask = { id: "box", mode: "keep", softness: 0.01, grow: 0, source: { kind: "shape", shape: "rounded", box: { x: 0.1, y: 0.55, width: 0.8, height: 0.4 }, radius: 0.1 } };
const person: Mask = { id: "person", mode: "keep", softness: 0, grow: 0, source: { kind: "file", assetId: "cut" } };

test("masks: agent builds the WorkBuddy look through editor_edit commands alone", () => {
  const p0 = project();
  const p1 = run(p0, { type: "batch", commands: [
    { type: "maskAdd", target: "c1", mask: person }, { type: "maskAdd", target: "c1", mask: box },
  ] } as Command);
  // editor_state shows the clip as stored: the same masks the Inspector will list.
  assert.deepEqual(JSON.parse(JSON.stringify(clipOf(p1).masks)), [person, box]);
  const p2 = run(p1, { type: "maskUpdate", id: "box", value: { source: { ...box.source, box: { x: 0.2, y: 0.5, width: 0.6, height: 0.45 } } as Mask["source"] } });
  assert.equal((clipOf(p2).masks![1].source as any).box.x, 0.2);
  assert.throws(() => run(p1, { type: "maskAdd", target: "c1", mask: { ...person, id: "p2", source: { kind: "file", assetId: "cam" } } }), /one mask file per clip/);
  const p3 = run(p2, { type: "maskRemove", id: "person" });
  assert.deepEqual(clipOf(p3).masks!.map((m) => m.id), ["box"]);
  // Masks on an effect: a blur that skips the person (Background Blur).
  const p4 = run(p1, { type: "effectAdd", clipId: "c1", effect: { id: "bg", type: "blur", from: ticks(10), to: ticks(30), params: { amount: 12 } } });
  const p5 = run(p4, { type: "maskAdd", target: "bg", mask: { id: "nobody", mode: "cut", softness: 0, grow: 0, source: { kind: "file", assetId: "cut" } } });
  assert.equal(clipOf(p5).effects![0].masks![0].id, "nobody");
  assert.deepEqual(maskSetsOf(clipOf(p5)).map((s) => s.masks.map((m) => `${m.target}:${m.mask.id}`)), [["0:person", "0:box"], ["0:person", "0:box", "1:nobody"]]);
});

test("masks: the player reads the clip's mask file on its own lane, following trims and speed 1.2×", () => {
  let p = run(project(), { type: "maskAdd", target: "c1", mask: person });
  p = run(p, { type: "speed", id: "c1", speed: 1.2 } as Command);
  p = run(p, { type: "split", id: "c1", at: ticks(5) });
  p = run(p, { type: "cutRange", start: ticks(5), end: ticks(6), ripple: true });
  const model = playbackModel(p, (id) => ({ url: `nami-media://asset/${id}` }));
  const pictures = model.videoRuns.filter((r) => r.laneId === "camera"), masks = model.videoRuns.filter((r) => r.laneId === "camera#mask");
  assert.equal(masks.length, pictures.length);
  pictures.forEach((r, i) => assert.deepEqual({ ...masks[i], id: r.id, laneId: r.laneId, sourceId: r.sourceId }, r));
  assert.ok(masks.every((r) => r.sourceId === "cut" && r.speed === 1.2));
  assert.ok(!model.bands.flat().includes("camera#mask"));
  // The layer table names the clip's mask set on every frame it shows.
  const plan = tablePlan(p, ["camera"]), chunk = buildChunk(p, ["camera"], plan, 0, 30, 1, (id) => id);
  assert.equal(chunk.maskSets!.length, 1);
  assert.equal(chunk.maskSets![0].file, true);
  assert.equal(chunk.data[LAYER.maskSet], 1);
});

const RIPPLE = `uniform float amount; // @param 0..0.1 = 0.02
uniform float speed; // @param 0..10 = 3
vec4 effect(vec2 uv) { return texture(image, uv + vec2(sin(uv.y * 40.0 + time * speed) * amount, 0.0)); }`;

test("custom effect: sliders come from @param lines, values check against them, the table carries them", () => {
  let p = run(project(), { type: "effectAdd", clipId: "c1", effect: { id: "fx", type: "custom", from: ticks(10), to: ticks(20), params: { amount: 0.05 }, code: RIPPLE, keys: [{ at: ticks(12), params: { speed: 2 } }, { at: ticks(14), params: { speed: 6 } }] } });
  const fx = evaluateEffects(clipOf(p), ticks(3));
  assert.deepEqual(fx.custom && { values: fx.custom.values, time: fx.custom.time, weight: fx.custom.weight }, { values: [0.05, 4], time: 3, weight: 1 });
  assert.throws(() => run(p, { type: "effectUpdate", id: "fx", value: { params: { amount: 0.5 } } }), /custom amount is 0..0.1/);
  assert.throws(() => run(p, { type: "effectUpdate", id: "fx", value: { params: { glow: 1 } } }), /custom has no "glow"/);
  assert.throws(() => run(project(), { type: "effectAdd", clipId: "c1", effect: { type: "custom", from: 0, to: ticks(1), params: {}, code: "void main(){}" } }), /must define vec4 effect/);
  assert.throws(() => run(p, { type: "effectUpdate", id: "fx", value: { code: RIPPLE.replace("0..0.1", "1..0") } }), /min below max/);
  p = run(p, { type: "effectUpdate", id: "fx", value: { code: RIPPLE.replace("0.02", "0.03") } });
  assert.equal(evaluateEffects(clipOf(p), ticks(1)).custom!.values[0], 0.05);
  const lanes = playbackBands(p).flat(), plan = tablePlan(p, lanes), chunk = buildChunk(p, lanes, plan, 90, 1, 1, (id) => id);
  const o = lanes.indexOf("camera") * LAYER.STRIDE;
  assert.equal(chunk.customs![chunk.data[o + LAYER.custom] - 1], clipOf(p).effects![0].code);
  assert.ok(Math.abs(chunk.data[o + LAYER.customValues] - 0.05) < 1e-6);
  assert.match(effectsGuide(), /type custom with code/);
});

test("adjust item: effects only, on a graphics lane, drawn as its own layer over the lanes below", () => {
  const p = run(project(), { type: "adjustAdd", id: "adj", start: ticks(1), duration: ticks(2), effects: [{ type: "custom", from: 0, to: ticks(2), params: {}, code: RIPPLE }] });
  const adj = clipOf(p, "adj");
  assert.equal(p.tracks.find((t) => t.id === adj.trackId)?.kind, "motion");
  assert.equal(adj.assetId, undefined);
  assert.throws(() => run(p, { type: "effectAdd", clipId: "adj", effect: { type: "blur", from: 0, to: ticks(1), params: {} } }), /Adjust items take custom effects/);
  const lanes = playbackBands(p).flat(), chunk = buildChunk(p, lanes, tablePlan(p, lanes), 60, 1, 1, (id) => id);
  const o = lanes.indexOf(adj.trackId) * LAYER.STRIDE;
  assert.ok(lanes.indexOf(adj.trackId) > lanes.indexOf("camera"), "above the camera");
  assert.equal(chunk.data[o + LAYER.picture], -1);
  assert.equal(chunk.data[o + LAYER.custom], 1);
});

test("editor_replace_media keeps cuts, effects, masks and layout", () => {
  let p = project();
  p = run(p, { type: "patch", id: "c1", value: { rect: { x: 0.5, y: 0, width: 0.5, height: 1 }, crop: { x: 0.1, y: 0, width: 0.8, height: 1 } } } as Command);
  p = run(p, { type: "split", id: "c1", at: ticks(8) });
  p = run(p, { type: "effectAdd", clipId: "c1", effect: { id: "fx", type: "custom", from: ticks(10), to: ticks(15), params: { amount: 0.04 }, code: RIPPLE } });
  p = run(p, { type: "effectAdd", clipId: "c1", effect: { id: "z", type: "zoom", from: ticks(11), to: ticks(13), params: { scale: 1.4 } } });
  p = run(p, { type: "maskAdd", target: "c1", mask: { id: "m", mode: "keep", softness: 0.1, grow: 0, source: { kind: "file", assetId: "cut", channel: "alpha" } } });
  const before = p.clips.filter((c) => c.assetId === "cam");
  const next = { id: "cam2", name: "cam v2.mp4", path: "media/cam2.mp4", kind: "video" as const, duration: ticks(61), width: 1920, height: 1080, hasAudio: true };
  const after = run(p, { type: "replaceMedia", replacements: [{ from: "cam", asset: next }], transcript: "carry" }).clips.filter((c) => before.some((b) => b.id === c.id));
  assert.equal(after.length, 2);
  assert.deepEqual(after.map(({ assetId, ...rest }) => (void assetId, rest)), before.map(({ assetId, ...rest }) => (void assetId, rest)));
  assert.ok(after.every((c) => c.assetId === "cam2"));
});

test("a display refresh between adjacent shaders keeps the current program and its parameters", () => {
  const store = new LayerStore(), data = new Float32Array(2 * LAYER.STRIDE);
  for (const i of [0, 1]) {
    const offset = i * LAYER.STRIDE;
    data[offset + LAYER.key] = 1;
    data[offset + LAYER.custom] = i + 1;
    data[offset + LAYER.customValues] = i ? 20 : 4;
  }
  store.add({ gen: 1, fps: 30, first: 0, count: 2, lanes: ["video"], data, images: [], customs: ["A", "B"] });
  const out = new Float32Array(LAYER.STRIDE);
  store.sample("video", 16_667, out, 0);
  assert.equal(out[LAYER.custom], 1);
  assert.equal(out[LAYER.customValues], 4);
  store.sample("video", 33_333, out, 0);
  assert.equal(out[LAYER.custom], 2);
  assert.equal(out[LAYER.customValues], 20);
});

test("one source key can be corrected without losing its other values, easing or neighbours", () => {
  const keys = [10, 11, 12].map((t, i) => ({ at: ticks(t), ease: "smooth" as const, params: { x: i / 10, y: .1 } }));
  const p = run(project(), { type: "effectAdd", clipId: "c1", effect: {
    type: "slide", id: "path", from: ticks(10), to: ticks(13), params: {}, keys,
  }});
  const correct = (at: number, x: number) => run(p, { type: "effectUpdate", id: "path", value: { key: { at, params: { x } } } });
  const corrected = correct(ticks(11), .125);
  assert.deepEqual(clipOf(corrected).effects![0].keys, [keys[0], { ...keys[1], params: { x: .125, y: .1 } }, keys[2]]);
  assert.deepEqual(clipOf(p).effects![0].keys, keys);
  assert.throws(() => correct(ticks(11) + 1, .2), /existing key/);
  assert.throws(() => correct(ticks(11), 7), /Key x/);
});

test("undoing a graphic move and effect retime together leaves the next shot in place", () => {
  const source = project();
  source.clips.push({ ...clipOf(source), id: "next", start: ticks(20), in: ticks(30) });
  const picture = run(source, { type: "effectAdd", clipId: "c1", effect: { id: "fx", type: "colour",
    from: ticks(12), to: ticks(16), params: { saturation: 1.08 } } });
  const before = run(picture, { type: "motion", start: ticks(2), motion: {
    id: "result", engine: "hyperframes/1", name: "Result", revision: 1, source: "<html></html>",
    duration: ticks(4), parameters: { title: "Smaller" },
  } });
  const graphic = before.clips.find(c => c.motionId === "result")!;
  const after = run(before, { type: "batch", commands: [
    { type: "patch", id: graphic.id, value: { start: ticks(1.5) } },
    { type: "effectUpdate", id: "fx", value: { from: ticks(11.5), to: ticks(15.5) } },
  ] });
  function undo(a: Project, b: Project) {
    const t = touches(a, b);
    const receipt: Receipt = { id: uid(), revision: b.revision, kind: "commit", at: "", owner: { kind: "user" }, summary: "", touches: t };
    return takeBack(b, receipt, { before: touchedValues(a, t), after: touchedValues(b, t) }, []);
  }
  const restored = undo(before, after);
  assert.deepEqual(restored.clips, before.clips);
  assert.deepEqual(undo(after, restored).clips, after.clips);
  assert.equal(touches(before, after).ripple, undefined);
});
