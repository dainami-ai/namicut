import { duration, type Clip, type Project } from "../../../../packages/project-core/index";
import { evaluatedClip } from "../../../../packages/project-core/layouts";
import { frameIndexAt } from "../../../../packages/project-core/frames";
import { canvasClip, laneDepth, trackLayers } from "../../../../packages/project-core/playback-model";
import { layerFrame, type LayerGeometry } from "../layer-paint";
import { LAYER, LAYER_CHUNK_FRAMES as CHUNK_FRAMES, MASK_SLOTS, PATH_SLOTS, type LayerChunk, type MaskSetData } from "./contract";
import { maskSetKey, maskSetsOf, masksShowing } from "../../../../packages/project-core/effects";
import { CUSTOM_PARAMS } from "../../../../packages/project-core/custom-effect";

export { canvasClip };

/** One layer's record, written at `o` (same field order as LAYER). */
export function writeRecord(out: Float32Array, o: number, key: number, g: LayerGeometry, picture: number, maskSet = 0, custom = 0) {
  out[o + LAYER.key] = key;
  out[o + LAYER.opacity] = g.opacity;
  out.set([g.box.x, g.box.y, g.box.width, g.box.height], o + LAYER.box);
  out.set([g.content.x, g.content.y, g.content.width, g.content.height], o + LAYER.content);
  out.set([g.image.x, g.image.y, g.image.width, g.image.height], o + LAYER.image);
  out.set(g.clip ?? [-1e7, -1e7, 1e7, 1e7], o + LAYER.clip);
  out[o + LAYER.radius] = g.radius;
  out[o + LAYER.topCorners] = g.topCorners ? 1 : 0;
  out[o + LAYER.circle] = g.circle ? 1 : 0;
  out[o + LAYER.elevation] = g.elevation;
  out[o + LAYER.shadow] = g.shadow;
  out[o + LAYER.margin] = g.margin;
  out[o + LAYER.chrome] = g.chrome ? 1 : 0;
  out[o + LAYER.picture] = picture;
  out.set(g.blur, o + LAYER.blur);
  out.set(g.colour, o + LAYER.colour);
  out[o + LAYER.maskSet] = maskSet;
  out[o + LAYER.custom] = custom && g.fx.custom ? custom : 0;
  if (out[o + LAYER.custom]) {
    out[o + LAYER.customTime] = g.fx.custom!.time;
    out[o + LAYER.customWeight] = g.fx.custom!.weight;
    out.set(g.fx.custom!.values.slice(0, CUSTOM_PARAMS), o + LAYER.customValues);
  }
}

const KIND = { rect: 0, rounded: 1, circle: 2, path: 3 } as const;
/** A clip's showing masks as shader uniforms (MaskSetData). */
export function maskSetData(masks: ReturnType<typeof masksShowing>): MaskSetData {
  const n = Math.min(MASK_SLOTS, masks.length);
  const d: MaskSetData = { count: n, a: new Float32Array(MASK_SLOTS * 4), b: new Float32Array(MASK_SLOTS * 4), c: new Float32Array(MASK_SLOTS * 4), pathCount: 0, path: new Float32Array(PATH_SLOTS * 2), file: false };
  for (let i = 0; i < n; i++) {
    const { target, mask: m } = masks[i], s = m.source;
    const file = s.kind === "file";
    d.file ||= file;
    d.a.set([target, m.mode === "keep" ? 1 : -1, file ? 4 : KIND[s.shape], file ? (s.channel === "alpha" ? 1 : s.channel === "luma" ? 2 : 0) : 0], i * 4);
    if (!file) {
      d.b.set([s.box.x, s.box.y, s.box.width, s.box.height], i * 4);
      if (s.shape === "path" && s.path) { d.pathCount = Math.min(PATH_SLOTS, s.path.length); d.path.set(s.path.slice(0, PATH_SLOTS).flat()); }
    }
    d.c.set([!file && s.shape === "rounded" ? s.radius ?? 0.1 : 0, m.softness, m.grow, 0], i * 4);
  }
  return d;
}

