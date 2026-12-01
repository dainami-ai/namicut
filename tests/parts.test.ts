import test from "node:test";
import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import path from "node:path";
import os from "node:os";
import {
  PARTS_LIMIT,
  emptyParts,
  validateParts,
  readParts,
  saveParts,
  editParts,
  updateParts,
  partIdForFrom,
  type Part,
  type PartsFile,
} from "../packages/project-core/parts";

const S = 1_000_000;

function samplePart(overrides: Partial<Part> = {}): Part {
  return {
    id: "tbl1-r1",
    from: { blockId: "tbl1", rowId: "r1" },
    section: "Intro",
    name: "Intro · 1",
    source: { start: 13 * S, end: 45 * S },
    diff: [
      { op: "equal", text: "from zero to ", start: 13 * S, end: 15 * S },
      { op: "delete", text: "over 3 " },
      { op: "insert", text: "4 ", start: 15 * S, end: 16 * S },
      { op: "equal", text: "million followers", start: 16 * S, end: 18 * S },
    ],
    repeats: [
      {
        text: "And just like that",
        takes: [
          { start: 30 * S, end: 33 * S, text: "And just like that, yeah." },
          { start: 34 * S, end: 38 * S, text: "And just like that, you have it." },
        ],
      },
    ],
    added: [{ start: 20 * S, end: 25 * S, text: "Click allow and go through that process." }],
    status: "waiting",
    notes: [],
    picks: [],
    graphics: [],
    ...overrides,
  };
}

test("parts store: missing file returns empty parts without creating a file", async (t) => {
  const dir = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "nami-parts-")));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const p = await readParts(dir);
  assert.deepEqual(p, emptyParts());
  await assert.rejects(fs.stat(path.join(dir, "parts.nami.json")));
});

test("parts store: round-trip save, edit, update and version conflict", async (t) => {
  const dir = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "nami-parts-")));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const p1 = samplePart();
  const p2 = samplePart({
    id: "h-hd1",
    from: { headingId: "hd1" },
    section: undefined,
    source: null,
    diff: [],
    repeats: undefined,
    added: undefined,
    status: "needs-user",
    helper: "helper-1",
    notes: ["No follower screenshots in Materials."],
    picks: [{ assetId: "mat-1", in: 10 * S, out: 22 * S, crop: { x: 0.1, y: 0.1, w: 0.8, h: 0.8 }, speed: 2, zoom: 1.5 }],
    graphics: ["mot-1"],
  });
  const p3 = samplePart({
    id: "blk-only",
    from: { blockId: "blk9" },
    source: { start: 0, end: 5 * S },
    diff: [],
    repeats: undefined,
    added: undefined,
  });
  const p4 = samplePart({
    id: "prop-1",
    from: { proposed: true },
    source: null,
    diff: [],
    repeats: undefined,
    added: undefined,
  });

  const saved = await saveParts(
    dir,
    {
      film: "film-asset-1",
      matchedAt: "2026-12-01T12:00:00.000Z",
      parts: [p1, p2, p3, p4],
      extraLines: [{ start: 100 * S, end: 108 * S, text: "Unscripted aside." }],
    },
    0,
  );
  assert.equal(saved.schemaVersion, 1);
  assert.equal(saved.version, 1);
  assert.equal(saved.film, "film-asset-1");
  assert.equal(saved.parts.length, 4);
  assert.deepEqual(await readParts(dir), saved);

  // Stale version refused.
  await assert.rejects(
    saveParts(dir, { film: "film-asset-1", parts: [] }, 0),
    /Parts changed/i,
  );

  // Concurrent writes with the same version: exactly one wins, file stays valid JSON.
  const results = await Promise.allSettled([
    editParts(dir, (cur) => ({ ...cur, parts: cur.parts.map((x) => (x.id === p1.id ? { ...x, status: "working", helper: "h-a" } : x)) }), 1),
    editParts(dir, (cur) => ({ ...cur, parts: cur.parts.map((x) => (x.id === p1.id ? { ...x, status: "placed", helper: "h-b" } : x)) }), 1),
  ]);
  assert.equal(results.filter((r) => r.status === "fulfilled").length, 1);
  assert.equal(results.filter((r) => r.status === "rejected").length, 1);
  const after = await readParts(dir);
  assert.equal(after.version, 2);
  assert.ok(["working", "placed"].includes(after.parts[0].status));

  // updateParts retries automatically against current version.
  const updated = await updateParts(dir, (cur) => ({
    ...cur,
    parts: cur.parts.map((x) => (x.id === p1.id ? { ...x, notes: ["Used clip A"] } : x)),
  }));
  assert.equal(updated.version, 3);
  assert.deepEqual(updated.parts[0].notes, ["Used clip A"]);
});

