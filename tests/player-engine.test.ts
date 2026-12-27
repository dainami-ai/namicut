import test from "node:test";
import assert from "node:assert/strict";
import { createProject, fullRect, ticks, uid, type Clip, type Project } from "../packages/project-core/index";
import { playbackModel, playbackAudioRuns, playbackBands, laneSegments, laneLayers } from "../packages/project-core/playback-model";
import { buildChunk, tablePlan } from "../apps/desktop/renderer/engine/layer-table";
import { CLOCK, LAYER, playbackAnchor, playbackTime } from "../apps/desktop/renderer/engine/contract";
import { heavyAssets, needsPreviewCopy } from "../packages/project-core/preview-copies";
import { LayerCadence, PlaybackCadence, scrubRestMs, pickFrame, lookahead, frameCap, canRunOn, RUN_ON_MAX, sameRuns } from "../apps/desktop/renderer/engine/scheduler";
import { chooseDecoder, pairAlpha } from "../apps/desktop/renderer/engine/source-pool";
import { LinearResampler } from "../apps/desktop/renderer/engine/resample";
import { mixGain, toSample } from "../apps/desktop/renderer/engine/audio-ring";

const camera = { id: "video", laneId: "camera", sourceId: "a", in: 0, start: 0, end: 60_000_000, speed: 1 };
const picture = (n: number, fps = 60) => ({
  timestamp: Math.floor(n * 1e6 / fps),
  duration: Math.floor((n + 1) * 1e6 / fps) - Math.floor(n * 1e6 / fps),
});

test("matched playback smooths refresh jitter across a frame boundary in either direction", () => {
  const frames = Array.from({ length: 12 }, (_, i) => picture(i));
  for (const sign of [1, -1]) {
    const cadence = new PlaybackCadence();
    const chosen = [100, 200, 600, -700, 800, -900, -200, 500].map((error, i) => {
      const src = frames[i + 1].timestamp - 500 + error * sign;
      return cadence.select(camera, src, frames[pickFrame(frames, src)], t => frames[pickFrame(frames, t)]);
    });
    assert.deepEqual(chosen, frames.slice(sign > 0 ? 1 : 0, sign > 0 ? 9 : 8));
  }
});

test("playback respects cuts, rate changes, gaps, unavailable frames and the end of a trim", () => {
  function primed() {
    const c = new PlaybackCadence();
    for (let i = 1; i <= 3; i++) c.select(camera, picture(i).timestamp, picture(i), () => undefined);
    return c;
  }
  const t = picture(4).timestamp - 1200, direct = picture(3);
  const ready = () => picture(4);
  assert.deepEqual(primed().select(camera, t, direct, ready), picture(4));
  assert.equal(primed().select(camera, t, direct, () => undefined), direct);
  assert.equal(primed().select(camera, t, direct, () => picture(5)), direct);
  assert.equal(primed().select(camera, t, direct, () => ({ ...picture(4), duration: 34000 })), direct);
  assert.equal(primed().select({ ...camera, id: "cut" }, t, direct, ready), direct);
  const irregular = { ...direct, timestamp: direct.timestamp + 5000 };
  assert.equal(primed().select(camera, t, irregular, ready), irregular);
  const unknown = { ...direct, duration: null };
  assert.equal(primed().select(camera, t, unknown, () => undefined), unknown);
  const reset = primed();
  reset.reset();
  assert.equal(reset.select(camera, t, direct, ready), direct);
  const late = picture(6);
  assert.equal(primed().select(camera, late.timestamp, late, ready), late);
  const trimmed = { ...camera, end: picture(4).timestamp };
  for (const run of [trimmed, { ...camera, speed: 1.25 }]) {
    const c = new PlaybackCadence();
    for (let i = 1; i <= 3; i++) c.select(run, picture(i).timestamp, picture(i), () => undefined);
    assert.equal(c.select(run, t, direct, ready), direct);
  }
});

