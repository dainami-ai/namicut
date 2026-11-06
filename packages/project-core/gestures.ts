import { Clip } from "./index";
/** Bound the gesture before displaying or committing it. Sources remain immutable. */
export function trimGesture(
  clip: Clip,
  mode: string,
  delta: number,
  sourceDuration = Infinity,
): Partial<Clip> {
  const rate = clip.speed ?? 1;
  if (mode === "left") {
    const n = Math.max(
      -Math.floor(clip.in / rate),
      -clip.start,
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
