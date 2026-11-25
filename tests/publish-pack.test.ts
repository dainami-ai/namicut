import test from "node:test";
import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import path from "node:path";
import os from "node:os";
import {
  validatePack, emptyPack, packFromDraft, applyPackOps, mergePack, packText, shapeFrom, startPack, addCover, isEmptyPack,
  type Pack,
} from "../packages/project-core/publish-pack";
import { emptyDraft } from "../packages/project-core/home-types";
import { readDraft, saveDraft, readPack, savePack, editPack, addPublishFile, publishFile } from "../packages/project-core/project-home";
import { TOOLS, TOOL_METHODS, PROJECT_METHODS, WRITE_METHODS } from "../packages/mcp/tools";
import { AGENT_GUIDE } from "../packages/mcp/guide";

const user = { by: "user" } as const, claude = { by: "agent", agent: "Claude" } as const;
async function folder(t: any) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "nami-pack-"));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  return fs.realpath(dir);
}
const oldDraft = { ...emptyDraft(), version: 3, stage: "Editing" as const, title: "Claude Made Me $10K", description: "Full guide below", caption: "Comment LIST", tags: "claude, email", checklist: ["Subtitles checked"], brief: "os/brief.md" };

test("pack rules: limits per app, at most 3 covers and titles, one picked cover, covers only from publish-files", () => {
  const p = applyPackOps(emptyPack(), [
    { op: "title.set", id: "a", text: "Claude Made Me $10K" },
    { op: "app.set", app: "youtube", text: "Desc", titleId: "a", privacy: "Unlisted", extra: { tags: "claude" } },
    { op: "app.set", app: "x", text: "x".repeat(280) },
  ], user);
  assert.equal(p.apps.length, 2);
  assert.equal(p.apps[0].titleId, "a");
  const bad: [any, RegExp][] = [
    [{ op: "app.set", app: "x", text: "x".repeat(281) }, /too long/],
    [{ op: "app.set", app: "myspace", text: "" }, /App must be/],
    [{ op: "app.set", app: "tiktok", privacy: "Unlisted" }, /privacy/],
    [{ op: "app.set", app: "pinterest", extra: { link: "javascript:x" } }, /http/],
    [{ op: "title.set", text: "t".repeat(101) }, /too long/],
    [{ op: "cover.pick", id: "nope" }, /not found/],
    [{ op: "video", exportId: "missing" }, /isn't in this project/],
  ];
  for (const [op, why] of bad) assert.throws(() => applyPackOps(p, [op], user, ["e1"]), why);
  assert.throws(() => applyPackOps(p, [{ op: "title.set", text: "B" }, { op: "title.set", text: "C" }, { op: "title.set", text: "D" }], user), /up to 3 titles/);
  assert.throws(() => validatePack({ ...p, covers: [{ id: "c", path: "../secret.png", picked: true }] }), /publish-files/);
  assert.throws(() => validatePack({ ...p, covers: [{ id: "a", path: "publish-files/a.png", picked: true }, { id: "b", path: "publish-files/b.png", picked: true }] }), /Pick one/);
  let c = addCover(addCover(addCover(p, "publish-files/a.jpg"), "publish-files/b.jpg"), "publish-files/c.jpg");
  assert.equal(c.covers.filter((x) => x.picked).length, 1, "the first cover is picked");
  assert.throws(() => addCover(c, "publish-files/d.jpg"), /up to 3 covers/);
  c = applyPackOps(c, [{ op: "cover.remove", id: c.covers[0].id }], user);
  assert.equal(c.covers.length, 2);
  assert.ok(c.covers[0].picked, "removing the picked cover picks the next one");
  // Removing a title clears apps that used it.
  assert.equal(applyPackOps(p, [{ op: "title.remove", id: "a" }], user).apps[0].titleId, undefined);
});

test("pack migration: the old 4 boxes become Title A, YouTube and every other Made-for app; nothing is lost", () => {
  const p = packFromDraft(oldDraft, ["youtube", "tiktok", "instagram"]);
  assert.equal(p.version, 0, "not saved until the first edit");
  assert.deepEqual(p.titles, [{ id: "a", text: "Claude Made Me $10K" }]);
  assert.deepEqual(p.apps.map((a) => [a.app, a.text]), [["youtube", "Full guide below"], ["tiktok", "Comment LIST"], ["instagram", "Comment LIST"]]);
  assert.equal(p.apps[0].titleId, "a");
  assert.equal(p.apps[0].extra?.tags, "claude, email");
  // No YouTube in Made for: the description is kept as a More block instead of dropped.
  const noYt = packFromDraft(oldDraft, ["tiktok"]);
  assert.equal(noYt.blocks[0].text, "Full guide below");
  // Nothing written: an empty pack.
  assert.ok(isEmptyPack(packFromDraft(emptyDraft(), ["youtube"])));
  // Start the pack and Copy from last video.
  const s = startPack("e1", ["tiktok", "x"]);
  assert.deepEqual([s.videoExportId, s.titles.length, s.apps.map((a) => a.app)], ["e1", 1, ["tiktok", "x"]]);
  const shape = shapeFrom(applyPackOps(s, [{ op: "app.set", app: "tiktok", text: "Watch this 👀 #claude #emailmarketing", privacy: "Friends" }], user), "e2");
  assert.equal(shape.apps[0].text, "#claude #emailmarketing", "hashtags only, not the words");
  assert.equal(shape.apps[0].privacy, "Friends");
  assert.equal(shape.videoExportId, "e2");
});

test("pack edits: More blocks work like the Page, tags name apps, merges keep both sides unless they collide", () => {
  let p = applyPackOps(startPack(null, ["youtube"]), [
    { op: "add", block: { id: "pin", type: "callout", text: "Commented LIST? Guide: https://example.com" } },
    { op: "for", id: "pin", apps: ["youtube"] },
  ], claude);
  assert.equal(p.blocks[0].agent, "Claude");
  assert.deepEqual(p.for, { pin: ["youtube"] });
  p = applyPackOps(p, [{ op: "remove", id: "pin" }], user);
  assert.deepEqual(p.for, {}, "tags of removed blocks are dropped");
  const base = validatePack({ ...startPack("e1", ["youtube", "tiktok"]), version: 1 });
  const mine = applyPackOps(base, [{ op: "title.set", id: base.titles[0].id, text: "Mine" }], user);
  const theirs = applyPackOps(base, [{ op: "add", block: { type: "text", text: "agent note" } }], claude);
  const merged = mergePack(base, mine, theirs)!;
  assert.equal(merged.titles[0].text, "Mine");
  assert.equal(merged.blocks[0].text, "agent note");
  assert.equal(mergePack(base, mine, applyPackOps(base, [{ op: "title.set", id: base.titles[0].id, text: "Theirs" }], claude)), null);
  const text = packText(applyPackOps(base, [{ op: "app.set", app: "youtube", text: "Desc", titleId: base.titles[0].id }, { op: "title.set", id: base.titles[0].id, text: "T" }, { op: "app.set", app: "tiktok", on: false }], user), { video: "final.mp4", vertical: true });
  assert.match(text, /Video: final\.mp4/);
  assert.match(text, /== YouTube Shorts ==\nTitle: T\nDesc/);
  assert.doesNotMatch(text, /TikTok/, "apps switched off are left out");
});

test("pack file: saved inside publish.nami.json next to the old draft; older builds still open and keep it", async (t) => {
  const dir = await folder(t);
  // A draft as today's build writes it.
  let d = await saveDraft(dir, { title: oldDraft.title, description: oldDraft.description, caption: oldDraft.caption, tags: oldDraft.tags, checklist: ["Subtitles checked"] }, 0);
  const shown = await readPack(dir, ["youtube", "tiktok"]);
  assert.equal(shown.migrated, true);
  assert.equal(shown.pack.apps[1].text, oldDraft.caption);
  assert.equal((await readDraft(dir)).pack, undefined, "reading never writes");
  const saved = await savePack(dir, applyPackOps(shown.pack, [{ op: "title.set", id: "a", text: "New title" }], user), 0);
  assert.equal(saved.version, 1);
  await assert.rejects(savePack(dir, saved, 0), /changed/);
  await assert.rejects(editPack(dir, [], [{ op: "title.remove", id: "a" }], 0, claude, []), /changed/);
  // The old fields are untouched; the old validator (readDraft) still accepts the file.
  d = await readDraft(dir);
  assert.equal(d.title, oldDraft.title);
  assert.equal(d.caption, oldDraft.caption);
  assert.equal(d.pack?.titles[0].text, "New title");
  // An older build's draft save (stage change) keeps the pack.
  await saveDraft(dir, { stage: "Ready" }, d.version);
  assert.equal((await readDraft(dir)).pack?.version, 1);
  // A stage change and a pack save at the same moment: both land.
  const cur = await readDraft(dir);
  await Promise.all([saveDraft(dir, { stage: "Archived" }, cur.version), editPack(dir, [], [{ op: "app.set", app: "x", text: "hi" }], 1, claude, [])]);
  const after = await readDraft(dir);
  assert.equal(after.stage, "Archived");
  assert.equal(after.pack?.apps.at(-1)?.app, "x");
  assert.equal(after.pack?.version, 2);
});

test("cover files: copied into publish-files under a fresh name, nothing outside it is served", async (t) => {
  const dir = await folder(t), outside = await folder(t);
  const src = path.join(outside, "cover.png");
  await fs.writeFile(src, "png");
  const a = await addPublishFile(dir, "cover.png", { from: src });
  const b = await addPublishFile(dir, "cover.png", { from: src });
  assert.deepEqual([a.path, b.path], ["publish-files/cover.png", "publish-files/cover-2.png"]);
  assert.equal(await fs.readFile(src, "utf8"), "png");
  await assert.rejects(publishFile(dir, "publish-files/../publish.nami.json"), /Not a publishing file/);
  await assert.rejects(publishFile(dir, "page-files/x.png"), /Not a publishing file/);
});

test("publish tools: agents read and write the pack, pinned like other project tools, and the guide says it never posts", () => {
  for (const [name, method] of [["editor_publish_read", "publishRead"], ["editor_publish_write", "publishWrite"]]) {
    assert.ok(TOOLS.some((x) => x.name === name));
    assert.equal(TOOL_METHODS[name], method);
    assert.ok(PROJECT_METHODS.has(method));
    assert.ok(!WRITE_METHODS.has(method));
  }
  assert.match(AGENT_GUIDE, /never posts by itself/);
});
