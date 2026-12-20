import test from "node:test";
import assert from "node:assert/strict";
import type { ReviewNote } from "../packages/project-core/review";
import {
  markerGroups,
  reviewRow,
  reviewRows,
} from "../apps/desktop/renderer/review-state";
import { passNotes } from "../apps/desktop/renderer/review-pass";
import { ReviewFrames } from "../apps/desktop/review-capture";
import { applyReview } from "../packages/project-core/review";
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
  assert.equal(reviewRow(note(), [agent]).action, null);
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
    assert.equal(reviewRow(note(), [other]).action, "prepare");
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
    1,
    "silence alone cannot split",
  );
  assert.equal(passNotes(words, samples, pins).length, 2);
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
