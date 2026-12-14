import test from "node:test";
import assert from "node:assert/strict";
import {
  COMPACT_TIMELINE, DEFAULT_LAYOUT, LAYOUT_KEY, REOPEN_AFTER, SIDE_MIN, SNAP_PAST, SPEED_MENU_WIDTH, TIMELINE_MIN, TRANSCRIPT_MIN,
  dragTimeline, dragWidth, loadLayout, openSide, railClick, resetPanels, saveLayout, speedMenuWidth, toggleBig, toggleBox, type Panels,
} from "../apps/desktop/renderer/editor-layout";
import { allowPagePermission, appMenuTemplate } from "../apps/desktop/permissions";

const memory = () => { const m = new Map<string, string>(); return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), m }; };

test("side panel / transcript divider snaps shut about 70 px past the minimum", () => {
  // Inside the normal range it follows the drag, clamped to min and max.
  assert.deepEqual(dragWidth(270, 30, SIDE_MIN, 400), { closed: false, value: 300, warn: false });
  assert.deepEqual(dragWidth(270, 500, SIDE_MIN, 400), { closed: false, value: 400, warn: false });
  // Just under the minimum: stays at the minimum, no warning yet.
  assert.deepEqual(dragWidth(270, -60, SIDE_MIN, 400), { closed: false, value: SIDE_MIN, warn: false });
  // Past half the snap distance: the divider warns it will snap.
  assert.equal(dragWidth(270, -40 - SNAP_PAST / 2 - 1, SIDE_MIN, 400).warn, true);
  // Past the snap distance: shut, and the width it had before the drag is kept for reopening.
  assert.deepEqual(dragWidth(270, -(270 - SIDE_MIN) - SNAP_PAST - 1, SIDE_MIN, 400), { closed: true, value: 270, warn: false });
  // Dragging back in the same gesture opens it again.
  assert.equal(dragWidth(270, -(270 - SIDE_MIN) - SNAP_PAST + 5, SIDE_MIN, 400).closed, false);
  // Transcript uses its own minimum.
  assert.equal(dragWidth(332, -(332 - TRANSCRIPT_MIN) - SNAP_PAST - 1, TRANSCRIPT_MIN, 420).closed, true);
});

test("dragging a closed edge back out opens it only after a real drag, at the minimum", () => {
  assert.equal(dragWidth(270, 0, SIDE_MIN, 400, true).closed, true);
  assert.equal(dragWidth(270, REOPEN_AFTER - 1, SIDE_MIN, 400, true).closed, true);
  assert.deepEqual(dragWidth(270, REOPEN_AFTER, SIDE_MIN, 400, true), { closed: false, value: SIDE_MIN, warn: true });
  assert.equal(dragWidth(270, REOPEN_AFTER + SNAP_PAST + 50, SIDE_MIN, 400, true).value, SIDE_MIN + 50);
});

test("timeline divider snaps to the compact 112 px timeline about 40 px under 160 px", () => {
  assert.deepEqual(dragTimeline(290, -100, 500), { closed: false, value: 190, warn: false });
  assert.deepEqual(dragTimeline(290, -140, 500), { closed: false, value: TIMELINE_MIN, warn: false });
  assert.equal(dragTimeline(290, -150, 500).warn, true);
  assert.deepEqual(dragTimeline(290, -171, 500), { closed: true, value: COMPACT_TIMELINE, warn: false });
  // From compact, a click does nothing; a real drag up gives the normal size back.
  assert.equal(dragTimeline(COMPACT_TIMELINE, 0, 500, true).closed, true);
  assert.equal(dragTimeline(COMPACT_TIMELINE, 19, 500, true).closed, true);
  assert.deepEqual(dragTimeline(COMPACT_TIMELINE, 100, 500, true), { closed: false, value: 200, warn: false });
  // The compact timeline fits toolbar, ruler, one full footage lane with words and the scroll bar.
  assert.equal(COMPACT_TIMELINE, 44 + 30 + 72 + 14 + 2);
});