test("playback keeps intentional repeats on faster displays and stays bounded against audio over time", () => {
  for (const [fps, hz] of [[24, 60], [30, 60], [60, 120], [60000 / 1001, 60]]) {
    const c = new PlaybackCadence();
    const frames = Array.from({ length: 3610 }, (_, i) => picture(i, fps));
    for (let i = 0; i < hz * 60; i++) {
      const src = Math.floor(i * 1e6 / hz);
      const direct = frames[pickFrame(frames, src)];
      const chosen = c.select(camera, src, direct, t => frames[pickFrame(frames, t)]);
      if (hz / fps >= 2) assert.equal(chosen, direct);
      assert.ok(chosen.timestamp <= src + 2500 && chosen.timestamp + chosen.duration >= src - 1500);
    }
  }
});

test("overlays and file masks only move together on matching frame grids", () => {
  const mask = { ...camera, id: "alpha", laneId: "camera#mask", in: 1_000_000 };
  const overlay = { ...camera, id: "pip", laneId: "motion", in: 2_000_000 };
  const runs = [camera, mask, overlay];
  function sample(n: number, offset: number, group = runs) {
    return group.map(run => ({
      run, src: picture(n).timestamp + run.in + offset,
      frame: picture(n + run.in * 60 / 1e6 - (offset < -500 ? 1 : 0)),
    }));
  }
  function primed() {
    const c = new LayerCadence();
    for (let i = 1; i <= 3; i++) c.select(sample(i, 0), () => undefined);
    return c;
  }
  const layers = sample(4, -1200);
  const next = (i: number) => picture(4 + 60 * i);
  const c = primed();
  assert.deepEqual(c.select(layers, next), [next(0), next(1), next(2)]);
  assert.deepEqual(c.select(sample(5, 0), next), sample(5, 0).map(l => l.frame));

  const late = primed();
  assert.equal(late.select(layers, i => i === 1 ? undefined : next(i)), undefined);
  const after = sample(5, -1200);
  assert.deepEqual(late.select(after, next), after.map(l => l.frame));
  const shifted = sample(4, -1200);
  shifted[2].src += 300;
  assert.equal(primed().select(shifted, next), undefined);
  const cut = sample(4, -1200, [camera, mask, { ...overlay, id: "new" }]);
  assert.deepEqual(primed().select(cut, next), cut.map(l => l.frame));
  const solo = sample(4, -1200, [camera]);
  assert.deepEqual(primed().select(solo, next), [solo[0].frame]);
});

test("a slower insert holds its normal frame while the camera advances, in either layer order", () => {
  const slower = { ...camera, id: "screen", laneId: "video" };
  for (const runs of [[camera, slower], [slower, camera], [camera, { ...slower, laneId: "camera#mask" }]]) {
    const c = new LayerCadence();
    for (let n = 1; n <= 4; n++) {
      const src = picture(n).timestamp - (n === 4 ? 1200 : 0);
      const layers = runs.map(run => ({ run, src, frame: run === camera
        ? picture(Math.min(n, 3)) : picture(Math.floor((src + 500) * 30 / 1e6), 30) }));
      const chosen = c.select(layers, i => {
        assert.equal(runs[i], camera);
        return picture(n);
      });
      if (n !== 4) continue;
      if (runs[1].laneId.endsWith("#mask")) assert.equal(chosen, undefined);
      else {
        assert.deepEqual(chosen?.[runs.indexOf(camera)], picture(4));
        assert.deepEqual(chosen?.[runs.indexOf(slower)], picture(1, 30));
      }
    }
  }
});

const clip = (v: Partial<Clip> & Pick<Clip, "assetId" | "start" | "in" | "duration">): Clip => ({
  id: uid(), trackId: "video", name: "c", rect: fullRect(), fit: "contain", volume: 1, muted: false, ...v,
});
function project(): Project {
  const p = createProject();
  p.assets.push({ id: "talk", name: "t", path: "media/t.mp4", kind: "video", duration: ticks(60), width: 1920, height: 1080, hasAudio: true });
  p.assets.push({ id: "cam", name: "c", path: "media/c.mp4", kind: "video", duration: ticks(60), width: 3840, height: 2160, hasAudio: false });
  return p;
}
const url = (id: string) => ({ url: `nami-media://asset/${id}` });

