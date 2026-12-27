import { ALL_FORMATS, EncodedPacketSink, Input, UrlSource, type EncodedPacket, type InputVideoTrack } from "mediabunny";
import { canRunOn, frameCap, pickFrame, PICK_SLACK, SPARE_FRAMES, type Segment } from "./scheduler";

export type Held = { frame: VideoFrame; timestamp: number; runId: string };

/** Packets fed past a segment's end, so B-frames shown just before the end still come out (source µs). */
const FEED_PAST = 200_000;
/** Kept frames the playing decoder may have inside it on top of its queue (keeps the hardware pipeline busy). */
const IN_FLIGHT = 4;

/** Decoded-frame counters shared by all sources (stats). */
export const frameCount = { held: 0, max: 0, decodeMs: 0, decodeMax: 0, decoded: 0, resets: 0 };
const track = (d: number) => { frameCount.held += d; frameCount.max = Math.max(frameCount.max, frameCount.held); };
/** The alpha frame decoded with a colour frame (see-through video). Closed together with it. */
const alphaOf = new WeakMap<VideoFrame, VideoFrame>();
export const alphaFrame = (f: VideoFrame) => alphaOf.get(f);
const close = (f: VideoFrame) => {
  f.close(); track(-1);
  const a = alphaOf.get(f);
  if (a) { a.close(); track(-1); alphaOf.delete(f); }
};

/**
 * Pairs a decoder's colour frames with its alpha frames (both in presentation order) by timestamp. A colour frame
 * whose alpha never comes (a later alpha frame is out, or nothing more is coming) pairs with none: the compositor
 * then keeps the last alpha it drew. Alpha frames older than every waiting colour frame are `unused` (close them).
 */
export function pairAlpha<C extends { timestamp: number }, A extends { timestamp: number }>(colour: C[], alpha: A[], nothingComing: boolean) {
  const pairs: { colour: C; alpha?: A }[] = [], unused: A[] = [];
  let i = 0, j = 0;
  for (; i < colour.length; i++) {
    const c = colour[i];
    while (j < alpha.length && alpha[j].timestamp < c.timestamp) unused.push(alpha[j++]);
    if (j < alpha.length && alpha[j].timestamp === c.timestamp) pairs.push({ colour: c, alpha: alpha[j++] });
    else if (j < alpha.length || nothingComing) pairs.push({ colour: c });
    else break;
  }
  return { pairs, colour: colour.slice(i), alpha: alpha.slice(j), unused };
}

type Plan = Segment & {
  lead?: VideoFrame;
  fed: boolean;
  /** Which decoder makes it (0 or 1); undefined until assigned. */
  lane?: number;
  /** Made by running on from `after` on the same decoder, without a seek. */
  runOn?: boolean;
  after?: Plan;
};

/** One decoder of a source and where it is feeding. */
type Lane = {
  index: number;
  decoder?: VideoDecoder;
  sink?: EncodedPacketSink;
  cursor?: { seg: Plan; packet: EncodedPacket | null; count: number };
  /** Fed chunks by timestamp: the segments each one's frame may belong to (oldest feed first). */
  tags: Map<number, Plan[][]>;
  fedAt: Map<number, number>;
  running: boolean;
  flushing: boolean;
  wake?: () => void;
  /** See-through sources: the decoder of the alpha side data, frames waiting for their pair, alpha chunks in it. */
  alpha?: VideoDecoder;
  alphaKey: boolean;
  alphaPending: number;
  colourWait: VideoFrame[];
  alphaWait: VideoFrame[];
};

/** The reason a source cannot play (codec not supported by the decoder). */
export class UnsupportedSource extends Error {}

/**
 * Uses the video chip when it takes this file, else the software decoder (many Windows PCs and all remote desktops
 * refuse "prefer-hardware"). Leaves the working choice in `config`; false when neither can play it.
 */
export async function chooseDecoder(config: VideoDecoderConfig, supported: (config: VideoDecoderConfig) => Promise<boolean>) {
  for (const choice of ["prefer-hardware", "no-preference"] as const) {
    config.hardwareAcceleration = choice;
    if (await supported(config)) return true;
  }
  return false;
}

