import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { apply, createProject, ticks, type Asset, type Motion } from "../packages/project-core/index";
import { ProjectStore } from "../packages/project-core/store";
import { describe } from "../packages/project-core/change-log";

const S = 1_000_000;

function sampleAssets() {
  const film: Asset = {
    id: "film-1",
    name: "2026_11_30_film.mp4",
    path: "media/film.mp4",
    duration: ticks(60),
    kind: "video",
    width: 1920,
    height: 1080,
    hasAudio: true,
  };
  const screen: Asset = {
    id: "mat-1",
    name: "Screen recording getting new styles.mov",
    path: "media/styles.mov",
    duration: ticks(120),
    kind: "video",
    width: 2560,
    height: 1440,
    hasAudio: false,
  };
  const sound: Asset = {
    id: "sfx-pop",
    name: "pop.wav",
    path: "media/pop.wav",
    duration: ticks(0.5),
    kind: "audio",
    hasAudio: true,
  };
  const motion: Motion = {
    id: "mot-1",
    name: "Tag pop",
    engine: "hyperframes/1",
    revision: 1,
    source: "<div data-composition-id='c' data-width='1920' data-height='1080' data-duration='3'></div>",
    duration: ticks(3),
    parameters: { text: "4M followers" },
  };
  return { film, screen, sound, motion };
}

test("placePart: places pick, crop, speed, zoom, graphic, sound and screen look in one undoable step", async (t) => {
  const root = await mkdtemp(path.join(os.tmpdir(), "nami-place-part-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const store = new ProjectStore();
  await store.setWorkspace(root);
  const created = await store.create("Stage 5 place test");
  const { film, screen, sound, motion } = sampleAssets();

  // Import film (inserted on track "video") and material (not inserted).
  let p = await store.commit({ type: "import", assets: [film], insert: true }, created!.revision);
  p = await store.commit({ type: "import", assets: [screen], insert: false }, p.revision);
  const revBefore = p.revision;
  assert.equal(p.clips.length, 1);
  assert.equal(p.clips[0].trackId, "video");

  // Place one full part in ONE composite command.
  const placed = await store.commit(
    {
      type: "placePart",
      assets: [sound],
      moveFilmToCamera: film.id,
      clips: [
        {
          id: "pick-clip-1",
          assetId: screen.id,
          trackId: "video",
          name: "From getting new styles",
          start: 10 * S,
          in: 20 * S,
          duration: 10 * S,
          speed: 2,
          crop: { x: 0.1, y: 0.05, width: 0.8, height: 0.9 },
          muted: true,
        },
        {
          id: "sfx-clip-1",
          assetId: sound.id,
          trackId: "audio",
          start: 10 * S,
          in: 0,
          duration: ticks(0.5),
          volume: 0.8,
          muted: false,
        },
      ],
      zooms: [
        {
          id: "z-1",
          assetId: screen.id,
          start: 22 * S,
          end: 30 * S,
          level: 1.5,
          focus: { kind: "point", x: 0.5, y: 0.4 },
          animation: "smooth",
        },
      ],
      motions: [{ motion, start: 10 * S }],
      layouts: [{ name: "Part 1", kind: "bubble", start: 10 * S, duration: 10 * S, transitionIn: "cut" }],
      screenLook: {
        value: {
          layoutStyle: { auto: true, padding: 0.022, cameraShape: "rounded", cameraSize: 1.2 },
          zoomStyle: { defaultLevel: 1.4, shrinkCamera: false },
        },
      },
    },
    revBefore,
  );

  // Exactly one revision bump!
  assert.equal(placed.revision, revBefore + 1);
  // Film moved to camera so screen pick sits cleanly on video.
  assert.equal(placed.clips.find((c) => c.assetId === film.id)?.trackId, "camera");
  const pickClip = placed.clips.find((c) => c.id === "pick-clip-1")!;
  assert.equal(pickClip.trackId, "video");
  assert.equal(pickClip.speed, 2);
  assert.deepEqual(pickClip.crop, { x: 0.1, y: 0.05, width: 0.8, height: 0.9 });
  assert.equal(pickClip.muted, true);
  assert.equal(placed.clips.find((c) => c.id === "sfx-clip-1")?.trackId, "audio");
  assert.equal(placed.motions.length, 1);
  assert.equal(placed.clips.some((c) => c.motionId === motion.id), true);
  assert.equal(placed.zooms?.length, 1);
  assert.equal(placed.layouts?.length, 1);
  assert.equal(placed.layoutStyle?.padding, 0.022);
  assert.equal(placed.zoomStyle?.defaultLevel, 1.4);

  // ONE undo restores everything cleanly, including film back on "video".
  const undone = await store.history("undo", placed.revision);
  assert.equal(undone.clips.length, 1);
  assert.equal(undone.clips[0].trackId, "video");
  assert.equal(undone.motions.length, 0);
  assert.equal(undone.zooms?.length ?? 0, 0);
  assert.equal(undone.layouts?.length ?? 0, 0);
  assert.equal(undone.assets.some((a) => a.id === sound.id), false);
  assert.equal(undone.layoutStyle?.padding, undefined);

  // ONE redo puts everything back.
  const redone = await store.history("redo", undone.revision);
  assert.equal(redone.clips.find((c) => c.assetId === film.id)?.trackId, "camera");
  assert.equal(redone.clips.some((c) => c.id === "pick-clip-1"), true);
  assert.equal(redone.motions.length, 1);
  assert.equal(redone.zooms?.length, 1);
  assert.equal(redone.layoutStyle?.padding, 0.022);
});

test("placePart: invalid sub-item rejects atomically with zero changes", () => {
  const { film, screen } = sampleAssets();
  let p = createProject("Atomic");
  p = apply(p, { type: "import", assets: [film], insert: true }, p.revision);
  p = apply(p, { type: "import", assets: [screen], insert: false }, p.revision);
  const snapshot = JSON.stringify(p);

  assert.throws(
    () =>
      apply(
        p,
        {
          type: "placePart",
          moveFilmToCamera: film.id,
          clips: [{ assetId: screen.id, start: 0, in: 0, duration: 5 * S, speed: 9 }],
        },
        p.revision,
      ),
    /Speed must be 0\.25/,
  );
  assert.equal(JSON.stringify(p), snapshot);
  assert.equal(describe({ kind: "commit", command: "placePart", revision: 1 }), "Placed a part");
});
