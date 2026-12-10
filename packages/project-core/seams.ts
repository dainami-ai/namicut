import { linkedClips, type Clip, type Project } from "./index";
import type { RemovedMedia } from "./removed-media";

/** A seam is where two clips on one footage/audio lane meet. Its right-click menu brings back cuts, sets the
 * incoming transition and joins a through-edit. */
export type Seam = { at: number; trackId: string; left: Clip; right: Clip };

const rate = (c: Clip) => c.speed ?? 1;
const sourceEnd = (c: Clip) => c.in + Math.round(c.duration * rate(c));
/** Two frames at 30 fps: a join is "here" when it is this close (cut records round to whole microseconds). */
const NEAR = 2;

/** The seam on `trackId` nearest `t`, within `tolerance` microseconds. */
export function seamNear(p: Project, trackId: string, t: number, tolerance: number): Seam | undefined {
  const clips = p.clips.filter((c) => c.trackId === trackId && !c.motionId).sort((a, b) => a.start - b.start);
  let best: Seam | undefined;
  for (const left of clips) {
    const at = left.start + left.duration;
    if (Math.abs(at - t) > tolerance) continue;
    const right = clips.find((c) => c !== left && Math.abs(c.start - at) <= NEAR);
    if (right && (!best || Math.abs(at - t) < Math.abs(best.at - t))) best = { at, trackId, left, right };
  }
  return best;
}

/** Cuts that can come back at this seam, newest first. Only top-level cuts restore directly. */
export function cutsAtSeam(p: Project, at: number): RemovedMedia[] {
  const records = p.removedMedia || [];
  return records
    .map((r, i) => ({ r, i }))
    .filter(({ r }) => !r.parentId && r.ripple && Math.abs(r.at - at) <= NEAR)
    .sort((a, b) => b.i - a.i)
    .map(({ r }) => r);
}

/** Pairs to merge when `left` and the clip after it are one continuous piece of the same recording (a through-edit),
 * for every linked source. Undefined when any source is not continuous. */
export function joinPairs(p: Project, left: Clip): [Clip, Clip][] | undefined {
  const pairs: [Clip, Clip][] = [];
  for (const v of linkedClips(p, left)) {
    const end = v.start + v.duration;
    const r = p.clips.find(
      (c) =>
        c !== v &&
        c.trackId === v.trackId &&
        c.start === end &&
        c.assetId === v.assetId && c.sourceStream === v.sourceStream &&
        c.motionId === v.motionId &&
        !!c.assetId &&
        rate(c) === rate(v) &&
        c.instanceId === v.instanceId &&
        Math.abs(c.in - sourceEnd(v)) <= NEAR,
    );
    if (!r) return;
    pairs.push([v, r]);
  }
  const rights = new Set(pairs.map(([, r]) => r.id));
  const group = linkedClips(p, pairs[0][1]);
  if (group.length !== rights.size || !group.every((c) => rights.has(c.id))) return;
  return pairs;
}