test("playback model: one source per file, split runs merged, jumps kept, µs everywhere", () => {
  const p = project();
  p.clips = [
    clip({ assetId: "talk", start: 0, in: 0, duration: ticks(2) }),
    clip({ assetId: "talk", start: ticks(2), in: ticks(2), duration: ticks(1) }), // continues
    clip({ assetId: "talk", start: ticks(3), in: ticks(10), duration: ticks(1) }), // jump cut in the same file
    clip({ assetId: "cam", trackId: "camera", start: 0, in: 0, duration: ticks(4) }),
  ];
  const m = playbackModel(p, url);
  assert.deepEqual(m.sources.map((s) => s.id).sort(), ["cam", "talk"]);
  const screen = m.videoRuns.filter((r) => r.laneId === "video");
  assert.deepEqual(screen.map((r) => [r.start, r.end, r.in]), [[0, ticks(3), 0], [ticks(3), ticks(4), ticks(10)]]);
  assert.equal(m.videoRuns.filter((r) => r.laneId === "camera").length, 1);
  // Sound: the camera file has none; the talk runs merge the same way, in µs.
  assert.deepEqual(m.audioRuns.map((r) => [r.start, r.end, r.in]), [[0, ticks(3), 0], [ticks(3), ticks(4), ticks(10)]]);
  assert.ok(Number.isInteger(m.duration) && m.duration === ticks(4));
});

test("playback model: hidden lanes draw nothing; muted clips and fades split sound runs", () => {
  const p = project();
  p.tracks.find((t) => t.id === "camera")!.hidden = true;
  p.clips = [
    clip({ assetId: "talk", start: 0, in: 0, duration: ticks(2) }),
    clip({ assetId: "talk", start: ticks(2), in: ticks(2), duration: ticks(2), fadeIn: ticks(0.5) }),
    clip({ assetId: "talk", start: ticks(4), in: ticks(4), duration: ticks(1), muted: true }),
    clip({ assetId: "cam", trackId: "camera", start: 0, in: 0, duration: ticks(4) }),
  ];
  const m = playbackModel(p, url);
  assert.ok(!m.videoRuns.some((r) => r.laneId === "camera"));
  const sound = playbackAudioRuns(p);
  assert.equal(sound.length, 2);
  assert.equal(sound[1].fadeIn, 0.5);
});

test("bands: a graphics lane between media lanes starts a new canvas band", () => {
  const p = project();
  p.tracks = [{ id: "video", name: "S", kind: "video" }, { id: "motion", name: "G", kind: "motion" }, { id: "camera", name: "C", kind: "video" }];
  p.clips = [clip({ assetId: "talk", start: 0, in: 0, duration: ticks(1) }), clip({ assetId: "cam", trackId: "camera", start: 0, in: 0, duration: ticks(1) }),
    { ...clip({ assetId: undefined as unknown as string, start: 0, in: 0, duration: ticks(1) }), assetId: undefined, motionId: "m1", trackId: "motion" }];
  assert.deepEqual(playbackBands(p), [["video"], ["camera"]]);
  p.clips = p.clips.filter((c) => !c.motionId);
  assert.deepEqual(playbackBands(p), [["video", "camera"]]);
});

test("frame pick: the last frame at or before the time, variable frame rate safe", () => {
  const frames = [0, 33_333, 50_000, 120_000, 121_000].map((timestamp) => ({ timestamp }));
  assert.equal(pickFrame(frames, 0), 0);
  assert.equal(pickFrame(frames, 49_000), 1);
  assert.equal(pickFrame(frames, 49_999), 2); // µs rounding: 50 000 counts as at 49 999
  assert.equal(pickFrame(frames, 119_999), 3); // within rounding slack of 120 000
  assert.equal(pickFrame(frames, 119_000), 2); // VFR: a long-held frame stays
  assert.equal(pickFrame(frames, 10_000_000), 4);
  assert.equal(pickFrame([{ timestamp: 5000 }], 0), -1);
});

