import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  apply,
  createProject,
  fullRect,
  ticks,
  uid,
  type Clip,
  type Project,
} from "../packages/project-core/index";
import { ProjectStore } from "../packages/project-core/store";
import {
  deleteClipCommand,
  findTrackGapAt,
  trackGaps,
} from "../packages/project-core/timeline-gaps";

const clip = (v: Partial<Clip> & Pick<Clip, "trackId" | "start" | "duration">): Clip => ({
  id: uid(),
  assetId: "cam",
  name: "clip",
  in: 0,
  rect: fullRect(),
  fit: "cover",
  volume: 1,
  muted: false,
  ...v,
});

function sampleProject(): Project {
  const p = createProject("Ripple test");
  p.tracks.push({ id: "overlay-1", kind: "video", name: "Overlay" });
  p.assets.push(
    { id: "cam", kind: "video", name: "cam.mp4", path: "cam.mp4", duration: ticks(30), width: 1920, height: 1080, hasAudio: true },
    { id: "scr", kind: "video", name: "scr.mov", path: "scr.mov", duration: ticks(30), width: 1920, height: 1080, hasAudio: false },
    { id: "sfx", kind: "audio", name: "pop.wav", path: "pop.wav", duration: ticks(10), hasAudio: true },
    { id: "img", kind: "image", name: "logo.png", path: "logo.png", duration: ticks(5), width: 400, height: 400, hasAudio: false },
  );
  p.motions.push({
    id: "m1",
    name: "Card",
    engine: "hyperframes/1",
    source: "<div/>",
    parameters: {},
    duration: ticks(5),
    revision: 1,
  });
  return p;
}

