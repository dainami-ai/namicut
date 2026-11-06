import type { Clip, Project } from "./index";
export type Backdrop = "solid" | "dusk" | "sand" | "forest" | "graphite";
export const backdropColors: Record<
  Exclude<Backdrop, "solid">,
  [string, string]
> = {
  dusk: ["#493c56", "#c37a73"],
  sand: ["#d7c5aa", "#a88c78"],
  forest: ["#193e36", "#728375"],
  graphite: ["#171a20", "#535964"],
};
export function backdropStyle(canvas: Project["canvas"]): string {
  const mode = canvas.backdrop || "solid";
  return mode === "solid"
    ? canvas.background
    : `linear-gradient(90deg, ${backdropColors[mode][0]}, ${backdropColors[mode][1]})`;
}
export function transitionProgress(clip: Clip, time: number): number {
  return clip.transition
    ? Math.max(
        0,
        Math.min(
          1,
          (time - clip.start) /
            Math.min(clip.transition.duration, clip.duration),
        ),
      )
    : 1;
}
export function transitionStyle(
  clip: Clip,
  time: number,
): { opacity?: number; transform?: string; clipPath?: string } {
  const t = clip.transition,
    progress = transitionProgress(clip, time);
  if (!t || progress >= 1) return {};
  if (t.kind === "fade") return { opacity: progress };
  const distance = (1 - progress) * 100;
  if (t.kind === "slide-left") return { transform: `translateX(${distance}%)` };
  if (t.kind === "slide-right")
    return { transform: `translateX(${-distance}%)` };
  if (t.kind === "slide-up") return { transform: `translateY(${distance}%)` };
  if (t.kind === "slide-down")
    return { transform: `translateY(${-distance}%)` };
  return {
    clipPath:
      t.kind === "wipe-left"
        ? `inset(0 0 0 ${distance}%)`
        : `inset(0 ${distance}% 0 0)`,
  };
}
export function frameHeightPx(
  clip: Clip,
  _width: number,
  height: number,
): number {
  return clip.appearance?.frame === "window" &&
    clip.appearance?.shape !== "circle"
    ? Math.max(1, Math.round(Math.min(32, height * 0.12)))
    : 0;
}
export function shapeStyle(
  clip: Clip,
  width: number,
  height: number,
): { clipPath?: string; borderRadius?: string } {
  if (clip.appearance?.shape === "circle")
    return { clipPath: "circle(closest-side at 50% 50%)" };
  if (
    clip.appearance?.shape === "rounded" ||
    clip.appearance?.frame === "window"
  ) {
    const r = Math.min(width, height) * 0.08;
    return { borderRadius: `${(r / width) * 100}% / ${(r / height) * 100}%` };
  }
  return {};
}
