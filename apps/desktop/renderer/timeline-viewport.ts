export const TRACK_LABEL_WIDTH = 144;
export const MIN_TIMELINE_ZOOM = 8;
export const MAX_TIMELINE_ZOOM = 1000;
export const ZOOM_SLIDER_STEPS = 1000;

/** Keep the source time beneath the pointer stationary, except at the left boundary. */
export function anchoredZoom(oldZoom: number, nextZoom: number, scrollLeft: number, pointerX: number) {
  const zoom = Math.max(MIN_TIMELINE_ZOOM, Math.min(MAX_TIMELINE_ZOOM, nextZoom));
  const x = Math.max(TRACK_LABEL_WIDTH, pointerX) - TRACK_LABEL_WIDTH;
  const time = (scrollLeft + x) / oldZoom;
  return { zoom, scrollLeft: Math.max(0, time * zoom - x) };
}

/** Logarithmic slider mapping so zooming feels smooth and proportional from 8 to 1000 px/s. */
export function zoomToSlider(zoom: number): number {
  const clamped = Math.max(MIN_TIMELINE_ZOOM, Math.min(MAX_TIMELINE_ZOOM, zoom));
  const minL = Math.log(MIN_TIMELINE_ZOOM);
  const maxL = Math.log(MAX_TIMELINE_ZOOM);
  return Math.round(((Math.log(clamped) - minL) / (maxL - minL)) * ZOOM_SLIDER_STEPS);
}

export function sliderToZoom(value: number): number {
  const t = Math.max(0, Math.min(1, value / ZOOM_SLIDER_STEPS));
  const minL = Math.log(MIN_TIMELINE_ZOOM);
  const maxL = Math.log(MAX_TIMELINE_ZOOM);
  return Math.exp(minL + t * (maxL - minL));
}

/** Zoom level that fits `totalUs` comfortably inside the visible track area. */
export function fitTimelineZoom(totalUs: number, viewportWidth: number): number {
  const seconds = totalUs / 1_000_000;
  if (!Number.isFinite(seconds) || seconds <= 0) return 55;
  const available = Math.max(200, viewportWidth - TRACK_LABEL_WIDTH - 48);
  return Math.max(MIN_TIMELINE_ZOOM, Math.min(MAX_TIMELINE_ZOOM, available / seconds));
}

export type RulerStep = { major: number; minor: number; frames: boolean };

/** Choose readable ruler intervals from overview (10 s) down to frame-level precision (0.1 s + frames). */
export function rulerStep(zoom: number): RulerStep {
  if (zoom >= 650) return { major: 0.1, minor: 0.05, frames: true };
  if (zoom >= 340) return { major: 0.2, minor: 0.1, frames: zoom >= 500 };
  if (zoom >= 170) return { major: 0.5, minor: 0.1, frames: false };
  if (zoom >= 80) return { major: 1, minor: 0.2, frames: false };
  if (zoom >= 35) return { major: 2, minor: 0.5, frames: false };
  if (zoom >= 16) return { major: 5, minor: 1, frames: false };
  return { major: 10, minor: 2, frames: false };
}

/** Format a ruler label: MM:SS (or H:MM:SS) for >=1 s steps, MM:SS.d for sub-second steps. */
export function formatRulerTime(sec: number, majorStep: number): string {
  const safe = Math.max(0, sec);
  const hours = Math.floor(safe / 3600);
  const rem = safe - hours * 3600;
  const mins = Math.floor(rem / 60);
  const s = rem - mins * 60;
  const mm = String(mins).padStart(2, "0");
  if (majorStep < 1) {
    const ss = s.toFixed(1).padStart(4, "0");
    return hours ? `${hours}:${mm}:${ss}` : `${mm}:${ss}`;
  }
  const whole = Math.round(safe);
  const h = Math.floor(whole / 3600);
  const m = Math.floor((whole % 3600) / 60);
  const sr = whole % 60;
  const body = `${String(m).padStart(2, "0")}:${String(sr).padStart(2, "0")}`;
  return h ? `${h}:${body}` : body;
}

