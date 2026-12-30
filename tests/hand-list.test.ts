import test from "node:test";
import assert from "node:assert/strict";
import { PAGE_APPS, type PageApp } from "../packages/project-core/page";
import { fieldOf, fieldsFor } from "../packages/project-core/post-fields";
import { handItems, rowFromPost, UPLOAD_PAGE, type HandItem } from "../packages/project-core/hand-list";
import { buildPayload } from "../packages/project-core/posts";
import { validatePack, type Pack, type PackApp } from "../packages/project-core/publish-pack";

const TITLES = [{ id: "ta", text: "Title A" }, { id: "tb", text: "Title B" }, { id: "tc", text: "Title C" }];
const COVERS = [{ id: "ca", path: "publish-files/a.jpg", picked: true }, { id: "cb", path: "publish-files/b.jpg", picked: false }, { id: "cc", path: "publish-files/c.jpg", picked: false }];
const packOf = (row: PackApp, more: Partial<Pack> = {}): Pack => validatePack({
  version: 1, updatedAt: "", videoExportId: "e1", covers: COVERS, titles: TITLES, apps: [row], blocks: [], for: {}, ...more,
});
/** A row with every text filled in that its app has. */
const full = (app: PageApp): PackApp => {
  const extra = Object.fromEntries(Object.entries({ tags: "ai, video", comment: "Link below", link: "https://example.com" }).filter(([k]) => fieldOf(app, `extra.${k}`)));
  return { app, on: true, text: "Body", ...(fieldOf(app, "titleId") ? { titleId: "ta" } : {}), ...(fieldOf(app, "coverId") ? { coverId: "cb" } : {}), extra };
};
const labels = (items: HandItem[]) => items.map((i) => i.label);

test("Post by hand: YouTube lists the video, all thumbnails, all titles and every text", () => {
  const row = full("youtube");
  const items = handItems("manual", packOf(row), row);
  assert.deepEqual(labels(items), ["Video", "Thumbnail", "Title", "Description", "Privacy", "Tags", "First comment"]);
  const covers = items.find((i) => i.kind === "covers")!;
  assert.equal(covers.kind === "covers" && covers.covers.map((c) => `${c.letter}${c.picked ? "*" : ""}`).join(","), "A,B*,C", "the row's own cover is marked");
  const titles = items.find((i) => i.kind === "titles")!;
  assert.equal(titles.kind === "titles" && titles.titles.length, 3);
  assert.deepEqual(items.find((i) => i.label === "Privacy"), { kind: "value", label: "Privacy", text: "Public" });
});

test("Post by hand: empty items are left out, changed switches and notes show", () => {
  const row: PackApp = { app: "youtube", on: true, text: "", aiLabel: true };
  const items = handItems("manual", packOf(row, { titles: [], covers: [], videoExportId: null,
    blocks: [{ id: "n1", type: "text", by: "user", updatedAt: "", text: "Pin this" } as any], for: { n1: ["youtube"] } }), row);
  assert.deepEqual(items.map((i) => [i.label, i.kind === "value" || i.kind === "text" ? i.text : ""]),
    [["Privacy", "Public"], ["Made with AI", "Yes"], ["Note", "Pin this"]]);
});

test("Finish on YouTube: only what Blotato cannot send, with the other titles and thumbnails", () => {
  const row = full("youtube");
  assert.deepEqual(labels(handItems("blotato", packOf(row), row)), ["Tags", "First comment", "Test titles", "Test thumbnails"]);
  // One title and one cover: there is nothing to test.
  const one = packOf(row, { titles: [TITLES[0]], covers: [COVERS[0]] });
  assert.deepEqual(labels(handItems("blotato", one, { ...row, coverId: "ca" })), ["Tags", "First comment"]);
  // Nothing left to add: the list is empty.
  assert.deepEqual(handItems("blotato", one, { ...row, coverId: "ca", extra: {} }), []);
});

test("Finish: every app lists exactly its by-hand fields; webhook and own API leave nothing", () => {
  for (const app of PAGE_APPS) {
    const row = full(app);
    const items = handItems("blotato", packOf(row), row);
    const want = fieldsFor("blotato", app).hand.flatMap((f) => f.control === "ab" ? ["Test titles", "Test thumbnails"] : [f.label]);
    assert.deepEqual(labels(items), want, app);
    assert.ok(!items.some((i) => i.kind === "video"), `${app}: the service already has the video`);
    assert.deepEqual(handItems("webhook", packOf(row), row), [], app);
    assert.deepEqual(handItems("custom", packOf(row), row), [], app);
    assert.match(UPLOAD_PAGE[app].url, /^https:\/\//);
  }
});

test("Post by hand: every app starts with the video and hides fields another choice turns off", () => {
  for (const app of PAGE_APPS) {
    const row = full(app);
    assert.equal(handItems("manual", packOf(row), row)[0].label, "Video", app);
  }
  // An Instagram story has no caption, cover or first comment.
  const story: PackApp = { ...full("instagram"), set: { postAs: "story" } };
  assert.deepEqual(labels(handItems("manual", packOf(story), story)), ["Video", "Post as"]);
  const reel = full("instagram");
  assert.deepEqual(labels(handItems("manual", packOf(reel), reel)), ["Video", "Cover", "Post as", "Caption", "First comment"]);
  // TikTok: the cover moment reads as a time.
  const tt: PackApp = { ...full("tiktok"), set: { coverAt: "75000" } };
  assert.deepEqual(handItems("manual", packOf(tt), tt).find((i) => i.label === "Cover moment"), { kind: "value", label: "Cover moment", text: "1:15" });
});

test("After a send: the list is built from what really went out", () => {
  const row = full("youtube");
  const p = packOf(row);
  const sent = buildPayload(p, { reviewId: "r1", project: "P", when: null, apps: ["youtube"], videoFile: "v.mp4" }).posts[0];
  const again = rowFromPost(p, sent);
  assert.equal(again.titleId, "ta");
  assert.equal(again.coverId, "cb");
  assert.deepEqual(handItems("blotato", p, again), handItems("blotato", p, row));
  assert.deepEqual(handItems("manual", p, again), handItems("manual", p, row));
});
