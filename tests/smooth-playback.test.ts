import test from "node:test";
import assert from "node:assert/strict";
import { createProject, fullRect, ticks, uid, activeClips, type Clip, type Project } from "../packages/project-core/index";
import { exportFrameCount, frameTime, viewerTime } from "../packages/project-core/frames";
import { visualRunKeys, upcomingVideoClips } from "../packages/project-core/visual-runs";
import { isFullBleedBox } from "../packages/project-core/visuals";

const clip = (v: Partial<Clip> & Pick<Clip, "assetId" | "start" | "in" | "duration">): Clip => ({
  id: uid(), trackId: "camera", name: "c", rect: fullRect(), fit: "contain", volume: 1, muted: false, ...v,
});

test("splits of one file share a viewer layer; real jumps do not", () => {
  const p: Project = createProject();
  const a = clip({ assetId: "talk", start: 0, in: 0, duration: ticks(2) });
  const b = clip({ assetId: "talk", start: ticks(2), in: ticks(2), duration: ticks(3) });          // continues
  const c = clip({ assetId: "talk", start: ticks(5), in: ticks(9), duration: ticks(1) });          // source jump
  const d = clip({ assetId: "talk", start: ticks(6), in: ticks(10), duration: ticks(1) });         // continues c
  const e = clip({ assetId: "talk", start: ticks(7.5), in: ticks(11), duration: ticks(1) });       // gap on timeline
  const f = clip({ assetId: "other", start: ticks(8.5), in: ticks(12), duration: ticks(1) });      // different file
  const g = clip({ assetId: "other", start: ticks(9.5), in: ticks(13), duration: ticks(1), speed: 2 }); // speed change
  const h = clip({ assetId: "talk", start: ticks(2), in: ticks(2), duration: ticks(1), trackId: "video" }); // other track
  p.clips = [h, d, b, a, c, e, f, g];
  const keys = visualRunKeys(p);
  assert.equal(keys.get(b.id), a.id);
  assert.equal(keys.get(c.id), c.id);
  assert.equal(keys.get(d.id), c.id);
  for (const x of [e, f, g, h]) assert.equal(keys.get(x.id), x.id);
});

test("the viewer shows the export's last frame at the end instead of an empty canvas", () => {
  const total = 75_133_333, fps = 30, range = { start: 0, end: total };
  const last = frameTime(range, fps, exportFrameCount(range, fps) - 1);
  assert.equal(last, 75_100_000);
  assert.equal(viewerTime(total, fps, total), last);
  assert.equal(viewerTime(total, fps, total + 5), last);
  assert.equal(viewerTime(total, fps, 1_000_000), 1_000_000);
  assert.equal(viewerTime(0, fps, 0), 0);
  // A clip that ends with the timeline is visible on that last frame, never at `total` itself.
  const p = createProject();
  p.clips = [clip({ assetId: "talk", start: 0, in: 0, duration: total })];
  assert.equal(activeClips(p, total).length, 0);
  assert.equal(activeClips(p, viewerTime(total, fps, total)).length, 1);
});

test("upcomingVideoClips pre-warms upcoming non-continuous video cuts within lookahead", () => {
  const p = createProject();
  p.assets.push(
    { id: "talk", kind: "video", name: "talk.mp4", path: "talk.mp4", duration: ticks(60), width: 3840, height: 2160, hasAudio: true },
    { id: "still", kind: "image", name: "card.png", path: "card.png", duration: ticks(5), width: 1920, height: 1080, hasAudio: false },
    { id: "sfx", kind: "audio", name: "pop.wav", path: "pop.wav", duration: ticks(1), hasAudio: true },
  );
  const a = clip({ assetId: "talk", start: 0, in: 0, duration: ticks(10) });
  const cont = clip({ assetId: "talk", start: ticks(10), in: ticks(10), duration: ticks(5) }); // same run as a
  const cut1 = clip({ assetId: "talk", start: ticks(15), in: ticks(18), duration: ticks(8) }); // real cut
  const cut2 = clip({ assetId: "talk", start: ticks(23), in: ticks(28), duration: ticks(0.5) }); // short real cut
  const cut3 = clip({ assetId: "talk", start: ticks(23.5), in: ticks(30), duration: ticks(5) }); // right after short cut
  const img = clip({ assetId: "still", trackId: "video", start: ticks(14), in: 0, duration: ticks(2) });
  const aud = clip({ assetId: "sfx", trackId: "audio", start: ticks(14), in: 0, duration: ticks(1) });
  p.clips = [a, cont, cut1, cut2, cut3, img, aud];
  const keys = visualRunKeys(p);

  // At t=9s, `cont` shares `a`'s runKey so nothing needs pre-warming.
  assert.deepEqual(upcomingVideoClips(p, ticks(9), keys), []);
  // At t=13.5s (1.5s before real cut `cut1`), `cut1` is pre-warmed; image & audio are ignored.
  assert.deepEqual(upcomingVideoClips(p, ticks(13.5), keys).map((c) => c.id), [cut1.id]);
  // At t=12s (3s before `cut1`, outside 2.5s lookahead), nothing pre-warmed yet.
  assert.deepEqual(upcomingVideoClips(p, ticks(12), keys), []);
  // At t=22s (1s before short 0.5s `cut2` followed by `cut3`), both `cut2` and `cut3` are pre-warmed.
  assert.deepEqual(upcomingVideoClips(p, ticks(22), keys).map((c) => c.id), [cut2.id, cut3.id]);
  // Hidden tracks are skipped.
  p.tracks.find((t) => t.id === "camera")!.hidden = true;
  assert.deepEqual(upcomingVideoClips(p, ticks(13.5), keys), []);
});

test("isFullBleedBox identifies full-frame unframed preview boxes only", () => {
  const base = clip({ assetId: "talk", start: 0, in: 0, duration: ticks(5) });
  assert.equal(isFullBleedBox(fullRect(), base, 0), true);
  assert.equal(isFullBleedBox({ x: 0.02, y: 0.02, width: 0.96, height: 0.96 }, base, 0), false);
  assert.equal(isFullBleedBox(fullRect(), base, 12), false);
  assert.equal(isFullBleedBox(fullRect(), { ...base, appearance: { shape: "circle" } }, 0), false);
  assert.equal(isFullBleedBox(fullRect(), { ...base, appearance: { frame: "browser" } }, 0), false);
  assert.equal(isFullBleedBox(fullRect(), { ...base, appearance: { padding: 0.05 } }, 0), false);
});
