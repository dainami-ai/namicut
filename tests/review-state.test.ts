import { ReviewPhrases } from "../apps/desktop/renderer/review-phrases";
import { reviewTiming } from "../apps/desktop/review-worker";
import type { SpeechAnalysis } from "../packages/project-core/speech";
import test from "node:test";
import assert from "node:assert/strict";
import type { ReviewNote } from "../packages/project-core/review";
import {
  markerGroups,
  reviewRow,
  reviewRows,
} from "../apps/desktop/renderer/review-state";
import {
  queuedDraftReady,
  reviewBackup,
  restoreReviewPass,
  retimePassNote,
  savePassBatches,
  unsavedPass,
  type Pass,
  liveTranscript,
  mergePassNotes,
  passNotes,
} from "../apps/desktop/renderer/review-pass";
import { ReviewFrames } from "../apps/desktop/review-capture";
import { applyReview, matchesReviewBrief, requiresReviewPacket } from "../packages/project-core/review";
import { createProject } from "../packages/project-core/index";

function note(overrides: Partial<ReviewNote> = {}): ReviewNote {
  return {
    id: "a",
    version: 1,
    time: 1000,
    current: { time: 1000 },
    status: "open",
    text: "Raise title",
    marks: [],
    target: { kind: "frame" },
    history: [],
    evidence: {
      id: "original",
      projectId: "p",
      revision: 1,
      time: 1000,
      width: 640,
      height: 360,
      quality: "preview",
      createdAt: new Date().toISOString(),
    },
    ...overrides,
  };
}
test("review sorts by remapped time without changing persisted order or grouping by status", () => {
  const notes = [
    note({ current: { time: 3000 } }),
    note({ id: "b", status: "accepted" }),
    note({ id: "c", status: "prepared", current: { time: 2000 } }),
  ];
  const rows = reviewRows(notes, []);
  assert.deepEqual(
    rows.filter((r) => !r.done).map((r) => r.note.id),
    ["c", "a"],
  );
  assert.equal(rows[0].action, null);
  assert.deepEqual(
    notes.map((n) => n.id),
    ["a", "b", "c"],
  );
});
test("only current, attached results can be approved and a replacement loses its selection", () => {
  const result = { ...note().evidence, id: "result", revision: 2 };
  const ready = note({ status: "needs-review", result });
  const row = reviewRow(ready, []);
  assert.equal(row.action, "approve");
  for (const change of [
    { stale: true },
    { current: { time: 1000, issue: "content-changed" as const } },
    { result: undefined },
    { current: { time: 1000, issue: "target-missing" as const } },
  ]) {
    assert.equal(reviewRow({ ...ready, ...change }, []).selection, null);
  }
  assert.notEqual(
    row.selection,
    reviewRow({ ...ready, result: { ...result, id: "new" } }, []).selection,
  );
  assert.notEqual(row.selection, reviewRow(note(), []).selection);
  assert.notEqual(
    reviewRow(note(), []).selection,
    reviewRow(note({ version: 2 }), []).selection,
  );
});
test("briefs exclude missing targets and live assignments in the same project", () => {
  const agent = {
    client: "Agent",
    stopped: false,
    closed: false,
    task: { projectId: "p", packetId: "packet", noteIds: ["a"], since: 0 },
  };
  assert.equal(reviewRow(note({ status: "prepared" }), [agent]).action, null);
  assert.equal(reviewRow(note(), [agent]).action, "prepare");
  assert.equal(reviewRow(note({ status: "needs-review", result: note().evidence }), [agent]).action, "approve");
  assert.equal(
    reviewRow(note({ current: { time: 0, issue: "target-missing" } }), [])
      .action,
    null,
  );
  for (const other of [
    { ...agent, closed: true },
    { ...agent, stopped: true },
    { ...agent, task: { ...agent.task, projectId: "other" } },
  ]) {
    assert.equal(reviewRow(note({ status: "prepared" }), [other]).action, "prepare");
  }
});
test("blocked notes remain actionable, done notes never become selectable when stale", () => {
  const report = {
    outcome: "blocked" as const,
    reason: "Needs a replacement clip",
    revision: 1,
    at: "2026-12-21T00:00:00Z",
  };
  const blocked = reviewRow(note({ report }), []);
  assert.equal(blocked.label, "Blocked");
  assert.equal(blocked.action, "prepare");
  const done = reviewRow(note({ status: "accepted", stale: true }), []);
  assert.equal(done.label, "Done");
  assert.equal(done.selection, null);
});

