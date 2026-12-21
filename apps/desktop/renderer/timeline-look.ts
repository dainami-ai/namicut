// Timeline look: speed badge text, lane heights per size, "fit all lanes" and when the word line shows.

export type LaneSize = "small" | "normal" | "large";
export type LaneKind = "speech" | "picture" | "graphic" | "sound" | "caption";
export const LANE_SIZES: LaneSize[] = ["small", "normal", "large"];

/** Lane heights in px. A speech lane (camera with sound) is 64 px at normal size. */
export const LANE_HEIGHTS: Record<LaneSize, Record<LaneKind, number>> = {
  small: { speech: 40, picture: 32, graphic: 26, sound: 30, caption: 26 },
  normal: { speech: 64, picture: 48, graphic: 34, sound: 44, caption: 30 },
  large: { speech: 96, picture: 72, graphic: 44, sound: 64, caption: 36 },
};

/** Zoom (px per second) from which the word line shows even on small lanes. */
export const WORDS_ZOOM = 120;

/** "1.2×" for a sped clip, rounded to one decimal place; null at normal speed. */
export function speedBadge(speed: number | undefined): string | null {
  if (speed === undefined || !Number.isFinite(speed) || Math.abs(speed - 1) < 1e-6) return null;
  const rounded = Math.round(speed * 10) / 10;
  return rounded === 1 ? `${speed.toFixed(2)}×` : `${rounded.toFixed(1)}×`;
}

export function lanesHeight(lanes: LaneKind[], size: LaneSize) {
  return lanes.reduce((sum, kind) => sum + LANE_HEIGHTS[size][kind], 0);
}

/** The biggest size where every lane fits the space; small when none does. */
export function fitLaneSize(lanes: LaneKind[], space: number): LaneSize {
  for (const size of [...LANE_SIZES].reverse()) if (lanesHeight(lanes, size) <= space) return size;
  return "small";
}

/** The word line shows at normal height and up, or when zoomed in on small lanes. */
export function showWordLine(size: LaneSize, zoom: number) {
  return size !== "small" || zoom >= WORDS_ZOOM;
}