test("parts validation: rejects invalid schema, times, crops, statuses, duplicates and limits", () => {
  assert.equal(partIdForFrom({ blockId: "b1", rowId: "r2" }), "b1-r2");
  assert.equal(partIdForFrom({ blockId: "b1" }), "b1");
  assert.equal(partIdForFrom({ headingId: "h9" }), "h-h9");

  assert.throws(
    () => validateParts({ ...emptyParts(), schemaVersion: 2 }),
    /newer NamiCut/i,
  );
  assert.throws(
    () => validateParts({ ...emptyParts(), schemaVersion: 0 }),
    /Invalid parts file/i,
  );
  assert.throws(
    () => validateParts({ ...emptyParts(), film: "bad id with spaces" }),
    /Invalid asset id/i,
  );
  assert.throws(
    () => validateParts({ ...emptyParts(), parts: [samplePart({ source: { start: 10, end: 10 } })] }),
    /source range/i,
  );
  assert.throws(
    () => validateParts({ ...emptyParts(), parts: [samplePart({ source: { start: -1, end: 10 } })] }),
    /source range/i,
  );
  assert.throws(
    () => validateParts({ ...emptyParts(), parts: [samplePart({ status: "bogus" as any })] }),
    /status/i,
  );
  assert.throws(
    () =>
      validateParts({
        ...emptyParts(),
        parts: [samplePart({ picks: [{ assetId: "a1", in: 0, out: 100, crop: { x: 0.6, y: 0, w: 0.5, h: 1 } }] })],
      }),
    /crop/i,
  );
  assert.throws(
    () =>
      validateParts({
        ...emptyParts(),
        parts: [samplePart({ picks: [{ assetId: "a1", in: 0, out: 100, speed: 5 }] })],
      }),
    /speed/i,
  );
  assert.throws(
    () =>
      validateParts({
        ...emptyParts(),
        parts: [samplePart({ picks: [{ assetId: "a1", in: 0, out: 100, zoom: 0.5 }] })],
      }),
    /zoom/i,
  );
  assert.throws(
    () => validateParts({ ...emptyParts(), parts: [samplePart({ id: "dup" }), samplePart({ id: "dup" })] }),
    /Duplicate part id/i,
  );
  const tooMany: PartsFile = {
    ...emptyParts(),
    parts: Array.from({ length: PARTS_LIMIT + 1 }, (_, i) => samplePart({ id: `p-${i}`, diff: [], repeats: undefined, added: undefined })),
  };
  assert.throws(() => validateParts(tooMany), /500/);
});

import {
  extractPartsFromPage,
  extractPartsFromTable,
  extractPartsFromHeadings,
  matchPageToTranscript,
  summarizeParts,
  mapSourceRangeToTimeline,
  type DraftPart,
} from "../packages/project-core/parts";
import type { Page } from "../packages/project-core/page";
import type { Word, Clip } from "../packages/project-core/index";

function makeWords(text: string, startSec = 0, stepSec = 0.4, assetId = "film-1"): Word[] {
  return text
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .map((w, i) => ({
      id: `w${i}`,
      assetId,
      text: w,
      start: Math.round((startSec + i * stepSec) * S),
      end: Math.round((startSec + (i + 1) * stepSec - 0.05) * S),
    }));
}

