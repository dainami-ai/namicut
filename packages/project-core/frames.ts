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

/** Index of the frame on the timeline's fps grid that is showing at `time`: the last n with frameTime(n) ≤ time. */
export function frameIndexAt(time: number, fps: number): number {
  let n = Math.max(0, Math.floor((time * fps) / 1e6));
  while (n > 0 && Math.round((n * 1e6) / fps) > time) n--;
  while (Math.round(((n + 1) * 1e6) / fps) <= time) n++;
  return n;
}

/** First output frame at or after a cut, relative to the start of this block.
 * Use the full export grid. Subtracting two rounded times can shift a cut a frame. */
export function blockCutFrame(cut: number, origin: number, blockFrame: number, fps: number): number {
  return cut <= origin ? -blockFrame : frameIndexAt(cut - origin - 1, fps) + 1 - blockFrame;
}

/** Move `delta` whole frames on the grid (frame n at round(n × 1e6 / fps)), never by adding a rounded frame length,
 * which drifts. Between two frames, -1 goes to the start of the frame showing. Never before 0. */
export function stepFrame(time: number, fps: number, delta: number): number {
  const n = frameIndexAt(time, fps),
    onFrame = Math.round((n * 1e6) / fps) === time;
  return Math.round((Math.max(0, n + delta + (delta < 0 && !onFrame ? 1 : 0)) * 1e6) / fps);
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

/** Source µs a frame may start after the asked source time and still count as the frame showing there. Cut times are
 * whole microseconds, so a cut on a 30 fps frame line sits up to 0.5 µs before it; preview and export both use this
 * slack, so they pick the same source frame. */
export const SOURCE_FRAME_SLACK = 500;
