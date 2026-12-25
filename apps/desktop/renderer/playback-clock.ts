import { createElement, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from "react";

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
  // Only tag synchronous notifications from a known UI gesture. Other clock
  // writes retain the player's timing-based fallback.
  private input?: boolean;
  private active?: { kind: "pointer" | "keys"; time: number };
  get scrubbing() { return this.input; }
  seek(time: number, kind?: "pointer" | "keys") {
    // A click ending a drag at the same time won't trigger LiveValue listeners.
    const refine = !kind && this.active?.time === time && this.get() === time;
    this.active = kind ? { kind, time } : undefined;
    this.input = !!kind;
    try { this.set(time); } finally { this.input = undefined; }
    return refine;
  }
  finishScrub(kind: "pointer" | "keys") {
    if (this.active?.kind !== kind) return false;
    const { time } = this.active;
    this.active = undefined;
    return this.get() === time;
  }
  /** True while the sound is really running. It lives beside the time so the picture gets both in one update. */
  readonly ready = new LiveValue(false);
  constructor() {
    super(0);
  }
  private painters = new Set<(time: number) => void>();
  private live: number | null = null;
  /**
   * The time the picture shows. While playing: the time the play loop painted on this animation frame, which runs
   * ahead of the stored time (that one moves 30 times a second for the panels). Otherwise the stored time.
   */
  shown = () => this.live ?? this.get();
  /** `painter(time)` runs on every paint: every animation frame while playing. Returns the remover. */
  onPaint = (painter: (time: number) => void) => {
    this.painters.add(painter);
    return () => {
      this.painters.delete(painter);
    };
  };
  /**
   * The play loop calls this once per animation frame with the time to show. Everything that moves with time
   * (zoom, transitions, which clip shows) is written to the page here, so it changes on every screen frame.
   * `null` when playback stops: it paints once more at the stored time.
   */
  paint = (time: number | null) => {
    this.live = time;
    const at = this.shown();
    for (const painter of [...this.painters]) painter(at);
  };
}

/**
 * Keeps an element's look in step with the picture without rendering it: `painter(time)` runs on every paint while
 * playing and after every render of the caller (paused, scrubbing, frame steps), always at `clock.shown()`.
 * Without a clock it paints only after renders (the painter then ignores the time).
 */
export function usePainter(clock: PlaybackClock | undefined, painter: (time: number) => void) {
  const latest = useRef(painter);
  latest.current = painter;
  useLayoutEffect(() => {
    latest.current(clock ? clock.shown() : 0);
  });
  useLayoutEffect(() => clock?.onPaint((time) => latest.current(time)), [clock]);
}

/** Writes only the style values that changed since the last write; "" removes one. */
export function writeStyle(el: HTMLElement | null, style: Record<string, string>, last: Map<string, string>) {
  if (!el) return;
  for (const key in style) {
    const value = style[key];
    if (last.get(key) === value) continue;
    last.set(key, value);
    (el.style as unknown as Record<string, string>)[key] = value;
  }
}

/** Every time (µs) where a clip starts or ends, in order: the moments the picture may have to switch. */
export function cutTimes(project: { clips: readonly { start: number; duration: number }[] }): number[] {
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

/** A sound step longer than this is a jump (a seek or a stall), not Chromium's normal update step. */
const MAX_STEP = 250_000;
const STEPS_KEPT = 8;
/**
 * Chromium moves a playing sound's currentTime in uneven 10-50 ms steps. Read as is, the picture holds a frame and
 * then jumps. This runs on at the play rate between those steps, kept within [sound time, sound time + its largest
 * recent step], never back. Logic and numbers from HyperFrames' TransportClock (`_betweenUpdates`).
 */
export class SmoothTime {
  private reading: { time: number; steps: number[]; from: number; fromMs: number } | null = null;
  private last = -Infinity;
  /** `time`: the sound's position (µs). `now`: performance.now(). `rate`: µs per ms, 0 while the sound waits. */
  at(time: number, now: number, rate: number): number {
    const r = this.reading;
    const ahead = r ? Math.max(0, ...r.steps) : 0;
    if (!r || time < this.last - ahead) {
      this.reading = { time, steps: [], from: time, fromMs: now };
      return (this.last = time < this.last - ahead ? time : Math.max(time, this.last));
    }
    const step = time - r.time;
    if (step > 0 && step <= MAX_STEP) r.steps = [...r.steps.slice(1 - STEPS_KEPT), step];
    r.time = time;
    const run = r.from + (now - r.fromMs) * rate;
    const held = Math.min(Math.max(run, time), time + Math.max(0, ...r.steps));
    if (held !== run) { r.from = held; r.fromMs = now; }
    // Timeline time is whole microseconds: edits at the playhead (split, marks) reject fractions.
    return (this.last = Math.max(Math.round(held), this.last));
  }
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

const digitShape = (text: string) => text.replace(/\d/g, "0");
const DIGITS = "0123456789".split("").map((d) => createElement("span", { key: d }, d));
/**
 * Text that follows the clock (a timecode) without a layout per tick: one fixed box per character, and each digit
 * is a 0–9 strip moved by `transform`. It renders again only when the text's shape (length, separators) changes.
 * Updates on every stored-time change, like `LiveTime`.
 */
export function ClockDigits({ clock, text }: { clock: PlaybackClock; text: (time: number) => string }) {
  const latest = useRef(text);
  latest.current = text;
  const [shape, setShape] = useState(() => digitShape(text(clock.get())));
  const box = useRef<HTMLSpanElement>(null);
  const shown = useRef<string[]>([]);
  const write = () => {
    const value = latest.current(clock.get()), el = box.current;
    if (!el) return;
    if (digitShape(value) !== shape) return setShape(digitShape(value));
    for (let i = 0; i < value.length; i++) {
      const strip = el.children[i]?.lastElementChild?.firstElementChild as HTMLElement | null;
      if (!strip || shown.current[i] === value[i]) continue;
      shown.current[i] = value[i];
      strip.style.transform = `translateY(${-10 * Number(value[i])}%)`;
    }
  };
  useLayoutEffect(() => { shown.current = []; write(); });
  useLayoutEffect(() => clock.subscribe(write));
  return createElement("span", { ref: box, className: "clock-digits" },
    [...shape].map((c, i) => c === "0"
      ? createElement("span", { key: i, className: "clock-digit" }, createElement("span", { className: "clock-digit-size" }, "0"), createElement("span", { className: "clock-digit-clip", "aria-hidden": true }, createElement("span", { className: "clock-digit-strip" }, DIGITS)))
      : createElement("span", { key: i }, c)));
}
