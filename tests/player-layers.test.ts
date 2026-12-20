import test from "node:test";
import assert from "node:assert/strict";
import { createProject, fullRect, ticks, uid, visualOrder, type Clip, type Project } from "../packages/project-core/index";
import { previewClips } from "../packages/motion/preview-clips";
import { exportClipOrder } from "../packages/motion/export";
import { bandOfLane, playbackBands } from "../packages/project-core/playback-model";
import { layerFrame, paintLayer } from "../apps/desktop/renderer/layer-paint";
import { buildChunk, tablePlan } from "../apps/desktop/renderer/engine/layer-table";
import { LayerStore } from "../apps/desktop/renderer/engine/layer-store";
import { backingSize } from "../apps/desktop/renderer/engine/engine-canvas";
import { LAYER } from "../apps/desktop/renderer/engine/contract";

const clip = (v: Partial<Clip> & Pick<Clip, "assetId" | "start" | "in" | "duration">): Clip => ({
  id: uid(), trackId: "video", name: "c", rect: fullRect(), fit: "contain", volume: 1, muted: false, ...v,
});
function project(): Project {
  const p = createProject();
  p.assets.push({ id: "scr", name: "s", path: "media/s.mp4", kind: "video", duration: ticks(60), width: 3840, height: 2160, hasAudio: true });
  p.assets.push({ id: "cam", name: "c", path: "media/c.mp4", kind: "video", duration: ticks(60), width: 1920, height: 1080, hasAudio: false });
  p.assets.push({ id: "pic", name: "p", path: "media/p.png", kind: "image", duration: 0, width: 1000, height: 1000, hasAudio: false });
  return p;
}
const W = 1920, H = 1080;
const pct = (v: string) => parseFloat(v) / 100;

test("layer frame: numbers match the page styles (box, crop, fit, punch, slide)", () => {
  const p = project();
  const c = clip({ assetId: "cam", start: 0, in: 0, duration: ticks(4), rect: { x: 0.6, y: 0.5, width: 0.3, height: 0.4 }, fit: "cover",
    crop: { x: 0.1, y: 0.2, width: 0.5, height: 0.6 }, punch: { scale: 1.5, at: 0, duration: 1, originX: 0.25, originY: 0.75 },
    transition: { kind: "slide-left", duration: ticks(1) } });
  const asset = p.assets.find((a) => a.id === "cam");
  const frame = { clip: c, time: ticks(0.5), hidden: false, warm: false as const };
  const g = layerFrame(frame, asset, p.canvas), css = paintLayer(frame, asset, p.canvas, null, false);
  assert.equal(css.outer.transform, "translateX(50%)");
  assert.equal(g.box.x, 0.6 * W + 0.5 * 0.3 * W);
  assert.equal(g.box.width, 0.3 * W);
  // Image box (before punch) from the page styles, in canvas px.
  const cw = 0.3 * W, ch = 0.4 * H, scale = 1.5;
  const ix = 0.6 * W + pct(css.image.left) * cw, iw = pct(css.image.width) * cw, iy = 0.5 * H + pct(css.image.top) * ch, ih = pct(css.image.height) * ch;
  // Punch about (0.25, 0.75) of the picture, as the page's transform-origin.
  const ox = ix + 0.25 * iw, oy = iy + 0.75 * ih;
  assert.ok(Math.abs(g.image.x - (0.5 * 0.3 * W) - (ox + (ix - ox) * scale)) < 1e-6);
  assert.ok(Math.abs(g.image.y - (oy + (iy - oy) * scale)) < 1e-6);
  assert.ok(Math.abs(g.image.width - iw * scale) < 1e-6 && Math.abs(g.image.height - ih * scale) < 1e-6);
  // Cover: the crop fills the box exactly.
  assert.ok(Math.abs(g.image.width / scale * 0.5 - cw) < 1e-6 || Math.abs(g.image.height / scale * 0.6 - ch) < 1e-6);
});