test("review markers cluster by visible pixels, omit done and detached notes", () => {
  const notes = [
    note({ id: "b", current: { time: 301000 } }),
    note(),
    note({ status: "accepted" }),
    note({ status: "resolved" }),
    note({ current: { time: 1000, issue: "target-missing" } }),
  ];
  assert.deepEqual(
    markerGroups(notes, 50).map((g) => g.notes.map((n) => n.id)),
    [["a", "b"]],
  );
  assert.equal(markerGroups(notes, 100).length, 2);
});

test("frame-zero review markers clear the Tracks header without overlapping a second badge", () => {
  const notes = [0, 10000, 270000, 280000, 700000].map((time, i) =>
    note({ id: String(i), current: { time } }),
  );
  assert.equal(markerGroups(notes.slice(0, 1), 100)[0].left, 6);
  assert.deepEqual(
    markerGroups(notes, 100).map((g) => [g.left, g.notes.length]),
    [
      [12, 4],
      [70, 1],
    ],
  );
  assert.equal(notes[0].current.time, 0);
});

test("a pass uses explicit points, or the last displayed frame through pauses, speed changes and rewinds", () => {
  const samples = [
    { seconds: 0, time: 2000000 },
    { seconds: 1, time: 3500000 },
    { seconds: 3, time: 100000 },
  ];
  const words = [
    { start: 1.4, end: 1.8, text: "Title." },
    { start: 3.1, end: 3.4, text: "Sun." },
  ];
  assert.deepEqual(
    passNotes(words, samples, []).map((n) => n.time),
    [3500000, 100000],
  );
  const pins = [
    { seconds: 1, time: 4450000, point: { x: 0.2, y: 0.9 } },
    { seconds: 2.9, time: 7850000, point: { x: 0.7, y: 0.1 } },
  ];
  const pinned = passNotes(words, samples, pins);
  assert.deepEqual(
    pinned.map((n) => n.time),
    [4450000, 7850000],
  );
  assert.deepEqual(
    pinned.map((n) => n.point),
    pins.map((p) => p.point),
  );
  words[0].text = "Title";
  assert.equal(
    passNotes(words, samples, []).length,
    2,
    "a rewind starts another instruction without punctuation",
  );
  assert.equal(passNotes(words, samples, pins).length, 2);
});

test("a late pin after a pause belongs to the second instruction", () => {
  const words = [
    { start: 0.5, end: 1, text: "Title" },
    { start: 2, end: 3, text: "Sun" },
  ];
  const samples = [
    { seconds: 0, time: 100 },
    { seconds: 1.8, time: 1800100 },
  ];
  const pin = { seconds: 1.9, time: 2000000, point: { x: 0.5, y: 0.5 } };
  assert.equal(
    passNotes(words, samples, []).length,
    1,
    "a hesitation alone isn't a seek",
  );
  assert.deepEqual(
    passNotes(words, samples, [pin]).map((n) => [n.time, n.text]),
    [
      [100, "Title"],
      [pin.time, "Sun"],
    ],
  );
  words[0].text += ",";
  assert.equal(passNotes(words, samples, []).length, 2);
});

