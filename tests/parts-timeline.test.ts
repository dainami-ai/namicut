import test from "node:test";
import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { createProject, apply, ticks, timelineWords, type Asset, type Project } from "../packages/project-core/index";
import { emptyPage, type Page } from "../packages/project-core/page";
import { emptyParts, readParts, saveParts, type Part, type PartsFile } from "../packages/project-core/parts";
import {
  partTimelinePieces,
  activePartAt,
  partDisplay,
  formatPartTime,
  formatPickSummary,
  resolvePartGraphics,
} from "../packages/project-core/parts-timeline";
import { template } from "../packages/motion/index";

const S = 1_000_000;

function makeFilmProject(durationSec = 100): Project {
  const film: Asset = {
    id: "film-1",
    name: "film.mp4",
    path: "media/film.mp4",
    duration: ticks(durationSec),
    kind: "video",
    width: 1920,
    height: 1080,
    hasAudio: true,
  };
  let p = createProject("Parts Timeline Test");
  p = apply(p, { type: "import", assets: [film] }, p.revision);
  return p;
}

function makePart(id: string, startSec: number | null, endSec: number | null, extra: Partial<Part> = {}): Part {
  return {
    id,
    from: { blockId: "tbl1", rowId: id },
    source: startSec !== null && endSec !== null ? { start: ticks(startSec), end: ticks(endSec) } : null,
    diff: [],
    status: "waiting",
    notes: [],
    picks: [],
    graphics: [],
    ...extra,
  };
}

function makePartsFile(parts: Part[], film: string | null = "film-1"): PartsFile {
  return { ...emptyParts(), version: 1, film, parts };
}

test("parts timeline: uncut film maps parts 1:1 and skips unmatched or missing film", () => {
  const p = makeFilmProject(100);
  const parts = makePartsFile([
    makePart("p1", 0, 13, { section: "Intro" }),
    makePart("p2", 13, 45, { section: "Intro" }),
    makePart("p3", null, null, { section: "Unmatched" }),
    makePart("p4", 55, 75, { section: "Setup" }),
  ]);
  const pieces = partTimelinePieces(p, parts);
  assert.deepEqual(
    pieces.map((x) => [x.part.id, x.start, x.end, x.pieceIndex, x.pieceCount]),
    [
      ["p1", 0, ticks(13), 0, 1],
      ["p2", ticks(13), ticks(45), 0, 1],
      ["p4", ticks(55), ticks(75), 0, 1],
    ],
  );
  assert.deepEqual(partTimelinePieces(p, makePartsFile(parts.parts, null)), []);
});

test("parts timeline: ripple cuts split a part into pieces and drop fully-cut parts", () => {
  let p = makeFilmProject(100);
  const parts = makePartsFile([
    makePart("p1", 0, 10, { section: "Intro" }),
    makePart("p2", 10, 30, { section: "Setup" }),
    makePart("p3", 30, 50, { section: "Build" }),
    makePart("p4", 50, 70, { section: "Outro" }),
  ]);
  // Cut completely through p2 (10..30) -> p2 disappears, p3/p4 shift earlier by 20s
  p = apply(p, { type: "cutRange", start: ticks(10), end: ticks(30), ripple: true }, p.revision);
  let pieces = partTimelinePieces(p, parts);
  assert.deepEqual(
    pieces.map((x) => [x.part.id, x.start, x.end, x.pieceIndex, x.pieceCount]),
    [
      ["p1", 0, ticks(10), 0, 1],
      ["p3", ticks(10), ticks(30), 0, 1],
      ["p4", ticks(30), ticks(50), 0, 1],
    ],
  );
  // Cut inside p3 (timeline 15..21 = source 35..41) -> p3 splits into 2 pieces
  p = apply(p, { type: "cutRange", start: ticks(15), end: ticks(21), ripple: true }, p.revision);
  pieces = partTimelinePieces(p, parts);
  assert.deepEqual(
    pieces.map((x) => [x.part.id, x.start, x.end, x.sourceStart, x.sourceEnd, x.pieceIndex, x.pieceCount]),
    [
      ["p1", 0, ticks(10), 0, ticks(10), 0, 1],
      ["p3", ticks(10), ticks(15), ticks(30), ticks(35), 0, 2],
      ["p3", ticks(15), ticks(24), ticks(41), ticks(50), 1, 2],
      ["p4", ticks(24), ticks(44), ticks(50), ticks(70), 0, 1],
    ],
  );
});