export type RulerTick = { key: string; left: number; label?: string };

/** Virtualized ruler ticks intersecting the visible viewport (bounded DOM count even on long timelines at 1000 px/s). */
export function visibleRulerTicks({
  zoom,
  scrollLeft,
  viewportWidth,
  timelineWidth,
  fps = 30,
  margin = 120,
}: {
  zoom: number;
  scrollLeft: number;
  viewportWidth: number;
  timelineWidth: number;
  fps?: number;
  margin?: number;
}): { major: RulerTick[]; minor: RulerTick[]; frames: RulerTick[] } {
  const safeZoom = Math.max(MIN_TIMELINE_ZOOM, zoom);
  const trackWidth = Math.max(0, timelineWidth - TRACK_LABEL_WIDTH);
  const maxSec = trackWidth / safeZoom;
  const viewTrackWidth = Math.max(200, viewportWidth - TRACK_LABEL_WIDTH);
  const startSec = Math.max(0, (scrollLeft - margin) / safeZoom);
  const endSec = Math.min(maxSec, (scrollLeft + viewTrackWidth + margin) / safeZoom);
  const step = rulerStep(safeZoom);

  const major: RulerTick[] = [];
  const majorStartIdx = Math.max(0, Math.floor(startSec / step.major));
  const majorEndIdx = Math.ceil(endSec / step.major);
  for (let i = majorStartIdx; i <= majorEndIdx; i++) {
    const t = Math.round(i * step.major * 1000) / 1000;
    if (t > maxSec + 1e-6) break;
    major.push({
      key: `M:${i}`,
      left: TRACK_LABEL_WIDTH + t * safeZoom,
      label: formatRulerTime(t, step.major),
    });
  }

  const minor: RulerTick[] = [];
  if (step.minor > 0) {
    const ratio = Math.round(step.major / step.minor);
    const minorStartIdx = Math.max(0, Math.floor(startSec / step.minor));
    const minorEndIdx = Math.ceil(endSec / step.minor);
    for (let i = minorStartIdx; i <= minorEndIdx; i++) {
      if (ratio > 0 && i % ratio === 0) continue;
      const t = Math.round(i * step.minor * 1000) / 1000;
      if (t > maxSec + 1e-6) break;
      minor.push({ key: `m:${i}`, left: TRACK_LABEL_WIDTH + t * safeZoom });
    }
  }

  const frames: RulerTick[] = [];
  if (step.frames && fps > 0 && safeZoom / fps >= 10) {
    const fStart = Math.max(0, Math.floor(startSec * fps));
    const fEnd = Math.ceil(endSec * fps);
    for (let f = fStart; f <= fEnd; f++) {
      const t = f / fps;
      if (t > maxSec + 1e-6) break;
      frames.push({ key: `f:${f}`, left: TRACK_LABEL_WIDTH + t * safeZoom });
    }
  }

  return { major, minor, frames };
}

/** The playhead line is drawn from this x (the track area starts at 144; its head shows a little to the left). */
export const PLAYHEAD_CLIP_LEFT = 137;
/** Back to playhead shows only when the playhead line is not drawn at all. Zooming can leave a fractional scroll,
 * so a playhead at 00:00 sits at x = 143.5: still on screen. */
export const playheadOffscreen = (x: number, viewportWidth: number) => x < PLAYHEAD_CLIP_LEFT || x > viewportWidth;
/** While following, page once the playhead (content x) is within 60 px of the right edge or left of the track area;
 * the new page puts it 200 px from the left. Null: no page needed. */
export function followPage(x: number, scrollLeft: number, viewWidth: number): number | null {
  return x > scrollLeft + viewWidth - 60 || x < scrollLeft + TRACK_LABEL_WIDTH ? Math.max(0, x - 200) : null;
}
/** The browser rounds a scroll the code sets to device pixels (2311.37 reads back 2311.5). Only a bigger difference
 * comes from a person, so only that may stop following. */
export const isManualScroll = (actual: number, expected: number) => Math.abs(actual - expected) > 1;