test("only matching captures share in-flight work and a failed capture is retryable", async () => {
  const cache = new ReviewFrames();
  let calls = 0;
  const draw = async () => ({ ...note().evidence, id: String(++calls) });
  const frame = cache.get("A", "p", 1, 0, draw);
  assert.equal(frame, cache.get("A", "p", 1, 0, draw));
  assert.notEqual(frame, cache.get("A", "p", 2, 0, draw));
  assert.notEqual(frame, cache.get("B", "p", 1, 0, draw));
  assert.notEqual(frame, cache.get("A", "p", 1, 1, draw));
  await assert.rejects(
    cache.get("A", "p", 1, 2, async () => {
      throw Error("missing");
    }),
  );
  await cache.get("A", "p", 1, 2, draw);
  assert.equal(calls, 5);
});

test("cancelling a pending review capture aborts its worker when unshared and lets retry start fresh", async () => {
  const cache = new ReviewFrames();
  let aborted = 0;
  let calls = 0;
  let releaseFirst!: (v: ReturnType<typeof note>["evidence"]) => void;
  const firstDraw = () => {
    calls++;
    return new Promise<ReturnType<typeof note>["evidence"]>((resolve) => {
      releaseFirst = resolve;
    });
  };
  const req1 = cache.get("A", "p", 1, 100, firstDraw, {
    requestId: "r1",
    cancel: () => { aborted++; },
  });
  const req2 = cache.get("A", "p", 1, 100, firstDraw, {
    requestId: "r2",
    cancel: () => { aborted++; },
  });
  assert.equal(calls, 1, "shared in-flight draw");
  // Cancelling one of two waiters leaves the underlying draw running for the remaining waiter.
  assert.equal(cache.cancel("r1"), true);
  await assert.rejects(req1, /cancelled/i);
  assert.equal(aborted, 0);
  // Cancelling the last waiter aborts the draw and evicts the cache entry.
  assert.equal(cache.cancel("r2"), true);
  await assert.rejects(req2, /cancelled/i);
  assert.equal(aborted, 1);
  // Next capture at the same key starts fresh instead of returning the cancelled promise.
  const fresh = await cache.get("A", "p", 1, 100, async () => ({ ...note().evidence, id: `fresh-${++calls}` }), {
    requestId: "r3",
  });
  assert.equal(fresh.id, "fresh-2");
  releaseFirst(note().evidence);

  // Force retry evicts a stuck pending entry immediately.
  let forceAborted = 0;
  const stuck = cache.get("A", "p", 1, 200, () => new Promise(() => {}), {
    requestId: "stuck",
    cancel: () => { forceAborted++; },
  });
  const forced = cache.get("A", "p", 1, 200, async () => ({ ...note().evidence, id: "forced" }), {
    requestId: "retry",
    force: true,
  });
  await assert.rejects(stuck, /cancelled/i);
  assert.equal(forceAborted, 1);
  assert.equal((await forced).id, "forced");
});

test("resolve is distinct from approval, stale or duplicate deletes fail, late results cannot revive a note", () => {
  const p = createProject("Reviews");
  const notes = ["a", "b"].map((id) => ({
    ...note(),
    id,
    evidence: { ...note().evidence, projectId: p.id, revision: p.revision },
  }));
  applyReview(p, { type: "reviewBatch", notes });
  applyReview(p, { type: "reviewStatus", ids: ["a"], status: "resolved" });
  assert.equal(reviewRow(p.reviews![0], []).done, true);
  assert.throws(
    () =>
      applyReview(p, {
        type: "reviewStatus",
        ids: ["a"],
        status: "needs-review",
        result: notes[0].evidence,
      }),
    /Reopen/,
  );
  applyReview(p, { type: "reviewStatus", ids: ["a"], status: "open" });
  const del = (ids: { id: string; version: number }[]) =>
    applyReview(p, { type: "reviewDelete", notes: ids });
  assert.throws(() => del([notes[0], notes[0]]));
  assert.throws(() => del([notes[0], { id: "b", version: 2 }]));
  assert.equal(p.reviews?.length, 2);
  del(notes);
  assert.throws(() =>
    applyReview(p, {
      type: "reviewStatus",
      ids: ["a"],
      status: "needs-review",
      result: notes[0].evidence,
    }),
  );
  assert.equal(p.reviews?.length, 0);
});

