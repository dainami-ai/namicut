import test from "node:test";
import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import path from "node:path";
import os from "node:os";
import {
  applyPageOps, mergePage, validatePage, emptyPage, convertBlock, starter, pageSchema, cleanBlock, blockText,
  type Page,
} from "../packages/project-core/page";
import { readPage, savePage, editPage, addPageFile, pageFile } from "../packages/project-core/project-home";
import { TOOLS, TOOL_METHODS, PROJECT_METHODS, WRITE_METHODS } from "../packages/mcp/tools";
import { AGENT_GUIDE } from "../packages/mcp/guide";

const user = { by: "user" } as const, claude = { by: "agent", agent: "Claude" } as const;
async function folder(t: any) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "nami-page-"));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  return fs.realpath(dir);
}
const page = (blocks: any[]): Page => validatePage({ ...emptyPage(), blocks });

test("page blocks: every type validates, and bad input is refused with a plain reason", () => {
  const p = applyPageOps(emptyPage(), [
    { op: "add", block: { type: "text", text: "**Idea.** Hook first" } },
    { op: "add", block: { type: "heading", text: "Script", level: 2 } },
    { op: "add", block: { type: "callout", text: "Say the number early" } },
    { op: "add", block: { type: "list", items: ["Hook", "Bridge"], ordered: true } },
    { op: "add", block: { type: "checklist", checks: [{ text: "B-roll", done: true }] } },
    { op: "add", block: { type: "toggle", title: "Things I forget", text: "Mic gain" } },
    { op: "add", block: { type: "table", rows: [["#", "Spoken"], ["1", "Claude made me…"]] } },
    { op: "add", block: { type: "divider" } },
    { op: "add", block: { type: "image", path: "page-files/look.png" } },
    { op: "add", block: { type: "video", path: "export:abc123" } },
    { op: "add", block: { type: "file", path: "asset:a1", caption: "Brand colours" } },
    { op: "add", block: { type: "link", url: "https://example.com", title: "Ref" } },
  ], user);
  assert.equal(p.blocks.length, 12);
  assert.ok(p.blocks.every((b) => b.by === "user" && b.updatedAt));
  assert.equal(p.blocks[3].ordered, true);
  assert.equal(p.blocks[6].header, true);
  const bad: [any, RegExp][] = [
    [{ type: "script" }, /Unknown block type/],
    [{ type: "text", text: 5 }, /must be text/],
    [{ type: "text", text: "x".repeat(50001) }, /too long/],
    [{ type: "table", rows: [["a", "b"], ["c"]] }, /same number/],
    [{ type: "table", rows: Array(201).fill(["a"]) }, /up to 200 rows/],
    [{ type: "image", path: "../secret.png" }, /Media path/],
    [{ type: "image", path: "page-files/../../x" }, /Media path/],
    [{ type: "image", path: "/Users/me/x.png" }, /Media path/],
    [{ type: "link", url: "javascript:alert(1)" }, /http/],
    [{ type: "link", url: "file:///etc/passwd" }, /http/],
    [{ type: "text", rows: [] }, /has no rows/],
    [{ type: "heading", level: 4 }, /level/],
  ];
  for (const [block, why] of bad) assert.throws(() => applyPageOps(emptyPage(), [{ op: "add", block }], user), why);
  assert.throws(() => applyPageOps(emptyPage(), [{ op: "add", block: { type: "text", id: "bad id!" } }], user), /Block id/);
  assert.throws(() => validatePage({ ...emptyPage(), blocks: Array(501).fill(0).map((_, i) => ({ id: "b" + i, type: "divider", by: "user", updatedAt: "" })) }), /up to 500/);
  assert.throws(() => validatePage({ ...emptyPage(), madeFor: ["myspace"] }), /Made for/);
  assert.throws(() => validatePage({ ...emptyPage(), blocks: Array(210).fill(0).map((_, i) => ({ id: "b" + i, type: "text", text: "x".repeat(49000), by: "user", updatedAt: "" })) }), /10 MB/);
});

