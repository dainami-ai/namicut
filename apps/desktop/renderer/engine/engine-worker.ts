/// <reference lib="webworker" />
import { CLOCK, LAYER, playbackAnchor, playbackTime, type EngineCommand, type EngineEvent, type EngineStats, type PlaybackModel, type ProbeRow, type VideoRun } from "./contract";
import { Compositor, type DrawLayer } from "./compositor";
import { LayerStore } from "./layer-store";
import { alphaFrame, frameCount, UnsupportedSource, VideoSourceReader } from "./source-pool";
import { LayerCadence, scrubRestMs, lookahead, runSourceTime, sameRuns, type Segment } from "./scheduler";
import { AudioFeeder } from "./audio-feeder";
import { bandOfLane } from "../../../../packages/project-core/playback-model";

/**
 * The engine worker: one player for the whole timeline. Reads and decodes every video source (one decoder per
 * file), keeps frames ready ahead across cuts, writes sound into the rings for the worklet, and on every display
 * frame draws the frame for the sound clock.
 */
const post = (e: EngineEvent) => (self as unknown as Worker).postMessage(e);

/** Decode this far ahead while playing (timeline µs, times the rate). */
const HORIZON = 1_000_000;
/** The frame drawn now reaches the screen about one display frame later. */
const PRESENT_LEAD = 16_000;
/** Paused: wait this long for every layer's frame before drawing what there is. */
const COMPLETE_WAIT = 400;
/** Paused edit: keep the old picture up this long at most while the new one is prepared. */
const EDIT_WAIT = 1500;
/** Dragging the playhead: no new position for this long = the pointer rests, decode the exact frame. */
let scrubRest = 120;
/** Dragging: a nearest decoded frame this close (source µs) shows instead of asking for a keyframe. */
const SCRUB_NEAR = 500_000;

let model: PlaybackModel | null = null;
/** One compositor per band canvas (bottom = 0). */
const compositors: (Compositor | null)[] = [];
const table = new LayerStore();
/** Paused drags/crops: lane id → record drawn instead of the table's. */
const overrides = new Map<string, Float32Array>();
/** Images by URL: decoded once, kept while the table uses them. */
const images = new Map<string, ImageBitmap | "loading" | "failed">();
/** Something besides the frames changed (table, size, override): draw again. */
let dirty = false;
let clock: Float64Array | null = null;
let feeder: AudioFeeder | null = null;
const readers = new Map<string, VideoSourceReader>();
/** Paused on a preview copy: the original of each source, for one sharp exact frame (spec 4.6). */
const stills = new Map<string, VideoSourceReader>();
/** The paused time the stills were asked for (-1 none), and the seek whose still was reported. */
let stillTarget = -1;
let stillPosted = -1;
/** Dragging the playhead: show the nearest frame at once, refine when the pointer rests. */
let scrubbing = false;
let lastSeekAt = 0;
/** The last keyframe-only request while dragging (one in flight at a time, newest position wins). */
let keyAsk = { at: 0, time: -1 };
/** Lanes bottom to top and their runs. */
let lanes: { id: string; runs: VideoRun[] }[] = [];
const cadence = new LayerCadence();
let playing = false;
let preparing = 0;
let rate = 1;
/** Paused: the time to show. */
let target = 0;
let targetSince = 0;
let seekId = 0;
let landed = -1;
let lastPlan = 0;
/**
 * Paused edit (ChatCut's preparing → awaiting-frame → ready): when the model changed (0 = no edit waiting). Until
 * every layer's new frame is decoded and the table part under the playhead is the new one, nothing is drawn, so the
 * old picture stays on the canvas.
 */
let editSince = 0;
let lastDrawn: (VideoFrame | ImageBitmap | null | "hold")[] = [];
let records = new Float32Array(0);
let lastRecords = new Float32Array(0);
let size = { width: 0, height: 0 };
let probe = false;
let probeRows: ProbeRow[] = [];
let lastProbeSend = 0;
const errors = new Set<string>();
/** Waiting for an exact paused frame (review captures). */
let shownAsks: { time: number; id: number }[] = [];
const stats = () => ({ presented: 0, dropped: 0, repeated: 0, blank: 0, decodeMsAvg: 0, decodeMsMax: 0, queueDepthMin: Infinity, avOffsetMs: 0, framesHeld: 0, framesHeldMax: 0, underruns: 0, seeks: 0, decoderResets: 0, pausedDraws: 0, pausedIncomplete: 0 });
let s: EngineStats = stats();
let avSum = 0;