test("voice batches are contiguous, preserve quiet samples and flush only once", () => {
  const queue = new ReviewPhrases();
  const tone = new Int16Array(640).fill(200);
  const quiet = new Int16Array(640);
  assert.equal(queue.push(tone), undefined);
  for (let i = 0; i < 16; i++) assert.equal(queue.push(quiet), undefined);
  const first = queue.push(quiet)!;
  assert.equal(first.start, 0);
  assert.equal(first.end, 0.72);
  assert.equal(first.audio.length, 18 * 1280);
  queue.push(tone);
  const second = queue.flush()!;
  assert.equal(second.start, first.end);
  assert.deepEqual(new Int16Array(second.audio.buffer), tone);
  assert.equal(queue.flush(), undefined);
  for (let i = 0; i < 374; i++) assert.equal(queue.push(tone), undefined);
  assert.equal(queue.push(tone)!.audio.length, 15 * 32000);
});

test("speech onset and the last word survive Whisper padding", () => {
  const raw = [
    { offsets: { from: 0, to: 400 }, text: "Make" },
    { offsets: { from: 400, to: 1500 }, text: "it" },
    { offsets: { from: 1500, to: 1500 }, text: "much" },
    { offsets: { from: 1500, to: 3000 }, text: "smaller." },
  ];
  const speech: SpeechAnalysis = {
    version: 1,
    method: "silero-vad",
    duration: 1400000,
    quiet: [],
    activity: [{ start: 450000, end: 1300000 }],
  };
  const result = reviewTiming(raw, speech);
  assert.equal(result[0].start, 450000);
  assert.equal(result.map((w) => w.text).join(" "), "Make it much smaller.");
  assert.deepEqual(reviewTiming(raw, { ...speech, activity: [] }), []);
});

test("live ink stays on the held frame across recognition batches and resumes on the next pin", () => {
  const point = { x: 0.3, y: 0.4 };
  const hold = {
    seconds: 1,
    time: 400000,
    id: "frame",
    point,
    until: Infinity,
  };
  const samples = [
    { seconds: 0, time: 0 },
    { seconds: 1, time: 400000 },
    { seconds: 5, time: 1200000 },
  ];
  const first = liveTranscript(
    [
      { text: "Move", start: 0.8, end: 1.1 },
      { text: "this.", start: 1.2, end: 2 },
    ],
    samples,
    [hold],
    2.8,
  );
  assert.deepEqual(first.pending, [hold]);
  const marks = [
    {
      id: "stroke",
      tool: "pen" as const,
      colour: "#ed756b",
      width: 4,
      points: [point],
    },
  ];
  const draft = mergePassNotes(
    [{ time: hold.time, id: hold.id, marks, text: "Title:" }],
    first.notes,
  );
  assert.equal(draft.length, 1);
  assert.equal(draft[0].text, "Title: Move this.");
  hold.until = 4.8;
  const pin = { seconds: 5.1, time: 1250000, id: "next", point };
  const second = liveTranscript(
    [
      { text: "Higher.", start: 3.5, end: 4.1 },
      { text: "Shrink.", start: 5.2, end: 5.7 },
    ],
    samples,
    [...first.pending, pin],
    6,
  );
  assert.deepEqual(second.pending, []);
  const notes = mergePassNotes(draft, second.notes);
  assert.deepEqual(
    notes.map((n) => [n.time, n.text]),
    [
      [400000, "Title: Move this. Higher."],
      [1250000, "Shrink."],
    ],
  );
  assert.deepEqual(notes[0].marks, marks);
});

