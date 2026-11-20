import test from "node:test";
import assert from "node:assert/strict";
import { exportDockStatus, exportFraction, exportNotices } from "../packages/export/dock-status";
import type { ExportJob } from "../packages/export/types";

const job = (id: string, stage: string, extra: Partial<ExportJob> = {}) =>
  ({ id, stage, projectName: "Vid " + id, ...extra }) as unknown as ExportJob;

test("Dock status covers only running exports and clears when none run", () => {
  assert.deepEqual(exportDockStatus([]), { running: 0, fraction: -1 });
  assert.deepEqual(exportDockStatus([job("a", "completed"), job("b", "failed")]), { running: 0, fraction: -1 });
  const s = exportDockStatus([job("a", "assembling", { completed: 50, total: 100 }), job("b", "queued"), job("c", "completed")]);
  assert.equal(s.running, 2);
  assert.ok(Math.abs(s.fraction - (0.55 + 0.42 * 0.5) / 2) < 1e-9);
});

test("Export fraction moves forward through every stage", () => {
  const order = [
    exportFraction(job("a", "queued")),
    exportFraction(job("a", "preparing", { completed: 1, total: 2 })),
    exportFraction(job("a", "animations", { completed: 10, total: 100 })),
    exportFraction(job("a", "animations", { completed: 100, total: 100 })),
    exportFraction(job("a", "assembling", { completed: 1, total: 1538 })),
    exportFraction(job("a", "saving")),
  ];
  for (let i = 1; i < order.length; i++) assert.ok(order[i] >= order[i - 1], `stage ${i} went backwards`);
  assert.ok(order[order.length - 1] <= 1);
});

test("Notices fire once when an export finishes or fails, never for unchanged or new jobs", () => {
  const previous = new Map([["a", "assembling"], ["b", "saving"], ["c", "completed"]]);
  const notices = exportNotices(previous, [
    job("a", "failed", { error: "Rendered duration does not match" }),
    job("b", "completed", { result: { file: "/x/b.mp4", bytes: 1, delivery: {} } }),
    job("c", "completed", { result: { file: "/x/c.mp4", bytes: 1, delivery: {} } }),
    job("d", "completed", { result: { file: "/x/d.mp4", bytes: 1, delivery: {} } }),
  ]);
  assert.deepEqual(notices.map((n) => [n.id, n.kind]), [["a", "failed"], ["b", "completed"]]);
  assert.equal(notices[1].file, "/x/b.mp4");
  assert.match(notices[0].body, /Vid a: Rendered duration/);
});