test("parts timeline: non-ripple gap cut leaves gap and trims clamp part edges", () => {
  let p = makeFilmProject(100);
  const clipId = p.clips[0].id;
  // Trim start by 4s (in=4s, duration=60s)
  p = apply(p, { type: "patch", id: clipId, value: { in: ticks(4), duration: ticks(60) } }, p.revision);
  // Non-ripple cut at timeline 10..15 (source 14..19)
  p = apply(p, { type: "cutRange", start: ticks(10), end: ticks(15), ripple: false }, p.revision);
  const parts = makePartsFile([
    makePart("p1", 0, 25, { section: "Intro" }),
    makePart("p2", 55, 80, { section: "Ending" }),
  ]);
  const pieces = partTimelinePieces(p, parts);
  assert.deepEqual(
    pieces.map((x) => [x.part.id, x.start, x.end, x.pieceIndex, x.pieceCount]),
    [
      ["p1", 0, ticks(10), 0, 2],
      ["p1", ticks(15), ticks(21), 1, 2],
      ["p2", ticks(51), ticks(60), 0, 1],
    ],
  );
});

test("parts timeline: 1.5x and 2x speed changes match timelineWords exactly", () => {
  let p = makeFilmProject(90);
  const clipId = p.clips[0].id;
  p = apply(
    p,
    {
      type: "transcript",
      assetId: "film-1",
      words: [
        { id: "w1", assetId: "film-1", text: "alpha", start: ticks(12), end: ticks(13) },
        { id: "w2", assetId: "film-1", text: "omega", start: ticks(26), end: ticks(27) },
        { id: "w3", assetId: "film-1", text: "second", start: ticks(42), end: ticks(43) },
        { id: "w4", assetId: "film-1", text: "done", start: ticks(59), end: ticks(60) },
      ],
    },
    p.revision,
  );
  // Split at 30s, speed left clip to 1.5x and right clip to 2x
  p = apply(p, { type: "split", id: clipId, at: ticks(30) }, p.revision);
  const [left, right] = p.clips.filter((c) => c.assetId === "film-1").sort((a, b) => a.start - b.start);
  p = apply(p, { type: "speed", id: left.id, speed: 1.5 }, p.revision);
  const rightNow = p.clips.find((c) => c.id === right.id)!;
  p = apply(p, { type: "speed", id: rightNow.id, speed: 2 }, p.revision);

  const parts = makePartsFile([
    makePart("p1", 12, 27, { section: "First" }),
    makePart("p2", 42, 60, { section: "Second" }),
  ]);
  const pieces = partTimelinePieces(p, parts);
  const words = timelineWords(p, "film-1");
  const w = (id: string) => words.find((x) => x.id === id)!;

  assert.equal(pieces.length, 2);
  assert.equal(pieces[0].start, w("w1").start);
  assert.equal(pieces[0].end, w("w2").end);
  assert.equal(pieces[1].start, w("w3").start);
  assert.equal(pieces[1].end, w("w4").end);
});

test("parts timeline: prefers video track clips when the same film asset also exists on audio", () => {
  const p = makeFilmProject(40);
  const filmClip = p.clips[0];
  p.clips.push({ ...filmClip, id: "audio-dup", trackId: "audio" });
  const pieces = partTimelinePieces(p, makePartsFile([makePart("p1", 5, 15)]));
  assert.equal(pieces.length, 1);
  assert.equal(pieces[0].clipId, filmClip.id);
});

test("parts timeline: activePartAt tracks playhead across pieces, gaps, and exact end", () => {
  const p = makeFilmProject(60);
  const parts = makePartsFile([
    makePart("p1", 0, 10),
    makePart("p2", 15, 25),
  ]);
  const pieces = partTimelinePieces(p, parts);
  assert.equal(activePartAt(pieces, 0)?.part.id, "p1");
  assert.equal(activePartAt(pieces, ticks(9.9))?.part.id, "p1");
  assert.equal(activePartAt(pieces, ticks(10)), null);
  assert.equal(activePartAt(pieces, ticks(12)), null);
  assert.equal(activePartAt(pieces, ticks(15))?.part.id, "p2");
  assert.equal(activePartAt(pieces, ticks(25))?.part.id, "p2");
  assert.equal(activePartAt(pieces, ticks(30)), null);
});

