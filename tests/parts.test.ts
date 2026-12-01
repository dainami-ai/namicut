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