test("page edits: add, update, move, remove and turn into keep words and stamp who changed what", () => {
  let p = applyPageOps(emptyPage(), [
    { op: "add", block: { id: "a", type: "text", text: "one" } },
    { op: "add", block: { id: "b", type: "list", items: ["x", "y"] } },
    { op: "add", after: null, block: { id: "top", type: "heading", text: "Top" } },
  ], user);
  assert.deepEqual(p.blocks.map((b) => b.id), ["top", "a", "b"]);
  p = applyPageOps(p, [{ op: "update", id: "a", patch: { text: "one, by Claude" } }, { op: "move", id: "b", after: null }], claude);
  assert.deepEqual(p.blocks.map((b) => b.id), ["b", "top", "a"]);
  const a = p.blocks.find((b) => b.id === "a")!;
  assert.equal(a.by, "user");
  assert.equal(a.editedBy, "Claude");
  // Agents can't pretend to be the user.
  const forged = applyPageOps(p, [{ op: "add", block: { id: "f", type: "text", by: "user", agent: "x" } as any }], claude);
  assert.equal(forged.blocks.at(-1)!.by, "agent");
  assert.equal(forged.blocks.at(-1)!.agent, "Claude");
  // Turn a list into a checklist and back to text: the words stay.
  p = applyPageOps(p, [{ op: "update", id: "b", patch: { type: "checklist" } }], user);
  assert.deepEqual(p.blocks[0].checks, [{ text: "x", done: false }, { text: "y", done: false }]);
  assert.equal(convertBlock(p.blocks[0], "text").text, "x\ny");
  assert.throws(() => convertBlock(page([{ id: "t", type: "table", by: "user", updatedAt: "" }]).blocks[0], "text"), /can't turn into/);
  // All or nothing: a bad edit leaves the page as it was.
  assert.throws(() => applyPageOps(p, [{ op: "remove", id: "a" }, { op: "remove", id: "missing" }], user), /not found/);
  assert.equal(p.blocks.length, 3);
  assert.throws(() => applyPageOps(p, [{ op: "add", block: { id: "a", type: "text" } }], user), /already used/);
  assert.equal(applyPageOps(emptyPage(), starter("scenes"), user).blocks[1].rows![0][1], "Spoken");
});

test("page merge: two people editing different blocks both keep their work; the same block asks", () => {
  const base = page([
    { id: "a", type: "text", text: "A", by: "user", updatedAt: "" },
    { id: "b", type: "text", text: "B", by: "user", updatedAt: "" },
    { id: "c", type: "text", text: "C", by: "user", updatedAt: "" },
  ]);
  const mine = applyPageOps(base, [{ op: "update", id: "a", patch: { text: "A mine" } }, { op: "add", after: "a", block: { id: "m", type: "text", text: "new mine" } }], user, "t1");
  const theirs = applyPageOps(base, [{ op: "update", id: "c", patch: { text: "C theirs" } }, { op: "add", block: { id: "t", type: "text", text: "new theirs" } }, { op: "madeFor", apps: ["tiktok"] }], claude, "t2");
  const merged = mergePage(base, mine, theirs)!;
  assert.deepEqual(merged.blocks.map((b) => b.id), ["a", "m", "b", "c", "t"]);
  assert.deepEqual(merged.blocks.map((b) => b.text), ["A mine", "new mine", "B", "C theirs", "new theirs"]);
  assert.deepEqual(merged.madeFor, ["tiktok"]);
  const clash = applyPageOps(base, [{ op: "update", id: "a", patch: { text: "A theirs" } }], claude);
  assert.equal(mergePage(base, mine, clash), null);
  const removed = applyPageOps(base, [{ op: "remove", id: "a" }], claude);
  assert.equal(mergePage(base, mine, removed), null, "removing a block someone is editing must ask");
  const moved = applyPageOps(base, [{ op: "move", id: "c", after: null }], claude);
  assert.deepEqual(mergePage(base, mine, moved)!.blocks.map((b) => b.id), ["c", "a", "m", "b"]);
  const movedToo = applyPageOps(base, [{ op: "move", id: "b", after: null }], user);
  assert.equal(mergePage(base, movedToo, moved), null);
});

test("page file: saves atomically, refuses stale versions and reopens the same", async (t) => {
  const dir = await folder(t);
  assert.deepEqual(await readPage(dir), emptyPage());
  const first = await savePage(dir, { madeFor: ["youtube"], blocks: page([{ id: "a", type: "text", text: "Hi", by: "user", updatedAt: "" }]).blocks }, 0);
  assert.equal(first.version, 1);
  await assert.rejects(savePage(dir, { madeFor: [], blocks: [] }, 0), /changed/);
  await assert.rejects(editPage(dir, [{ op: "remove", id: "a" }], 0, claude), /changed/);
  const second = await editPage(dir, [{ op: "add", block: { type: "checklist", checks: [{ text: "Film", done: false }] } }], 1, claude);
  assert.equal(second.version, 2);
  const again = await readPage(dir);
  assert.deepEqual(again, second);
  assert.equal(again.blocks[1].agent, "Claude");
  // Two saves racing on the same version: exactly one wins.
  const race = await Promise.allSettled([savePage(dir, { madeFor: [], blocks: [] }, 2), savePage(dir, { madeFor: ["x"] as any, blocks: [] }, 2), savePage(dir, { madeFor: ["tiktok"], blocks: [] }, 2)]);
  assert.equal(race.filter((r) => r.status === "fulfilled").length, 1);
  // A broken file is reported, not replaced with an empty page.
  await fs.writeFile(path.join(dir, "page.nami.json"), "{ not json");
  await assert.rejects(readPage(dir));
  await assert.rejects(savePage(dir, { madeFor: [], blocks: [] }, 3));
  assert.equal(await fs.readFile(path.join(dir, "page.nami.json"), "utf8"), "{ not json");
});

test("page files: copied in under a fresh name, originals untouched, nothing outside page-files is served", async (t) => {
  const dir = await folder(t), outside = await folder(t);
  const source = path.join(outside, "look.png");
  await fs.writeFile(source, "png-bytes");
  const a = await addPageFile(dir, "look.png", { from: source });
  const b = await addPageFile(dir, "look.png", { from: source });
  const c = await addPageFile(dir, "../../evil name?.txt", new Uint8Array([1, 2]));
  assert.equal(a.path, "page-files/look.png");
  assert.equal(b.path, "page-files/look-2.png");
  assert.equal(c.path, "page-files/evil name_.txt");
  assert.equal(await fs.readFile(source, "utf8"), "png-bytes");
  assert.equal(await fs.readFile(await pageFile(dir, a.path), "utf8"), "png-bytes");
  await assert.rejects(pageFile(dir, "page-files/../project.nami.json"), /Not a page file/);
  await assert.rejects(pageFile(dir, "exports/final.mp4"), /Not a page file/);
  await fs.symlink(source, path.join(dir, "page-files", "link.png"));
  await assert.rejects(pageFile(dir, "page-files/link.png"), /outside/);
});

test("page tools: agents get read and write, pinned like other project tools, without taking the edit lock", () => {
  const read = TOOLS.find((t) => t.name === "editor_page_read")!, write = TOOLS.find((t) => t.name === "editor_page_write")!;
  assert.ok(read && write);
  assert.equal(TOOL_METHODS.editor_page_read, "pageRead");
  assert.equal(TOOL_METHODS.editor_page_write, "pageWrite");
  assert.ok(PROJECT_METHODS.has("pageRead") && PROJECT_METHODS.has("pageWrite"));
  assert.ok(!WRITE_METHODS.has("pageWrite"), "writing notes must not block another agent's timeline edit");
  assert.deepEqual((write.inputSchema as any).required, ["version", "ops"]);
  assert.ok("projectId" in (write.inputSchema as any).properties);
  assert.match(AGENT_GUIDE, /editor_page_write/);
});

const T = (extra: any = {}, rows = 4, cols = 3) => ({
  id: "t", type: "table", by: "user", updatedAt: "", header: true,
  rows: Array.from({ length: rows }, (_, r) => Array.from({ length: cols }, (_, c) => (r ? `r${r}c${c}` : `H${c}`))),
  ...extra,
});

test("table v2: long multi-paragraph cells, 200 rows and the new fields validate", () => {
  const long = ("Para one.\n\nPara two. " + "x".repeat(50_000)).slice(0, 50_000);
  const rows = Array.from({ length: 200 }, (_, r) => [r ? "Intro" : "Section", r === 1 ? long : `line ${r}`, ""]);
  const block = {
    ...T({}, 200), rows,
    colWidths: [0.15, 0.5, 0.35],
    rowHeights: rows.map((_, i) => (i === 2 ? 120 : null)),
    width: "wide",
    merges: [{ r: 1, c: 0, rows: 3, cols: 1 }],
    files: [{ r: 1, c: 2, paths: ["page-files/a.mov"] }],
  };
  const p = validatePage({ ...emptyPage(), blocks: [block] });
  const b = p.blocks[0];
  assert.equal(b.rows![1][1].length, 50_000);
  assert.ok(b.rows![1][1].includes("\n\n"));
  assert.deepEqual(b.colWidths, [0.15, 0.5, 0.35]);
  assert.equal(b.rowHeights![2], 120);
  assert.equal(b.rowHeights![3], null);
  assert.equal(b.width, "wide");
  assert.deepEqual(b.merges, [{ r: 1, c: 0, rows: 3, cols: 1 }]);
  assert.deepEqual(b.files, [{ r: 1, c: 2, paths: ["page-files/a.mov"] }]);
  assert.equal(p.schemaVersion, 2);
  assert.equal(pageSchema(p), 2);
  assert.deepEqual(validatePage(JSON.parse(JSON.stringify(p))), p, "round-trips through JSON");
  // Plain text for agents: a merged area once, and the files named.
  const text = blockText(cleanBlock({ ...T(), merges: [{ r: 1, c: 0, rows: 2, cols: 1 }], files: [{ r: 1, c: 2, paths: ["page-files/Set up brand.mov"] }] }));
  assert.match(text, /r1c2 \[files: Set up brand\.mov\]/);
  assert.doesNotMatch(text, /r2c0/);
});

test("table v2: refuses shapes that don't fit", () => {
  const bad: [any, RegExp][] = [
    [T({}, 201), /200 rows/],
    [T({ rows: [["a", "x".repeat(50_001)]] }), /too long/],
    [T({ colWidths: [0.5, 0.5] }), /Column widths/],
    [T({ colWidths: [0.2, 0.3, 0.3] }), /Column widths/],
    [T({ colWidths: [0.02, 0.49, 0.49] }), /Column widths/],
    [T({ merges: [{ r: 1, c: 0, rows: 2, cols: 1 }, { r: 2, c: 0, rows: 2, cols: 2 }] }), /Merged cells overlap/],
    [T({ merges: [{ r: 0, c: 0, rows: 2, cols: 1 }] }), /header row/],
    [T({ merges: [{ r: 2, c: 1, rows: 3, cols: 1 }] }), /outside the table/],
    [T({ merges: [{ r: 1, c: 1, rows: 1, cols: 1 }] }), /Merged cells/],
    [T({ merges: [{ r: 1, c: 0, rows: 2, cols: 1 }], files: [{ r: 2, c: 0, paths: ["page-files/a.png"] }] }), /hidden by a merge/],
    [T({ files: [{ r: 1, c: 1, paths: ["../x"] }] }), /Media path/],
    [T({ files: [{ r: 1, c: 1, paths: [] }] }), /files/],
    [T({ files: [{ r: 9, c: 1, paths: ["page-files/a.png"] }] }), /row 10, column 2.*outside the table/],
    [T({ rowHeights: [null, 10, null, null] }), /Row heights/],
    [T({ rowHeights: [null, 3000, null, null] }), /Row heights/],
    [T({ rowHeights: [null, 1.5, null] }), /Row heights/],
    [T({ width: "huge" }), /width/],
  ];
  for (const [block, why] of bad) assert.throws(() => cleanBlock(block), why, JSON.stringify(block).slice(0, 120));
});

test("table v2: rows-only agent update that orphans files is refused", () => {
  const p = page([T({ files: [{ r: 2, c: 2, paths: ["page-files/a.png"] }] }, 3, 3)]);
  assert.throws(() => applyPageOps(p, [{ op: "update", id: "t", patch: { rows: [["a", "b"], ["c", "d"]] } }], claude), /row 3, column 3/);
  // Widths and heights that no longer line up are dropped, like row ids, so a rows-only update still works.
  const sized = page([T({ colWidths: [0.2, 0.3, 0.5], rowHeights: [null, 60, null] }, 3, 3)]);
  const next = applyPageOps(sized, [{ op: "update", id: "t", patch: { rows: [["a", "b"], ["c", "d"]] } }], claude).blocks[0];
  assert.equal(next.colWidths, undefined);
  assert.equal(next.rowHeights, undefined);
  // The same shape keeps them.
  const same = applyPageOps(sized, [{ op: "update", id: "t", patch: { rows: [["A", "B", "C"], ["1", "2", "3"], ["4", "5", "6"]] } }], claude).blocks[0];
  assert.deepEqual(same.colWidths, [0.2, 0.3, 0.5]);
});

test("page schema: an old-style page stays schemaVersion 1", () => {
  const p = applyPageOps(emptyPage(), [
    ...starter("scenes"),
    { op: "add", block: { type: "text", text: "Line one\nLine two" } },
    { op: "add", block: { type: "table", rows: [["a", "b"], ["multi\nline", "x".repeat(2000)]] } },
  ], user);
  assert.equal(pageSchema(p), 1);
  assert.equal(p.schemaVersion, 1);
  assert.ok(!("colWidths" in p.blocks[1]) && !("merges" in p.blocks[1]) && !("width" in p.blocks[1]));
  // Defaults and empty lists don't count as v2 and aren't stored.
  const plain = page([T({ width: "page", merges: [], files: [] })]);
  assert.equal(plain.schemaVersion, 1);
  assert.ok(!("width" in plain.blocks[0]) && !("merges" in plain.blocks[0]) && !("files" in plain.blocks[0]));
  // Anything an older build would refuse makes it v2.
  assert.equal(page([T({}, 51)]).schemaVersion, 2);
  assert.equal(page([T({ rows: [["a"], ["x".repeat(2001)]] })]).schemaVersion, 2);
  assert.equal(page([{ id: "x", type: "text", by: "user", updatedAt: "", text: "x".repeat(20_001) }]).schemaVersion, 2);
  assert.equal(page([{ id: "x", type: "list", by: "user", updatedAt: "", items: ["x".repeat(2001)] }]).schemaVersion, 2);
});

test("page schema: v2 is accepted, v3 is refused", () => {
  assert.equal(validatePage({ ...emptyPage(), schemaVersion: 2 }).schemaVersion, 1, "an empty v2 page saves back as v1");
  assert.throws(() => validatePage({ ...emptyPage(), schemaVersion: 3 }), /Invalid page file/);
});
