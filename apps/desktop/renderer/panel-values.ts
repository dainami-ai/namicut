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

/** Clip › Transitions › In: what the clip's fadeIn / transition fields mean, and the patch for a choice. */
export type InKind = "none" | "fade" | "slide" | "wipe";
export type InDir = "left" | "right" | "up" | "down";
type Transition = { kind: string; duration: number };
export function transitionIn(clip: { fadeIn?: number; transition?: Transition }) {
  const t = clip.transition;
  if (t && /^(slide|wipe)-/.test(t.kind)) { const [k, d] = t.kind.split("-"); return { kind: k as InKind, dir: d as InDir, duration: t.duration }; }
  if (t?.kind === "fade") return { kind: "fade" as InKind, dir: null, duration: t.duration };
  if (clip.fadeIn) return { kind: "fade" as InKind, dir: null, duration: clip.fadeIn };
  return { kind: "none" as InKind, dir: null, duration: 400_000 };
}
/** Fade writes the clip's fadeIn (as before); Slide and Wipe write `transition`. Durations in microseconds. */
export function transitionInPatch(kind: InKind, dir: InDir | null, duration: number) {
  if (kind === "none") return { fadeIn: undefined, transition: undefined };
  if (kind === "fade") return { fadeIn: duration, transition: undefined };
  const d = kind === "wipe" && (dir === "up" || dir === "down") ? "left" : dir || "left";
  return { fadeIn: undefined, transition: { kind: `${kind}-${d}`, duration } };
}
/** "00:12.40" ↔ microseconds for timecode boxes (also accepts plain seconds). */
export function timecodeText(us: number) {
  const s = Math.max(0, us) / 1e6, m = Math.floor(s / 60);
  return `${String(m).padStart(2, "0")}:${(s - m * 60).toFixed(2).padStart(5, "0")}`;
}
export function parseTimecode(text: string): number | null {
  const t = text.trim().replace(",", ".");
  const m = t.match(/^(?:(\d+):)?(\d+(?:\.\d+)?)$/);
  if (!m) return null;
  return Math.round(((m[1] ? +m[1] * 60 : 0) + +m[2]) * 1e6);
}

/** Dragging a clip to another lane: screen and camera clips stay on their lane (layouts place them by role); overlays move freely. */
export function laneMoveAllowed(from: string, to: string) {
  return from === to || (from !== "video" && from !== "camera");
}

/**
 * The lanes a clip may be moved to from a menu (Clip › Track and the timeline's "Move to layer").
 * Screen and camera clips are placed by the layout, and audio clips have no picture, so they get none (null).
 * Graphics move between graphics lanes; other overlays between any picture lane.
 */
export function layerChoices<T extends { id: string; kind: string }>(
  clip: { trackId: string; motionId?: string; assetId?: string; sourceStream?: string },
  tracks: T[], assetKind?: string,
): T[] | null {
  if (!clip.motionId && (clip.trackId === "video" || clip.trackId === "camera")) return null;
  if (!clip.motionId && (assetKind === "audio" || clip.sourceStream === "audio")) return null;
  return tracks.filter((t) => (clip.motionId ? t.kind === "motion" : t.kind !== "audio"));
}

/**
 * Which Clip › Timing sections apply to a clip — the same rules as the Clip panel's greyed sections, used by the
 * timeline's right-click menu too: Speed is greyed for graphics, Transitions always applies, Mute needs sound.
 */
export function clipSettings(
  clip: { motionId?: string; assetId?: string; sourceStream?: string },
  assets: { id: string; hasAudio?: boolean }[],
  motions: { id: string; media?: { hasAudio?: boolean }[] }[],
) {
  const motion = clip.motionId ? motions.find((m) => m.id === clip.motionId) : undefined;
  const sound = clip.sourceStream !== "picture" && !!assets.find((a) => a.id === clip.assetId)?.hasAudio || !!motion?.media?.some((m) => m.hasAudio);
  return { speed: !clip.motionId, transitions: true, sound };
}
