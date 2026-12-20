import test from "node:test";
import assert from "node:assert/strict";
import { captureDestination } from "../packages/project-core/material-place";
import {
  CAMERA_BOX_PAD, CAMERA_BOX_SIZES, cameraBoxBounds, cameraBoxSpot, defaultCameraBox, resizeCameraBox, validCameraBox,
} from "../packages/project-core/camera-box";
import { allowPagePermission } from "../apps/desktop/permissions";

test("Record window destination: film unless asked for Materials; a Page spot only when valid", () => {
  // Top-bar Record / Film ＋ → Record…: no destination, a take on the timeline.
  assert.deepEqual(captureDestination({ kind: "display", sourceId: 1 }), { materials: false });
  assert.deepEqual(captureDestination({ destination: "film", place: { kind: "line", blockId: "e1" } }), { materials: false });
  assert.deepEqual(captureDestination(undefined), { materials: false });
  // /record on a line, a cell's Record…, the Materials panel's red dot.
  assert.deepEqual(captureDestination({ destination: "materials", place: { kind: "line", blockId: "e1" } }), { materials: true, place: { kind: "line", blockId: "e1" } });
  assert.deepEqual(captureDestination({ destination: "materials", place: { kind: "cell", blockId: "t1", r: 2, c: 3 } }), { materials: true, place: { kind: "cell", blockId: "t1", r: 2, c: 3 } });
  assert.deepEqual(captureDestination({ destination: "materials" }), { materials: true });
  // A bad spot from the renderer still records into Materials, just not onto the Page.
  assert.deepEqual(captureDestination({ destination: "materials", place: { kind: "cell", blockId: "../x", r: 0, c: 0 } }), { materials: true });
});

test("camera box prefs: shown, size and spot round-trip; junk falls back to shown M", () => {
  const saved = { shown: false, size: "L" as const, x: 1500, y: 620 };
  assert.deepEqual(validCameraBox(JSON.parse(JSON.stringify(saved))), saved);
  assert.deepEqual(validCameraBox(null), defaultCameraBox());
  assert.deepEqual(validCameraBox({ shown: "no", size: "XL", x: "1", y: 2 }), { shown: true, size: "M" });
  assert.deepEqual(validCameraBox({ size: "S", x: 10.6, y: -20.2 }), { shown: true, size: "S", x: 11, y: -20 });
  assert.deepEqual(validCameraBox({ x: 1e9, y: 0 }), { shown: true, size: "M" });
});

test("camera box spot: bottom-left of the recorded screen first, then where it was left (if still on a display)", () => {
  const main = { x: 0, y: 25, width: 1440, height: 850 }, second = { x: 1440, y: 0, width: 2560, height: 1415 };
  const side = CAMERA_BOX_SIZES.M, pad = CAMERA_BOX_PAD;
  // First time: 40 px in from the bottom-left of the recorded screen's work area.
  const first = cameraBoxBounds(defaultCameraBox(), main, [main, second]);
  assert.deepEqual(first, { x: 40 - pad, y: 25 + 850 - 40 - side - pad, width: side + 2 * pad, height: side + 2 * pad });
  assert.deepEqual(cameraBoxSpot(first), { x: 40, y: 25 + 850 - 40 - side });
  // Recording the second screen starts it there.
  assert.equal(cameraBoxSpot(cameraBoxBounds(defaultCameraBox(), second, [main, second])).x, 1480);
  // Dragged onto the second display last time: it opens there again, whatever is recorded.
  const left = { ...defaultCameraBox(), x: 3000, y: 900 };
  assert.deepEqual(cameraBoxSpot(cameraBoxBounds(left, main, [main, second])), { x: 3000, y: 900 });
  // That display is gone: back to bottom-left of the recorded screen.
  assert.deepEqual(cameraBoxSpot(cameraBoxBounds(left, main, [main])), cameraBoxSpot(first));
  // Half off the edge: pulled fully onto its display.
  assert.deepEqual(cameraBoxSpot(cameraBoxBounds({ ...left, x: 1300, y: 500 }, main, [main, second])), { x: 1440 - side, y: 500 });
});