test("parts extract: script table with merged Section cells reuses rowIds", () => {
  const page: Page = {
    schemaVersion: 2,
    version: 1,
    updatedAt: "",
    madeFor: [],
    blocks: [
      { id: "h1", type: "heading", level: 2, text: "Notes", by: "user", updatedAt: "" },
      {
        id: "t1",
        type: "table",
        by: "user",
        updatedAt: "",
        header: true,
        rows: [
          ["Section", "Script", "Brolls"],
          ["Intro", "Gemini Neon is fast.", "graphic"],
          ["", "My name is Sabrina.", "shots"],
          ["Setup", "Create a Google account.", "screen"],
          ["Empty", "   ", "nothing"],
        ],
        rowIds: ["r1", "r2", "r3", "r4"],
        merges: [{ r: 1, c: 0, rows: 2, cols: 1 }],
      },
    ],
  };
  const parts = extractPartsFromPage(page);
  assert.equal(parts.length, 3, "empty script row is skipped");
  assert.deepEqual(parts[0], {
    id: "t1-r1",
    from: { blockId: "t1", rowId: "r1" },
    section: "Intro",
    name: "Intro · 1",
    text: "Gemini Neon is fast.",
  });
  assert.equal(parts[1].id, "t1-r2");
  assert.equal(parts[1].section, "Intro", "inherits merged Section cell");
  assert.equal(parts[1].name, "Intro · 2");
  assert.equal(parts[2].id, "t1-r3");
  assert.equal(parts[2].section, "Setup");
  assert.equal(parts[2].name, "Setup");

  // Also recognizes VO, Spoken, Line headers.
  for (const col of ["Spoken", "VO", "Line"]) {
    const p2: Page = {
      ...page,
      blocks: [{ id: "tx", type: "table", by: "user", updatedAt: "", header: true, rows: [[col], ["Hello world."]], rowIds: ["a1"] }],
    };
    const found = extractPartsFromTable(p2);
    assert.equal(found?.length, 1, col);
  }
});

test("parts extract: falls back to headings with text under them and supports pluggable sources", () => {
  const page: Page = {
    schemaVersion: 1,
    version: 1,
    updatedAt: "",
    madeFor: [],
    blocks: [
      { id: "hd1", type: "heading", level: 2, text: "Hook", by: "user", updatedAt: "" },
      { id: "b1", type: "text", text: "Start strong here.", by: "user", updatedAt: "" },
      { id: "b2", type: "text", text: "Keep them watching.", by: "user", updatedAt: "" },
      { id: "hd2", type: "heading", level: 2, text: "Empty heading", by: "user", updatedAt: "" },
      { id: "hd3", type: "heading", level: 2, text: "Outro", by: "user", updatedAt: "" },
      { id: "b3", type: "list", items: ["Like the video", "Subscribe today"], ordered: false, by: "user", updatedAt: "" },
    ],
  };
  const found = extractPartsFromHeadings(page);
  assert.equal(found?.length, 2);
  assert.deepEqual(found![0].from, { headingId: "hd1" });
  assert.equal(found![0].section, "Hook");
  assert.match(found![0].text, /Start strong here\.\n\nKeep them watching\./);
  assert.deepEqual(found![1].from, { headingId: "hd3" });
  assert.match(found![1].text, /Like the video/);

  const custom: DraftPart[] = [{ id: "prop-1", from: { proposed: true }, name: "Custom", text: "Hello" }];
  assert.deepEqual(extractPartsFromPage(page, [() => custom]), custom);
});

