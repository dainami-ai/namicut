import { duration, type Clip, type Project } from "../../../../packages/project-core/index";
import { evaluatedClip } from "../../../../packages/project-core/layouts";
import { frameIndexAt } from "../../../../packages/project-core/frames";
import { laneSegments } from "../../../../packages/project-core/playback-model";
import { layerFrame, type LayerGeometry } from "../layer-paint";
import { LAYER, LAYER_CHUNK_FRAMES as CHUNK_FRAMES, type LayerChunk } from "./contract";

/** Clips the compositor draws: videos (not their sound-only halves) and images. */
export function canvasClip(project: Project, clip: Clip) {
  if (clip.motionId || !clip.assetId || clip.sourceStream === "audio") return false;
  const kind = project.assets.find((a) => a.id === clip.assetId)?.kind;
  return kind === "video" || kind === "image";
}

/** One layer's record, written at `o` (same field order as LAYER). */
export function writeRecord(out: Float32Array, o: number, key: number, g: LayerGeometry, picture: number) {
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
}

/** What the table needs from a project, worked out once per build. */
export function tablePlan(project: Project, lanes: string[]) {
  const hidden = new Set(project.tracks.filter((t) => t.hidden).map((t) => t.id));
  const order = new Map(project.clips.map((c, i) => [c.id, i]));
  // Per lane, which clip shows when: where clips overlap, the one export draws on top (`laneSegments`).
  const byLane = lanes.map((id) =>
    hidden.has(id) ? [] : laneSegments(project.clips.filter((c) => c.trackId === id && canvasClip(project, c)), (c) => order.get(c.id) ?? 0),
  );
  const images: string[] = [];
  const imageIndex = new Map<string, number>();
  for (const list of byLane) for (const { clip: c } of list) {
    const a = project.assets.find((x) => x.id === c.assetId);
    if (a?.kind === "image" && !imageIndex.has(a.id)) { imageIndex.set(a.id, images.length + 1); images.push(a.id); }
  }
  return { byLane, order, images, imageIndex, assets: new Map(project.assets.map((a) => [a.id, a])) };
}

/** Frames `first … first + count − 1` of the table. */
export function buildChunk(project: Project, lanes: string[], plan: ReturnType<typeof tablePlan>, first: number, count: number, gen: number, imageUrl: (assetId: string) => string): LayerChunk {
  const fps = project.canvas.fps, S = LAYER.STRIDE, L = lanes.length;
  const data = new Float32Array(count * L * S);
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
      writeRecord(data, (i * L + l) * S, (plan.order.get(clip.id) ?? 0) + 1, g, asset?.kind === "image" ? plan.imageIndex.get(asset.id) ?? 0 : 0);
    }
  }
  return { gen, fps, first, count, lanes, data, images: plan.images.map(imageUrl) };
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
