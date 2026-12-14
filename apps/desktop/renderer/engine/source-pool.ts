import { ALL_FORMATS, EncodedPacketSink, Input, UrlSource, type EncodedPacket, type InputVideoTrack } from "mediabunny";
import { frameCap, pickFrame, PICK_SLACK, type Segment } from "./scheduler";

export type Held = { frame: VideoFrame; timestamp: number; runId: string };

/** Packets fed past a segment's end, so B-frames shown just before the end still come out (source µs). */
const FEED_PAST = 200_000;

/** Decoded-frame counters shared by all sources (stats). */
export const frameCount = { held: 0, max: 0, decodeMs: 0, decodeMax: 0, decoded: 0 };
const track = (d: number) => { frameCount.held += d; frameCount.max = Math.max(frameCount.max, frameCount.held); };
const close = (f: VideoFrame) => { f.close(); track(-1); };

type Plan = Segment & { lead?: VideoFrame; fed: boolean };

/**
 * One video file: one demuxer and ONE hardware decoder, shared by every run that shows this file. It decodes the
 * segments the scheduler asks for, in order, keyframe-seeking into each, and keeps a few decoded frames per run.
 */
export class VideoSourceReader {
  private input: Input;
  private sink?: EncodedPacketSink;
  private decoder?: VideoDecoder;
  private config?: VideoDecoderConfig;
  readonly ready: Promise<void>;
  private frames: Held[] = [];
  private plan: Plan[] = [];
  /** Feeding: the segment, and the next packet to give the decoder. */
  private cursor?: { seg: Plan; packet: EncodedPacket | null };
  /** Fed chunks by timestamp: which segment their frame belongs to. */
  private tags = new Map<number, Plan[]>();
  private fedAt = new Map<number, number>();
  private wake?: () => void;
  private running = false;
  private disposed = false;
  private epoch = 0;
  cap = 16;
  error = "";
  width = 0;
  height = 0;
  constructor(readonly id: string, readonly url: string, private onFrame: () => void) {
    this.input = new Input({ source: new UrlSource(url), formats: ALL_FORMATS });
    this.ready = this.open();
  }
  private async open() {
    const video = (await this.input.getPrimaryVideoTrack()) as InputVideoTrack | null;
    if (!video) throw new Error("No picture in this file");
    const config = await video.getDecoderConfig();
    if (!config) throw new Error(`Can't decode ${video.codec ?? "this codec"}`);
    config.hardwareAcceleration = "prefer-hardware";
    const support = await VideoDecoder.isConfigSupported(config);
    if (!support.supported) throw new Error(`Unsupported codec ${config.codec}`);
    this.width = video.displayWidth;
    this.height = video.displayHeight;
    this.cap = frameCap(this.width, this.height);
    this.sink = new EncodedPacketSink(video);
    this.config = config;
    this.makeDecoder();
  }
  private makeDecoder() {
    this.decoder = new VideoDecoder({
      output: (frame) => this.output(frame),
      error: (e) => { this.error = String(e?.message || e); this.decoder = undefined; },
    });
    this.decoder.configure(this.config!);
  }
  /** Replace the plan. Segments for the same run keep their frames and progress. */
  setPlan(segments: Segment[]) {
    const old = this.plan;
    const next: Plan[] = segments.map((s) => {
      const same = old.find((p) => p.runId === s.runId);
      if (same) { same.until = s.until; same.to = s.to; return same; }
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
    this.epoch++;
    for (const h of this.frames) close(h.frame);
    this.frames = [];
    for (const p of this.plan) this.drop(p);
    this.plan = segments.map((s) => ({ ...s, fed: false }));
    this.cursor = undefined;
    this.tags.clear();
    this.fedAt.clear();
    if (this.decoder && this.decoder.state === "configured") {
      this.decoder.reset();
      this.decoder.configure(this.config!);
    } else if (this.config) this.makeDecoder();
    this.kick();
  }
  private drop(p: Plan) {
    if (p.lead) { close(p.lead); p.lead = undefined; }
    p.fed = true;
    if (this.cursor?.seg === p) this.cursor = undefined;
  }
  /** The frame for `runId` at source time `t`; also whether a later one exists (false = maybe stale). */
  frameFor(runId: string, t: number) {
    const list = this.frames.filter((h) => h.runId === runId);
    const i = pickFrame(list, t);
    const seg = this.plan.find((p) => p.runId === runId);
    const done = !!seg?.fed && !this.cursor;
    const held = i >= 0 ? list[i] : undefined;
    // Right for sure when a later frame is decoded, the run is fully decoded, or `t` is still inside its duration.
    const fresh = !!held && (i < list.length - 1 || done || (!!held.frame.duration && held.timestamp + held.frame.duration > t + PICK_SLACK));
    return { held, fresh, any: list.length > 0 };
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
    if (!this.running) void this.pump();
    else this.wake?.();
  }
  private async pump() {
    this.running = true;
    try {
      await this.ready;
      while (!this.disposed) {
        const epoch = this.epoch;
        const dec = this.decoder;
        if (!dec || dec.state !== "configured") { await this.idle(); continue; }
        if (!this.cursor) {
          const seg = this.plan.find((p) => !p.fed);
          if (!seg) { await this.idle(); continue; }
          const key = (await this.sink!.getKeyPacket(seg.from / 1e6, { verifyKeyPackets: true })) ?? (await this.sink!.getFirstKeyPacket());
          if (epoch !== this.epoch) continue;
          this.cursor = { seg, packet: key };
        }
        if (this.frames.length + dec.decodeQueueSize >= this.cap) { await this.idle(); continue; }
        const { seg, packet } = this.cursor;
        if (!packet || packet.timestamp * 1e6 >= seg.to + FEED_PAST) {
          seg.fed = true;
          this.cursor = undefined;
          // Nothing else to decode for now: let the last frames out of the decoder.
          if (!this.plan.some((p) => !p.fed)) await dec.flush().catch(() => {});
          continue;
        }
        const ts = Math.round(packet.timestamp * 1e6);
        const chunk = packet.toEncodedVideoChunk();
        const list = this.tags.get(chunk.timestamp) ?? [];
        list.push(seg);
        this.tags.set(chunk.timestamp, list);
        this.fedAt.set(chunk.timestamp, performance.now());
        dec.decode(chunk);
        void ts;
        const next = await this.sink!.getNextPacket(packet);
        if (epoch !== this.epoch || this.cursor?.seg !== seg) continue;
        this.cursor.packet = next;
      }
    } catch (e) {
      this.error = String((e as Error)?.message || e);
    } finally {
      this.running = false;
    }
  }
  private idle() {
    return new Promise<void>((resolve) => {
      const t = setTimeout(done, 50);
      function done() { clearTimeout(t); resolve(); }
      this.wake = () => { this.wake = undefined; done(); };
    });
  }
  private output(frame: VideoFrame) {
    track(1);
    const list = this.tags.get(frame.timestamp);
    const seg = list?.shift();
    if (list && !list.length) this.tags.delete(frame.timestamp);
    const fed = this.fedAt.get(frame.timestamp);
    if (fed !== undefined) {
      const ms = performance.now() - fed;
      this.fedAt.delete(frame.timestamp);
      frameCount.decoded++;
      frameCount.decodeMs += ms;
      frameCount.decodeMax = Math.max(frameCount.decodeMax, ms);
    }
    if (!seg || !this.plan.includes(seg)) return close(frame);
    const ts = frame.timestamp;
    if (ts >= seg.to) return close(frame);
    if (ts < seg.from - PICK_SLACK) {
      // Before the in-point: keep only the latest, it is what shows at the in-point if no frame sits exactly on it.
      if (seg.lead) close(seg.lead);
      seg.lead = frame;
      return;
    }
    if (seg.lead) {
      if (ts > seg.from + PICK_SLACK) this.insert({ frame: seg.lead, timestamp: seg.lead.timestamp, runId: seg.runId });
      else close(seg.lead);
      seg.lead = undefined;
    }
    this.insert({ frame, timestamp: ts, runId: seg.runId });
    this.onFrame();
  }
  private insert(h: Held) {
    let i = this.frames.length;
    while (i > 0 && (this.frames[i - 1].runId === h.runId && this.frames[i - 1].timestamp > h.timestamp)) i--;
    this.frames.splice(i, 0, h);
  }
  get heldCount() { return this.frames.length; }
  dispose() {
    this.disposed = true;
    this.epoch++;
    for (const h of this.frames) close(h.frame);
    for (const p of this.plan) this.drop(p);
    this.frames = [];
    try { this.decoder?.close(); } catch {}
    this.wake?.();
    this.input.dispose?.();
  }
}
