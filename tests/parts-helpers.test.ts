import test from "node:test";
import assert from "node:assert/strict";
import { emptyParts, type Part, type PartsFile } from "../packages/project-core/parts";
import {
  applyPartsOps,
  summarizePartsProgress,
  sourceRangeToTimeline,
  routeReviewsToParts,
  computePickClipTiming,
  cropToRect,
  startEditInstruction,
} from "../packages/project-core/parts-helpers";

const S = 1_000_000;

function makePart(overrides: Partial<Part> = {}): Part {
  return {
    id: "tbl1-r1",
    from: { blockId: "tbl1", rowId: "r1" },
    section: "Intro",
    name: "Intro · 1",
    source: { start: 10 * S, end: 20 * S },
    diff: [{ op: "equal", text: "Hello world", start: 10 * S, end: 20 * S }],
    status: "waiting",
    notes: [],
    picks: [],
    graphics: [],
    ...overrides,
  };
}

function makeFile(parts: Part[], film: string | null = "film-1"): PartsFile {
  return { ...emptyParts(), version: 1, film, parts };
}

test("parts helpers: applyPartsOps updates proposals while preserving match data", () => {
  const file = makeFile([
    makePart({
      id: "p1",
      repeats: [{ text: "again", takes: [{ start: 11 * S, end: 12 * S, text: "a" }, { start: 12 * S, end: 13 * S, text: "a" }] }],
      added: [{ start: 14 * S, end: 15 * S, text: "new line" }],
    }),
    makePart({ id: "p2", from: { blockId: "tbl1", rowId: "r2" }, source: { start: 20 * S, end: 35 * S } }),
  ]);

  const next = applyPartsOps(
    file,
    [
      {
        op: "update",
        id: "p1",
        status: "working",
        notes: ['Making "6 steps" list'],
        picks: [{ assetId: "rec-1", in: 60 * S, out: 80 * S, crop: { x: 0.1, y: 0.1, w: 0.8, h: 0.8 }, speed: 2, zoom: 1.4, note: "crop to preview" }],
      },
      {
        op: "update",
        id: "p2",
        status: "needs-user",
        helper: "Helper 2",
        addNotes: ["No follower screenshots in Materials."],
      },
    ],
    "Helper 1",
  );

  assert.equal(next.parts[0].status, "working");
  assert.equal(next.parts[0].helper, "Helper 1", "defaultHelper fills in when status becomes working");
  assert.deepEqual(next.parts[0].notes, ['Making "6 steps" list']);
  assert.equal(next.parts[0].picks.length, 1);
  assert.equal(next.parts[0].picks[0].speed, 2);
  // Preserves Stage 3 match fields untouched.
  assert.deepEqual(next.parts[0].source, { start: 10 * S, end: 20 * S });
  assert.equal(next.parts[0].repeats?.length, 1);
  assert.equal(next.parts[0].added?.length, 1);

  assert.equal(next.parts[1].status, "needs-user");
  assert.equal(next.parts[1].helper, "Helper 2");
  assert.deepEqual(next.parts[1].notes, ["No follower screenshots in Materials."]);

  // addNotes appends without wiping earlier notes; helper:null clears helper.
  const next2 = applyPartsOps(
    { ...file, ...next },
    [{ op: "update", id: "p2", helper: null, addNotes: ["Or I can make a stat card."], graphics: ["mot-1"] }],
  );
  assert.equal(next2.parts[1].helper, undefined);
  assert.deepEqual(next2.parts[1].notes, ["No follower screenshots in Materials.", "Or I can make a stat card."]);
  assert.deepEqual(next2.parts[1].graphics, ["mot-1"]);
});

test("parts helpers: propose adds a free-form part and invalid ops are refused", () => {
  const file = makeFile([]);
  const proposed = applyPartsOps(file, [
    { op: "propose", id: "hook-1", name: "Hook", section: "Intro", source: { start: 0, end: 12 * S }, notes: ["Open strong"] },
  ]);
  assert.equal(proposed.parts.length, 1);
  assert.equal(proposed.parts[0].id, "hook-1");
  assert.deepEqual(proposed.parts[0].from, { proposed: true });
  assert.equal(proposed.parts[0].status, "waiting");

  assert.throws(() => applyPartsOps(file, []), /at least one/i);
  assert.throws(() => applyPartsOps(file, [{ op: "update", id: "missing", status: "working" }]), /not found/i);
  assert.throws(() => applyPartsOps({ ...file, ...proposed }, [{ op: "propose", id: "hook-1", name: "Dup" }]), /duplicate|already exists/i);
  assert.throws(
    () => applyPartsOps({ ...file, ...proposed }, [{ op: "update", id: "hook-1", picks: [{ assetId: "a", in: 0, out: 10, speed: 9 }] }]),
    /speed/i,
  );
});

