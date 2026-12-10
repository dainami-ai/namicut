// Editor layout: which boxes show (side panel, transcript, timeline), drag-to-snap, Big preview and Reset.
// Pure so it can be tested; the editor keeps the result in React state and localStorage.

/** Drag a side panel or the transcript this far past its minimum width and it snaps shut. */
export const SNAP_PAST = 70;
/** From the closed edge, a drag must travel this far before the box opens again (a click does nothing). */
export const REOPEN_AFTER = 20;
export const TIMELINE_MIN = 160;
/** Drag the timeline this far below its minimum height and it snaps to the compact size. */
export const TIMELINE_SNAP_PAST = 40;
/** The divider starts showing "will snap" this far below the timeline's minimum. */
export const TIMELINE_WARN_PAST = 15;
/**
 * Compact timeline: toolbar (44) + ruler (30) + the main footage lane with its words and waveform (72) + the
 * scroll bar (14) + borders (2). It shows one lane in full, so it can be a touch taller than the smallest normal one.
 */
export const COMPACT_TIMELINE = 162;
export const SIDE_MIN = 230;
export const TRANSCRIPT_MIN = 210;
export const DEFAULT_SIZES = { rightWidth: 270, leftWidth: 332, timelineHeight: 290 } as const;

/** What a Big preview remembers, so a second click brings it back. */
export type LayoutMemory = { side: boolean; transcript: boolean; timeline: boolean; compact: boolean };
/** Global (all projects): side panel, timeline, compact and the Big preview memory. */
export type PanelLayout = { side: boolean; timeline: boolean; compact: boolean; big: LayoutMemory | null };
/** The layout plus the transcript, which is folded per project (as before). */
export type Panels = PanelLayout & { transcript: boolean };

export const DEFAULT_LAYOUT: PanelLayout = { side: true, timeline: true, compact: false, big: null };
export const LAYOUT_KEY = "editorPanels";

type Store = { getItem(key: string): string | null; setItem(key: string, value: string): void };

export function loadLayout(store: Store): PanelLayout {
  try {
    const saved = JSON.parse(store.getItem(LAYOUT_KEY) || "{}");
    const flag = (v: unknown, d: boolean) => (typeof v === "boolean" ? v : d);
    const big = saved?.big && typeof saved.big === "object"
      ? { side: flag(saved.big.side, true), transcript: flag(saved.big.transcript, true), timeline: flag(saved.big.timeline, true), compact: flag(saved.big.compact, false) }
      : null;
    return { side: flag(saved?.side, true), timeline: flag(saved?.timeline, true), compact: flag(saved?.compact, false), big };
  } catch {
    return { ...DEFAULT_LAYOUT };
  }
}

export function saveLayout(store: Store, layout: PanelLayout) {
  store.setItem(LAYOUT_KEY, JSON.stringify(layout));
}

/** Show or hide one box from the Panels menu. Any manual change ends Big preview (its ✓ goes off). */
export function toggleBox(panels: Panels, box: "side" | "transcript" | "timeline"): Panels {
  return { ...panels, [box]: !panels[box], big: null };
}

/** Big preview: hide both panels and use the small timeline. Again: the previous layout comes back. */
export function toggleBig(panels: Panels): Panels {
  if (panels.big) return { ...panels, ...panels.big, big: null };
  const { side, transcript, timeline, compact } = panels;
  return { side: false, transcript: false, timeline: true, compact: true, big: { side, transcript, timeline, compact } };
}

/** Reset layout: everything shows, at default sizes. */
export function resetPanels(): Panels {
  return { ...DEFAULT_LAYOUT, transcript: true };
}

/**
 * Anything that switches the side panel (a rail icon, ⌘1–⌘8, clicking a clip, caption or layout segment, a review
 * marker, the zoom tool, Library add, Edit on Page, an agent's selection) also opens it when it was closed.
 */
export function openSide(layout: PanelLayout): PanelLayout {
  return layout.side ? layout : { ...layout, side: true, big: null };
}

/** A rail icon: the lit one closes the side panel; any other one opens it on that panel. */
export function railClick(layout: PanelLayout, current: string, clicked: string): { layout: PanelLayout; close: boolean } {
  if (layout.side && current === clicked) return { layout: { ...layout, side: false }, close: true };
  return { layout: openSide(layout), close: false };
}

export type DragResult = { closed: boolean; value: number; warn: boolean };

/**
 * A side panel or transcript divider. `start` is the width when the drag began, `delta` how far it has moved
 * (towards growing). Past `min - SNAP_PAST` it snaps shut; in the last half before that the divider warns.
 * A drag that starts on a closed box must travel REOPEN_AFTER before it opens (at the minimum width).
 */
export function dragWidth(start: number, delta: number, min: number, max: number, startClosed = false): DragResult {
  const raw = (startClosed ? min - SNAP_PAST - REOPEN_AFTER : start) + delta;
  if (raw < min - SNAP_PAST) return { closed: true, value: start, warn: false };
  return { closed: false, value: Math.max(min, Math.min(max, Math.round(raw))), warn: raw < min - SNAP_PAST / 2 };
}

/** The timeline divider: below `min - TIMELINE_SNAP_PAST` it snaps to compact; drag up for the normal size again. */
export function dragTimeline(start: number, delta: number, max: number, startCompact = false, min = TIMELINE_MIN): DragResult {
  const raw = (startCompact ? min - TIMELINE_SNAP_PAST - REOPEN_AFTER : start) + delta;
  if (raw < min - TIMELINE_SNAP_PAST) return { closed: true, value: COMPACT_TIMELINE, warn: false };
  return { closed: false, value: Math.max(min, Math.min(max, Math.round(raw))), warn: raw < min - TIMELINE_WARN_PAST };
}

/**
 * "Playback 1×" is a fixed width so it never jumps when the speed changes: 10 px left, the widest label
 * ("Playback 0.25×"), 6 px, a 12 px chevron and 8 px right.
 */
export function speedMenuWidth(widestLabel: number) {
  return Math.ceil(10 + widestLabel + 6 + 12 + 8);
}
export const SPEED_MENU_WIDTH = 120;