test("camera box size change: bottom-left box grows up and right, bottom-right grows up and left, stays on screen", () => {
  const d = { x: 0, y: 0, width: 1440, height: 900 }, pad = CAMERA_BOX_PAD;
  const m = cameraBoxBounds(defaultCameraBox(), d, [d]);
  const l = resizeCameraBox(m, "L", d);
  assert.equal(l.x, m.x, "left edge kept");
  assert.equal(l.y + l.height, m.y + m.height, "bottom edge kept");
  assert.equal(l.width, CAMERA_BOX_SIZES.L + 2 * pad);
  const right = { x: 1440 - 300, y: 900 - 300, width: 252, height: 252 };
  const s = resizeCameraBox(right, "S", d);
  assert.equal(s.x + s.width, right.x + right.width, "right edge kept");
  assert.equal(s.y + s.height, right.y + right.height);
  // Top-left corner at the screen edge: an L never leaves the display (only its shadow pad may).
  const corner = resizeCameraBox({ x: -pad, y: -pad, width: 192, height: 192 }, "L", d);
  assert.deepEqual([corner.x, corner.y], [-pad, -pad]);
});

test("no page may open a camera (the camera box shows the recorder's frames); pages still get only full screen", () => {
  assert.equal(allowPagePermission("media"), false);
});

import { CameraBoxFeed } from "../packages/project-core/camera-box";
import { nextTarget, placeMaterialOps } from "../packages/project-core/material-place";
import {
  changeMaterialPrompt, clipForWindow, materialPromptSetting, MATERIAL_MIC_KEY, readMaterialMic, writeMaterialMic,
  type MaterialPrompt,
} from "../apps/desktop/renderer/record-material";
import { startExclusive } from "../apps/desktop/capture-start";

test("camera box feed: one frame in flight, held while hidden or loading, resumes on show", () => {
  const sent: number[] = [];
  const feed = new CameraBoxFeed((f) => sent.push(f.sequence));
  feed.frame({ sequence: 1, image: "a" }); // still loading: held, not acknowledged
  assert.deepEqual(sent, []);
  assert.equal(feed.ack(1), false, "a held frame is not acknowledged, so the recorder sends nothing more");
  feed.setVisible(true);
  assert.deepEqual(sent, [1], "showing sends the held frame");
  assert.equal(feed.ack(2), false, "only the frame in flight");
  assert.equal(feed.ack(1), true);
  assert.equal(feed.ack(1), false, "once");
  feed.setVisible(false);
  feed.frame({ sequence: 2, image: "b" });
  feed.frame({ sequence: 3, image: "c" });
  assert.deepEqual(sent, [1]);
  feed.setVisible(true);
  assert.deepEqual(sent, [1, 3], "the newest held frame");
});

test("a late materialRecorded only lands in its own Record material window", () => {
  const open = { session: "s2", place: { kind: "line" as const, blockId: "e1" } };
  const event = (session: unknown, extra = {}) => ({ type: "materialRecorded", projectId: "p", session, assetId: "a1", name: "Proof · clip 1", ...extra });
  assert.equal(clipForWindow(open, "p", event("s1", { place: { kind: "line", blockId: "x" } })), null, "earlier window's clip");
  assert.equal(clipForWindow(open, "p", event(undefined)), null, "no session");
  assert.equal(clipForWindow(open, "p", event("")), null);
  assert.equal(clipForWindow(null, "p", event("s2")), null, "film Record open");
  assert.equal(clipForWindow(open, "q", event("s2")), null, "other project");
  const mine = clipForWindow(open, "p", event("s2", { place: { kind: "line", blockId: "v9" }, cameraId: "c1" }));
  assert.deepEqual(mine, { clip: { assetId: "a1", name: "Proof · clip 1", cameraId: "c1" }, place: { kind: "line", blockId: "v9" } });
  // From the Materials panel (no spot), a clip never gives the window a spot.
  assert.equal(clipForWindow({ session: "s3" }, "p", event("s3", { place: { kind: "line", blockId: "v9" } }))!.place, undefined);
});

test("Record material teleprompter: off for a new window, kept between clips, never the film's", () => {
  const film = { on: true, text: "Film script", source: "standalone", wpm: 150 };
  let local: MaterialPrompt = { on: false };
  assert.equal(materialPromptSetting(local, "s1", film).on, false, "starts off even when the film's is on");
  assert.equal(materialPromptSetting(local, "s1", film).text, "Film script");
  local = changeMaterialPrompt(local, "s1", { on: true });
  local = changeMaterialPrompt(local, "s1", { text: "Clip lines", source: "standalone" });
  local = changeMaterialPrompt(local, "s1", { wpm: 180 });
  // The window closes for the recording and reopens: same session, still on.
  assert.deepEqual(materialPromptSetting(local, "s1", film), { on: true, text: "Clip lines", source: "standalone", wpm: 180 });
  assert.equal(film.text, "Film script");
  assert.equal(film.wpm, 150);
  // A new Record material window starts off again.
  assert.equal(materialPromptSetting(local, "s2", film).on, false);
  assert.equal(changeMaterialPrompt(local, "s2", { wpm: 120 }).on, false, "changing speed doesn't switch it on");
});

