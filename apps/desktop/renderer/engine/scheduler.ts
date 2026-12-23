import type { VideoRun } from "./contract";
import { SOURCE_FRAME_SLACK } from "../../../../packages/project-core/frames";

/** Copies have short keyframe gaps. Refine a few display frames after the
 * pointer rests, but avoid resetting a busy original decoder during a drag. */
export function scrubRestMs(active: string[], sources: readonly { id: string; stillUrl?: string }[]) {
  return active.length && active.every(id => sources.some(s => s.id === id && s.stillUrl)) ? 45 : 120;
}

/** Source µs a frame may sit after the asked time and still count as "at" it (rounding of µs timestamps). */
export const PICK_SLACK = SOURCE_FRAME_SLACK;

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
  /** Decode only the keyframe at or before `from` (dragging the playhead: a picture right away). */
  keyOnly?: boolean;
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

/** Longest stretch of source (µs) a decoder may run through, decoding and throwing frames away, to reach the next
 * segment instead of handing it to the next-cut decoder. Longer gaps are decoded ahead by that second decoder. */
export const RUN_ON_MAX = 300_000;

/**
 * Whether the decoder that finishes `prev` can simply continue into `next` (same file): `next` starts ahead within
 * RUN_ON_MAX, and its keyframe (`keyBefore`, source µs of the last keyframe at or before `next.from`) is not after
 * `prev`'s end, so a seek would decode at least as much. Otherwise the next-cut decoder seeks to it early.
 */
export function canRunOn(prev: { to: number }, next: { from: number }, keyBefore: number) {
  return next.from >= prev.to && next.from - prev.to <= RUN_ON_MAX && keyBefore <= prev.to;
}

/** Frames each source keeps decoded at most: fewer for big pictures (GPU memory). */
export function frameCap(width = 1920, height = 1080) {
  return width * height > 1920 * 1088 ? 10 : 16;
}

/** Decoded frames the next-cut decoder keeps ready for a run that is not showing yet (the first frames after the cut). */
export const SPARE_FRAMES = 3;

/** Every run in `next` that was in `before` still shows the same source frames at the same times (lanes may differ). */
export function sameRuns(before: { videoRuns: VideoRun[] } | null | undefined, next: { videoRuns: VideoRun[] }) {
  if (!before) return false;
  const old = new Map(before.videoRuns.map((r) => [r.id, r]));
  return next.videoRuns.every((r) => {
    const o = old.get(r.id);
    return !o || (o.sourceId === r.sourceId && o.start === r.start && o.in === r.in && o.speed === r.speed);
  });
}
