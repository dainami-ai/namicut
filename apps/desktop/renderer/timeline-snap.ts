import type { Clip, Project } from "../../../packages/project-core/index";

/** How near, on screen, an edge must come before it snaps. */
export const SNAP_PX = 8;
type Span = Pick<Clip, "start" | "duration">;

/** Places an edge can snap to: every clip and layout edge, the start of the video and the red line. */
export function snapTargets(p: Pick<Project, "clips" | "layouts">, skip: ReadonlySet<string>, playhead?: number): number[] {
  const at = new Set<number>([0]);
  for (const c of [...p.clips, ...(p.layouts ?? [])]) if (!skip.has(c.id)) { at.add(c.start); at.add(c.start + c.duration); }
  if (playhead !== undefined) at.add(playhead);
  return [...at].sort((a, b) => a - b);
}
/** The nearest target to `time`, or null when none is within reach. */
export function nearestSnap(time: number, targets: readonly number[], zoom: number): number | null {
  let low = 0, high = targets.length;
  while (low < high) { const mid = (low + high) >> 1; if (targets[mid] < time) low = mid + 1; else high = mid; }
  const near = [targets[low - 1], targets[low]].filter((t) => t !== undefined)
    .sort((a, b) => Math.abs(a - time) - Math.abs(b - time))[0];
  return near !== undefined && (Math.abs(near - time) / 1e6) * zoom <= SNAP_PX ? near : null;
}
/** A drag moved by `delta`: the delta that puts the held edge (either end when moving) on a target, and where that is. */
export function snapDrag(clip: Span, kind: string, delta: number, targets: readonly number[], zoom: number): { delta: number; at: number | null } {
  const edges = kind === "left" ? [clip.start] : kind === "right" ? [clip.start + clip.duration] : [clip.start, clip.start + clip.duration];
  let best: { delta: number; at: number } | null = null;
  for (const edge of edges) {
    const at = nearestSnap(edge + delta, targets, zoom);
    if (at !== null && (!best || Math.abs(at - edge - delta) < Math.abs(best.delta - delta))) best = { delta: at - edge, at };
  }
  return best ?? { delta, at: null };
}