test("parts display: extracts merged sections, script first words, B-roll notes, files, and headings", () => {
  const page: Page = {
    ...emptyPage(),
    schemaVersion: 2,
    blocks: [
      {
        id: "tbl1",
        type: "table",
        header: true,
        rows: [
          ["Section", "Script", "Brolls"],
          ["Intro", "Gemini Neon has been blowing up on the internet.", "-Graphic showing benchmarks\n-Screen rec of animations"],
          ["", "...my name is Sabrina and I've used AI to grow my brand.", "-Overlay of 3 million followers"],
          ["Setup", "All right, before we get into the workflow.", "-Screen rec of Gemini account"],
        ],
        rowIds: ["r1", "r2", "r3"],
        merges: [{ r: 1, c: 0, rows: 2, cols: 1 }],
        files: [{ r: 3, c: 2, paths: ["page-files/Set up brand.mov"] }],
        by: "user",
        updatedAt: "",
      },
      { id: "h1", type: "heading", level: 2, text: "Bonus tip", by: "user", updatedAt: "" },
      { id: "t1", type: "text", text: "Keep your prompts short and clear.", by: "user", updatedAt: "" },
    ],
  };

  const p1 = makePart("p1", 0, 13, { from: { blockId: "tbl1", rowId: "r1" }, section: "Intro" });
  const p2 = makePart("p2", 13, 45, { from: { blockId: "tbl1", rowId: "r2" }, section: "Intro" });
  const p3 = makePart("p3", 55, 75, { from: { blockId: "tbl1", rowId: "r3" }, section: "Setup" });
  const p4 = makePart("p4", 80, 95, { from: { headingId: "h1" } });
  const p5 = makePart("p5", 95, 99, {
    from: { proposed: true },
    diff: [{ op: "equal", text: "Thanks for watching today" }],
  });

  const d1 = partDisplay(p1, page, undefined);
  assert.equal(d1.label, "Intro");
  assert.equal(d1.section, "Intro");
  assert.equal(d1.showSection, true);
  assert.match(d1.snippet, /^Gemini Neon has been blowing up/);
  assert.deepEqual(d1.pageNotes, ["-Graphic showing benchmarks", "-Screen rec of animations"]);

  const d2 = partDisplay(p2, page, d1.section);
  assert.equal(d2.section, "Intro");
  assert.equal(d2.showSection, false);
  // Repeating section falls back to first words on the lane so segments stay distinct
  assert.match(d2.label, /^\.\.\.my name is Sabrina/);
  assert.deepEqual(d2.pageNotes, ["-Overlay of 3 million followers"]);

  const d3 = partDisplay(p3, page, d2.section);
  assert.equal(d3.label, "Setup");
  assert.equal(d3.showSection, true);
  assert.deepEqual(d3.attachedFiles, ["Set up brand.mov"]);

  const d4 = partDisplay(p4, page, d3.section);
  assert.equal(d4.label, "Bonus tip");
  assert.match(d4.snippet, /Keep your prompts short/);

  const d5 = partDisplay(p5, null, d4.section);
  assert.match(d5.label, /^Thanks for watching today/);

  // Fallback when a table has no stored rowIds (matches Stage 3's r1..rN convention, skipping header row 0)
  const pageNoRowIds: Page = {
    ...page,
    blocks: page.blocks.map((b) => (b.id === "tbl1" ? { ...b, rowIds: undefined } : b)),
  };
  const d1Fallback = partDisplay(p1, pageNoRowIds, undefined);
  assert.match(d1Fallback.snippet, /^Gemini Neon has been blowing up/);
  assert.deepEqual(d1Fallback.pageNotes, ["-Graphic showing benchmarks", "-Screen rec of animations"]);
});

test("parts formatting: time, pick summary, and graphics resolution", () => {
  assert.equal(formatPartTime(0), "0:00");
  assert.equal(formatPartTime(ticks(13)), "0:13");
  assert.equal(formatPartTime(ticks(760)), "12:40");
  assert.equal(formatPartTime(ticks(3661)), "1:01:01");

  const summary = formatPickSummary(
    {
      assetId: "mat-1",
      in: ticks(760),
      out: ticks(772),
      crop: { x: 0.1, y: 0.1, w: 0.8, h: 0.8 },
      speed: 2,
      zoom: 1.4,
      note: "crop to preview",
    },
    [{ id: "mat-1", name: "Screen recording getting new styles etc .mov" }],
  );
  assert.equal(summary.assetName, "Screen recording getting new styles etc .mov");
  assert.equal(summary.range, "12:40–12:52");
  assert.deepEqual(summary.details, ["crop to preview", "2×", "1.4× zoom"]);

  const m = template("clear-title");
  const p = apply(makeFilmProject(30), { type: "motion", motion: m, start: ticks(2) }, 1);
  const resolved = resolvePartGraphics(makePart("p1", 0, 10, { graphics: [m.id, "missing-id"] }), p);
  assert.equal(resolved.length, 2);
  assert.equal(resolved[0].name, m.name);
  assert.equal(resolved[0].duration, m.duration);
  assert.equal(resolved[1].name, "missing-id");
  assert.equal(resolved[1].duration, null);
});

test("parts read-only load: old project without parts.nami.json stays untouched and populated parts map cleanly", async (t) => {
  const dir = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "nami-parts-ro-")));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const empty = await readParts(dir);
  assert.deepEqual(empty, emptyParts());
  await assert.rejects(fs.stat(path.join(dir, "parts.nami.json")));

  const saved = await saveParts(
    dir,
    { film: "film-1", parts: [makePart("p1", 5, 20, { section: "Intro", status: "needs-user" })] },
    0,
  );
  const loaded = await readParts(dir);
  assert.equal(loaded.version, saved.version);
  assert.equal(loaded.parts[0].status, "needs-user");
  const pieces = partTimelinePieces(makeFilmProject(60), loaded);
  assert.equal(pieces.length, 1);
  assert.equal(pieces[0].start, ticks(5));
  assert.equal(pieces[0].end, ticks(20));
});