test("panels show and hide, Big preview remembers the layout, Reset shows everything", () => {
  const start: Panels = { ...DEFAULT_LAYOUT, transcript: true };
  const noSide = toggleBox(start, "side");
  assert.equal(noSide.side, false);
  assert.equal(toggleBox(noSide, "side").side, true);
  assert.equal(toggleBox(start, "timeline").timeline, false);
  assert.equal(toggleBox(start, "transcript").transcript, false);

  // Big preview from a layout with the side panel closed and the timeline hidden.
  const before: Panels = { side: false, transcript: true, timeline: false, compact: false, big: null };
  const big = toggleBig(before);
  assert.deepEqual({ ...big, big: undefined }, { side: false, transcript: false, timeline: true, compact: true, big: undefined });
  assert.ok(big.big);
  // Second click: the previous layout comes back exactly.
  assert.deepEqual(toggleBig(big), before);
  // A manual change while in Big preview ends it (no ✓), and keeps the change.
  const changed = toggleBox(big, "transcript");
  assert.equal(changed.big, null);
  assert.equal(changed.transcript, true);

  assert.deepEqual(resetPanels(), { side: true, transcript: true, timeline: true, compact: false, big: null });
});

test("the layout is remembered across restarts and survives a bad saved value", () => {
  const store = memory();
  assert.deepEqual(loadLayout(store), DEFAULT_LAYOUT);
  const big = toggleBig({ ...DEFAULT_LAYOUT, transcript: true });
  saveLayout(store, big);
  const { transcript: _transcript, ...layout } = big;
  assert.deepEqual(loadLayout(store), layout);
  store.setItem(LAYOUT_KEY, "{not json");
  assert.deepEqual(loadLayout(store), DEFAULT_LAYOUT);
  store.setItem(LAYOUT_KEY, JSON.stringify({ side: "no", timeline: false }));
  assert.deepEqual(loadLayout(store), { ...DEFAULT_LAYOUT, timeline: false });
});

test("selecting into the side panel re-opens it; the lit rail icon closes it", () => {
  const closed = { ...DEFAULT_LAYOUT, side: false };
  assert.equal(openSide(closed).side, true);
  assert.equal(openSide(DEFAULT_LAYOUT), DEFAULT_LAYOUT);
  // Opening from Big preview ends Big preview.
  const big = toggleBig({ ...DEFAULT_LAYOUT, transcript: true });
  const { transcript: _t, ...bigLayout } = big;
  assert.equal(openSide(bigLayout).big, null);

  assert.deepEqual(railClick(DEFAULT_LAYOUT, "canvas", "canvas"), { layout: { ...DEFAULT_LAYOUT, side: false }, close: true });
  assert.deepEqual(railClick(DEFAULT_LAYOUT, "canvas", "zoom"), { layout: DEFAULT_LAYOUT, close: false });
  assert.deepEqual(railClick(closed, "canvas", "canvas"), { layout: DEFAULT_LAYOUT, close: false });
});

test("only full screen is allowed of the page permissions", () => {
  assert.equal(allowPagePermission("fullscreen"), true);
  for (const p of ["media", "notifications", "geolocation", "clipboard-read", "openExternal", "pointerLock", "midi", "display-capture", ""])
    assert.equal(allowPagePermission(p), false, p);
});

test("View menu: Full screen video replaces Toggle Full Screen on the same keys", () => {
  let opened = 0;
  const menu = appMenuTemplate("NamiCut", () => opened++, true);
  const view = menu.find((m) => m.label === "View")!;
  const flat = JSON.stringify(menu);
  assert.ok(!flat.includes("togglefullscreen") && !flat.includes("toggleFullScreen"));
  const item = view.submenu!.find((m) => m.label === "Full screen video")!;
  assert.equal(item.accelerator, "Cmd+Ctrl+F");
  item.click!({});
  assert.equal(opened, 1);
});

test("View menu: Use old player is a tick next to the developer tools that tells the page", () => {
  const sent: boolean[] = [];
  const view = appMenuTemplate("NamiCut", () => {}, true, (on) => sent.push(on)).find((m) => m.label === "View")!;
  const at = view.submenu!.findIndex((m) => m.role === "toggleDevTools");
  const item = view.submenu![at + 1];
  assert.equal(item.label, "Use old player");
  assert.equal(item.type, "checkbox");
  assert.equal(item.checked, false);
  item.click!({ checked: true });
  item.click!({ checked: false });
  assert.deepEqual(sent, [true, false]);
});

test("the Playback speed menu is a fixed width that fits its widest label", () => {
  // "Playback 0.25×" measures 80.5 px at the app's 11 px Inter.
  assert.equal(speedMenuWidth(80.5), 117);
  assert.ok(speedMenuWidth(80.5) <= SPEED_MENU_WIDTH);
});
