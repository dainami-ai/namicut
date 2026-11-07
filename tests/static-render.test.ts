import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import sharp from "sharp";
import { rasterSVG } from "../packages/motion/export-visuals";
import { wallpaperSVG, WALLPAPERS } from "../packages/project-core/wallpapers";
import { captionSVG } from "../packages/project-core/captions";
test("CPU graphics render at export size without an Electron compositor, with transparent silent captions", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "nami-static-"));
  try {
    const wallpaper = await rasterSVG(
      wallpaperSVG("aqua-blue", 1920, 1080),
      1920,
      1080,
      dir,
    );
    const meta = await sharp(wallpaper).metadata();
    assert.equal(meta.width, 1920);
    assert.equal(meta.height, 1080);
    const blank = await rasterSVG(captionSVG("", 640, 400), 640, 400, dir);
    const blankStats = await sharp(blank).ensureAlpha().stats();
    assert.equal(blankStats.channels[3].max, 0);
    const spoken = await rasterSVG(
      captionSVG("First phrase.", 640, 400),
      640,
      400,
      dir,
    );
    const spokenStats = await sharp(spoken).ensureAlpha().stats();
    assert.equal(spokenStats.channels[3].max, 255);
    assert.equal(new Set(WALLPAPERS.map((w) => w.id)).size, WALLPAPERS.length);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