test("look-ahead crosses cuts: the clip after the next cut is in the plan, per source", () => {
  const runs = [
    { id: "a", laneId: "video", sourceId: "talk", start: 0, end: 500_000, in: 1_000_000, speed: 1 },
    { id: "b", laneId: "video", sourceId: "talk", start: 500_000, end: 700_000, in: 9_000_000, speed: 1 },
    { id: "c", laneId: "video", sourceId: "other", start: 700_000, end: 2_000_000, in: 0, speed: 2 },
    { id: "d", laneId: "video", sourceId: "talk", start: 2_000_000, end: 3_000_000, in: 0, speed: 1 },
  ];
  const plan = lookahead(runs, 400_000, 1_000_000);
  assert.deepEqual(plan.get("talk")!.map((s) => [s.runId, s.from, s.to]), [["a", 1_400_000, 1_500_000], ["b", 9_000_000, 9_200_000]]);
  assert.deepEqual(plan.get("other")!.map((s) => [s.runId, s.from, s.to]), [["c", 0, 2_600_000]]);
  assert.equal(plan.get("talk")!.some((s) => s.runId === "d"), false);
  assert.ok(frameCap(3840, 2160) < frameCap(1920, 1080));
});

test("sample-rate converter keeps time: output ≈ input / ratio, no gap across pushes", () => {
  const st = new LinearResampler(2, 48000);
  st.setRate(1.5);
  let out = 0;
  const buf = [new Float32Array(128), new Float32Array(128)];
  for (let i = 0; i < 300; i++) {
    st.push([new Float32Array(480).fill(0.5), new Float32Array(480).fill(0.5)]);
    let n;
    while ((n = st.pull(buf)) > 0) { out += n; assert.ok(buf[0].subarray(0, n).every((v) => Math.abs(v - 0.5) < 1e-6)); if (n < 128) break; }
  }
  assert.ok(Math.abs(out - (300 * 480) / 1.5) < 4, String(out));
});

test("mixer gain: volume, fades and gain envelopes, the same math as export", () => {
  const sr = 48000;
  const run = { index: 0, start: toSample(1_000_000, sr), end: toSample(5_000_000, sr), volume: 0.8, fadeIn: 1, fadeOut: 2 };
  assert.equal(mixGain(run, run.start, sr), 0);
  assert.ok(Math.abs(mixGain(run, run.start + sr / 2, sr) - 0.4) < 1e-9);
  assert.ok(Math.abs(mixGain(run, run.start + 2 * sr, sr) - 0.8) < 1e-9);
  assert.ok(Math.abs(mixGain(run, run.end - sr, sr) - 0.4) < 1e-9);
  const env = { ...run, fadeIn: 0, fadeOut: 0, gainEnvelopes: [{ offset: 0, duration: 4, fadeIn: 2, fadeOut: 0 }] };
  assert.ok(Math.abs(mixGain(env, env.start + sr, sr) - 0.4) < 1e-9);
});

test("unplayable codecs get a preview copy whatever their size", () => {
  const p = project();
  p.assets.push({ id: "pro", name: "p", path: "media/p.mov", kind: "video", duration: ticks(5), width: 1280, height: 720, hasAudio: false });
  p.clips = [clip({ assetId: "talk", start: 0, in: 0, duration: ticks(1) }), clip({ assetId: "pro", start: ticks(1), in: 0, duration: ticks(1) }), clip({ assetId: "cam", trackId: "camera", start: 0, in: 0, duration: ticks(1) })];
  assert.equal(needsPreviewCopy(p.assets.find((a) => a.id === "pro")!, "prores"), true);
  assert.equal(needsPreviewCopy(p.assets.find((a) => a.id === "talk")!, "h264"), false);
  assert.deepEqual(heavyAssets(p).map((a) => a.id), ["cam"]);
  assert.deepEqual(heavyAssets(p, new Map([["pro", "prores"], ["talk", "h264"]])).map((a) => a.id).sort(), ["cam", "pro"]);
});