test("late transcription preserves typed edits and cannot restore undone marks", () => {
  const pin = { seconds: 0, time: 10, id: "pin", point: { x: 0.5, y: 0.1 } };
  const empty = { id: pin.id, time: 10, text: "", marks: [] };
  const undone = mergePassNotes([empty], [empty]);
  assert.deepEqual(undone, []);
  const { notes } = liveTranscript(
    [{ start: 0.1, end: 0.8, text: "Smaller" }],
    [pin],
    [pin],
    1,
  );
  assert.deepEqual(mergePassNotes(undone, notes), [
    { id: "pin", time: 10, text: "Smaller" },
  ]);
  assert.equal(
    mergePassNotes([{ ...empty, text: "Keep" }], [empty])[0].text,
    "Keep",
  );
});

test("draft dots share the saved ruler lane, group at frame zero and clear independently", () => {
  const draft = { time: 0, text: "" };
  const group = markerGroups([note({ current: { time: 0 } })], 50, [draft])[0];
  assert.equal(group.left, 12);
  assert.equal(group.notes.filter((n) => n.draft).length, 1);
  assert.equal(markerGroups([], 50, [draft])[0].left, 6);
  assert.equal(markerGroups([], 50, []).length, 0);
});

test("a live speech cue ignores a click and reports the onset only once per phrase", () => {
  const cues: number[] = [];
  const phrases = new ReviewPhrases((t) => cues.push(t));
  const sound = new Int16Array(640).fill(250),
    silence = new Int16Array(640);
  phrases.push(sound);
  phrases.push(silence);
  assert.deepEqual(cues, []);
  for (let i = 0; i < 8; i++) phrases.push(sound);
  assert.deepEqual(cues, [0.08]);
  for (let i = 0; i < 17; i++) phrases.push(silence);
  for (let i = 0; i < 3; i++) phrases.push(sound);
  assert.deepEqual(cues, [0.08, 1.08]);
});

test("several silent pins before speech keep the instruction together on the latest pin", () => {
  const pins = [1, 2].map((n) => ({
    id: String(n),
    seconds: n,
    time: 100 * n,
    point: { x: 0.5, y: 0.5 },
  }));
  const words = [
    { text: "Move", start: 3, end: 3.4 },
    { text: "this", start: 3.5, end: 4 },
  ];
  const { notes, pending } = liveTranscript(words, pins, pins, 4.8);
  assert.deepEqual(notes, [{ id: "2", time: 200, text: "Move this" }]);
  assert.deepEqual(pending, []);
});

test("queued feedback waits for both the voice and the frame, in either order", () => {
  const draft = { queued: true, text: "First.", pending: true };
  assert.equal(queuedDraftReady(draft, true), false);
  assert.equal(queuedDraftReady(draft, false), false);
  const captured = { ...draft, pending: false };
  assert.equal(queuedDraftReady(captured, true), false);
  assert.equal(
    queuedDraftReady({ ...captured, text: "First. Move the title." }, false),
    true,
  );
  assert.equal(queuedDraftReady({ ...captured, queued: false }, false), false);
  assert.equal(
    queuedDraftReady({ ...captured, failure: "capture failed" }, false),
    false,
  );
  assert.equal(queuedDraftReady({ ...captured, text: " " }, false), false);
});

test("a mid-word pin belongs to the new instruction even if the prior one was pinned", () => {
  const words = [
    { start: 1.02, end: 1.41, text: "Lift." },
    { start: 1.86, end: 2.34, text: "Darken." },
    { start: 2.74, end: 3.15, text: "Crop." },
  ];
  const samples = words.map(w => ({ seconds: w.start, time: w.start * 1e6 }));
  const pins = [
    { id: "first", seconds: 0.85, time: 850000, point: { x: 0.3, y: 0.4 } },
    { id: "second", seconds: 2.09, time: 2090000, point: { x: 0.7, y: 0.4 } },
  ];
  const { notes, pending } = liveTranscript(words, samples, pins, 3.5);
  assert.deepEqual(notes.map(n => [n.id, n.text, n.time]), [
    ["first", "Lift.", 850000],
    ["second", "Darken.", 2090000],
    [undefined, "Crop.", 2740000],
  ]);
  assert.deepEqual(pending, []);
});