let smooth = playbackAnchor(0);
function clockTime(now: number, lead = 0) {
  return clock ? playbackTime(clock, smooth, now, lead) : target;
}

function setModel(next: PlaybackModel) {
  const before = model;
  cadence.reset();
  model = next;
  const ids = new Set(next.videoRuns.map((r) => r.sourceId));
  for (const [id, r] of readers) {
    const src = next.sources.find((x) => x.id === id);
    if (!ids.has(id) || !src || src.url !== r.url) { r.dispose(); readers.delete(id); errors.delete(id); }
  }
  for (const [id, r] of stills) {
    const src = next.sources.find((x) => x.id === id);
    if (!ids.has(id) || src?.stillUrl !== r.url) { r.dispose(); stills.delete(id); }
  }
  stillTarget = -1;
  for (const id of ids) if (!readers.has(id)) {
    const src = next.sources.find((x) => x.id === id);
    if (!src) continue;
    const r = new VideoSourceReader(id, src.url, () => {});
    r.ready.catch((e) => { if (!errors.has(id)) { errors.add(id); post({ type: "error", message: String(e?.message || e), sourceId: id, unsupported: e instanceof UnsupportedSource }); } });
    readers.set(id, r);
  }
  const order = next.bands.flat();
  // Held pictures and records are per place in the lane list: after a lane is shown, hidden or moved, a place may
  // belong to another lane, so nothing is held over (kept frames draw at once; others when decoded).
  if (lanes.map((l) => l.id).join("\n") !== order.join("\n")) { lastDrawn = []; lastRecords = new Float32Array(0); }
  lanes = order.map((id) => ({ id, runs: next.videoRuns.filter((r) => r.laneId === id).sort((a, b) => a.start - b.start) }));
  for (const r of next.videoRuns) if (!order.includes(r.laneId) && !lanes.some((l) => l.id === r.laneId)) lanes.push({ id: r.laneId, runs: next.videoRuns.filter((x) => x.laneId === r.laneId) });
  // Mask files play on lanes of their own ("<lane>#mask", not drawn): their frames shape the lane's picture.
  const index = new Map(lanes.map((l, i) => [l.id, i]));
  maskLaneOf = lanes.map((l) => index.get(l.id + "#mask") ?? -1);
  const urls = new Map(next.sources.map((x) => [x.id, x.url]));
  feeder?.setModel(next.key, next.audioRuns, urls);
  // Playing: a lane shown, hidden or moved to another band keeps the frames of every run that did not move.
  if (playing || preparing) return replan(playing ? clockTime(performance.now()) : target, !sameRuns(before, next));
  // Paused: the frames already decoded are still the file's frames; when every layer at the playhead has its exact
  // one, keep the decoders (a trim elsewhere, a move, a layout change), else decode from the keyframe.
  editSince = performance.now();
  const ready = layersAt(target).every((l) => !l.wanted || (l.frame && l.fresh));
  replan(target, !ready);
}

/** Tell every reader what to decode next. `reset`: a jump, throw away what they hold. */
function replan(time: number, reset: boolean) {
  if (!model) return;
  // Paused: only the runs at the playhead (each decodes on through its own run for frame steps); the run after
  // the next cut would take the hardware decoder from the exact frame the user is waiting for.
  const plan = lookahead(model.videoRuns, time, (playing || preparing ? HORIZON * rate : 1));
  for (const [id, r] of readers) {
    const segs: Segment[] = plan.get(id) ?? [];
    if (reset) r.reset(segs); else r.setPlan(segs);
  }
  lastPlan = performance.now();
}