test("next-cut decoder: short forward jumps run on, backward or past a keyframe seek ahead on the second decoder", () => {
  const prev = { to: 5_000_000 };
  // Forward 100 ms, keyframe before the end of the last segment: decode on.
  assert.equal(canRunOn(prev, { from: 5_100_000 }, 4_000_000), true);
  // A keyframe between: seeking there is cheaper, the second decoder does it early.
  assert.equal(canRunOn(prev, { from: 5_100_000 }, 5_050_000), false);
  // Backward jump.
  assert.equal(canRunOn(prev, { from: 3_000_000 }, 2_000_000), false);
  // Too far ahead to decode through in time.
  assert.equal(canRunOn(prev, { from: 5_000_000 + RUN_ON_MAX + 1 }, 4_000_000), false);
});

test("overlapping clips on a lane: the later clip shows, as in export; hidden parts are not decoded", () => {
  // A 0.5× clip is twice as long and (speed does not ripple) runs into the next clip on its lane. Export overlays
  // clips in project order, so the next clip is on top from its start; the slow clip is cut there and comes back
  // after a fully covered short clip only where nothing later covers it.
  const p = project();
  p.clips = [
    clip({ assetId: "talk", start: 0, in: ticks(10), duration: ticks(2), speed: 0.5 }), // 0–2 s, covered from 1 s
    clip({ assetId: "talk", start: ticks(1), in: ticks(30), duration: ticks(2) }), // 1–3 s, on top
    clip({ assetId: "talk", start: ticks(1.5), in: ticks(40), duration: ticks(0.25) }), // on top of both, 1.5–1.75 s
  ];
  const m = playbackModel(p, url);
  assert.deepEqual(m.videoRuns.map((r) => [r.start, r.end, r.in, r.speed]), [
    [0, ticks(1), ticks(10), 0.5], [ticks(1), ticks(1.5), ticks(30), 1], [ticks(1.5), ticks(1.75), ticks(40), 1], [ticks(1.75), ticks(3), ticks(30.75), 1],
  ]);
  const plan = lookahead(m.videoRuns, ticks(0.5), 1_000_000).get("talk")!;
  assert.equal(plan[0].from, ticks(10.25));
  // Project order, not start order, decides: listed the other way round, the slow clip is on top of both others.
  p.clips.reverse();
  const back = playbackModel(p, url);
  assert.deepEqual(back.videoRuns.map((r) => [r.start, r.end, r.in]), [[0, ticks(2), ticks(10)], [ticks(2), ticks(3), ticks(31)]]);
});

test("laneSegments: one clip per moment, the last in project order on top", () => {
  const a = { id: "a", start: 0, duration: 10 }, b = { id: "b", start: 2, duration: 3 }, c = { id: "c", start: 12, duration: 1 };
  const order = (x: { id: string }) => ["a", "b", "c"].indexOf(x.id);
  assert.deepEqual(laneSegments([c, a, b], order).map((s) => [s.clip.id, s.start, s.end]), [["a", 0, 2], ["b", 2, 5], ["a", 5, 10], ["c", 12, 13]]);
  assert.deepEqual(laneSegments([a, b], (x) => (x.id === "a" ? 1 : 0)).map((s) => [s.clip.id, s.start, s.end]), [["a", 0, 10]]);
});