test("a failed ID backup stops a pass before writing and a retry survives an interrupted save", async () => {
  const pass = { revision: 1, notes: [{ text: "Crop.", time: 100 }] };
  let stored = JSON.stringify(pass);
  let full = true;
  const storage = () => ({
    getItem: () => stored,
    setItem: (_: string, text: string) => {
      if (full) throw new Error("quota");
      stored = text;
    },
    removeItem: () => assert.fail("simulated interruption occurs before cleanup"),
  });
  const saved: { id: string }[] = [];
  const load = () => reviewBackup("pass", data => restoreReviewPass(data, saved), storage);
  const backup = load();
  const attempt = () => savePassBatches(pass, () => "voice", async batch => {
    saved.push(...batch);
    throw new Error("interrupted after commit");
  }, value => {
    try {
      backup.write(value);
      return true;
    } catch {
      return false;
    }
  });
  await assert.rejects(attempt(), /storage/i);
  assert.equal(saved.length, 0);
  assert.deepEqual(load().value, pass);
  full = false;
  await assert.rejects(attempt(), /interrupted after commit/);
  assert.equal(saved.length, 1);
  assert.equal(load().value, null);
});

test("storage filling between batches leaves only uncommitted notes on reload", async () => {
  const pass = {
    revision: 2,
    notes: Array.from({ length: 101 }, (_, time) => ({ text: String(time), time })),
  };
  const saved: { id: string }[] = [];
  let stored = "";
  let serial = 0;
  await assert.rejects(
    savePassBatches(
      pass,
      () => "voice-" + ++serial,
      async batch => {
        saved.push(...batch);
        return 3;
      },
      value => {
        if (saved.length) return false;
        stored = JSON.stringify(value);
        return true;
      },
    ),
    /storage/i,
  );
  assert.equal(saved.length, 100);
  assert.deepEqual(restoreReviewPass(JSON.parse(stored), saved).value?.notes, [
    { ...pass.notes[100], id: "voice-101" },
  ]);
});

test("a mixed pass saves in revision order and retry only sends the unsaved remainder", async () => {
  const pass: Pass = {
    revision: 7,
    notes: Array.from({ length: 205 }, (_, i) => ({
      time: i * 1000,
      text: String(i),
      ...(i % 2 ? { id: "pin-" + i, point: { x: 0.2, y: 0.3 } } : {}),
    })),
  };
  let serial = 0;
  const makeId = () => "voice-" + ++serial;
  const saved = new Set<string>();
  const calls: number[][] = [];
  const checkpoints: (Pass | null)[] = [];
  const commit = async (
    batch: (Pass["notes"][number] & { id: string })[],
    revision: number,
  ) => {
    calls.push([revision, batch.length]);
    if (calls.length === 2) throw Error("write failed");
    for (const n of batch) {
      assert(!saved.has(n.id));
      saved.add(n.id);
    }
    return revision + 1;
  };
  const checkpoint = (value: Pass | null) => {
    checkpoints.push(value);
    return true;
  };
  await assert.rejects(
    savePassBatches(pass, makeId, commit, checkpoint),
    /write failed/,
  );
  const remaining = checkpoints.at(-1)!;
  assert.equal(remaining.notes.length, 105);
  assert.equal(remaining.revision, 8);
  assert.equal(remaining.notes[0].id, checkpoints[0]!.notes[100].id);
  assert.equal(remaining.notes[1].id, "pin-101");
  const restored = unsavedPass(
    checkpoints[0]!,
    Array.from(saved, (id) => ({ id })),
  );
  assert.deepEqual(restored?.notes, remaining.notes);
  await savePassBatches(remaining, makeId, commit, checkpoint);
  assert.deepEqual(calls, [
    [7, 100],
    [8, 100],
    [8, 100],
    [9, 5],
  ]);
  assert.equal(saved.size, 205);
  assert.equal(checkpoints.at(-1), null);
  assert.equal(
    unsavedPass(
      checkpoints[0]!,
      Array.from(saved, (id) => ({ id })),
    ),
    null,
  );
});

