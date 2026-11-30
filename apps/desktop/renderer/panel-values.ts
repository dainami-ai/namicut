/** Value logic for panel number rows: clamp, step, snap, parse what was typed. Renderer independent. */
export type NumberSpec = { min: number; max: number; step: number; snaps?: number[] };

const decimals = (step: number) => {
  const s = String(step);
  return s.includes(".") ? s.length - s.indexOf(".") - 1 : 0;
};
/** Clamp into range and round to the step grid (from min). */
export function fit(v: number, { min, max, step }: NumberSpec) {
  if (!Number.isFinite(v)) return min;
  const n = Math.round((Math.min(max, Math.max(min, v)) - min) / step) * step + min;
  return Number(Math.min(max, Math.max(min, n)).toFixed(decimals(step) + 2));
}
/** Slider value with soft snaps (within 2 % of the range). */
export function snap(v: number, spec: NumberSpec) {
  const near = spec.snaps?.find((s) => Math.abs(s - v) <= (spec.max - spec.min) * 0.02);
  return fit(near ?? v, spec);
}
/** ↑/↓ in a value box: one step, ⇧ ten steps. */
export function nudge(v: number, dir: 1 | -1, big: boolean, spec: NumberSpec) {
  return fit(v + dir * spec.step * (big ? 10 : 1), spec);
}
/** What the user typed ("6.5 %", "2x", "0,4 s") → number in display units, or null. */
export function parseTyped(text: string): number | null {
  const m = text.replace(",", ".").match(/-?\d*\.?\d+/);
  if (!m) return null;
  const n = Number(m[0]);
  return Number.isFinite(n) ? n : null;
}
/** Position of the value along the track, 0…1 (the thumb always stays inside the track). */
export function fraction(v: number, { min, max }: NumberSpec) {
  return max > min ? Math.min(1, Math.max(0, (v - min) / (max - min))) : 0;
}
/** Display/storage converters used by the number rows. */
export const units = {
  percent: (digits = 0) => ({ show: (v: number) => `${(v * 100).toFixed(digits)} %`, scale: 100 }),
  times: (digits = 1) => ({ show: (v: number) => `${v.toFixed(digits)}×`, scale: 1 }),
  seconds: (digits = 2) => ({ show: (v: number) => `${v.toFixed(digits)} s`, scale: 1 }),
  plain: (digits = 0, suffix = "") => ({ show: (v: number) => `${v.toFixed(digits)}${suffix}`, scale: 1 }),
};