test("laneLayers: the clip below shows where the one above doesn't cover the picture", () => {
  const a = { id: "a", start: 0, duration: 10 }, b = { id: "b", start: 2, duration: 3 }, c = { id: "c", start: 3, duration: 1 };
  const order = (x: { id: string }) => ["a", "b", "c"].indexOf(x.id), seg = (s: { clip: { id: string }; start: number; end: number }) => [s.clip.id, s.start, s.end];
  assert.deepEqual(laneLayers([a, b], order, () => false).map((l) => l.map(seg)), [[["a", 0, 2], ["b", 2, 5], ["a", 5, 10]], [["a", 2, 5]]]);
  assert.deepEqual(laneLayers([a, b], order, () => true).map((l) => l.map(seg)), [[["a", 0, 2], ["b", 2, 5], ["a", 5, 10]]]);
  // Three deep: c over b over a; c covers nothing, b covers everything → a stays hidden under b.
  assert.deepEqual(laneLayers([a, b, c], order, (x) => x.id === "b").map((l) => l.map(seg)),
    [[["a", 0, 2], ["b", 2, 3], ["c", 3, 4], ["b", 4, 5], ["a", 5, 10]], [["b", 3, 4]]]);
});

test("overlapping clips on one lane: the player shows the lower clip around a small top clip, like export", () => {
  const p = project();
  const under = clip({ assetId: "talk", start: 0, in: 0, duration: ticks(3) });
  const small = clip({ assetId: "cam", start: ticks(1), in: 0, duration: ticks(1), rect: { x: 0.25, y: 0.25, width: 0.5, height: 0.5 } });
  p.clips = [under, small];
  const m = playbackModel(p, url);
  assert.deepEqual(m.bands[0].slice(0, 2), ["video~1", "video"]);
  assert.deepEqual(m.videoRuns.filter((r) => r.laneId === "video").map((r) => [r.sourceId, r.start, r.end]), [["talk", 0, ticks(1)], ["cam", ticks(1), ticks(2)], ["talk", ticks(2), ticks(3)]]);
  assert.deepEqual(m.videoRuns.filter((r) => r.laneId === "video~1").map((r) => [r.id, r.start, r.end, r.in]), [[`${under.id}~1`, ticks(1), ticks(2), ticks(1)]]);
  const lanes = m.bands.flat(), chunk = buildChunk(p, lanes, tablePlan(p, lanes), 0, 90, 1, (id) => id);
  const S = LAYER.STRIDE, rec = (f: number, lane: string) => chunk.data.subarray((f * lanes.length + lanes.indexOf(lane)) * S);
  assert.ok(rec(45, "video~1")[LAYER.key] > 0 && rec(45, "video~1")[LAYER.box + 2] === p.canvas.width);
  assert.equal(rec(45, "video")[LAYER.box + 2], p.canvas.width / 2);
  assert.equal(rec(15, "video~1")[LAYER.key], 0);
  // A top clip that covers the whole picture hides the one below: nothing decoded under it.
  small.rect = fullRect();
  small.fit = "cover";
  const full = playbackModel(p, url);
  assert.ok(!full.videoRuns.some((r) => r.laneId === "video~1"));
  assert.ok(!full.bands.flat().includes("video~1"));
  // Letterboxed (contain, other shape) still shows the lower clip at the sides.
  small.fit = "contain";
  p.assets.find((a) => a.id === "cam")!.width = 1080;
  assert.ok(playbackModel(p, url).videoRuns.some((r) => r.laneId === "video~1"));
});

test("the player says why it can't start instead of drawing black", async () => {
  const { engineUnsupported } = await import("../apps/desktop/renderer/engine/engine-player");
  const f = function () {};
  const all = { SharedArrayBuffer: f, VideoDecoder: f, AudioDecoder: f, AudioWorkletNode: f, OffscreenCanvas: f };
  assert.equal(engineUnsupported(all), "");
  assert.equal(engineUnsupported({ ...all, VideoDecoder: undefined }), "WebCodecs is not available");
  assert.equal(engineUnsupported({ ...all, SharedArrayBuffer: undefined }), "SharedArrayBuffer is not available");
});