test("an unrelated edit between batches requires a new time check", async () => {
  const pass = {
    revision: 2,
    notes: Array.from({ length: 101 }, (_, i) => ({
      id: "note-" + i,
      time: i,
      text: "test",
    })),
  };
  const snapshots: (Pass | null)[] = [];
  await assert.rejects(
    savePassBatches(
      pass,
      () => assert.fail(),
      async () => 4,
      (p) => {
        snapshots.push(p);
        return true;
      },
    ),
    /Project changed/,
  );
  assert.deepEqual(snapshots.at(-1), {
    revision: 3,
    notes: pass.notes.slice(100),
  });
});

test("retiming keeps the normalized drawing and rejects impossible preview frames", () => {
  const marks = [
    {
      id: "pen",
      tool: "pen" as const,
      colour: "#ed756b",
      width: 4,
      points: [{ x: 0.3, y: 0.5 }],
    },
  ];
  const notes = [
    { time: 2100000, text: "Title", marks },
    { time: 4300000, text: "Sun" },
  ];
  const next = retimePassNote(notes, 0, 8500000, 8999999)!;
  assert.equal(next[0].time, 8500000);
  assert.equal(next[0].marks, marks);
  assert.equal(next[1], notes[1]);
  assert.equal(notes[0].time, 2100000);
  for (const time of [NaN, 1.5, -1, 9000000])
    assert.equal(retimePassNote(notes, 0, time, 8999999), null);
});

test("stopping the review microphone sends the last partial block before acknowledging", async () => {
  const sent: (Int16Array | null)[] = [];
  class Processor {
    port = {
      postMessage: (data: Int16Array | null) => sent.push(data),
      onmessage: (_event: { data: string }) => {},
    };
  }
  let Mic!: new () => Processor & {
    process(inputs: Float32Array[][]): boolean;
  };
  const globals = globalThis as Record<string, unknown>;
  assert.equal(globals.AudioWorkletProcessor, undefined);
  assert.equal(globals.registerProcessor, undefined);
  globals.AudioWorkletProcessor = Processor;
  globals.registerProcessor = (name: string, ctor: typeof Mic) => {
    assert.equal(name, "review-mic");
    Mic = ctor;
  };
  try {
    await import("../apps/desktop/renderer/review-mic.worklet");
    for (const blocks of [0, 1, 5, 9]) {
      sent.length = 0;
      const mic = new Mic();
      const input = [[new Float32Array(128).fill(0.125)]];
      for (let i = 0; i < blocks; i++) mic.process(input);
      mic.port.onmessage({ data: "flush" });
      mic.port.onmessage({ data: "flush" });
      assert.equal(mic.process(input), false);
      assert.equal(sent.pop(), null);
      assert.equal(sent.length, Math.ceil(blocks / 5));
      const pcm = sent.flatMap((data) => Array.from(data!));
      assert.equal(pcm.length, blocks * 128);
      assert.ok(pcm.every((sample) => sample === 4096));
    }
    // A stalled renderer cannot send Stop. The processor must finish on its
    // own and refuse subsequent audio, even if a block crosses the limit.
    sent.length = 0;
    const mic = new Mic();
    const input = [[new Float32Array(257).fill(0.25)]];
    for (let sample = 0; sample < 304 * 16000; sample += 257)
      mic.process(input);
    mic.port.onmessage({ data: "flush" });
    assert.equal(sent.pop(), null);
    assert.equal(
      sent.reduce((n, block) => n + block!.length, 0),
      300 * 16000,
    );
    assert.equal(mic.process(input), false);
  } finally {
    delete globals.registerProcessor;
    delete globals.AudioWorkletProcessor;
  }
});

