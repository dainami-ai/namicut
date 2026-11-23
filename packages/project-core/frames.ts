/**
 * The one rule that turns timeline time into delivered frames. Composition, encoding and
 * verification all use it, so an export range that ends between frames can never be counted
 * three different ways (ceil in one place, truncation by `-t` in another).
 *
 * A range [start, end) holds every frame whose start time lies inside it on the fps grid.
 */
export interface FrameRange {
  start: number;
  end: number;
}
const EPSILON = 1e-6;

/** Frames in a range: ceil((end - start) × fps), tolerant of microsecond rounding. */
export function exportFrameCount(range: FrameRange, fps: number): number {
  const exact = ((range.end - range.start) * fps) / 1e6;
  return Math.max(1, Math.ceil(exact - EPSILON));
}

/** Timeline time (µs) of frame `index` of a range. */
export function frameTime(range: FrameRange, fps: number, index: number): number {
  return range.start + Math.round((index * 1e6) / fps);
}

/** Exact bytes of `frames` raw yuv420p frames at width×height. */
export function rawFrameBytes(width: number, height: number, frames: number): number {
  return width * height * 1.5 * frames;
}

/** What the viewer draws at `time`. Clips are active on [start, end), so the playhead can rest on `total`
 * with nothing active; at or past the end show the export's last delivered frame instead. */
export function viewerTime(total: number, fps: number, time: number): number {
  if (total <= 0 || time < total) return time;
  const range = { start: 0, end: total };
  return frameTime(range, fps, exportFrameCount(range, fps) - 1);
}
