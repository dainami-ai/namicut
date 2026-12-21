import { LAYER, LAYER_CHUNK_FRAMES, type LayerChunk, type MaskSetData } from "./contract";

/** Record fields that do not blend between two frames (flags and picture choice). */
const STEP_FIELDS = new Set<number>([LAYER.key, LAYER.topCorners, LAYER.circle, LAYER.chrome, LAYER.picture, LAYER.maskSet]);

/** Last timeline frame n with round(n × 1e6 / fps) ≤ time (frames.ts frameIndexAt, inlined for the worker). */
function frameAt(time: number, fps: number) {
  let n = Math.max(0, Math.floor((time * fps) / 1e6));
  while (n > 0 && Math.round((n * 1e6) / fps) > time) n--;
  while (Math.round(((n + 1) * 1e6) / fps) <= time) n++;
  return n;
}

/**
 * The engine worker's copy of the layer table, kept as the parts arrive. Between two timeline frames the
 * geometry is blended, so a 30 fps project still glides at the display's rate; on a frame time it is exact.
 */
export class LayerStore {
  private chunks = new Map<number, LayerChunk>();
  private size = LAYER_CHUNK_FRAMES;
  images: string[] = [];
  maskSets: MaskSetData[] = [];
  customs: string[] = [];
  gen = -1;
  add(chunk: LayerChunk) {
    if (chunk.gen < this.gen) return false;
    if (chunk.gen > this.gen) { this.gen = chunk.gen; this.images = chunk.images; this.maskSets = chunk.maskSets ?? []; this.customs = chunk.customs ?? []; }
    this.chunks.set(Math.floor(chunk.first / this.size), chunk);
    return true;
  }
  /** Whether a part covering timeline `time` arrived with the current generation. */
  covers(time: number) {
    const c = this.find(time);
    return !!c && c.gen === this.gen;
  }
  private find(time: number) {
    const any = this.chunks.values().next().value as LayerChunk | undefined;
    return any && this.chunkOf(frameAt(time, any.fps));
  }
  private chunkOf(frame: number) {
    const c = this.chunks.get(Math.floor(frame / this.size));
    return c && frame >= c.first && frame < c.first + c.count ? c : undefined;
  }
  /** Offset of frame `frame`, lane `laneId` in its part, or -1. */
  private at(frame: number, laneId: string): [Float32Array, number] | null {
    const c = this.chunkOf(frame);
    if (!c) return null;
    const l = c.lanes.indexOf(laneId);
    if (l < 0) return null;
    return [c.data, ((frame - c.first) * c.lanes.length + l) * LAYER.STRIDE];
  }
  prior(laneId: string, time: number) {
    const c = this.find(time);
    if (!c?.prior || c.gen !== this.gen) return;
    const frame = frameAt(time, c.fps) - c.first, lane = c.lanes.indexOf(laneId);
    return lane < 0 ? undefined : c.prior[(frame * c.lanes.length + lane) * LAYER.STRIDE];
  }
  /** Writes lane `laneId`'s record at timeline `time` into `out` at `o`. False when that part has not arrived. */
  sample(laneId: string, time: number, out: Float32Array, o: number): boolean {
    const any = this.chunks.values().next().value as LayerChunk | undefined;
    if (!any) return false;
    const fps = any.fps, f = frameAt(time, fps);
    const a = this.at(f, laneId);
    if (!a) return false;
    const [da, oa] = a, S = LAYER.STRIDE;
    for (let k = 0; k < S; k++) out[o + k] = da[oa + k];
    const t0 = Math.round((f * 1e6) / fps), t1 = Math.round(((f + 1) * 1e6) / fps);
    const w = (time - t0) / (t1 - t0);
    if (w <= 0 || !da[oa + LAYER.key]) return true;
    const b = this.at(f + 1, laneId);
    if (!b || b[0][b[1] + LAYER.key] !== da[oa + LAYER.key]) return true;
    const [db, ob] = b;
    // Different programs use unrelated uniforms. Keep this frame's entire shader record until the cut.
    const limit = da[oa + LAYER.custom] === db[ob + LAYER.custom] ? S : LAYER.custom;
    for (let k = 0; k < limit; k++) if (!STEP_FIELDS.has(k)) out[o + k] = da[oa + k] + (db[ob + k] - da[oa + k]) * w;
    return true;
  }
  clear() {
    this.chunks.clear();
    this.gen = -1;
  }
}