test("parts match: aligns draft to transcript, diffs 3 million -> 4 million, flags unmatched, repeats and new lines", () => {
  const drafts: DraftPart[] = [
    {
      id: "t-r1",
      from: { blockId: "t", rowId: "r1" },
      section: "Intro",
      name: "Intro",
      text: "My name is Sabrina. I grew my personal brand from 0 to over 3 million followers across all platforms.",
    },
    {
      id: "t-r2",
      from: { blockId: "t", rowId: "r2" },
      section: "Skipped",
      name: "Skipped",
      text: "Completely unfilmed sponsor segment about quantum bananas in Antarctica.",
    },
    {
      id: "t-r3",
      from: { blockId: "t", rowId: "r3" },
      section: "Setup",
      name: "Setup",
      text: "Type setup contentskills to download it. Once that is done, open a project pointing at that folder.",
    },
    {
      id: "t-r4",
      from: { blockId: "t", rowId: "r4" },
      section: "Outro",
      name: "Outro",
      text: "And just like that, you've got a working system that helps you produce content at scale.",
    },
  ];
  const spoken = [
    // Part 1 (0s - ~9s): "over 3" -> "4", "across all platforms" -> "in just under two years"
    "My name's Sabrina. I grew my personal brand from zero to 4 million followers in just under two years.",
    // Part 3 (~9s - ~22s) with a 15-word ad-libbed new line inside it
    "Type setup contentskills to download it. It's gonna ask you to install some things the first time, so just always click allow and go through that process. Once it's done, open a project pointing at that folder.",
    // Part 4 (~22s - ~32s) with a repeated take
    "And just like that, you've got a working system, yeah. And just like that, you've got a working personal brand system that helps you produce content at scale.",
  ].join(" ");
  const words = makeWords(spoken, 1, 0.4);

  const existing: Part[] = [
    {
      id: "t-r1",
      from: { blockId: "t", rowId: "r1" },
      source: null,
      diff: [],
      status: "placed",
      helper: "helper-a",
      notes: ["Keep this note across Match again"],
      picks: [{ assetId: "mat-1", in: 0, out: 5 * S }],
      graphics: ["mot-1"],
    },
  ];

  const { parts, extraLines } = matchPageToTranscript(drafts, words, { existing });
  assert.equal(parts.length, 4);

  // Part 1 matched, preserves existing Stage 5 fields, shows 3 -> 4 diff.
  assert.ok(parts[0].source, "part 1 matched");
  assert.equal(parts[0].source!.start, words[0].start);
  assert.equal(parts[0].status, "placed");
  assert.equal(parts[0].helper, "helper-a");
  assert.deepEqual(parts[0].notes, ["Keep this note across Match again"]);
  assert.equal(parts[0].picks.length, 1);
  assert.deepEqual(parts[0].graphics, ["mot-1"]);
  const dels = parts[0].diff.filter((d) => d.op === "delete").map((d) => d.text).join(" ");
  const ins = parts[0].diff.filter((d) => d.op === "insert").map((d) => d.text).join(" ");
  assert.match(dels, /3/);
  assert.match(ins, /4/);

  // Part 2 unmatched (never silently dropped).
  assert.equal(parts[1].source, null);
  assert.equal(parts[1].id, "t-r2");

  // Part 3 matched and flags the ad-libbed new line ("install some things ... click allow").
  assert.ok(parts[2].source, "part 3 matched");
  assert.ok(parts[2].added && parts[2].added.length >= 1, "new line flagged inside part 3");
  assert.match(parts[2].added![0].text, /install some things/i);
  assert.match(parts[2].added![0].text, /click allow/i);

  // Part 4 matched and flags the repeated line ("And just like that, you've got a working...").
  assert.ok(parts[3].source, "part 4 matched");
  assert.ok(parts[3].repeats && parts[3].repeats.length >= 1, "repeat flagged inside part 4");
  assert.equal(parts[3].repeats![0].takes.length, 2);
  assert.match(parts[3].repeats![0].text, /and just like that/i);

  const summary = summarizeParts({ parts, extraLines });
  assert.equal(summary.total, 4);
  assert.equal(summary.matched, 3);
  assert.equal(summary.unmatched, 1);
  assert.ok(summary.changed >= 2);
  assert.ok(summary.repeats >= 1);
  assert.ok(summary.newLines >= 1);
});

test("parts timeline mapping: maps source range across cuts and 2x speed", () => {
  const clips: Clip[] = [
    // Source 0..10s placed at timeline 0..10s (1x)
    { id: "c1", trackId: "video", name: "film", assetId: "film-1", start: 0, in: 0, duration: 10 * S, rect: { x: 0, y: 0, width: 1, height: 1 }, fit: "contain", volume: 1, muted: false },
    // Source 15..25s placed at timeline 10..15s (2x speed, 5s timeline duration)
    { id: "c2", trackId: "video", name: "film", assetId: "film-1", start: 10 * S, in: 15 * S, duration: 5 * S, speed: 2, rect: { x: 0, y: 0, width: 1, height: 1 }, fit: "contain", volume: 1, muted: false },
  ];
  assert.deepEqual(mapSourceRangeToTimeline({ clips }, "film-1", { start: 2 * S, end: 8 * S }), { start: 2 * S, end: 8 * S });
  // Completely cut range (10..15s) returns null.
  assert.equal(mapSourceRangeToTimeline({ clips }, "film-1", { start: 11 * S, end: 14 * S }), null);
  // Spans into 2x clip (17..21s -> timeline 11..13s).
  assert.deepEqual(mapSourceRangeToTimeline({ clips }, "film-1", { start: 17 * S, end: 21 * S }), { start: 11 * S, end: 13 * S });
  // Spans across the cut (8..19s -> timeline 8..12s).
  assert.deepEqual(mapSourceRangeToTimeline({ clips }, "film-1", { start: 8 * S, end: 19 * S }), { start: 8 * S, end: 12 * S });
});