/** What the table needs from a project, worked out once per build. */
export function tablePlan(project: Project, lanes: string[]) {
  const hidden = new Set(project.tracks.filter((t) => t.hidden).map((t) => t.id));
  const order = new Map(project.clips.map((c, i) => [c.id, i]));
  // Per lane, which clip shows when: where clips overlap they stack as export draws them (`trackLayers`); a lane
  // `<track>~k` draws layer k under the track's own lane.
  const layers = new Map<string, ReturnType<typeof trackLayers>>();
  const byLane = lanes.map((id) => {
    const { trackId, depth } = laneDepth(id);
    if (hidden.has(trackId)) return [];
    if (!layers.has(trackId)) layers.set(trackId, trackLayers(project, trackId));
    return layers.get(trackId)![depth] ?? [];
  });
  const images: string[] = [];
  const imageIndex = new Map<string, number>();
  const maskSets: MaskSetData[] = [];
  const maskIndex = new Map<string, number>(), sameSet = new Map<string, number>();
  const customs: string[] = [];
  for (const list of byLane) for (const { clip: c } of list) {
    const a = project.assets.find((x) => x.id === c.assetId);
    if (a?.kind === "image" && !imageIndex.has(a.id)) { imageIndex.set(a.id, images.length + 1); images.push(a.id); }
    for (const e of c.effects ?? []) if (e.type === "custom" && e.code && !customs.includes(e.code)) customs.push(e.code);
    for (const set of maskSetsOf(c)) {
      if (maskIndex.has(set.key)) continue;
      // Split halves show the same masks: one set.
      const same = JSON.stringify(set.masks), at = sameSet.get(same);
      if (at) { maskIndex.set(set.key, at); continue; }
      maskSets.push(maskSetData(set.masks));
      maskIndex.set(set.key, maskSets.length);
      sameSet.set(same, maskSets.length);
    }
  }
  return { byLane, order, images, imageIndex, maskSets, maskIndex, customs, assets: new Map(project.assets.map((a) => [a.id, a])) };
}

/** Frames `first … first + count − 1` of the table. */
export function buildChunk(project: Project, lanes: string[], plan: ReturnType<typeof tablePlan>, first: number, count: number, gen: number, imageUrl: (assetId: string) => string): LayerChunk {
  const fps = project.canvas.fps, S = LAYER.STRIDE, L = lanes.length;
  const data = new Float32Array(count * L * S);
  const prior: NonNullable<LayerChunk["prior"]> = {};
  const cursor = lanes.map(() => 0);
  for (let i = 0; i < count; i++) {
    const t = Math.round(((first + i) * 1e6) / fps);
    for (let l = 0; l < L; l++) {
      const list = plan.byLane[l];
      let k = cursor[l];
      while (k < list.length && list[k].end <= t) k++;
      cursor[l] = k;
      const seg = list[k];
      if (!seg || t < seg.start) continue;
      const clip = seg.clip;
      const c = evaluatedClip(project, clip, t);
      const asset = c.assetId ? plan.assets.get(c.assetId) : undefined;
      const g = layerFrame({ clip: c, time: t, hidden: c.layoutVisible === false, warm: false }, asset, project.canvas);
      const masks = plan.maskIndex.get(maskSetKey(clip.id, g.fx.blur?.id, g.fx.colour?.id)) ?? 0;
      if (g.fx.prior) prior[(i * L + l) * S] = g.fx.prior;
      writeRecord(data, (i * L + l) * S, (plan.order.get(clip.id) ?? 0) + 1, g, clip.adjust ? -1 : asset?.kind === "image" ? plan.imageIndex.get(asset.id) ?? 0 : 0, masks,
        g.fx.custom ? plan.customs.indexOf(g.fx.custom.code) + 1 : 0);
    }
  }
  return { gen, fps, first, count, lanes, data, images: plan.images.map(imageUrl), maskSets: plan.maskSets, customs: plan.customs, prior };
}

/**
 * Builds the layer table a part at a time, the part under the playhead first, between other work, and hands
 * each part on (transferred). A new build (an edit) cancels the one running.
 */
export class LayerTableBuilder {
  private gen = 0;
  private timer: ReturnType<typeof setTimeout> | null = null;
  constructor(private send: (chunk: LayerChunk) => void) {}
  build(project: Project, lanes: string[], playhead: number, imageUrl: (assetId: string) => string) {
    const gen = ++this.gen;
    if (this.timer) clearTimeout(this.timer);
    const fps = project.canvas.fps;
    const total = Math.max(1, Math.ceil((duration(project) * fps) / 1e6));
    const chunks = Math.ceil(total / CHUNK_FRAMES);
    const here = Math.min(chunks - 1, Math.floor(frameIndexAt(Math.max(0, playhead), fps) / CHUNK_FRAMES));
    // Under the playhead, then ahead of it (where playback goes), then behind.
    const queue: number[] = [];
    for (let i = here; i < chunks; i++) queue.push(i);
    for (let i = here - 1; i >= 0; i--) queue.push(i);
    const plan = tablePlan(project, lanes);
    const step = () => {
      this.timer = null;
      if (gen !== this.gen) return;
      const started = performance.now();
      while (queue.length && performance.now() - started < 6) {
        const i = queue.shift()!;
        const first = i * CHUNK_FRAMES;
        const chunk = buildChunk(project, lanes, plan, first, Math.min(CHUNK_FRAMES, total - first), gen, imageUrl);
        this.send(chunk);
      }
      if (queue.length) this.timer = setTimeout(step, 0);
    };
    step();
  }
  dispose() {
    this.gen++;
    if (this.timer) clearTimeout(this.timer);
  }
}