test("sound: chunks decoded before a clip's in-point are cut until the in-point, so the sound is not late", async () => {
  const { AudioFeeder } = await import("../apps/desktop/renderer/engine/audio-feeder");
  const { createRings } = await import("../apps/desktop/renderer/engine/audio-ring");
  const rate = 48000, rings = createRings(rate), feeder = new AudioFeeder(rings);
  // Source chunks of 1024 samples whose value is the source sample index; decoding starts 50 ms before the in-point.
  const chunk = (first: number) => ({
    numberOfChannels: 1, numberOfFrames: 1024, sampleRate: rate, timestamp: first / rate,
    copyTo: (p: Float32Array) => { for (let i = 0; i < p.length; i++) p[i] = first + i; },
  });
  const inPoint = 100_000, write = 5000;
  const f: any = { run: { speed: 1 }, index: 0, slot: 0, write, end: write + 10_000, busy: false, done: false, skip: inPoint / rate };
  for (let first = inPoint - 2400 - 37; first < inPoint + 2048; first += 1024) (feeder as any).push(f, chunk(first));
  const data = new Float32Array(rings.data[0]);
  // The first sample written at the run's start is the in-point's sample, and the stream carries on from it.
  assert.equal(data[write * 2], inPoint);
  assert.equal(data[(write + 1500) * 2], inPoint + 1500);
});

test("audio output latency cannot rewind the playhead or display before a seek", () => {
  const clock = new Float64Array(CLOCK.SLOTS);
  const start = 1_000_000;
  const anchor = playbackAnchor(start);
  clock[CLOCK.position] = 960_000;
  assert.equal(playbackTime(clock, anchor, 0), start);
  clock[CLOCK.state] = 2;
  clock[CLOCK.rate] = 1_000_000;
  clock[CLOCK.previewRate] = 1;
  assert.equal(playbackTime(clock, anchor, 10, 16_000), start);
  clock[CLOCK.render] = start;
  clock[CLOCK.renderContext] = 0.05;
  clock[CLOCK.outWall] = performance.timeOrigin;
  assert.equal(playbackTime(clock, anchor, 20), start);
  assert.equal(playbackTime(clock, anchor, 30, 16_000), start);
  assert.equal(playbackTime(clock, anchor, 40, 16_000), start + 6_000);
  assert.equal(playbackTime(clock, anchor, 60), start + 10_000);
});

test("starting and correcting the clock cannot request a released frame, but a new seek can", () => {
  const clock = new Float64Array(CLOCK.SLOTS);
  clock[CLOCK.state] = 2;
  clock[CLOCK.rate] = 1_000_000;
  const anchor = playbackAnchor(0);
  assert.equal(playbackTime(clock, anchor, 32, 16_000), 16_000);
  clock[CLOCK.position] = 90_000;
  assert.equal(playbackTime(clock, anchor, 122), 90_000);
  clock[CLOCK.position] = 30_000;
  assert.equal(playbackTime(clock, anchor, 138), 90_000);
  assert.equal(playbackTime(clock, playbackAnchor(0), 138), 30_000);
});

test("frame pairing: colour and alpha frames pair by timestamp; a missing alpha frame holds the last one", () => {
  const f = (timestamp: number) => ({ timestamp });
  // Alpha for 0 and 40 is out; 80's is still in the decoder: 80 waits.
  let r = pairAlpha([f(0), f(40), f(80)], [f(0), f(40)], false);
  assert.deepEqual(r.pairs.map((p) => [p.colour.timestamp, p.alpha?.timestamp]), [[0, 0], [40, 40]]);
  assert.deepEqual(r.colour.map((c) => c.timestamp), [80]);
  // 120 has no alpha (a later one is out): it pairs with none, so the compositor keeps the last alpha.
  r = pairAlpha([f(80), f(120), f(160)], [f(80), f(160)], false);
  assert.deepEqual(r.pairs.map((p) => [p.colour.timestamp, p.alpha?.timestamp]), [[80, 80], [120, undefined], [160, 160]]);
  assert.equal(r.colour.length + r.alpha.length + r.unused.length, 0);
  // Alpha frames whose colour frame is gone (dropped before the in-point) are handed back to be closed.
  r = pairAlpha([f(200)], [f(120), f(160), f(200)], false);
  assert.deepEqual(r.unused.map((a) => a.timestamp), [120, 160]);
  // Nothing more coming (flushed, or no alpha in these packets): waiting frames go on without alpha.
  r = pairAlpha([f(240), f(280)], [], true);
  assert.deepEqual(r.pairs.map((p) => p.alpha), [undefined, undefined]);
  assert.equal(pairAlpha([f(240)], [], false).pairs.length, 0);
});