test("layer frame: wipes clip, fades and layout opacity multiply, circle and top corners", () => {
  const p = project(), asset = p.assets.find((a) => a.id === "cam");
  const wipe = clip({ assetId: "cam", start: 0, in: 0, duration: ticks(4), transition: { kind: "wipe-right", duration: ticks(1) } });
  const g = layerFrame({ clip: wipe, time: ticks(0.25), hidden: false, warm: false }, asset, p.canvas);
  assert.deepEqual(g.clip, [0, 0, W - 0.75 * W, H]);
  assert.equal(layerFrame({ clip: wipe, time: ticks(2), hidden: false, warm: false }, asset, p.canvas).clip, null);
  const fade = { ...clip({ assetId: "cam", start: 0, in: 0, duration: ticks(4), transition: { kind: "fade", duration: ticks(1) } }), layoutOpacity: 0.5 };
  assert.equal(layerFrame({ clip: fade, time: ticks(0.5), hidden: false, warm: false }, asset, p.canvas).opacity, 0.25);
  assert.equal(layerFrame({ clip: fade, time: ticks(0.5), hidden: true, warm: false }, asset, p.canvas).opacity, 0);
  const round = clip({ assetId: "cam", start: 0, in: 0, duration: 1, appearance: { shape: "rounded", cornerRadius: 0.1, corners: "top" } });
  const r = layerFrame({ clip: round, time: 0, hidden: false, warm: false }, asset, p.canvas);
  assert.equal(r.radius, 0.1 * H);
  assert.ok(r.topCorners && !r.circle && !r.chrome);
  const framed = clip({ assetId: "cam", start: 0, in: 0, duration: 1, appearance: { frame: "browser" } });
  assert.ok(layerFrame({ clip: framed, time: 0, hidden: false, warm: false }, asset, p.canvas).chrome);
});

test("layer table: one record per frame and lane, images indexed, gaps empty", () => {
  const p = project();
  p.clips = [
    clip({ assetId: "scr", start: 0, in: 0, duration: ticks(1) }),
    clip({ assetId: "cam", trackId: "camera", start: ticks(0.5), in: 0, duration: ticks(1), rect: { x: 0.7, y: 0.7, width: 0.25, height: 0.25 } }),
    clip({ assetId: "pic", trackId: "camera", start: ticks(1.5), in: 0, duration: ticks(1) }),
  ];
  const lanes = playbackBands(p).flat();
  assert.deepEqual(lanes, ["video", "camera"]);
  const chunk = buildChunk(p, lanes, tablePlan(p, lanes), 0, 90, 1, (id) => `nami-media://asset/${id}`);
  const S = LAYER.STRIDE, rec = (f: number, l: number) => chunk.data.subarray((f * 2 + l) * S, (f * 2 + l + 1) * S);
  assert.equal(chunk.data.length, 90 * 2 * S);
  assert.ok(rec(0, 0)[LAYER.key] > 0 && rec(0, 1)[LAYER.key] === 0);
  assert.ok(rec(20, 1)[LAYER.key] > 0);
  assert.equal(rec(20, 1)[LAYER.box], 0.7 * W);
  assert.equal(rec(30, 0)[LAYER.key], 0); // the screen clip ended
  assert.equal(rec(50, 1)[LAYER.picture], 1);
  assert.deepEqual(chunk.images, ["nami-media://asset/pic"]);
});

test("layer store: exact on frame times, blended between frames of one clip, not across clips", () => {
  const S = LAYER.STRIDE, lanes = ["video"];
  const data = new Float32Array(3 * S);
  for (let f = 0; f < 3; f++) { data[f * S + LAYER.key] = f < 2 ? 1 : 2; data[f * S + LAYER.box] = f * 30; data[f * S + LAYER.opacity] = 1; }
  const store = new LayerStore();
  store.add({ gen: 1, fps: 30, first: 0, count: 3, lanes, data, images: [] });
  const out = new Float32Array(S);
  assert.ok(store.sample("video", 33_333, out, 0));
  assert.equal(out[LAYER.box], 30);
  store.sample("video", 16_667, out, 0);
  assert.ok(Math.abs(out[LAYER.box] - 15) < 0.01);
  store.sample("video", 50_000, out, 0); // frame 1 → 2 changes clip: no blend
  assert.equal(out[LAYER.box], 30);
  assert.ok(!store.sample("video", 200_000, out, 0));
  assert.ok(!store.add({ gen: 0, fps: 30, first: 0, count: 3, lanes, data, images: [] }));
});

test("canvas backing size: CSS × dpr × viewer zoom, capped at the project size × dpr", () => {
  const canvas = { width: 1920, height: 1080 };
  assert.deepEqual(backingSize({ width: 960, height: 540 }, 2, 0.5, canvas), { width: 1920, height: 1080 });
  assert.deepEqual(backingSize({ width: 960, height: 540 }, 2, 1, canvas), { width: 3840, height: 2160 });
  assert.deepEqual(backingSize({ width: 960, height: 540 }, 2, 4, canvas), { width: 3840, height: 2160 });
  assert.deepEqual(backingSize({ width: 960, height: 540 }, 1, 0, canvas), { width: 960, height: 540 });
});

