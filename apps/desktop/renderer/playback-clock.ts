import { useEffect, useMemo, useRef, useSyncExternalStore, type ReactNode } from "react";

/** One value kept outside React state. Whoever subscribes is told when it changes; nobody else renders. */
export class LiveValue<T> {
  private listeners = new Set<() => void>();
  constructor(private value: T) {}
  get = () => this.value;
  /** Accepts a value or an updater, like a React state setter. Writing the same value notifies nobody. */
  set = (next: T | ((value: T) => T)) => {
    const value = typeof next === "function" ? (next as (value: T) => T)(this.value) : next;
    if (Object.is(value, this.value)) return;
    this.value = value;
    for (const listener of [...this.listeners]) listener();
  };
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };
}

/**
 * The playhead time (integer microseconds), kept outside React state.
 *
 * Playback writes it about 30 times a second. If it were state of the editor, the whole editor would render again
 * on every write. Parts that show the time subscribe here instead, so only they update.
 */
export class PlaybackClock extends LiveValue<number> {
  /**
   * True while the sound is really running. It lives beside the time so the picture gets both in one update:
   * a time tick that arrives before "hold for this cut" starts the next video early and leaves it ahead of the sound.
   */
  readonly ready = new LiveValue(false);
  private fine: { time: number; at: number; rate: number } | null = null;
  constructor() {
    super(0);
  }
  /**
   * Playback reports the exact position on every animation frame; the stored time is painted only 30 times a
   * second. `at` is `performance.now()`, `rate` is timeline µs per millisecond (0 while the sound is starting).
   * Pass null when playback stops.
   */
  sync = (fine: { time: number; at: number; rate: number } | null) => {
    this.fine = fine;
  };
  /** The position at `now`, carried forward from the last report. Not playing: the painted time. */
  at = (now: number) => {
    const fine = this.fine;
    return fine ? fine.time + Math.max(0, Math.min(50, now - fine.at)) * fine.rate : this.get();
  };
}

/**
 * Reads a value worked out from the clock and keeps returning the previous result while `equal` says it is the
 * same. A subscriber that compares results by identity then updates only when the value really changed
 * (for example: the layout section under the playhead, not every tick inside that section).
 */
export function clockReader<T>(clock: PlaybackClock, equal: (a: T, b: T) => boolean = Object.is) {
  let has = false,
    last: T;
  return (select: (time: number) => T): T => {
    const next = select(clock.get());
    if (has && equal(last, next)) return last;
    has = true;
    last = next;
    return next;
  };
}

/** The live time. The calling component renders on every tick: keep it small. */
export function useClockTime(clock: PlaybackClock) {
  return useSyncExternalStore(clock.subscribe, clock.get);
}

/** A value worked out from the time. The calling component renders only when that value changes. */
export function useClockValue<T>(clock: PlaybackClock, select: (time: number) => T, equal?: (a: T, b: T) => boolean) {
  const reader = useMemo(() => clockReader<T>(clock, equal), [clock]);
  const latest = useRef(select);
  latest.current = select;
  return useSyncExternalStore(clock.subscribe, () => reader(latest.current));
}

/** Renders `children(time, ready)` on every tick without rendering the parent. */
export function LiveTime({ clock, children }: { clock: PlaybackClock; children: (time: number, ready: boolean) => ReactNode }) {
  return children(useClockTime(clock), useSyncExternalStore(clock.ready.subscribe, clock.ready.get));
}

/** Runs the latest `effect` on every clock change without redrawing the caller: scrolling, refs, timers. */
export function useClockEffect(clock: PlaybackClock, effect: (time: number) => void) {
  const latest = useRef(effect);
  latest.current = effect;
  useEffect(() => clock.subscribe(() => latest.current(clock.get())), [clock]);
}
