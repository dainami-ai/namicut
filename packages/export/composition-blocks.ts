import type { Project } from "../project-core";
import { exportFrameCount, frameTime, type FrameRange } from "../project-core/frames";

const BLOCK_US = 4_000_000;

/** Keep the existing four-second clock at picture changes. Source timestamps
 * can lead the timeline by a fraction of a frame. At each restart FFmpeg
 * clamps the first timestamp to zero, which affects zoom and ramp evaluation. */
function protectedStarts(p: Project, range: FrameRange) {
  const starts = new Set<number>();
  function protect(from: number, through: number) {
    const first = Math.floor((Math.max(range.start, from) - range.start) / BLOCK_US);
    const last = Math.floor((Math.min(range.end, through) - range.start) / BLOCK_US);
    for (let i = first; i <= last; i++) starts.add(i);
  }
  for (const c of p.clips) {
    const end = c.start + c.duration;
    if (end <= range.start || c.start >= range.end || c.trackId === "audio") continue;
    // Other layers can allocate scratch per frame. Keep both sides bounded.
    if ((c.trackId !== "camera" && c.trackId !== "video") ||
        c.motionId || c.adjust || c.transition || c.freePlacement || c.punch ||
        c.fadeIn || c.fadeOut || (c.speed ?? 1) !== 1 || c.masks?.length ||
        c.effects?.some(e => e.keys?.length || e.masks?.length ||
          (e.type !== "zoom" && e.type !== "colour"))) {
      protect(c.start, end - 1 + BLOCK_US);
      continue;
    }
    for (const effect of c.effects ?? []) {
      const from = c.start + effect.from - c.in;
      const to = c.start + effect.to - c.in;
      if (from >= end || to <= c.start) continue;
      const enter = from + (Number(effect.params.rampIn) || 0);
      const exit = to - (Number(effect.params.rampOut) || 0);
      if (enter > c.start) protect(from, enter);
      if (exit < end) protect(exit, to);
    }
  }
  return starts;
}

/** Group simple UHD spans without holding raw frames in memory. Automatic
 * layout cuts still split the stream at their exact frames in exportProject. */
export function* compositionBlocks(p: Project, range: FrameRange, fps: number) {
  const total = exportFrameCount(range, fps);
  const step = Math.max(1, Math.round(fps * BLOCK_US / 1e6));
  const simple = p.layoutStyle?.auto && !p.layouts?.length && !p.zooms?.length &&
    !p.takes.some(t => t.capture?.cursor) && Number.isInteger(fps) &&
    p.canvas.width * p.canvas.height >= 3840 * 2160;
  // At most 16 seconds at 30 fps or 8 seconds at 60 fps.
  const limit = simple ? Math.min(4, Math.floor(480 / step)) : 1;
  const starts = limit > 1 ? protectedStarts(p, range) : null;
  for (let frame = 0; frame < total;) {
    let next = frame + step;
    while (next < total && next < frame + step * limit && !starts?.has(next / step)) next += step;
    next = Math.min(total, next);
    yield { frame, frames: next - frame, start: frameTime(range, fps, frame),
      end: Math.min(range.end, frameTime(range, fps, next)) };
    frame = next;
  }
}