test("bands: images are drawn by the player; a graphics lane under a media lane splits bands", () => {
  const p = project();
  p.tracks = [{ id: "video", name: "S", kind: "video" }, { id: "motion", name: "G", kind: "motion" }, { id: "camera", name: "C", kind: "video" }];
  p.clips = [clip({ assetId: "scr", start: 0, in: 0, duration: 1 }), clip({ assetId: "pic", trackId: "camera", start: 0, in: 0, duration: 1 }),
    { ...clip({ assetId: "x", start: 0, in: 0, duration: 1 }), assetId: undefined, motionId: "m", trackId: "motion" }];
  assert.deepEqual(playbackBands(p), [["video"], ["camera"]]);
  p.clips = p.clips.filter((c) => !c.motionId);
  assert.deepEqual(playbackBands(p), [["video", "camera"]]);
});

/** Lanes back to front: "m…" lanes hold a video, "g…" lanes a graphic, "h…" lanes are hidden. */
function lanes(spec: string[]): Project {
  const p = project();
  p.tracks = spec.map((id) => ({ id, name: id, kind: id.startsWith("g") ? "motion" as const : "video" as const, ...(id.startsWith("h") ? { hidden: true } : {}) }));
  p.clips = spec.map((id) => id.includes("g")
    ? { ...clip({ assetId: "x", trackId: id, start: 0, in: 0, duration: 1 }), assetId: undefined, motionId: `m-${id}` }
    : clip({ assetId: "cam", trackId: id, start: 0, in: 0, duration: 1 }));
  return p;
}

test("bands: graphics under the speaker (Omnisend v4) put the speaker above them", () => {
  assert.deepEqual(playbackBands(lanes(["gbg", "gstage", "mspeaker", "mcutout", "gcaptions"])), [[], ["mspeaker", "mcutout"]]);
});

test("bands: graphics, media, graphics, media", () => {
  assert.deepEqual(playbackBands(lanes(["g1", "m1", "g2", "m2"])), [[], ["m1"], ["m2"]]);
});

test("bands: graphics only", () => {
  assert.deepEqual(playbackBands(lanes(["g1", "g2"])), [[]]);
});

test("bands: WorkBuddy layout unchanged (hidden bottom graphics, media, hidden lanes, captions, head on top)", () => {
  // Same lanes as WorkBuddy Night Shift (rev 259); the value is the one main gave before Timeline 2.0.
  const p = lanes(["hg-noir", "mwalk", "mscreen", "mcamera", "hg-proof", "hm-browser", "hg-stage", "hm-mascot", "gcaptions", "mhead"]);
  p.clips = p.clips.filter((c) => c.trackId !== "mscreen");
  assert.deepEqual(playbackBands(p), [["mwalk", "mcamera"], ["mhead"]]);
});

test("bands: hiding the bottom graphics lane moves the speaker back to band 0", () => {
  const p = lanes(["gbg", "mspeaker", "gcaptions"]);
  assert.deepEqual(playbackBands(p), [[], ["mspeaker"]]);
  p.tracks[0].hidden = true;
  assert.deepEqual(playbackBands(p), [["mspeaker"]]);
});

test("bandOfLane maps a flat lane to its band and place in it", () => {
  assert.deepEqual(bandOfLane([[], ["a", "b"]], 1), { band: 1, index: 1 });
  assert.deepEqual(bandOfLane([["a"], ["b", "c"]], 0), { band: 0, index: 0 });
  assert.deepEqual(bandOfLane([["a"], ["b", "c"]], 2), { band: 1, index: 1 });
  assert.equal(bandOfLane([["a"]], 3), undefined);
});

test("visual order: preview clips and export sort the same way", () => {
  // Back to front: background graphic, speaker, hidden lane, cut-out over the speaker, captions. Stored out of order.
  const p = lanes(["gbg", "mspeaker", "hm-hidden", "mcutout", "gcaptions"]);
  p.clips.reverse();
  p.clips.push(clip({ assetId: "cam", trackId: "mspeaker", start: 0, in: 0, duration: 1 })); // later on the same lane: in front
  const order = visualOrder(p);
  assert.deepEqual([...order], [["gbg", 0], ["mspeaker", 1], ["hm-hidden", 2], ["mcutout", 3], ["gcaptions", 4]]);
  const at = new Map(p.clips.map((c, i) => [c.id, i]));
  const sorted = (clips: Clip[]) => clips.every((c, i) => !i || order.get(clips[i - 1].trackId)! < order.get(c.trackId)! ||
    (clips[i - 1].trackId === c.trackId && at.get(clips[i - 1].id)! < at.get(c.id)!));
  const preview = previewClips(p, 0, false), warm = previewClips(p, 0, true), exported = exportClipOrder(p);
  assert.ok(sorted(preview) && sorted(warm) && sorted(exported));
  assert.deepEqual(preview.map((c) => c.id), exported.filter((c) => preview.includes(c)).map((c) => c.id));
  assert.deepEqual(preview.map((c) => c.trackId), ["gbg", "mspeaker", "mspeaker", "hm-hidden", "mcutout", "gcaptions"]);
});