type Layer = { frame: VideoFrame | null; fresh: boolean; wanted: boolean; reader?: VideoSourceReader; run?: VideoRun; src: number; still?: boolean; near?: boolean };
function layersAt(time: number) {
  const out: Layer[] = [];
  const paused = !playing && !preparing;
  for (const lane of lanes) {
    const run = lane.runs.find((r) => time >= r.start && time < r.end);
    if (!run) { out.push({ frame: null, fresh: true, wanted: false, src: 0 }); continue; }
    const reader = readers.get(run.sourceId);
    const src = runSourceTime(run, time);
    const got = reader?.frameFor(run.id, src);
    const layer: Layer = { frame: got?.held?.frame ?? null, fresh: !!got?.fresh, wanted: !!reader && !reader.error, reader, run, src };
    if (paused && !scrubbing && time === stillTarget) {
      // The sharp original replaces the copy's frame once its exact frame is decoded.
      const still = stills.get(run.sourceId)?.frameFor(run.id, src);
      if (still?.held && still.fresh) Object.assign(layer, { frame: still.held.frame, fresh: true, still: true });
    }
    if (paused && scrubbing && reader && !(layer.frame && layer.fresh)) {
      const near = reader.nearest(run.id, src);
      if (near && Math.abs(near.timestamp - src) <= SCRUB_NEAR) Object.assign(layer, { frame: near.frame, near: true });
    }
    out.push(layer);
  }
  return out;
}

/** Full frame, contain: a lane whose table part has not arrived yet and that showed nothing before. */
function fallbackRecord(out: Float32Array, o: number, w = 0, h = 0) {
  const W = model?.width || 1920, H = model?.height || 1080;
  const s = w && h ? Math.min(W / w, H / h) : 1, iw = w ? w * s : W, ih = h ? h * s : H;
  out.fill(0, o, o + LAYER.STRIDE);
  out[o + LAYER.key] = 1;
  out[o + LAYER.opacity] = 1;
  out.set([0, 0, W, H], o + LAYER.box);
  out.set([0, 0, W, H], o + LAYER.content);
  out.set([(W - iw) / 2, (H - ih) / 2, iw, ih], o + LAYER.image);
  out.set([-1e7, -1e7, 1e7, 1e7], o + LAYER.clip);
}

function image(url: string): ImageBitmap | null {
  const got = images.get(url);
  if (got === undefined) {
    images.set(url, "loading");
    fetch(url).then((r) => r.blob()).then((b) => createImageBitmap(b, { premultiplyAlpha: "premultiply" }))
      .then((bmp) => { images.set(url, bmp); dirty = true; })
      .catch(() => images.set(url, "failed"));
    return null;
  }
  return typeof got === "object" ? got : null;
}

/** Where each lane's picture goes at `time`, into `records`. */
let sampledTime = 0;
function sampleLayers(time: number, layers: ReturnType<typeof layersAt>) {
  sampledTime = time;
  const S = LAYER.STRIDE;
  if (records.length !== lanes.length * S) records = new Float32Array(lanes.length * S);
  lanes.forEach((lane, i) => {
    const o = i * S, override = !playing ? overrides.get(lane.id) : undefined;
    if (override) {
      // Where it is dragged to; which clip and picture stay the table's.
      const known = table.sample(lane.id, time, records, o) && records[o + LAYER.key];
      const key = known ? records[o + LAYER.key] : 1, picture = known ? records[o + LAYER.picture] : 0;
      records.set(override, o);
      records[o + LAYER.key] = key;
      records[o + LAYER.picture] = picture;
    } else if (!table.sample(lane.id, time, records, o)) {
      if (lastRecords.length === records.length && lastRecords[o + LAYER.key]) records.set(lastRecords.subarray(o, o + S), o);
      else {
        const src = layers[i].run && model?.sources.find((x) => x.id === layers[i].run!.sourceId);
        fallbackRecord(records, o, src?.width, src?.height);
      }
    }
  });
}

/** QA probe: the frame number drawn by layer `lane` (counted over all bands), read from its band's canvas. */
function readProbe(lane: number) {
  const at = model && bandOfLane(model.bands, lane);
  return at ? compositors[at.band]?.readFrameNumber(at.index) : undefined;
}

