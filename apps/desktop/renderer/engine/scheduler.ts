import type { VideoRun } from "./contract";

/** Source µs a frame may sit after the asked time and still count as "at" it (rounding of µs timestamps). */
export const PICK_SLACK = 500;

/**
 * Index of the frame to show for source time `t`: the last frame whose timestamp is ≤ t (variable frame rate
 * safe). `frames` is sorted by timestamp. -1 when every frame is later.
 */
export function pickFrame(frames: readonly { timestamp: number }[], t: number): number {
  let lo = 0, hi = frames.length - 1, found = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (frames[mid].timestamp <= t + PICK_SLACK) { found = mid; lo = mid + 1; } else hi = mid - 1;
  }
  return found;
}

/** A stretch of one source the decoder must produce, in the order the timeline needs it. */
export type Segment = {
  /** The run it belongs to (frames are tagged with it). */
  runId: string;
  sourceId: string;
  /** Source µs, end exclusive. */
  from: number;
  to: number;
  /** Timeline µs where this segment starts showing. */
  at: number;
  /** Timeline µs where it stops. */
  until: number;
};

/** Source µs of a run at timeline `time`. */
export function runSourceTime(run: Pick<VideoRun, "start" | "in" | "speed">, time: number) {
  return run.in + Math.round((time - run.start) * run.speed);
}

/**
 * What every source must decode, in order, for timeline `[time, time + horizon)`: the part of each run still to
 * show, then the runs after it, including the one after the next cut. One list per source; a cut inside one file
 * is just the next segment of the same source.
 */
export function lookahead(runs: readonly VideoRun[], time: number, horizon: number): Map<string, Segment[]> {
  const out = new Map<string, Segment[]>();
  const end = time + horizon;
  const sorted = [...runs].filter((r) => r.end > time && r.start < end).sort((a, b) => a.start - b.start || a.laneId.localeCompare(b.laneId));
  for (const r of sorted) {
    const at = Math.max(r.start, time);
    const seg: Segment = { runId: r.id, sourceId: r.sourceId, from: runSourceTime(r, at), to: runSourceTime(r, r.end), at, until: r.end };
    const list = out.get(r.sourceId) ?? [];
    list.push(seg);
    out.set(r.sourceId, list);
  }
  return out;
}

/**
 * Whether the decoder can run on from `fed` (source µs of the last packet given to it) to reach `from` without a
 * seek: the next segment starts ahead, and no closer keyframe than where we are.
 */
export function canRunOn(fed: number, keyBefore: number, from: number) {
  return from >= fed && keyBefore <= fed;
}

/** Frames each source keeps decoded at most: fewer for big pictures (GPU memory). */
export function frameCap(width = 1920, height = 1080) {
  return width * height > 1920 * 1088 ? 10 : 16;
}
