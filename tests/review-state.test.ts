import test from "node:test";
import assert from "node:assert/strict";
import type { ReviewNote } from "../packages/project-core/review";
import { reviewRow, reviewRows } from "../apps/desktop/renderer/review-state";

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