/** Lanes showing a see-through file, and the clip (run) each lane's new frame belongs to (set with the frames they draw). */
let seeThrough: boolean[] = [];
let runIds: (string | undefined)[] = [];
/** Per lane: the index of its mask file lane, or −1. */
let maskLaneOf: number[] = [];
let maskReport = "";
let shaderReport = "[]";
function draw(frames: (VideoFrame | ImageBitmap | null | "hold")[]) {
  if (!model) return;
  let i = 0;
  // A see-through frame draws with its alpha frame; a held one, or one whose alpha is late, keeps the last alpha.
  const alphaOf = (f: (typeof frames)[number], k: number) =>
    !seeThrough[k] || !f ? null : f instanceof VideoFrame ? alphaFrame(f) ?? "hold" : f === "hold" ? "hold" : null;
  // A mask file's frame: its alpha (see-through file) or its picture (black-and-white file).
  const maskOf = (k: number): Pick<DrawLayer, "mask" | "maskKind"> => {
    const m = maskLaneOf[k], f = m >= 0 ? frames[m] : null;
    if (!f || f instanceof ImageBitmap) return { mask: null };
    if (f === "hold") return { mask: "hold", maskKind: seeThrough[m] ? 1 : 2 };
    return seeThrough[m] ? { mask: alphaFrame(f) ?? "hold", maskKind: 1 } : { mask: f, maskKind: 2 };
  };
  model.bands.forEach((band, b) => {
    const c = compositors[b];
    const layers: DrawLayer[] = band.map(() => {
      const k = i++, o = k * LAYER.STRIDE, set = records[o + LAYER.maskSet];
      return { record: records, offset: o, picture: frames[k], alpha: alphaOf(frames[k], k), run: runIds[k], maskSet: set ? table.maskSets[set - 1] : null, ...maskOf(k),
        prior: records[o + LAYER.custom] ? table.prior(lanes[k].id, sampledTime) : undefined,
        custom: records[o + LAYER.custom] ? table.customs[records[o + LAYER.custom] - 1] : undefined };
    });
    c?.draw(layers);
  });
  const errors = compositors.flatMap((c) => c ? [...c.shaderErrors.values()] : []);
  const report = JSON.stringify(errors);
  if (report !== shaderReport) { shaderReport = report; post({ type: "shaderErrors", errors: [...new Set(errors)] }); }
}

/** Tells the editor which mask files can't be read or have no frame yet (the clip shows without them). */
function reportMasks(layers: ReturnType<typeof layersAt>, now: number) {
  const failed = new Set<string>(), waiting = new Set<string>();
  lanes.forEach((lane, k) => {
    if (!lane.id.endsWith("#mask")) return;
    const l = layers[k];
    if (!l?.run) return;
    if (!l.reader || l.reader.error) failed.add(l.run.sourceId);
    else if (!l.frame && (playing || now - targetSince > 1000)) waiting.add(l.run.sourceId);
  });
  const report = JSON.stringify([[...failed], [...waiting]]);
  if (report !== maskReport) { maskReport = report; post({ type: "maskFiles", failed: [...failed], waiting: [...waiting] }); }
}

/** Paused and the copy's frame is up: decode the one exact frame from each original (sharp still). */
function planStills() {
  if (!model || stillTarget === target) return;
  stillTarget = target;
  const want = new Map<string, Segment[]>();
  for (const lane of lanes) {
    const run = lane.runs.find((r) => target >= r.start && target < r.end);
    const url = run && model.sources.find((x) => x.id === run.sourceId)?.stillUrl;
    if (!run || !url) continue;
    const src = runSourceTime(run, target);
    const list = want.get(run.sourceId) ?? [];
    list.push({ runId: run.id, sourceId: run.sourceId, from: src, to: src + 1, at: target, until: target + 1 });
    want.set(run.sourceId, list);
  }
  for (const [id, segs] of want) {
    let r = stills.get(id);
    if (!r) { r = new VideoSourceReader(id, model.sources.find((x) => x.id === id)!.stillUrl!, () => {}); stills.set(id, r); }
    r.reset(segs);
  }
  for (const [id, r] of stills) if (!want.has(id)) r.reset([]);
}
function dropStills() {
  stillTarget = -1;
  for (const r of stills.values()) r.reset([]);
}

/** Dragging: decode only the keyframe at each position, one request at a time, the newest position wins. */
function askKeyframes(now: number) {
  if (!model || keyAsk.time === target) return;
  // The last keyframe is still decoding: let it land first (else every move would cancel the one before).
  if (now - keyAsk.at < 150 && [...readers.values()].some((r) => r.busy)) return;
  keyAsk = { at: now, time: target };
  const plan = lookahead(model.videoRuns, target, 1);
  for (const [id, r] of readers) r.reset((plan.get(id) ?? []).map((seg) => ({ ...seg, keyOnly: true })));
  lastPlan = now;
}