/**
 * One video file: one demuxer and at most TWO hardware decoders, shared by every run that shows this file. The
 * scheduler lists the segments to decode in timeline order. A segment that the playing decoder can reach by just
 * decoding on (a short forward jump with no keyframe between) stays on that decoder; any other one (a backward
 * jump, or forward past a keyframe) goes to the other decoder, which seeks to it ahead of time, so the first
 * frame after a jump cut inside a long-GOP file is ready when the cut comes. When the cut passes, that decoder
 * is the playing one ("promoted") and the first one takes the next jump.
 */
export class VideoSourceReader {
  private input: Input;
  private video?: InputVideoTrack;
  private keys?: EncodedPacketSink;
  private config?: VideoDecoderConfig;
  readonly ready: Promise<void>;
  private frames: Held[] = [];
  private plan: Plan[] = [];
  private lanes: Lane[] = [0, 1].map((index) => ({ index, tags: new Map(), fedAt: new Map(), running: false, flushing: false,
    alphaKey: false, alphaPending: 0, colourWait: [], alphaWait: [] }));
  private assigning?: Promise<void>;
  private disposed = false;
  private epoch = 0;
  private time = 0;
  cap = 16;
  error = "";
  /** The decoder can't play this codec: the editor plays the preview copy instead. */
  unsupported = false;
  width = 0;
  height = 0;
  /** The file may hold see-through frames (VP9 alpha side data): each decoder gets an alpha decoder too. */
  hasAlpha = false;
  /** NAL length size of AVC/HEVC packets (0: other codecs, nothing is skipped). */
  private nalSize = 0;
  private hevc = false;
  /** Frames skipped before in-points because nothing refers to them (QA). */
  skipped = 0;
  /** Decoders opened so far (QA). */
  decoders = 0;
  constructor(readonly id: string, readonly url: string, private onFrame: () => void) {
    this.input = new Input({ source: new UrlSource(url), formats: ALL_FORMATS });
    this.ready = this.open();
    this.ready.catch(() => {});
  }
  private async open() {
    const video = (await this.input.getPrimaryVideoTrack()) as InputVideoTrack | null;
    if (!video) throw new Error("No picture in this file");
    const config = await video.getDecoderConfig();
    if (!config) throw new UnsupportedSource(`Can't decode ${video.codec ?? "this codec"}`);
    if (!(await chooseDecoder(config, async (c) => !!(await VideoDecoder.isConfigSupported(c)).supported)))
      throw new UnsupportedSource(`Unsupported codec ${config.codec}`);
    this.width = video.displayWidth;
    this.height = video.displayHeight;
    this.cap = frameCap(this.width, this.height);
    this.hasAlpha = await video.canBeTransparent();
    this.video = video;
    this.keys = new EncodedPacketSink(video);
    this.config = config;
    const d = config.description;
    const box = !d ? undefined : ArrayBuffer.isView(d) ? new Uint8Array(d.buffer, d.byteOffset, d.byteLength) : new Uint8Array(d);
    if (box && /^avc[13]/.test(config.codec) && box.length > 4) this.nalSize = (box[4] & 3) + 1;
    else if (box && /^(hvc1|hev1)/.test(config.codec) && box.length > 21) { this.nalSize = (box[21] & 3) + 1; this.hevc = true; }
  }
  /** A frame no other frame refers to (H.264 nal_ref_idc 0; HEVC sub-layer non-reference): safe to skip. */
  private disposable(data: Uint8Array) {
    const size = this.nalSize;
    if (!size) return false;
    let at = 0, slices = 0;
    while (at + size < data.length) {
      let len = 0;
      for (let i = 0; i < size; i++) len = len * 256 + data[at + i];
      const h = data[at + size];
      if (this.hevc) {
        const type = (h >> 1) & 63;
        if (type < 32) { if (type > 14 || type % 2 === 1) return false; slices++; }
      } else {
        const type = h & 31;
        if (type === 1 || type === 5) { if ((h >> 5) & 3) return false; slices++; }
      }
      at += size + len;
    }
    return slices > 0;
  }
  private makeDecoder(lane: Lane) {
    lane.sink ??= new EncodedPacketSink(this.video!);
    lane.decoder = new VideoDecoder({
      output: (frame) => this.output(lane, frame),
      error: (e) => { this.error = String(e?.message || e); lane.decoder = undefined; },
    });
    lane.decoder.configure(this.config!);
    this.decoders++;
    this.closeAlpha(lane);
    if (this.hasAlpha) {
      lane.alpha = new VideoDecoder({
        output: (frame) => { track(1); lane.alphaPending--; lane.alphaWait.push(frame); this.pairUp(lane); },
        // No alpha from here on: the picture shows opaque rather than stopping.
        error: () => { lane.alpha = undefined; lane.alphaPending = 0; this.pairUp(lane); },
      });
      this.configureAlpha(lane);
    }
  }
  /** Alpha is full range whatever the colour track says; the override counts only with every field set. */
  private configureAlpha(lane: Lane) {
    lane.alpha!.configure({ ...this.config!, colorSpace: { fullRange: true, matrix: "bt709", primaries: "bt709", transfer: "bt709" } });
    lane.alphaKey = false;
    lane.alphaPending = 0;
  }
  /** Colour frames that have their alpha (or never will) go on as decoded frames. */
  private pairUp(lane: Lane, flushed = false) {
    const r = pairAlpha(lane.colourWait, lane.alphaWait, flushed || !lane.alpha || lane.alphaPending <= 0);
    lane.colourWait = r.colour;
    lane.alphaWait = r.alpha;
    for (const a of r.unused) { a.close(); track(-1); }
    for (const p of r.pairs) {
      if (p.alpha) alphaOf.set(p.colour, p.alpha);
      this.place(lane, p.colour);
    }
  }
  /** The alpha side data of a chunk just sent to the colour decoder, to the alpha decoder (from its first keyframe). */
  private feedAlpha(lane: Lane, packet: EncodedPacket) {
    const alpha = lane.alpha;
    if (!alpha || alpha.state !== "configured" || !packet.sideData.alpha?.length) return;
    if (!lane.alphaKey && packet.type !== "key") return;
    lane.alphaKey = true;
    alpha.decode(packet.alphaToEncodedVideoChunk(packet.type));
    lane.alphaPending++;
  }
  private closeAlpha(lane: Lane) {
    try { if (lane.alpha?.state !== "closed") lane.alpha?.close(); } catch {}
    lane.alpha = undefined;
  }
  /** Frames waiting for their pair are thrown away with the decoder's work (a seek or reset). */
  private dropWaiting(lane: Lane) {
    for (const f of [...lane.colourWait, ...lane.alphaWait]) { f.close(); track(-1); }
    lane.colourWait = [];
    lane.alphaWait = [];
  }
  /** Replace the plan. Segments for the same run keep their frames, decoder and progress. */
  setPlan(segments: Segment[]) {
    const old = this.plan;
    // A drag may land exactly on a keyframe. Its one-packet plan is already
    // exhausted, even though that picture was fresh enough to resume on.
    if (old.some(p => p.keyOnly && segments.some(s => s.runId === p.runId && !s.keyOnly)))
      return this.reset(segments);
    if (!old.length && !segments.length) return;
    const next: Plan[] = segments.map((s) => {
      const same = old.find((p) => p.runId === s.runId);
      if (same) { same.until = s.until; same.to = s.to; same.at = s.at; return same; }
      return { ...s, fed: false };
    });
    const keep = new Set(next);
    for (const p of old) if (!keep.has(p)) this.drop(p);
    this.plan = next;
    const runs = new Set(next.map((p) => p.runId));
    this.frames = this.frames.filter((h) => runs.has(h.runId) || (close(h.frame), false));
    this.kick();
  }
  /** Throw everything away (a seek): frames, decoder work, plan. */
  reset(segments: Segment[]) {
    // Distant jumps visit every reader. Don't reconfigure decoders on files
    // that already dropped their last plan and hold no frames.
    if (!segments.length && !this.plan.length && !this.frames.length &&
        this.lanes.every(l => !l.cursor && !l.tags.size && !l.alphaPending && !l.colourWait.length && !l.alphaWait.length)) return;
    this.epoch++;
    this.time = segments.length ? Math.min(...segments.map((s) => s.at)) : 0;
    for (const h of this.frames) close(h.frame);
    this.frames = [];
    for (const p of this.plan) this.drop(p);
    this.plan = segments.map((s) => ({ ...s, fed: false }));
    for (const lane of this.lanes) {
      lane.cursor = undefined;
      lane.tags.clear();
      lane.fedAt.clear();
      if (lane.decoder?.state === "configured") {
        frameCount.resets++;
        lane.decoder.reset();
        lane.decoder.configure(this.config!);
      } else lane.decoder = undefined;
      if (lane.decoder && lane.alpha?.state === "configured") { lane.alpha.reset(); this.configureAlpha(lane); }
      else this.closeAlpha(lane);
      this.dropWaiting(lane);
    }
    this.kick();
  }
  private drop(p: Plan) {
    if (p.lead) { close(p.lead); p.lead = undefined; }
    p.fed = true;
    for (const lane of this.lanes) if (lane.cursor?.seg === p) lane.cursor = undefined;
  }
  /** The frame for `runId` at source time `t`; also whether a later one exists (false = maybe stale). */
  frameFor(runId: string, t: number) {
    const list = this.frames.filter((h) => h.runId === runId);
    const i = pickFrame(list, t);
    const seg = this.plan.find((p) => p.runId === runId);
    // A keyframe-only segment (dragging) is never "done": its frame is right only if it covers `t` itself.
    const done = !!seg?.fed && !seg.keyOnly && (seg.lane === undefined || !this.lanes[seg.lane].cursor);
    const held = i >= 0 ? list[i] : undefined;
    // Right for sure when a later frame is decoded, the run is fully decoded, or `t` is still inside its duration.
    const fresh = !!held && (i < list.length - 1 || done || (!!held.frame.duration && held.timestamp + held.frame.duration > t + PICK_SLACK));
    return { held, fresh, any: list.length > 0 };
  }
  /** Any decoded frame of `runId`, the closest to `t` (dragging the playhead: something right away). */
  nearest(runId: string, t: number) {
    let best: Held | undefined;
    for (const h of this.frames) if (h.runId === runId && (!best || Math.abs(h.timestamp - t) < Math.abs(best.timestamp - t))) best = h;
    return best;
  }
  /** Close frames of `runId` older than the one now showing at `t`. */
  release(runId: string, t: number) {
    const list = this.frames.filter((h) => h.runId === runId);
    const i = pickFrame(list, t);
    if (i <= 0) return;
    const old = new Set(list.slice(0, i));
    this.frames = this.frames.filter((h) => !old.has(h) || (close(h.frame), false));
    this.kick();
  }
  private kick() {
    for (const lane of this.lanes) {
      if (!lane.running) void this.pump(lane);
      else lane.wake?.();
    }
  }
  /**
   * Gives every new segment a decoder: the same one as the segment before it when it can run on into it, the
   * other one otherwise (that one seeks to it ahead of time).
   */
  private assign() {
    if (!this.assigning) this.assigning = this.assignNow().finally(() => { this.assigning = undefined; });
    return this.assigning;
  }
  private async assignNow() {
    await Promise.resolve();
    const epoch = this.epoch;
    for (let i = 0; i < this.plan.length; i++) {
      const seg = this.plan[i];
      if (seg.lane !== undefined) continue;
      const prev = this.plan[i - 1];
      if (!prev || prev.lane === undefined) { seg.lane = 0; seg.runOn = false; continue; }
      let same = false;
      if (!seg.keyOnly && !prev.keyOnly && seg.from >= prev.to) {
        const key = await this.keys!.getKeyPacket(seg.from / 1e6, { verifyKeyPackets: true });
        if (epoch !== this.epoch || !this.plan.includes(seg) || seg.lane !== undefined) return;
        same = canRunOn(prev, seg, key ? Math.round(key.timestamp * 1e6) : 0);
      }
      seg.lane = same ? prev.lane : 1 - prev.lane;
      seg.runOn = same;
      seg.after = prev;
    }
  }
  /** Frames held for segments this decoder makes. */
  private laneFrames(lane: number) {
    let n = 0;
    for (const h of this.frames) if (this.plan.find((p) => p.runId === h.runId)?.lane === lane) n++;
    return n;
  }
  /** Chunks fed to this decoder whose frame will be kept (at or after its segment's in-point), not out yet. */
  private coming(lane: Lane) {
    let n = 0;
    for (const [ts, list] of lane.tags) for (const segs of list) if (ts >= segs[0].from - PICK_SLACK && ts < segs[segs.length - 1].to) n++;
    return n;
  }
  /** The decoder of a showing run keeps the full queue; the next-cut decoder keeps only the first few frames. */
  private laneCap(lane: number) {
    const now = Math.max(this.time, Math.min(...this.plan.map((p) => p.at)));
    return this.plan.some((p) => p.lane === lane && p.at <= now) ? this.cap : SPARE_FRAMES;
  }
  /** Timeline µs being shown (every display frame). At a cut the next-cut decoder becomes the playing one at once. */
  showing(time: number) {
    const was = this.time;
    this.time = time;
    if (this.plan.some((p) => p.at > was && p.at <= time)) this.kick();
  }
  private async pump(lane: Lane) {
    lane.running = true;
    try {
      await this.ready;
      while (!this.disposed) {
        const epoch = this.epoch;
        if (this.plan.some((p) => p.lane === undefined)) {
          await this.assign();
          if (epoch !== this.epoch) continue;
          if (this.plan.some((p) => p.lane === undefined)) { await this.idle(lane); continue; }
          this.kick();
        }
        const work = () => this.plan.find((p) => p.lane === lane.index && !p.fed);
        if (!lane.decoder && work()) this.makeDecoder(lane);
        const dec = lane.decoder;
        if (!dec || dec.state !== "configured") { await this.idle(lane); continue; }
        if (!lane.cursor) {
          const seg = work();
          if (!seg) { await this.idle(lane); continue; }
          const key = (await lane.sink!.getKeyPacket(seg.from / 1e6, { verifyKeyPackets: true })) ?? (await lane.sink!.getFirstKeyPacket());
          if (epoch !== this.epoch || seg.fed || !this.plan.includes(seg) || lane.cursor) continue;
          lane.cursor = { seg, packet: key, count: 0 };
        }
        const mine = this.laneFrames(lane.index), laneCap = this.laneCap(lane.index);
        // The next-cut decoder keeps few frames. Once its first one is out it also counts frames still inside it;
        // before that it feeds on, as a decoder may hold frames back until it gets more input (B-frame reorder).
        const spare = laneCap < this.cap;
        const coming = !spare || mine > 0 ? this.coming(lane) : 0;
        // The playing decoder may run IN_FLIGHT frames past its queue, so it never waits on its own pipeline.
        const room = spare ? 2 * laneCap : laneCap + IN_FLIGHT;
        if (mine >= laneCap || mine + coming >= room || mine + dec.decodeQueueSize >= this.cap) { await this.idle(lane); continue; }
        const cursor = lane.cursor;
        const { seg, packet } = cursor;
        if (!packet || packet.timestamp * 1e6 >= seg.to + FEED_PAST || (seg.keyOnly && cursor.count > 0)) {
          seg.fed = true;
          const next = work();
          if (next && packet && next.runOn && next.after === seg) {
            // Run on: the chunks already fed past `seg`'s end carry frames `next` needs.
            for (const list of lane.tags.values()) for (const segs of list) if (segs.includes(seg) && !segs.includes(next)) segs.push(next);
            lane.cursor = { seg: next, packet, count: 0 };
            continue;
          }
          lane.cursor = undefined;
          if (!next) {
            // Nothing else to decode for now: let the last frames out of the decoder.
            lane.flushing = true;
            await Promise.all([dec.flush().catch(() => {}), lane.alpha?.flush().catch(() => {})]);
            lane.flushing = false;
            if (epoch === this.epoch) { this.pairUp(lane, true); this.flushLeads(lane.index); }
          }
          continue;
        }
        // Before the in-point, a frame nothing refers to is never shown: skip it (seeks into long-GOP files).
        // Not the last frame before the in-point: that one shows there when no frame sits exactly on it.
        if (!seg.keyOnly && cursor.count > 0 && (packet.timestamp + packet.duration) * 1e6 < seg.from - PICK_SLACK && this.disposable(packet.data)) {
          this.skipped++;
          const next = await lane.sink!.getNextPacket(packet);
          if (epoch !== this.epoch || lane.cursor !== cursor) continue;
          cursor.packet = next;
          continue;
        }
        const chunk = packet.toEncodedVideoChunk();
        const list = lane.tags.get(chunk.timestamp) ?? [];
        list.push([seg]);
        lane.tags.set(chunk.timestamp, list);
        lane.fedAt.set(chunk.timestamp, performance.now());
        dec.decode(chunk);
        this.feedAlpha(lane, packet);
        cursor.count++;
        if (seg.keyOnly) continue;
        const next = await lane.sink!.getNextPacket(packet);
        if (epoch !== this.epoch || lane.cursor !== cursor) continue;
        cursor.packet = next;
      }
    } catch (e) {
      this.error = String((e as Error)?.message || e);
      this.unsupported = e instanceof UnsupportedSource;
    } finally {
      lane.running = false;
    }
  }
  /** After a flush no later frame comes: a frame held before an in-point is the one to show there. */
  private flushLeads(lane: number) {
    for (const p of this.plan) if (p.lane === lane && p.fed && p.lead) {
      this.insert({ frame: p.lead, timestamp: p.lead.timestamp, runId: p.runId });
      p.lead = undefined;
      this.onFrame();
    }
  }
  private idle(lane: Lane) {
    return new Promise<void>((resolve) => {
      const t = setTimeout(done, 50);
      function done() { clearTimeout(t); resolve(); }
      lane.wake = () => { lane.wake = undefined; done(); };
    });
  }
  private output(lane: Lane, frame: VideoFrame) {
    track(1);
    if (!lane.alpha) return this.place(lane, frame);
    lane.colourWait.push(frame);
    this.pairUp(lane);
  }
  /** A decoded frame (with its alpha, if any) joins the segment it belongs to, or is closed. */
  private place(lane: Lane, frame: VideoFrame) {
    const ts = frame.timestamp;
    const list = lane.tags.get(ts);
    const segs = list?.shift();
    if (list && !list.length) lane.tags.delete(ts);
    const fed = lane.fedAt.get(ts);
    if (fed !== undefined) {
      const ms = performance.now() - fed;
      lane.fedAt.delete(ts);
      frameCount.decoded++;
      frameCount.decodeMs += ms;
      frameCount.decodeMax = Math.max(frameCount.decodeMax, ms);
    }
    const live = (segs ?? []).filter((s) => this.plan.includes(s));
    const seg = live.find((s) => ts < s.to) ?? live.at(-1);
    if (!seg) return close(frame);
    if (ts < seg.from - PICK_SLACK) {
      // Before the in-point: keep only the latest, it is what shows at the in-point if no frame sits exactly on it.
      if (seg.lead) close(seg.lead);
      seg.lead = frame;
      return;
    }
    if (seg.lead) {
      if (ts > seg.from + PICK_SLACK) { this.insert({ frame: seg.lead, timestamp: seg.lead.timestamp, runId: seg.runId }); this.onFrame(); }
      else close(seg.lead);
      seg.lead = undefined;
    }
    if (ts >= seg.to) return close(frame);
    this.insert({ frame, timestamp: ts, runId: seg.runId });
    this.onFrame();
  }
  private insert(h: Held) {
    let i = this.frames.length;
    while (i > 0 && (this.frames[i - 1].runId === h.runId && this.frames[i - 1].timestamp > h.timestamp)) i--;
    this.frames.splice(i, 0, h);
  }
  get heldCount() { return this.frames.length; }
  /** Still decoding something it was asked for. */
  get busy() { return this.plan.some((p) => !p.fed) || this.lanes.some((l) => !!l.cursor || l.flushing); }
  dispose() {
    this.disposed = true;
    this.epoch++;
    for (const h of this.frames) close(h.frame);
    for (const p of this.plan) this.drop(p);
    this.frames = [];
    for (const lane of this.lanes) { try { lane.decoder?.close(); lane.alpha?.close(); } catch {} this.dropWaiting(lane); lane.wake?.(); }
    this.input.dispose?.();
  }
}
