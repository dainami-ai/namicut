import test from "node:test";
import assert from "node:assert/strict";
import {
  INDEX_VERSION, normalize, searchIndexes, frameTimes, indexIsFresh, type SourceIndex, type IndexFrame,
} from "../packages/project-core/source-index";

const S = 1_000_000;
const line = (text: string) => ({ text, box: [0.1, 0.1, 0.5, 0.05] as [number, number, number, number], conf: 0.9 });
function index(assetId: string, name: string, frames: IndexFrame[], extra: Partial<SourceIndex> = {}): SourceIndex {
  const duration = (frames.at(-1)?.t ?? 0) + 2 * S;
  return {
    version: INDEX_VERSION, assetId, name, duration, fingerprint: { size: 1, mtimeMs: 1 }, thumbs: assetId + ".x", frames, speech: [],
    timing: { frames: 0, ocr: 0, speech: 0, total: 0 }, builtAt: "", ...extra,
  };
}
/** A long screen recording: the window title says "Set Up My Brand" all the time; the chat line shows only at 4–10 s. */
function brandBrief() {
  const frames: IndexFrame[] = [];
  for (let i = 0; i < 60; i++) {
    const t = i * 2 * S;
    const lines = [line("contentskills-pr-test / Set Up My Brand")];
    if (t >= 4 * S && t <= 10 * S) lines.push(line("Set up my brand"));
    if (t > 10 * S) lines.push(line("1. What's your business - what do you sell?"));
    frames.push({ t, thumb: `t${i}.jpg`, lines });
  }
  return index("brief", "Screen recording setting up brand brief", frames);
}

test("source index: words are normalised the same way for queries and text", () => {
  assert.deepEqual(normalize("  Set-up MY brand!! "), ["set", "up", "my", "brand"]);
  assert.deepEqual(normalize("What’s new — 2027"), ["what's", "new", "2027"]);
});

test("source index: the moment a line appears beats window chrome that shows it all the time", () => {
  const hits = searchIndexes([brandBrief()], "Set up my brand");
  assert.ok(hits.length >= 2);
  const top = hits[0];
  assert.equal(top.assetId, "brief");
  assert.equal(top.via, "screen");
  assert.equal(top.start, 4 * S);
  assert.equal(top.end, 12 * S, "ends at the next frame after the line goes");
  assert.equal(top.text, "Set up my brand");
  assert.equal(top.frame, 2);
  assert.ok(top.score > 0.9);
  const chrome = hits.find((h) => h.text.includes("contentskills"));
  assert.ok(chrome && chrome.score < top.score / 1.5, "the title bar ranks well below");
});

test("source index: a short clip where the line stays on screen is still one strong hit", () => {
  const frames = Array.from({ length: 13 }, (_, i) => ({
    t: i * 2 * S, thumb: `${i}.jpg`, lines: i >= 2 ? [line("Open IDE"), line("Set up my brand")] : [line("Hey Calvin, what should we build today?")],
  }));
  const [hit] = searchIndexes([index("clip", "Set up brand", frames)], "set up my brand");
  assert.equal(hit.start, 4 * S);
  assert.ok(hit.score > 0.9);
});

test("source index: OCR typos are still found, below an exact match", () => {
  const typo = index("a", "A", [{ t: 0, thumb: "0.jpg", lines: [line("Set up my brnad")] }]);
  const exact = index("b", "B", [{ t: 0, thumb: "0.jpg", lines: [line("Set up my brand")] }]);
  const hits = searchIndexes([typo, exact], "Set up my brand");
  assert.deepEqual(hits.map((h) => h.assetId), ["b", "a"]);
  assert.ok(hits[1].score > 0.5);
  assert.equal(searchIndexes([typo], "completely different words").length, 0);
});

test("source index: frames that reuse an earlier frame's text are searched with it", () => {
  const frames: IndexFrame[] = [
    { t: 0, thumb: "0.jpg", lines: [line("nothing here")] },
    { t: 2 * S, thumb: "1.jpg", lines: [line("Pick a new style")] },
    { t: 4 * S, thumb: "2.jpg", same: 1 },
    { t: 6 * S, thumb: "3.jpg", lines: [line("nothing here")] },
  ];
  const [hit] = searchIndexes([index("x", "X", frames)], "pick a new style");
  assert.equal(hit.start, 2 * S);
  assert.equal(hit.end, 6 * S);
});

test("source index: speech is found with the words' own times", () => {
  const words = "so step one is to set up my brand and then we pick a style".split(" ")
    .map((w, i) => ({ start: 30 * S + i * 400_000, end: 30 * S + i * 400_000 + 300_000, text: w }));
  const idx = index("talk", "Talk", [{ t: 0, thumb: "0.jpg", lines: [] }], { speech: words });
  const [hit] = searchIndexes([idx], "Set up my brand");
  assert.equal(hit.via, "speech");
  assert.equal(hit.start, words[5].start);
  assert.equal(hit.end, words[8].end);
  assert.match(hit.text, /set up my brand/);
});

test("source index: assetIds and limit narrow the results", () => {
  const a = brandBrief(), b = { ...brandBrief(), assetId: "other", name: "Other" };
  assert.ok(searchIndexes([a, b], "Set up my brand").some((h) => h.assetId === "other"));
  assert.ok(searchIndexes([a, b], "Set up my brand", { assetIds: ["brief"] }).every((h) => h.assetId === "brief"));
  assert.equal(searchIndexes([a, b], "Set up my brand", { limit: 1 }).length, 1);
  assert.equal(searchIndexes([a], "   ").length, 0);
});

test("source index: frame times from a list or an even range, inside the file", () => {
  assert.deepEqual(frameTimes({ times: [0, 5 * S] }, 10 * S), [0, 5 * S]);
  assert.deepEqual(frameTimes({ range: { start: 0, end: 8 * S, count: 5 } }, 10 * S), [0, 2 * S, 4 * S, 6 * S, 8 * S]);
  assert.deepEqual(frameTimes({ range: { start: 3 * S, end: 9 * S, count: 1 } }, 10 * S), [3 * S]);
  assert.throws(() => frameTimes({ times: Array(25).fill(0) }, 10 * S), /24/);
  assert.throws(() => frameTimes({ times: [11 * S] }, 10 * S), /inside the file/);
  assert.throws(() => frameTimes({ times: [1.5] }, 10 * S), /microseconds/);
  assert.throws(() => frameTimes({ range: { start: 5 * S, end: 4 * S, count: 2 } }, 10 * S), /start/);
  assert.throws(() => frameTimes({}, 10 * S), /times or range/);
  assert.throws(() => frameTimes({ times: [0], range: { start: 0, end: 1, count: 1 } }, 10 * S), /times or range/);
});

test("source index: an index is fresh only for the same file and format", () => {
  const i = brandBrief();
  assert.equal(indexIsFresh(i, { size: 1, mtimeMs: 1 }, "brief"), true);
  assert.equal(indexIsFresh(i, { size: 2, mtimeMs: 1 }, "brief"), false);
  assert.equal(indexIsFresh(i, { size: 1, mtimeMs: 2 }, "brief"), false);
  assert.equal(indexIsFresh(i, { size: 1, mtimeMs: 1 }, "other"), false);
  assert.equal(indexIsFresh({ ...i, version: 0 as any }, { size: 1, mtimeMs: 1 }, "brief"), false);
});