function steadyPlayback(layers: Layer[]) {
  const active = layers.filter((l): l is Layer & { run: VideoRun } => !!l.run);
  if (rate !== 1 || !active.length || active[0].run.laneId.endsWith("#mask") ||
      active.some(l => !l.wanted || !l.fresh || !l.frame || !l.reader)) {
    cadence.reset();
    return;
  }
  const frames = cadence.select(active.map(l => ({ run: l.run, src: l.src, frame: l.frame! })), (i, stamp) => {
    const l = active[i], got = l.reader!.frameFor(l.run.id, stamp);
    return got.fresh ? got.held?.frame : undefined;
  });
  frames?.forEach((frame, i) => { active[i].frame = frame; });
}

function present(now: number) {
  if (!model || !compositors[0]) return;
  const time = Math.max(0, Math.min(model.duration - 1, playing ? clockTime(now, PRESENT_LEAD * rate) : target));
  if (!playing && !preparing && scrubbing) {
    if (now - lastSeekAt > scrubRest) {
      // The pointer rests: the exact frame.
      scrubbing = false;
      keyAsk = { at: 0, time: -1 };
      targetSince = now;
      const ready = layersAt(target).every((l) => !l.wanted || (l.frame && l.fresh));
      replan(target, !ready);
    } else {
      const missing = layersAt(target).some((l) => l.wanted && !(l.frame && (l.fresh || l.near)));
      if (missing) askKeyframes(now);
    }
  }
  if (playing && now - lastPlan > 100) replan(time, false);
  if (playing) for (const r of readers.values()) r.showing(time);
  if (playing || preparing) feeder?.service(clock ? Math.max(target, clock[CLOCK.position]) : time);
  const layers = layersAt(time);
  if (playing) steadyPlayback(layers);
  sampleLayers(time, layers);
  seeThrough = layers.map((l) => !!l.reader?.hasAlpha);
  runIds = layers.map((l) => l.run?.id);
  if (maskLaneOf.some((m) => m >= 0)) reportMasks(layers, now);
  // Never blank: a layer whose next frame is not decoded yet keeps its last picture (a short hold, counted as dropped).
  const frames: (VideoFrame | ImageBitmap | null | "hold")[] = layers.map((l, i) => {
    const pic = records[i * LAYER.STRIDE + LAYER.picture];
    if (pic) { const url = table.images[pic - 1]; return url ? image(url) : null; }
    return l.frame ?? (l.wanted && lastDrawn[i] ? "hold" : null);
  });
  const moved = records.length !== lastRecords.length || records.some((v, k) => v !== lastRecords[k]);
  const changed = dirty || moved || frames.some((f, i) => f !== lastDrawn[i]) || frames.length !== lastDrawn.length;
  const complete = layers.every((l) => !l.wanted || (l.frame && (l.fresh || playing)));
  const paused = !playing && !preparing;
  // After an edit: wait for all new frames and the new table part; a seek or drag ends the wait.
  if (editSince && (!paused || scrubbing || targetSince > editSince)) editSince = 0;
  const editReady = !editSince || (complete && table.covers(time));
  const late = editSince ? now - editSince > EDIT_WAIT : now - targetSince > COMPLETE_WAIT;
  if (changed && (playing || (editReady && (complete || scrubbing)) || late)) {
    if (paused) { s.pausedDraws++; if (!complete) s.pausedIncomplete++; }
    editSince = 0;
    draw(frames);
    dirty = false;
    lastDrawn = frames;
    if (lastRecords.length !== records.length) lastRecords = new Float32Array(records.length);
    lastRecords.set(records);
    if (playing) {
      s.presented++;
      if (layers.some((l) => l.wanted && ((l.frame && !l.fresh) || (!l.frame && frames.includes("hold"))))) s.dropped++;
      if (layers.some((l, i) => l.wanted && !l.frame && frames[i] !== "hold")) s.blank++;
      const bottom = layers.find((l) => l.frame && l.run);
      if (bottom?.frame && bottom.run) {
        const shownAt = bottom.run.start + (bottom.frame.timestamp - bottom.run.in) / bottom.run.speed;
        avSum += (shownAt - time) / 1000;
        s.avOffsetMs = avSum / s.presented;
      }
      if (probe) {
        const lane = frames.findIndex((f) => f);
        const r = readProbe(lane) ?? { n: -1, flash: false };
        probeRows.push({ t: Math.round(time), n: r.n, flash: r.flash, wall: performance.timeOrigin + now + PRESENT_LEAD / 1000, playing, late: performance.now() - now });
      }
    } else {
      const read = probe ? readProbe(Math.max(0, frames.findIndex((f) => f))) : undefined, n = read?.n;
      if (read) probeRows.push({ t: target, n: read.n, flash: read.flash, wall: performance.timeOrigin + now, playing: false });
      if (scrubbing) post({ type: "presented", time: target, key: model.key, playing: false, kind: "scrub", n });
      if (layers.some((l) => l.still) && stillPosted !== seekId) {
        stillPosted = seekId;
        post({ type: "presented", time: target, key: model.key, playing: false, kind: "still", n });
      }
    }
  } else if (playing) {
    s.repeated++;
    // Hand the screen a frame on every refresh while playing, even an unchanged one (redrawn from the textures, no
    // upload). A canvas that skips a refresh drops out of Chromium's frame timing: its next frame lands a refresh late
    // and the one after replaces it before it is shown (1.5×: 1 frame in 8 never reached the screen).
    if (lastDrawn.length) draw(lastDrawn.map((f) => (f ? "hold" : null)));
  }
  // Paused: the exact frame of every layer is on the stage (just drawn, or already there after a drag).
  if (!playing && !preparing && !scrubbing && landed !== seekId && complete && frames.every((f, i) => f === lastDrawn[i])) {
    landed = seekId;
    const n = probe ? readProbe(Math.max(0, frames.findIndex((f) => f)))?.n : undefined;
    post({ type: "presented", time: target, key: model.key, playing: false, kind: "exact", n });
  }
  if (playing) {
    for (const l of layers) if (l.reader && l.run) l.reader.release(l.run.id, l.src);
    post({ type: "presented", time: Math.round(time), key: model.key, playing: true });
  }
  // Let preview copies answer repeated seeks before competing for the
  // decoder with a full-resolution still that would immediately be discarded.
  if (!playing && !preparing && !scrubbing && landed === seekId && now - lastSeekAt >= 100) planStills();
  // Review captures: the exact frame of every layer for the latest model is on the canvas.
  if (shownAsks.length && paused && !scrubbing && !editSince && !dirty && complete && table.covers(target) && frames.every((f, i) => f === lastDrawn[i])) {
    for (const a of shownAsks.filter((a) => a.time === target)) post({ type: "shown", id: a.id });
    shownAsks = shownAsks.filter((a) => a.time !== target);
  }
  s.framesHeld = frameCount.held;
  s.framesHeldMax = frameCount.max;
  if (probe && probeRows.length && now - lastProbeSend > 500) { post({ type: "probe", rows: probeRows }); probeRows = []; lastProbeSend = now; }
}

