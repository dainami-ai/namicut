import { Clip } from "./index";
/** Bound the gesture before displaying or committing it. Sources remain immutable. */
export function trimGesture(
  clip: Clip,
  mode: string,
  delta: number,
  sourceDuration = Infinity,
  /** A ripple trim opens time at the edge, so the left edge may grow past 00:00 (the clip stays put, later items move). */
  ripple = false,
): Partial<Clip> {
  const rate = clip.speed ?? 1;
  if (mode === "left") {
    const n = Math.max(
      -Math.floor(clip.in / rate),
      ripple ? -Infinity : -clip.start,
      Math.min(clip.duration - Math.min(10000, clip.duration), delta),
    );
    return {
      start: clip.start + n,
      in: clip.in + Math.round(n * rate),
      duration: clip.duration - n,
    };
  }
  if (mode === "right")
    return {
      duration: Math.min(
        Math.floor((sourceDuration - clip.in) / rate),
        Math.max(Math.min(10000, clip.duration), clip.duration + delta),
      ),
    };
  return { start: Math.max(0, clip.start + delta) };
}

/** Live view of a ripple trim while its edge is dragged (the edit itself runs once, on release). `shift` < 0 removes
 * [at, at − shift); `shift` > 0 opens that much time at `at`. */
export type RippleSpan = { at: number; shift: number };
export function rippleSpan(clip: Clip, mode: string, value: Partial<Clip>): RippleSpan | null {
  if (mode === "right" && value.duration !== undefined) {
    const d = value.duration - clip.duration, end = clip.start + clip.duration;
    return d ? { at: d < 0 ? end + d : end, shift: d } : null;
  }
  if (mode === "left" && value.start !== undefined) {
    const n = value.start - clip.start;
    return n ? { at: clip.start, shift: -n } : null;
  }
  return null;
}
/** Where an item that starts at `t` sits during the drag: later items slide; ones inside a removed part wait at its start. */
export const rippleStart = ({ at, shift }: RippleSpan, t: number) => (t >= at + Math.max(0, -shift) ? t + shift : t >= at ? at : t);
/** Same for an end (a section ending exactly at the joint does not grow). */
export const rippleEnd = ({ at, shift }: RippleSpan, t: number) => (t > at + Math.max(0, -shift) ? t + shift : t > at ? at : t);
/** Where opened time meets the layout sections: a section edge within a frame of the dragged edge is that edge. */
export function layoutJoint(layouts: readonly { start: number; duration: number }[] | undefined, at: number, fps = 30) {
  let joint = at, near = 1e6 / fps;
  for (const l of layouts ?? [])
    for (const t of [l.start, l.start + l.duration])
      if (Math.abs(t - at) < near) { joint = t; near = Math.abs(t - at); }
  return joint;
}
/** A layout section (or an uncovered gap) after a ripple trim. Opened time belongs to the dragged clip, so the section
 * on that clip's side of the edge grows over it: no hole and no new glide. The drag and the edit both use this. */
export function rippleSection<T extends { start: number; duration: number }>(span: RippleSpan, mode: string, joint: number, s: T): T {
  if (span.shift < 0) {
    const start = rippleStart(span, s.start);
    return { ...s, start, duration: rippleEnd(span, s.start + s.duration) - start };
  }
  const end = s.start + s.duration;
  if (mode === "left" ? s.start <= joint && end > joint : s.start < joint && end >= joint) return { ...s, duration: s.duration + span.shift };
  return s.start >= joint ? { ...s, start: s.start + span.shift } : s;
}
/** A left ripple trim mirrors a right one: the held edge stays under the pointer and everything before it stays attached.
 * The preview already shows the result with the joint fixed in time, so the whole timeline moves by this much instead.
 * A clip at 00:00 cannot open further left: its edge stays and the rest slides right. */
export const rippleLead = (clip: Clip, mode: string, span: RippleSpan) => (mode === "left" ? Math.max(-clip.start, -span.shift) : 0);
/** The dragged clip and its linked clips: a ripple trim keeps their start and changes only the trimmed edge. */
export function rippleGroupValue(v: Clip, mode: string, span: RippleSpan): Partial<Clip> {
  if (mode === "right") return { duration: v.duration + span.shift };
  return { in: v.in - Math.round(span.shift * (v.speed ?? 1)), duration: v.duration + span.shift };
}
/** A graphic the removed part runs through keeps its length but ends where the next item on its lane now starts (as the
 * edit on release does). Returns the new durations. */
export function rippleTails(clips: Clip[], span: RippleSpan): Map<string, number> {
  const out = new Map<string, number>();
  if (span.shift >= 0) return out;
  const end = span.at - span.shift;
  for (const g of clips) {
    if (!g.motionId || g.start >= end || g.start + g.duration <= span.at) continue;
    const start = rippleStart(span, g.start);
    let next = Infinity;
    for (const o of clips) {
      if (o.id === g.id || o.trackId !== g.trackId) continue;
      const at = rippleStart(span, o.start);
      if (at > start && at < next) next = at;
    }
    if (start + g.duration > next) out.set(g.id, next - start);
  }
  return out;
}