test("Record material mic: on by default with the last device, and remembered", () => {
  const prefs = new Map<string, string>();
  assert.deepEqual(readMaterialMic((k) => prefs.get(k) ?? null), { on: true, id: "" });
  writeMaterialMic((k, v) => prefs.set(k, v), { on: true, id: "usb-mic" });
  assert.deepEqual(readMaterialMic((k) => prefs.get(k) ?? null), { on: true, id: "usb-mic" });
  writeMaterialMic((k, v) => prefs.set(k, v), { on: false, id: "usb-mic" });
  assert.equal(prefs.get(MATERIAL_MIC_KEY), "off");
  assert.deepEqual(readMaterialMic((k) => prefs.get(k) ?? null), { on: false, id: "usb-mic" });
});

test("a double Start can't launch two recordings; a failed start frees the recorder", async () => {
  let capturing = false, launched = 0;
  const take = () => { if (capturing) throw new Error("Finish the current recording or operation first"); capturing = true; };
  const giveBack = () => { capturing = false; };
  let release!: () => void;
  const slow = new Promise<void>((r) => (release = r));
  const first = startExclusive(take, giveBack, async () => { await slow; launched++; });
  await assert.rejects(startExclusive(take, giveBack, async () => { launched++; }), /Finish the current recording/);
  release();
  await first;
  assert.equal(launched, 1);
  capturing = false;
  await assert.rejects(startExclusive(take, giveBack, async () => { throw new Error("disk full"); }), /disk full/);
  assert.equal(capturing, false, "given back after a failed start");
  await startExclusive(take, giveBack, async () => { launched++; });
  assert.equal(launched, 2);
});

test("a cell that is gone falls back to a block after its table, and later clips follow that block", () => {
  const page = { blocks: [{ id: "t1", type: "table", by: "user", rows: [["Hook", ""]] }, { id: "p2", type: "text", by: "user", text: "After" }] } as any;
  const gone = { kind: "cell" as const, blockId: "t1", r: 5, c: 1 };
  const ops = placeMaterialOps(page, gone, { assetId: "a1", kind: "video", name: "clip 1" }, () => "v1");
  assert.deepEqual(ops.map((o) => o.op), ["add"]);
  assert.deepEqual(nextTarget(gone, ops), { kind: "line", blockId: "v1" });
  // A cell that is still there keeps getting chips.
  const cell = { kind: "cell" as const, blockId: "t1", r: 0, c: 1 };
  const chip = placeMaterialOps(page, cell, { assetId: "a2", kind: "video", name: "clip 2" }, () => "v2");
  assert.deepEqual(chip.map((o) => o.op), ["update"]);
  assert.deepEqual(nextTarget(cell, chip), cell);
});

test("top-bar Record on the Page: the spot is the cell or line last clicked, and the Page's registration wins", async () => {
  const { parseHTML } = await import("linkedom");
  const { spotFromElement, onPageRecord, recordOnPage } = await import("../apps/desktop/renderer/record-material");
  const { document } = parseHTML(`<html><body><section>
    <div data-block-id="h1"><h2 id="head">Hook</h2></div>
    <div data-block-id="t1"><table><tr><td data-cell="2,1"><span id="cell">Say hi</span></td></tr></table></div>
  </section><p id="outside">x</p></body></html>`);
  assert.deepEqual(spotFromElement(document.getElementById("head")), { kind: "line", blockId: "h1" });
  assert.deepEqual(spotFromElement(document.getElementById("cell")), { kind: "cell", blockId: "t1", r: 2, c: 1 });
  assert.equal(spotFromElement(document.getElementById("outside")), null);
  assert.equal(spotFromElement(null), null);
  // No Page open: the caller records the film.
  assert.equal(recordOnPage(), false);
  let calls = 0;
  const off = onPageRecord(() => { calls++; });
  assert.equal(recordOnPage(), true);
  assert.equal(calls, 1);
  off();
  assert.equal(recordOnPage(), false);
});

test("recorder bar: a Page-only prompter gets a Page switch; no prompter, no switch", async () => {
  const { barDocument } = await import("../apps/desktop/recorder-bar");
  assert.match(barDocument("Hook", { camera: false, prompt: true, promptLabel: "Page" }), /aria-label="Page"/);
  assert.match(barDocument("Hook", { camera: false, prompt: true }), /aria-label="Teleprompter"/);
  assert.doesNotMatch(barDocument("Hook", { camera: false, prompt: false }), /id="prompt"/);
});