test("parts helpers: summarizePartsProgress counts statuses, active helpers, picks and graphics", () => {
  const file = makeFile([
    makePart({ id: "p1", status: "placed", picks: [{ assetId: "a", in: 0, out: S }], graphics: ["m1", "m2"] }),
    makePart({ id: "p2", status: "working", helper: "Helper 1" }),
    makePart({ id: "p3", status: "working", helper: "Helper 2" }),
    makePart({ id: "p4", status: "working", helper: "Helper 1" }),
    makePart({ id: "p5", status: "needs-user", helper: "Helper 3" }),
    makePart({ id: "p6", status: "waiting" }),
  ]);
  const s = summarizePartsProgress(file);
  assert.deepEqual(s, {
    total: 6,
    placed: 1,
    working: 3,
    needsUser: 1,
    waiting: 1,
    helpers: ["Helper 1", "Helper 2"],
    picksCount: 1,
    graphicsCount: 2,
  });
});

test("parts helpers: sourceRangeToTimeline maps across cuts and speed changes", () => {
  const clips: any[] = [
    // Source 0..10s on timeline 0..10s at 1x
    { id: "c1", assetId: "film-1", trackId: "video", start: 0, in: 0, duration: 10 * S, speed: 1 },
    // Source 15..25s cut out; source 25..45s on timeline 10..20s at 2x
    { id: "c2", assetId: "film-1", trackId: "video", start: 10 * S, in: 25 * S, duration: 10 * S, speed: 2 },
  ];
  assert.deepEqual(sourceRangeToTimeline({ clips }, "film-1", { start: 2 * S, end: 8 * S }), {
    start: 2 * S,
    end: 8 * S,
    segments: [{ start: 2 * S, end: 8 * S, clipId: "c1" }],
  });
  // Inside 2x clip: source 27..35s = 8s source -> 4s timeline starting at 10s + (2s / 2) = 11s..15s
  assert.deepEqual(sourceRangeToTimeline({ clips }, "film-1", { start: 27 * S, end: 35 * S }), {
    start: 11 * S,
    end: 15 * S,
    segments: [{ start: 11 * S, end: 15 * S, clipId: "c2" }],
  });
  // Cut away completely
  assert.equal(sourceRangeToTimeline({ clips }, "film-1", { start: 12 * S, end: 20 * S }), null);
});

test("parts helpers: routeReviewsToParts matches open/prepared notes to the right part", () => {
  const clips: any[] = [{ id: "c1", assetId: "film-1", trackId: "video", start: 0, in: 0, duration: 60 * S, speed: 1 }];
  const reviews: any[] = [
    { id: "r1", text: "Swap graphic here", time: 12 * S, status: "open", current: { time: 12 * S } },
    { id: "r2", text: "Zoom tighter", time: 25 * S, status: "prepared", current: { time: 25 * S } },
    { id: "r3", text: "Already done", time: 14 * S, status: "accepted", current: { time: 14 * S } },
    { id: "r4", text: "Outside all parts", time: 55 * S, status: "open", current: { time: 55 * S } },
  ];
  const file = makeFile([
    makePart({ id: "p1", source: { start: 10 * S, end: 20 * S } }),
    makePart({ id: "p2", source: { start: 20 * S, end: 35 * S } }),
  ]);
  const routed = routeReviewsToParts({ clips, reviews }, file);
  assert.deepEqual(Object.keys(routed).sort(), ["p1", "p2"]);
  assert.deepEqual(routed.p1.map((r) => r.id), ["r1"]);
  assert.deepEqual(routed.p2.map((r) => r.id), ["r2"]);
});

test("parts helpers: computePickClipTiming fits spoken range and clamps speed", () => {
  // 20s source into 10s spoken range -> 2x speed, 10s duration
  assert.deepEqual(
    computePickClipTiming({ in: 100 * S, out: 120 * S }, { start: 5 * S, duration: 10 * S }),
    { start: 5 * S, in: 100 * S, duration: 10 * S, speed: 2 },
  );
  // 60s source into 10s spoken range -> clamped to 4x, 10s duration (40s of source consumed)
  assert.deepEqual(
    computePickClipTiming({ in: 0, out: 60 * S }, { start: 0, duration: 10 * S }),
    { start: 0, in: 0, duration: 10 * S, speed: 4 },
  );
  // Explicit 2x on 6s source into 10s target -> duration capped to 3s so it never overruns out
  assert.deepEqual(
    computePickClipTiming({ in: 10 * S, out: 16 * S, speed: 2 }, { start: 2 * S, duration: 10 * S }),
    { start: 2 * S, in: 10 * S, duration: 3 * S, speed: 2 },
  );
  assert.deepEqual(cropToRect({ x: 0.1, y: 0.2, w: 0.5, h: 0.6 }), { x: 0.1, y: 0.2, width: 0.5, height: 0.6 });
});

test("parts helpers: startEditInstruction names the project, style, parallel workflow and soft defaults", () => {
  const text = startEditInstruction({
    projectId: "proj-123",
    projectName: "Start a 1 Person Business in 2027",
    styleName: "Neon Candy",
    total: 15,
    waiting: 12,
    needsUser: 1,
  });
  assert.match(text, /Start a 1 Person Business in 2027/);
  assert.match(text, /proj-123/);
  assert.match(text, /Neon Candy/);
  assert.match(text, /editor_parts_read/);
  assert.match(text, /editor_parts_write/);
  assert.match(text, /editor_part_place/);
  assert.match(text, /editor_project_context/);
  assert.match(text, /default/i);
});
