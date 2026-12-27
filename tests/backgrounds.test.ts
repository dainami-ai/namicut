import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile, mkdir } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createHash } from "node:crypto";
import sharp from "sharp";
import {
  apply,
  createProject,
  ticks,
  validate,
} from "../packages/project-core/index";
import { ProjectStore } from "../packages/project-core/store";
import {
  backgroundAsset,
  wallpaperFormat,
  wallpaperFormats,
  validateGradient,
  gradientSVG,
  starterBackgroundLibrary,
  changePresets,
  type Gradient,
} from "../packages/project-core/backgrounds";
import { evaluatedCanvas } from "../packages/project-core/layouts";
import { backdropFile } from "../packages/motion/export-visuals";
import { premiumWallpapers } from "../packages/project-core/wallpaper-library";
import {
  backgroundPresets,
  importWallpaper,
  bundledWallpaperFile,
} from "../apps/desktop/background-library";
const pack = path.resolve("assets/wallpapers");
const gradient: Gradient = {
  type: "linear",
  angle: 90,
  stops: [
    { color: "#FF0000", position: 0 },
    { color: "#00FF00", position: 0.5 },
    { color: "#0000FF", position: 1 },
  ],
};

test("premium pack has 180 complete, full-resolution, hash-verified designs and separate thumbnails", async () => {
  assert.equal(premiumWallpapers.length, 180);
  assert.equal(new Set(premiumWallpapers.map((w) => w.id)).size, 180);
  for (const w of premiumWallpapers)
    for (const f of wallpaperFormats) {
      const v = w.variants[f],
        file = await readFile(path.join(pack, v.file));
      assert.equal(createHash("sha256").update(file).digest("hex"), v.sha256);
      const m = await sharp(file).metadata();
      assert.deepEqual([m.width, m.height], [v.width, v.height]);
      assert(v.width >= 2160 && v.height >= 2160);
      const t = await sharp(path.join(pack, v.thumbnail)).metadata();
      assert.deepEqual([t.width, t.height], [128, 128]);
      assert.notEqual(v.file, v.thumbnail);
    }
});
test("gradient validation rejects malformed stops and geometry without mutating a project", () => {
  const p = createProject("Gradient");
  for (const bad of [
    { ...gradient, angle: NaN },
    { ...gradient, stops: [] },
    {
      ...gradient,
      stops: [
        { color: "#FFF", position: 0 },
        { color: "#000000", position: 1 },
      ],
    },
    {
      ...gradient,
      stops: [
        { color: "#FFFFFF", position: 0.9 },
        { color: "#000000", position: 0.2 },
      ],
    },
    { ...gradient, type: "radial" as const, center: { x: 2, y: 0.5 } },
  ]) {
    assert.throws(() => validateGradient(bad));
    assert.throws(() =>
      apply(p, { type: "canvas", value: { gradient: bad } }, p.revision),
    );
    assert.equal(p.canvas.gradient, undefined);
  }
});
test("gradient SVG and export share angle, multi-stop colours and radial center", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "nami-grad-"));
  try {
    const canvas = {
      ...createProject("g").canvas,
      width: 101,
      height: 101,
      gradient,
    };
    const file = (await backdropFile(canvas, root))!;
    const raw = await sharp(file).removeAlpha().raw().toBuffer();
    const pixel = (x: number, y: number) => [
      ...raw.subarray((y * 101 + x) * 3, (y * 101 + x) * 3 + 3),
    ];
    assert(pixel(0, 50)[0] > 245);
    assert(pixel(50, 50)[1] > 245);
    assert(pixel(100, 50)[2] > 245);
    const svg = gradientSVG({ ...gradient, angle: 0 }, 101, 101);
    const upright = await sharp(Buffer.from(svg))
      .removeAlpha()
      .raw()
      .toBuffer();
    assert(upright[(100 * 101 + 50) * 3] > 245);
    assert(upright[50 * 3 + 2] > 245);
    const radial = {
      ...gradient,
      type: "radial" as const,
      center: { x: 0.2, y: 0.3 },
    };
    const image = await sharp(Buffer.from(gradientSVG(radial, 100, 100)))
      .removeAlpha()
      .raw()
      .toBuffer();
    assert(image[(30 * 100 + 20) * 3] > 240);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
test("wallpaper shape selection and section reset preserve pinned variants and legacy backgrounds", () => {
  let p = createProject("Pinned");
  const ids = wallpaperFormats.map((f) => "asset-" + f);
  p.assets = ids.map((id) => ({
    id,
    name: id,
    kind: "image" as const,
    path: "media/" + id + ".webp",
    duration: ticks(5),
    hasAudio: false,
    width: 3840,
    height: 3840,
  }));
  const selection = {
    id: "prism-01",
    version: 1,
    assets: Object.fromEntries(
      wallpaperFormats.map((f, i) => [f, ids[i]]),
    ) as Record<(typeof wallpaperFormats)[number], string>,
  };
  p = apply(
    p,
    { type: "canvas", value: { wallpaperSet: selection } },
    p.revision,
  );
  for (const [w, h, f] of [
    [3840, 2160, "landscape"],
    [2160, 3840, "portrait"],
    [3840, 3840, "square"],
    [3072, 3840, "social"],
  ] as const) {
    p = apply(
      p,
      { type: "canvas", value: { width: w, height: h } },
      p.revision,
    );
    assert.equal(wallpaperFormat(w, h), f);
    assert.equal(backgroundAsset(p.canvas), "asset-" + f);
  }
  p = apply(
    p,
    {
      type: "layoutAdd",
      layout: {
        id: "section",
        start: 0,
        duration: ticks(1),
        wallpaperSet: null,
        gradient,
      },
    },
    p.revision,
  );
  assert.equal(backgroundAsset(evaluatedCanvas(p, 0)), undefined);
  assert.deepEqual(evaluatedCanvas(p, 0).gradient, gradient);
  p = apply(p, { type: "layoutBackgroundReset", id: "section" }, p.revision);
  assert.equal(backgroundAsset(evaluatedCanvas(p, 0)), "asset-social");
  assert.equal(evaluatedCanvas(p, 0).gradient, undefined);
  const broken = structuredClone(p);
  broken.assets.pop();
  assert.throws(() => validate(broken), /Wallpaper image not found/);
  validate({
    ...createProject("Legacy"),
    canvas: {
      ...createProject("Legacy").canvas,
      wallpaperId: "aqua-blue",
      backdrop: "graphite",
    },
  });
});
test("preset save/edit/delete/reorder are persisted with revision conflicts, and applied values remain independent", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "nami-presets-"));
  try {
    const initial = await backgroundPresets(root);
    let p = createProject("Applied");
    p = apply(
      p,
      { type: "canvas", value: { gradient: initial.presets[0].gradient } },
      p.revision,
    );
    const custom = {
      id: "custom",
      name: "Custom",
      kind: "gradient" as const,
      gradient,
    };
    let l = await backgroundPresets(root, initial.revision, {
      type: "save",
      preset: custom,
    });
    custom.gradient.stops[0].color = "#123456";
    assert.equal(l.presets.at(-1)!.gradient!.stops[0].color, "#FF0000");
    l = await backgroundPresets(root, l.revision, {
      type: "move",
      id: "custom",
      to: 0,
    });
    assert.equal(l.presets[0].id, "custom");
    const concurrent = await Promise.allSettled([
      backgroundPresets(root, l.revision, { type: "delete", id: "custom" }),
      backgroundPresets(root, l.revision, { type: "delete", id: "gradient-0" }),
    ]);
    assert.equal(concurrent.filter((v) => v.status === "fulfilled").length, 1);
    assert.equal(concurrent.filter((v) => v.status === "rejected").length, 1);
    assert.equal(
      (await backgroundPresets(root)).presets.some((v) => v.id === "custom"),
      false,
    );
    assert.deepEqual(p.canvas.gradient, initial.presets[0].gradient);
    assert.throws(() =>
      changePresets(starterBackgroundLibrary(), {
        type: "move",
        id: "gradient-0",
        to: -1,
      }),
    );
  } finally {
    gradient.stops[0].color = "#FF0000";
    await rm(root, { recursive: true, force: true });
  }
});
test("wallpaper imports pin all formats, reject stale projects, survive reopen and undo without library access", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "nami-wallpaper-import-"));
  try {
    const store = new ProjectStore();
    await store.setWorkspace(root);
    await store.create("Wallpaper");
    await assert.rejects(
      importWallpaper(store, pack, "prism-01", "wrong-project", 0),
      /Project changed/,
    );
    assert.equal(store.project!.assets.length, 0);
    const selection = await importWallpaper(
      store,
      pack,
      "prism-01",
      store.project!.id,
      store.project!.revision,
    );
    assert.equal(store.project!.assets.length, 4);
    assert.equal(store.project!.clips.length, 0);
    await store.commit(
      { type: "canvas", value: { wallpaperSet: selection } },
      store.project!.revision,
    );
    const again = new ProjectStore();
    await again.setWorkspace(root);
    await again.open(store.project!.id);
    assert.deepEqual(again.project!.canvas.wallpaperSet, selection);
    for (const f of wallpaperFormats)
      assert(
        (await readFile(await again.assetPath(selection.assets[f]))).length >
          10000,
      );
    await assert.rejects(
      importWallpaper(again, pack, "prism-02", again.project!.id, 0),
      /Project changed/,
    );
    await store.history("undo", store.project!.revision);
    assert.equal(store.project!.canvas.wallpaperSet, undefined);
    await assert.rejects(
      bundledWallpaperFile(pack, "../../escape", "landscape"),
      /not found/,
    );
    const fake = path.join(root, "damaged");
    await mkdir(path.join(fake, "prism-01"), { recursive: true });
    await writeFile(path.join(fake, "prism-01/landscape.webp"), "bad");
    await assert.rejects(
      bundledWallpaperFile(fake, "prism-01", "landscape"),
      /damaged/,
    );
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test(
  "installed Mac stills recover from invalid caches and concurrent conversion requests",
  { skip: process.platform !== "darwin" },
  async () => {
    const { installedWallpapers, wallpaperFile, prepareImage } = await import(
      "../apps/desktop/wallpapers"
    );
    const entries = await installedWallpapers();
    assert(entries.every((e) => !e.download));
    if (!entries.length) return;
    const cache = await mkdtemp(
      path.join(os.tmpdir(), "nami-local-wallpaper-"),
    );
    try {
      const dest = path.join(cache, entries[0].id + "-thumb.png");
      await writeFile(dest, "broken cache");
      const files = await Promise.all([
        wallpaperFile(entries[0].id, cache, true),
        wallpaperFile(entries[0].id, cache, true),
      ]);
      assert.equal(files[0], files[1]);
      const m = await sharp(dest).metadata();
      assert(m.width && m.height);
      await assert.rejects(
        wallpaperFile("remote-not-installed", cache),
        /not installed/,
      );
      await writeFile(path.join(cache, "bad.png"), "invalid");
      await assert.rejects(
        prepareImage(path.join(cache, "bad.png"), cache),
        /valid still image/,
      );
    } finally {
      await rm(cache, { recursive: true, force: true });
    }
  },
);

test("legacy section backgrounds override a new structured canvas background", () => {
  const p = createProject("Legacy section");
  p.canvas.gradient = structuredClone(gradient);
  p.layouts = [
    {
      id: "old",
      start: 0,
      duration: ticks(1),
      backdrop: "dusk",
      wallpaperId: null,
      backgroundAssetId: null,
    },
  ];
  assert.equal(evaluatedCanvas(p, 0).gradient, null);
  assert.equal(evaluatedCanvas(p, 0).backdrop, "dusk");
  p.layouts = [{ id: "inherit", start: 0, duration: ticks(1) }];
  assert.deepEqual(evaluatedCanvas(p, 0).gradient, gradient);
});

test("choosing a background picture shows it over an earlier wallpaper or gradient", () => {
  let p = createProject("Backdrop");
  p.assets.push({ id: "pic", name: "pic.jpg", path: "media/pic.jpg", kind: "image", duration: 0, width: 1920, height: 1080 } as any);
  p.canvas.wallpaperSet = { id: "silk", assets: { landscape: "old" } } as any;
  p = apply(p, { type: "canvas", value: { backgroundAssetId: "pic" } }, p.revision);
  assert.equal(backgroundAsset(p.canvas), "pic");
  assert.equal(p.canvas.gradient ?? null, null);
});