test("deleting a main picture clip ripple-cuts and closes the gap in one undo step", async () => {
  const p = sampleProject();
  const c1 = clip({ trackId: "camera", start: 0, duration: ticks(4), in: 0 });
  const c2 = clip({ trackId: "camera", start: ticks(4), duration: ticks(3), in: ticks(4) });
  const c3 = clip({ trackId: "camera", start: ticks(7), duration: ticks(5), in: ticks(7) });
  const mic = clip({ trackId: "audio", assetId: "sfx", start: ticks(8), duration: ticks(1), in: 0 });
  p.clips = [c1, c2, c3, mic];

  const cmd = deleteClipCommand(p, c2.id);
  assert.deepEqual(cmd, { type: "cutRange", start: ticks(4), end: ticks(7), ripple: true });

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "nami-ripple-"));
  try {
    const store = new ProjectStore();
    await store.setWorkspace(dir);
    await store.create("Ripple");
    store.project!.assets = p.assets;
    store.project!.tracks = p.tracks;
    store.project!.clips = structuredClone(p.clips);
    const revBefore = store.project!.revision;

    await store.commit(cmd!, revBefore);
    const after = store.project!;
    assert.equal(after.revision, revBefore + 1);
    const camClips = after.clips.filter((c) => c.trackId === "camera").sort((a, b) => a.start - b.start);
    assert.equal(camClips.length, 2);
    assert.equal(camClips[0].start, 0);
    assert.equal(camClips[0].duration, ticks(4));
    assert.equal(camClips[1].start, ticks(4));
    assert.equal(camClips[1].duration, ticks(5));
    // Linked/subsequent audio shifted left by 3s to stay in sync
    assert.equal(after.clips.find((c) => c.id === mic.id)?.start, ticks(5));
    assert.deepEqual(trackGaps(after, "camera"), []);

    // One undo step restores the deleted clip and original timing
    await store.history("undo", after.revision);
    const undone = store.project!;
    const restoredCam = undone.clips.filter((c) => c.trackId === "camera").sort((a, b) => a.start - b.start);
    assert.equal(restoredCam.length, 3);
    assert.deepEqual(restoredCam.map((c) => [c.start, c.duration]), [
      [0, ticks(4)],
      [ticks(4), ticks(3)],
      [ticks(7), ticks(5)],
    ]);
    assert.equal(undone.clips.find((c) => c.id === mic.id)?.start, ticks(8));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("screen clips and audio linked to camera ripple delete; overlays, graphics, and unlinked audio use plain remove", () => {
  const p = sampleProject();
  const scr = clip({ trackId: "video", assetId: "scr", start: ticks(2), duration: ticks(4) });
  const linkedCam = clip({ trackId: "camera", assetId: "cam", start: ticks(10), duration: ticks(3), linkId: "take-1" });
  const linkedMic = clip({ trackId: "audio", assetId: "sfx", start: ticks(10), duration: ticks(3), linkId: "take-1" });
  const overlay = clip({ trackId: "overlay-1", assetId: "img", start: ticks(1), duration: ticks(2) });
  const graphic = clip({ trackId: "motion", assetId: undefined, motionId: "m1", start: ticks(1), duration: ticks(2) });
  const sfx = clip({ trackId: "audio", assetId: "sfx", start: ticks(5), duration: ticks(1) });
  p.clips = [scr, linkedCam, linkedMic, overlay, graphic, sfx];

  assert.deepEqual(deleteClipCommand(p, scr.id), { type: "cutRange", start: ticks(2), end: ticks(6), ripple: true });
  assert.deepEqual(deleteClipCommand(p, linkedMic.id), { type: "cutRange", start: ticks(10), end: ticks(13), ripple: true });

  // Plain remove for overlay, graphic, and audio-only clips (no timeline shift)
  assert.deepEqual(deleteClipCommand(p, overlay.id), { type: "remove", id: overlay.id });
  assert.deepEqual(deleteClipCommand(p, graphic.id), { type: "remove", id: graphic.id });
  assert.deepEqual(deleteClipCommand(p, sfx.id), { type: "remove", id: sfx.id });

  const afterOverlayDelete = apply(p, deleteClipCommand(p, overlay.id)!, p.revision);
  assert.equal(afterOverlayDelete.clips.find((c) => c.id === linkedCam.id)?.start, ticks(10));
  const afterSfxDelete = apply(afterOverlayDelete, deleteClipCommand(afterOverlayDelete, sfx.id)!, afterOverlayDelete.revision);
  assert.equal(afterSfxDelete.clips.find((c) => c.id === linkedCam.id)?.start, ticks(10));
});

test("trackGaps detects leading and interior camera gaps, avoids sparse B-roll screen spaces, and closes gaps cleanly", () => {
  const p = sampleProject();
  p.clips = [
    clip({ trackId: "camera", start: ticks(1), duration: ticks(4) }),       // leading 1s gap [0, 1s)
    clip({ trackId: "camera", start: ticks(5.79), duration: ticks(3) }),    // interior 0.79s gap [5s, 5.79s)
    clip({ trackId: "camera", start: ticks(8.79), duration: ticks(4) }),    // contiguous (0 gap)
    // Sparse screen B-roll over continuous camera should not create bogus gap chips
    clip({ trackId: "video", assetId: "scr", start: ticks(2), duration: ticks(1) }),
    clip({ trackId: "video", assetId: "scr", start: ticks(9), duration: ticks(1) }),
  ];

  assert.deepEqual(trackGaps(p, "camera"), [
    { start: 0, end: ticks(1) },
    { start: ticks(5), end: ticks(5.79) },
  ]);
  assert.deepEqual(trackGaps(p, "video"), []);
  assert.deepEqual(trackGaps(p, "audio"), []);
  // Right-clicking an aligned empty hole on video still resolves the camera gap when video is empty there too
  assert.deepEqual(findTrackGapAt(p, "video", ticks(5.4)), { start: ticks(5), end: ticks(5.79) });
  // Right-clicking sparse B-roll empty space where camera is active does not offer a bogus gap
  assert.equal(findTrackGapAt(p, "video", ticks(7)), null);

  // Closing the interior gap sticks clips together
  const gap = findTrackGapAt(p, "camera", ticks(5.4))!;
  const closed = apply(p, { type: "cutRange", start: gap.start, end: gap.end, ripple: true }, p.revision);
  assert.deepEqual(trackGaps(closed, "camera"), [{ start: 0, end: ticks(1) }]);
  const cam = closed.clips.filter((c) => c.trackId === "camera").sort((a, b) => a.start - b.start);
  assert.equal(cam[1].start, ticks(5));
  assert.equal(cam[2].start, ticks(8));
});

test("trackGaps reports screen gaps on screen-only projects (no camera clips)", () => {
  const p = sampleProject();
  p.clips = [
    clip({ trackId: "video", assetId: "scr", start: 0, duration: ticks(3) }),
    clip({ trackId: "video", assetId: "scr", start: ticks(5), duration: ticks(2) }),
  ];
  assert.deepEqual(trackGaps(p, "video"), [{ start: ticks(3), end: ticks(5) }]);
  assert.deepEqual(findTrackGapAt(p, "video", ticks(4)), { start: ticks(3), end: ticks(5) });
});

test("sound that outlasts the last picture shows a gap that can be closed", () => {
  const p = sampleProject();
  p.clips = [
    clip({ trackId: "camera", start: 0, duration: ticks(4) }),
    clip({ trackId: "audio", assetId: "mic", start: 0, duration: ticks(5) }),
  ];
  assert.deepEqual(trackGaps(p, "camera"), [{ start: ticks(4), end: ticks(5) }]);
  // Screen footage over that sound means nothing is empty.
  p.clips.push(clip({ trackId: "video", assetId: "scr", start: ticks(4), duration: ticks(1) }));
  assert.deepEqual(trackGaps(p, "camera"), []);
});
