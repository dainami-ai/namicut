export const TRACK_LABEL_WIDTH = 144;
export const MIN_TIMELINE_ZOOM = 15;
export const MAX_TIMELINE_ZOOM = 150;
/** Keep the source time beneath the pointer stationary, except at the left boundary. */
export function anchoredZoom(oldZoom: number, nextZoom: number, scrollLeft: number, pointerX: number) {
  const zoom = Math.max(MIN_TIMELINE_ZOOM, Math.min(MAX_TIMELINE_ZOOM, nextZoom));
  const x = Math.max(TRACK_LABEL_WIDTH, pointerX) - TRACK_LABEL_WIDTH;
  const time = (scrollLeft + x) / oldZoom;
  return { zoom, scrollLeft: Math.max(0, time * zoom - x) };
}