test("a second tap just after the last word remains available to the next phrase", () => {
  const first = {
    id: "title",
    seconds: 0.8,
    time: 2800000,
    point: { x: 0.3, y: 0.4 },
  };
  const second = {
    id: "sun",
    seconds: 2.11,
    time: 4110000,
    point: { x: 0.7, y: 0.4 },
  };
  const frames = [first, second, { seconds: 3.8, time: 5800000 }];
  const one = liveTranscript(
    [{ text: "Title.", start: 0.6, end: 2 }],
    frames,
    [first, second],
    3.08,
  );
  assert.deepEqual(one.notes, [
    { id: first.id, time: first.time, text: "Title." },
  ]);
  assert.deepEqual(one.pending, [second]);
  const two = liveTranscript(
    [{ text: "Sun.", start: 3.9, end: 5 }],
    frames,
    one.pending,
    6,
  );
  assert.deepEqual(two.notes, [
    { id: second.id, time: second.time, text: "Sun." },
  ]);
  assert.deepEqual(two.pending, []);
  const late = liveTranscript(
    [{ text: "Title.", start: 0.6, end: 2 }],
    frames,
    [second],
    3.08,
  );
  assert.equal(late.notes[0].id, second.id);
  assert.deepEqual(late.pending, []);
});

test("a late report cannot answer a reopened note with the same version and image", () => {
  const project = createProject("Review");
  const sent = note();
  const current = note({ status: "needs-review" });
  project.reviews = [current];
  assert.ok(matchesReviewBrief(sent, current));
  applyReview(project, { type: "reviewStatus", ids: [current.id], status: "open", text: "Hold longer" });
  assert.equal(matchesReviewBrief(sent, current), false);
  const fresh = structuredClone(current);
  applyReview(project, { type: "reviewStatus", ids: [current.id], status: "prepared" });
  assert.ok(matchesReviewBrief(fresh, current));
  assert.equal(matchesReviewBrief(sent, current), false);
  assert.equal(matchesReviewBrief(fresh, sent), false);
  assert.equal(matchesReviewBrief(fresh, { ...current, version: 2 }), false);
});

test("packetless reports cannot bypass a change request on previously prepared notes", () => {
  const project = createProject("Review");
  const current = note();
  project.reviews = [current];
  assert.equal(requiresReviewPacket(current), false);
  applyReview(project, { type: "reviewStatus", ids: [current.id], status: "prepared" });
  assert.ok(requiresReviewPacket(current));
  applyReview(project, { type: "reviewStatus", ids: [current.id], status: "open", text: "Hold longer" });
  assert.ok(requiresReviewPacket(current));
});

test("restore valid pass notes, keep damaged bytes and never erase a backup if recovery fails", () => {
  const keep = { time: 5, text: "Keep this" };
  const raw = JSON.stringify({ revision: 2, notes: [
    keep, null, { time: "bad" }, { ...keep, id: "committed" }, { ...keep, marks: [{}] },
  ] });
  const files = new Map([["pass", raw]]);
  let full = true;
  const storage = () => ({
    getItem: (key: string) => files.get(key) ?? null,
    setItem: (key: string, value: string) => {
      if (full) throw Error("out of space");
      files.set(key, value);
    },
    removeItem: (key: string) => files.delete(key),
  });
  const load = () => reviewBackup("pass", value => restoreReviewPass(value, [{ id: "committed" }]), storage);
  const backup = load();
  assert.ok(backup.damaged);
  assert.deepEqual(backup.value?.notes, [keep]);
  assert.throws(() => backup.write(backup.value), /out of space/);
  assert.equal(files.get("pass"), raw);
  full = false;
  backup.write(backup.value);
  backup.write(null);
  assert.deepEqual([...files.values()], [raw]);
  files.set("pass", "{");
  const corrupt = load();
  assert.ok(corrupt.damaged);
  corrupt.write(null);
  assert.deepEqual([...files.values()], [raw, "{"]);
});