test("lanes shown or hidden while playing keep decoded frames; a moved run does not", () => {
  const p = project();
  p.tracks.unshift({ id: "bg", name: "G", kind: "motion" });
  p.clips = [clip({ assetId: "talk", start: 0, in: 0, duration: ticks(2) }), clip({ assetId: "cam", trackId: "camera", start: 0, in: 0, duration: ticks(2) }),
    { ...clip({ assetId: "x", trackId: "bg", start: 0, in: 0, duration: ticks(2) }), assetId: undefined, motionId: "m" }];
  const before = playbackModel(p, url);
  p.tracks.find((t) => t.id === "bg")!.hidden = true;
  p.tracks.find((t) => t.id === "video")!.hidden = true;
  const after = playbackModel(p, url);
  assert.notDeepEqual(after.bands, before.bands);
  assert.ok(sameRuns(before, after));
  p.clips[1].in = ticks(1);
  assert.ok(!sameRuns(before, playbackModel(p, url)));
  assert.ok(!sameRuns(null, after));
});

test("rapid seeks refine sooner only when all visible videos have preview copies", () => {
  const sources = [{ id: "camera", stillUrl: "original" }, { id: "screen" }];
  assert.equal(scrubRestMs(["camera"], sources), 45);
  assert.equal(scrubRestMs(["camera", "screen"], sources), 120);
  assert.equal(scrubRestMs(["missing"], sources), 120);
  assert.equal(scrubRestMs([], sources), 120);
});

import { VideoSourceReader } from "../apps/desktop/renderer/engine/source-pool";

test("resuming on a scrub keyframe starts continuous decode and leaves idle sources alone", () => {
  const segment = {runId:"r",sourceId:"s",from:100000,to:600000,at:0,until:500000};
  let resets = 0;
  // Exercise the actual reader plan transition without opening a native codec.
  const reader = Object.assign(Object.create(VideoSourceReader.prototype), {
    plan: [{...segment, keyOnly:true, fed:true}], frames:[], epoch:0, kick(){},
    lanes:[{tags:new Map(),fedAt:new Map(),colourWait:[],alphaWait:[],
      decoder:{state:"configured", reset(){resets++},configure(){}}}],
  });
  reader.setPlan([segment]);
  assert.equal(reader.plan[0].keyOnly, undefined);
  assert.equal(reader.plan[0].fed, false);
  reader.reset([]);
  const idle = resets;
  reader.reset([]);
  assert.equal(resets, idle);
  reader.lanes[0].tags.set(1000, [[]]);
  reader.reset([]);
  assert.ok(resets > idle, "an in-flight frame still requires a reset");
  assert.equal(reader.lanes[0].tags.size, 0);
});

test("the preview falls back to software decoding when the video chip refuses a file", async () => {
  for (const [accepts, choice, works] of [
    [["prefer-hardware", "no-preference"], "prefer-hardware", true],
    [["no-preference"], "no-preference", true],
    [[], "no-preference", false],
  ] as const) {
    const config: VideoDecoderConfig = { codec: "avc1.64001f" };
    assert.equal(await chooseDecoder(config, async c => (accepts as readonly string[]).includes(c.hardwareAcceleration!)), works);
    assert.equal(config.hardwareAcceleration, choice);
  }
});