/** The last draw error posted: the loop runs every display frame, so the same error is sent once. */
let loopError = "";
function loop(now: number) {
  try { present(now); loopError = ""; } catch (e) {
    const message = String((e as Error)?.message || e);
    if (message !== loopError) post({ type: "error", message });
    loopError = message;
  }
  requestAnimationFrame(loop);
}

async function prepare(time: number, r: number) {
  // A short pause to annotate often leaves the exact frame decoded. Keep
  // that run and its decoder, but rebuild on a jump or an incomplete seek.
  const resume = !playing && !preparing && !scrubbing && target === time;
  const id = ++preparing;
  scrubbing = false;
  dropStills();
  rate = r;
  target = time;
  feeder?.clear();
  const ready = resume && layersAt(time).every((l) => !l.wanted || (l.frame && l.fresh));
  replan(time, !ready);
  const started = performance.now();
  while (id === preparing && performance.now() - started < 3000) {
    feeder?.service(time);
    const audioReady = !feeder || feeder.filled(time, 250_000);
    const layers = layersAt(time);
    const videoReady = layers.every((l) => !l.wanted || l.frame);
    if (audioReady && videoReady) break;
    await new Promise((res) => setTimeout(res, 10));
  }
  if (id !== preparing) return;
  preparing = 0;
  post({ type: "prepared", time, key: model?.key ?? 0 });
}

