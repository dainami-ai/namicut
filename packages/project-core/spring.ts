// One spring for zoom, pan, cursor smoothing, the camera bubble and layout glides.
// a = (−k(x − target) − c·v) / m, with damping raised to critical (2√(km)) so it never overshoots,
// stepped at a fixed 1 ms so preview and export compute the same numbers in any seek order.
// The spring forgets where it started: after SPRING_MEMORY seconds an earlier state changes the
// result by far less than a pixel, so a value is always computed from a bounded window.

export type SpringParams = { k: number; c: number; m: number };
export type FollowStyle = "steady" | "balanced" | "snappy";
/**
 * The spec's stiffness/damping per style. Masses are set so Balanced lands 90% of the way in
 * ~0.31 s and settles in ~0.57 s, the timings the design asks for (the 0.3 s lead-in of an
 * auto zoom makes it ~90% in when the click happens); the other styles keep their ratios.
 */
export const SPRINGS: Record<FollowStyle, SpringParams> = {
  steady: { k: 170, c: 50, m: 1.6 },
  balanced: { k: 125, c: 12, m: 0.8 },
  snappy: { k: 250, c: 40, m: 1.2 },
};
export const STEP = 0.001;
/** Seconds of history that matter. */
export const SPRING_MEMORY = 3;

export const damping = (s: SpringParams) => Math.max(s.c, 2 * Math.sqrt(s.k * s.m));

/** Advances (x, v) by one 1 ms step towards `target`. */
export function springStep(state: { x: number; v: number }, target: number, s: SpringParams, c = damping(s)) {
  const a = (-s.k * (state.x - target) - c * state.v) / s.m;
  state.v += a * STEP;
  state.x += state.v * STEP;
}

/** Step response from rest (0 → 1) after `seconds`, by the same 1 ms stepping. */
const responses = new Map<SpringParams, Float64Array>();
export function springResponse(seconds: number, s: SpringParams = SPRINGS.balanced) {
  if (seconds <= 0) return 0;
  let table = responses.get(s);
  if (!table) {
    const n = Math.round(SPRING_MEMORY / STEP) + 1, c = damping(s), st = { x: 0, v: 0 };
    table = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      table[i] = st.x;
      springStep(st, 1, s, c);
    }
    responses.set(s, table);
  }
  const i = Math.min(table.length - 1, Math.round(seconds / STEP));
  return i === table.length - 1 ? 1 : table[i];
}

/**
 * Spring channels following piecewise-constant targets. `targets(t)` gives the target vector at
 * time t (seconds); `from` is where the window starts, at rest on the target then (a snap or the
 * start of the memory window). Returns the state at `to`.
 */
export function springTo(
  from: number,
  to: number,
  start: number[],
  targets: (t: number) => number[],
  s: SpringParams,
): number[] {
  const c = damping(s), states = start.map((x) => ({ x, v: 0 }));
  const steps = Math.max(0, Math.round((to - from) / STEP));
  for (let i = 0; i < steps; i++) {
    const target = targets(from + i * STEP);
    for (let j = 0; j < states.length; j++) springStep(states[j], target[j], s, c);
  }
  return states.map((v) => v.x);
}
