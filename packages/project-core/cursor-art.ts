// NamiCut's own cursor drawings (no third-party art). Each is drawn in a 32 × 32 box, the size of
// the real macOS pointer's image box in points; `hotspot` is the point that clicks. Preview draws
// the SVG, export rasterizes the same SVG, so both show the same shape.
export type CursorArt = { svg: string; hotspot: { x: number; y: number } };

const wrap = (body: string) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32" width="32" height="32">${body}</svg>`;
const ink = `fill="#101012" stroke="#ffffff" stroke-width="1.6" stroke-linejoin="round" stroke-linecap="round"`;

export const CURSOR_ART: Record<string, CursorArt> = {
  arrow: {
    hotspot: { x: 7, y: 4 },
    svg: wrap(`<path ${ink} d="M7 4v21.2l5.3-5.1 3.6 8.3 3.5-1.5-3.6-8.1h7.4Z"/>`),
  },
  pointer: {
    hotspot: { x: 12.5, y: 4 },
    svg: wrap(
      `<path ${ink} d="M10.3 6.2c0-1.4 1-2.4 2.2-2.4s2.2 1 2.2 2.4v7.4c.4-.8 1.2-1.3 2.1-1.3 1.2 0 2.1.9 2.2 2.1.4-.6 1.1-1 1.9-1 1.2 0 2.1.9 2.2 2.1.4-.5 1-.8 1.7-.8 1.3 0 2.2 1 2.2 2.3v5.4c0 4.2-2.9 7.3-7.3 7.3h-2.1c-2.6 0-4.4-1.1-5.9-3.2l-4.6-6.4c-.7-1-.5-2.4.5-3.1s2.2-.6 3 .3l1.7 1.9Z"/>` +
        `<path d="M15 19v5M18.5 19v5M22 19v5" stroke="#ffffff" stroke-width="1.1" stroke-linecap="round" opacity=".55"/>`,
    ),
  },
  ibeam: {
    hotspot: { x: 16, y: 16 },
    svg: wrap(
      `<path d="M12 6.5c2.2 0 3.3.6 4 1.6.7-1 1.8-1.6 4-1.6M12 25.5c2.2 0 3.3-.6 4-1.6.7 1 1.8 1.6 4 1.6M16 8.1v15.8M13.5 16h5" fill="none" stroke="#ffffff" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"/>` +
        `<path d="M12 6.5c2.2 0 3.3.6 4 1.6.7-1 1.8-1.6 4-1.6M12 25.5c2.2 0 3.3-.6 4-1.6.7 1 1.8 1.6 4 1.6M16 8.1v15.8M13.5 16h5" fill="none" stroke="#101012" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/>`,
    ),
  },
  crosshair: {
    hotspot: { x: 16, y: 16 },
    svg: wrap(
      `<path d="M16 5v22M5 16h22" stroke="#ffffff" stroke-width="4" stroke-linecap="round"/><path d="M16 5v22M5 16h22" stroke="#101012" stroke-width="1.7" stroke-linecap="round"/>`,
    ),
  },
  resizeLeftRight: {
    hotspot: { x: 16, y: 16 },
    svg: wrap(`<path ${ink} d="M3.5 16l6.5-6.2v3.8h12v-3.8l6.5 6.2-6.5 6.2v-3.8H10v3.8Z"/>`),
  },
  resizeUpDown: {
    hotspot: { x: 16, y: 16 },
    svg: wrap(`<path ${ink} d="M16 3.5l6.2 6.5h-3.8v12h3.8L16 28.5 9.8 22h3.8V10H9.8Z"/>`),
  },
  notAllowed: {
    hotspot: { x: 16, y: 16 },
    svg: wrap(
      `<circle cx="16" cy="16" r="10" fill="none" stroke="#ffffff" stroke-width="6"/><circle cx="16" cy="16" r="10" fill="none" stroke="#101012" stroke-width="3"/><path d="M9 9l14 14" stroke="#ffffff" stroke-width="6" stroke-linecap="round"/><path d="M9 9l14 14" stroke="#101012" stroke-width="3" stroke-linecap="round"/>`,
    ),
  },
};

/** Two-tone click ring (white with a thin dark edge) in a 100 × 100 box, radius 1 = 50. */
export function ringSVG(radius: number, opacity: number) {
  const r = Math.max(0.5, radius * 46);
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" width="100" height="100"><g opacity="${opacity.toFixed(3)}" fill="none"><circle cx="50" cy="50" r="${r.toFixed(2)}" stroke="#101012" stroke-opacity=".55" stroke-width="7"/><circle cx="50" cy="50" r="${r.toFixed(2)}" stroke="#ffffff" stroke-width="4.2"/></g></svg>`;
}