/** GPU context lost: wait this long for Chromium to give it back before saying the player stopped. */
const RESTORE_WAIT = 3000;
function attach(band: number, canvas: OffscreenCanvas, watch = true) {
  let c: Compositor;
  try { c = new Compositor(canvas); } catch (e) {
    compositors[band] = null;
    return void post({ type: "error", message: String((e as Error)?.message || e), fatal: true });
  }
  if (model) c.project = { width: model.width, height: model.height };
  if (size.width) c.resize(size.width, size.height);
  compositors[band] = c;
  lastDrawn = [];
  dirty = true;
  if (!watch) return;
  // A lost context comes back on its own most of the time (GPU reset, driver update); then the compositor is
  // rebuilt on the same canvas. Not back in time: the preview shows why instead of a black picture.
  let lost: ReturnType<typeof setTimeout> | undefined;
  canvas.addEventListener("webglcontextlost", (e) => {
    e.preventDefault();
    compositors[band] = null;
    clearTimeout(lost);
    lost = setTimeout(() => post({ type: "error", message: "the graphics card stopped drawing (GPU context lost)", fatal: true }), RESTORE_WAIT);
  });
  canvas.addEventListener("webglcontextrestored", () => {
    clearTimeout(lost);
    attach(band, canvas, false);
    post({ type: "restored" });
  });
}

self.onmessage = (e: MessageEvent<EngineCommand>) => {
  const m = e.data;
  switch (m.type) {
    case "init":
      clock = new Float64Array(m.clock);
      feeder = new AudioFeeder(m.audio);
      m.canvases.forEach((c, b) => attach(b, c));
      requestAnimationFrame(loop);
      break;
    case "canvas": attach(m.band, m.canvas); break;
    case "model":
      setModel(m.model);
      for (const c of compositors) if (c) c.project = { width: m.model.width, height: m.model.height };
      dirty = true;
      break;
    case "layers": {
      const was = table.gen, fresh = table.add(m.chunk);
      // Drop images the table no longer uses.
      if (table.gen !== was) for (const [url, bmp] of images) if (!table.images.includes(url)) { if (typeof bmp === "object") bmp.close(); images.delete(url); }
      if (fresh && !playing && table.covers(target)) dirty = true;
      break;
    }
    case "override":
      if (m.record) overrides.set(m.laneId, m.record); else overrides.delete(m.laneId);
      dirty = true;
      break;
    case "size":
      size = { width: m.width, height: m.height };
      for (const c of compositors) c?.resize(m.width, m.height);
      lastDrawn = [];
      dirty = true;
      break;
    case "prepare": void prepare(m.time, m.rate); break;
    case "play": cadence.reset(); playing = true; smooth = playbackAnchor(target); break;
    case "pause":
      if (playing) target = Math.round(clockTime(performance.now()));
      playing = false;
      preparing = 0;
      break;
    case "seek": {
      if (playing) break;
      preparing = 0;
      const jump = Math.abs(m.time - target) > 1;
      const now = performance.now();
      if (!jump) {
        if (scrubbing && m.exact) {
          scrubbing = false;
          keyAsk = { at: 0, time: -1 };
          replan(target, true);
        } else if (!scrubbing) replan(target, false);
        break;
      }
      target = m.time;
      targetSince = now;
      seekId++;
      s.seeks++;
      scrubbing = m.scrubbing;
      lastSeekAt = now;
      // Ready already (a step inside what is decoded)? Else decode from the keyframe; dragging: the keyframe only.
      const layers = layersAt(target);
      if (scrubbing) scrubRest = scrubRestMs(layers.flatMap(l => l.wanted && l.run ? [l.run.sourceId] : []), model?.sources ?? []);
      const ready = layers.every((l) => !l.wanted || (l.frame && l.fresh));
      if (ready) replan(target, false);
      else if (scrubbing) askKeyframes(now);
      else replan(target, true);
      break;
    }
    case "whenShown": shownAsks.push({ time: m.time, id: m.id }); break;
    case "stats":
      if (m.reset) { s = stats(); avSum = 0; frameCount.resets = 0; frameCount.max = frameCount.held; frameCount.decodeMax = 0; frameCount.decodeMs = 0; frameCount.decoded = 0; if (clock) clock[CLOCK.underruns] = 0; }
      s.decodeMsAvg = frameCount.decoded ? frameCount.decodeMs / frameCount.decoded : 0;
      s.decodeMsMax = frameCount.decodeMax;
      s.decoderResets = frameCount.resets;
      s.underruns = clock ? clock[CLOCK.underruns] : 0;
      post({ type: "stats", stats: { ...s, queueDepthMin: Number.isFinite(s.queueDepthMin) ? s.queueDepthMin : 0 } });
      break;
    case "probe": probe = m.on; probeRows = []; break;
    case "dispose":
      for (const r of readers.values()) r.dispose();
      readers.clear();
      feeder?.dispose();
      close();
      break;
  }
};
