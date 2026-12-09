import type { Project } from "../../../packages/project-core/index";
import { PREROLL, ROLL_STALL } from "./playback-transport";

/**
 * Cuts in the preview land on the exact frame because the next clip is already running when its cut arrives:
 * it starts PREROLL seconds early, hidden, steered to the playback clock, and the picture switches on the
 * animation frame just before the cut. Starting it at the cut showed frames of the removed range first and then
 * held the first new frame for about 0.1 s.
 */

/**
 * How far from the clock (source seconds, ahead > 0) a hidden video runs, so that the frame on screen at the
 * switch is the clip's first frame: not the one before its in-point, not its second. It eases back to the clock
 * once visible.
 *
 * Measured with a test clip that shows its frame number, reading every frame the app composites (25 fps clip,
 * 60 Hz): the switch reaches the screen about one screen frame after it is painted, somewhere inside the screen
 * frame after that. So at the switch the video has run between 1 and 2 screen frames past the cut, plus this
 * lead. That span is put in the middle of the first video frame; 5 ms behind the clock for 25 fps at 60 Hz
 * (20 ms behind showed the frame before the in-point at half of the cuts, 10 ms ahead skipped the first frame).
 * When a video frame is hardly longer than a screen frame the span cannot fit: then it starts 6 ms into the
 * first frame, so jitter never shows the frame before the in-point; the first frame may be skipped instead.
 *
 * `frame`: source seconds per video frame. `screen`: seconds per screen frame. `base`: source seconds per second.
 */
export function switchLead(frame: number, screen: number, base: number) {
  return Math.max(frame / base / 2 - 1.5 * screen, 0.006 - screen) * base;
}

/** Timeline time (µs) where each visual run ends: the last moment its video may show. */
export function runEnds(project: Project, runKeys: Map<string, string>): Map<string, number> {
  const ends = new Map<string, number>();
  for (const c of project.clips) {
    const key = runKeys.get(c.id) ?? c.id;
    ends.set(key, Math.max(ends.get(key) ?? 0, c.start + c.duration));
  }
  return ends;
}

/**
 * True when the frame now on screen (it starts at `mediaTime`, source seconds) is the last one before `out`: the
 * next frame starts at or after the out-point, so it belongs to what was cut away. The video stops itself on this
 * frame; hiding it from the editor's side comes a screen frame too late.
 */
export function lastFrameBeforeOut(mediaTime: number, frame: number, out: number) {
  return mediaTime + frame >= out - 0.001 && mediaTime < out + 0.5;
}

/** Every time (µs) where a clip starts or ends, in order: the moments the picture may have to switch. */
export function cutTimes(project: Project): number[] {
  const times = new Set<number>();
  for (const c of project.clips) { times.add(c.start); times.add(c.start + c.duration); }
  return [...times].sort((a, b) => a - b);
}

/**
 * The cut to paint now, or null. `shown` is the time last painted, `next` the position now, `guard` how far the
 * position moves before the next animation frame. A cut that falls inside that step is painted now: one screen
 * frame early at most, never one or two video frames late.
 */
export function cutAhead(cuts: readonly number[], shown: number, next: number, guard: number): number | null {
  let lo = 0, hi = cuts.length;
  while (lo < hi) { const mid = (lo + hi) >> 1; if (cuts[mid] <= shown) lo = mid + 1; else hi = mid; }
  const cut = cuts[lo];
  return cut !== undefined && cut <= next + guard ? cut : null;
}

/**
 * Where an upcoming clip's video is before its cut (source µs) and whether it runs. Paused editor: parked on its
 * first frame, so stepping onto the clip shows it at once. Playing: parked near PREROLL before the in-point, then
 * running in step with the clock once the playhead is that close. It waits a little ahead of where the clock will
 * ask for it (ROLL_STALL), because a video takes that long to really move after it is started. A clip that begins
 * at the start of its file has nothing before the in-point to run through; it starts at the cut as before.
 */
export function preroll(clip: { start: number; in: number; speed?: number }, time: number, rate: number, playing: boolean) {
  if (!playing) return { time: clip.in, rolling: false };
  const speed = clip.speed ?? 1;
  const head = Math.round(ROLL_STALL * 1e6 * rate * speed);
  const park = Math.max(0, clip.in - Math.round(PREROLL * 1e6 * rate * speed) + head);
  const target = clip.in - Math.round((clip.start - time) * speed);
  return park < clip.in && target >= park - head ? { time: Math.max(park, target), rolling: true } : { time: park, rolling: false };
}
