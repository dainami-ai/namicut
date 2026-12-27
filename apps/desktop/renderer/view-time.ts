import { seconds, ticks } from "../../../packages/project-core/index";

/** Who moved the shared view time:
 * - "timeline" / "transcript": a person scrolled that side; the other side puts the same time at its anchor.
 * - "play": playing; the transcript keeps the time at its anchor, the timeline stands still while the line runs across
 *   it (followLine). Back to playhead also brings the timeline to its anchor.
 * - "seek": a jump while paused; each side scrolls only if the time is out of its view. */
export type ViewFrom = "timeline" | "transcript" | "play" | "seek";
type Listener = (t: number, from: ViewFrom) => void;

/** The time the timeline and the transcript both show, kept outside React so scrolling never renders the editor.
 * One follow switch serves both sides: a hand scroll turns it off; play, F or the pill turn it on. */
export function createViewTime() {
  let t = 0, following = true;
  const listeners = new Set<Listener>(), followers = new Set<(on: boolean) => void>();
  return {
    get: () => t,
    set(next: number, from: ViewFrom) {
      t = Math.max(0, next);
      for (const fn of listeners) fn(t, from);
    },
    subscribe(fn: Listener) { listeners.add(fn); return () => { listeners.delete(fn); }; },
    following: () => following,
    follow(on: boolean) {
      if (on === following) return;
      following = on;
      for (const fn of followers) fn(on);
    },
    subscribeFollow(fn: (on: boolean) => void) { followers.add(fn); return () => { followers.delete(fn); }; },
  };
}
export type ViewTime = ReturnType<typeof createViewTime>;
export const viewTime = createViewTime();

/** Timeline: the view time sits this many px from the viewport's left edge (the track area starts at 144). */
export const TIMELINE_ANCHOR_PX = 200;
const TRACK_LABEL_PX = 144;
export const scrollForTime = (t: number, zoom: number) => Math.max(0, TRACK_LABEL_PX + seconds(t) * zoom - TIMELINE_ANCHOR_PX);
export const timeForScroll = (left: number, zoom: number) => Math.max(0, ticks((left + TIMELINE_ANCHOR_PX - TRACK_LABEL_PX) / zoom));
/** Content x `x` is out of a view that starts at `left` and is `width` wide (track labels cover the first 144 px). */
export const outOfView = (x: number, left: number, width: number) => x < left + TRACK_LABEL_PX || x > left + width - 60;

/** Playing: the line runs across a still timeline from wherever it is. Near the right edge it holds its place and the
 * timeline moves under it, so the line never jumps back. `hold` is where it stops (px from the viewport's left), null when
 * playing starts or a person moved the view; a line that is out of view then is brought to the anchor. */
export const LINE_HOLD = 0.8;
export function followLine(x: number, left: number, width: number, hold: number | null): { left: number; hold: number } {
  const edge = Math.max(TIMELINE_ANCHOR_PX, width * LINE_HOLD);
  if (x < left + TRACK_LABEL_PX || (hold === null && outOfView(x, left, width))) return { left: Math.max(0, x - TIMELINE_ANCHOR_PX), hold: edge };
  const stop = hold ?? Math.max(edge, x - left);
  return { left: Math.max(left, x - stop), hold: stop };
}

/** Transcript: the view time's word sits this far down the panel. */
export const TRANSCRIPT_ANCHOR = 0.3;
/** The word playing at `t`; between words the last one already started; before all words the first. */
export function wordAtTime(words: readonly { start: number; end: number }[], t: number) {
  let found = 0;
  for (let i = 0; i < words.length; i++) {
    if (words[i].start <= t) found = i;
    if (t >= words[i].start && t < words[i].end) return i;
  }
  return found;
}
/** The last of `count` rows (in reading order, tops never going up) whose top is at or above `y`. Binary search, so a
 * scroll reads only a few word boxes. */
export function rowAtOffset(count: number, topOf: (i: number) => number, y: number) {
  let lo = 0, hi = count - 1, found = 0;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (topOf(mid) <= y) { found = mid; lo = mid + 1; } else hi = mid - 1;
  }
  return found;
}

/** The timeline re-renders its virtualized parts (ruler ticks, waveform and filmstrip slices) only when the scroll
 * crosses one of these steps; draw them one step wider so the view stays covered between renders. */
export const SCROLL_RENDER_STEP = 400;
export const scrollRenderBucket = (left: number) => Math.floor(Math.max(0, left) / SCROLL_RENDER_STEP) * SCROLL_RENDER_STEP;