import { TOOLS, TOOL_METHODS, PROJECT_METHODS, WRITE_METHODS } from "../packages/mcp/tools";
import { AGENT_GUIDE } from "../packages/mcp/guide";
import { PartsService } from "../apps/desktop/parts-service";
import { createProject } from "../packages/project-core/index";
import { savePage } from "../packages/project-core/project-home";
import { updateMaterials } from "../packages/project-core/materials";

test("parts tools: editor_parts_read is a read-only project tool with no edit lock", () => {
  assert.equal(TOOL_METHODS.editor_parts_read, "partsRead");
  assert.ok(PROJECT_METHODS.has("partsRead"));
  assert.ok(!WRITE_METHODS.has("partsRead"), "partsRead must not take the edit lock");
  const tool = TOOLS.find((t) => t.name === "editor_parts_read")!;
  assert.ok(tool, "editor_parts_read registered in TOOLS");
  const props = (tool.inputSchema as any).properties;
  assert.ok(props.projectId, "accepts projectId");
  assert.ok(!props.summary, "read-only tool has no summary");
  assert.match(tool.description, /read-only/i);
  assert.match(AGENT_GUIDE, /editor_parts_read/);
});

test("parts service: view writes nothing on old projects; match writes parts.nami.json and maps timeline", async (t) => {
  const dir = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "nami-parts-svc-")));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const p = createProject("Test");
  p.assets.push({ id: "film1", name: "take.mp4", path: "media/take.mp4", kind: "video", duration: 20 * S, hasAudio: true });
  p.clips.push({
    id: "c1", trackId: "video", name: "take", assetId: "film1",
    start: 0, in: 0, duration: 20 * S, rect: { x: 0, y: 0, width: 1, height: 1 }, fit: "contain", volume: 1, muted: false,
  });
  p.transcript = makeWords("Hello everyone welcome to the show. Now let us set up the workspace today.", 1, 0.5, "film1");

  const events: unknown[] = [];
  const fakeStore: any = { directory: dir, project: p };
  const svc = new PartsService({ viewFor: async () => fakeStore, emit: (e) => events.push(e) });

  // Old project with no parts.nami.json: view returns empty and creates no file.
  const before = await svc.view(p.id);
  assert.equal(before.version, 0);
  assert.equal(before.parts.length, 0);
  await assert.rejects(fs.stat(path.join(dir, "parts.nami.json")));

  // Set film and save a Page with a script table, then match.
  await updateMaterials(dir, [{ op: "film", assetId: "film1" }]);
  await savePage(
    dir,
    {
      madeFor: [],
      blocks: [
        {
          id: "tbl1",
          type: "table",
          by: "user",
          updatedAt: "",
          header: true,
          rows: [
            ["Section", "Script"],
            ["Intro", "Hello everyone welcome to the show."],
            ["Setup", "Now let us set up the workspace today."],
          ],
          rowIds: ["r1", "r2"],
        },
      ],
    },
    0,
  );

  const matched = await svc.match(p.id);
  assert.equal(matched.version, 1);
  assert.equal(matched.film, "film1");
  assert.equal(matched.summary.matched, 2);
  assert.ok(matched.parts[0].source && matched.parts[0].timeline);
  assert.deepEqual(matched.parts[0].timeline, matched.parts[0].source);
  assert.equal(events.length, 1);

  const agentView = await svc.readForAgent(fakeStore);
  assert.equal(agentView.projectId, p.id);
  assert.equal(agentView.parts.length, 2);
  assert.ok(await fs.stat(path.join(dir, "parts.nami.json")));
});
