import test from "node:test";
import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import path from "node:path";
import os from "node:os";
import { applyPackOps, packText, startPack } from "../packages/project-core/publish-pack";
import { buildPayload, sentRows, latestByApp, type ReviewRef } from "../packages/project-core/posts";
import { postFacts } from "../packages/project-core/project-stage";
import { recordPost, readPosts } from "../packages/project-core/project-home";
import { TOOLS, TOOL_METHODS, PROJECT_METHODS, WRITE_METHODS } from "../packages/mcp/tools";
import { AGENT_GUIDE } from "../packages/mcp/guide";

const user = { by: "user" } as const;
async function folder(t: any) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "nami-posts-"));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  return fs.realpath(dir);
}
const pack = () => {
  const p = startPack("exp1", ["youtube", "tiktok", "instagram"]);
  return applyPackOps(p, [
    { op: "title.set", id: p.titles[0].id, text: "Claude Made Me $10K" },
    { op: "app.set", app: "youtube", text: "Description", titleId: p.titles[0].id, privacy: "Private", extra: { tags: "claude" } },
    { op: "app.set", app: "tiktok", text: "Caption #claude" },
    { op: "app.set", app: "instagram", on: false },
    { op: "add", block: { id: "pin", type: "text", text: "Pinned: comment LIST" } },
    { op: "for", id: "pin", apps: ["youtube"] },
  ], user);
};
const ref = (id: string, apps: any[], again = false): ReviewRef => ({ id, packVersion: 1, exportId: "exp1", apps, again, senderKind: "agent", by: "agent", agent: "Claude" });

test("payload: exactly what the review shows — titles, privacy, tags and tagged notes; off apps and bad times refused", () => {
  const p = buildPayload(pack(), { reviewId: "r1", project: "Claude made me $10K", when: null, apps: ["youtube", "tiktok"], videoFile: "final.mp4" });
  assert.deepEqual(p.video, { exportId: "exp1", file: "final.mp4" });
  assert.deepEqual(p.posts[0], { app: "youtube", text: "Description", title: "Claude Made Me $10K", privacy: "Private", tags: "claude", notes: ["Pinned: comment LIST"],
    set: { notify: true, madeForKids: false } }, "the table's other fields ride along by key, defaults filled in");
  assert.equal(p.posts[1].privacy, "Public", "an app with privacy options defaults to the first");
  assert.equal(p.posts[1].notes, undefined, "notes only go to the apps they're tagged to");
  assert.throws(() => buildPayload(pack(), { reviewId: "r", project: "p", when: null, apps: ["instagram"], videoFile: "f" }), /off/);
  assert.throws(() => buildPayload(pack(), { reviewId: "r", project: "p", when: null, apps: [], videoFile: "f" }), /Nothing to send/);
  assert.throws(() => buildPayload(pack(), { reviewId: "r", project: "p", when: "2020-01-01T00:00:00Z", apps: ["tiktok"], videoFile: "f" }), /future/);
  const noTitle = applyPackOps(pack(), [{ op: "app.set", app: "youtube", titleId: null }], user);
  assert.throws(() => buildPayload(noTitle, { reviewId: "r", project: "p", when: null, apps: ["youtube"], videoFile: "f" }), /YouTube needs a title/);
  assert.throws(() => buildPayload({ ...pack(), videoExportId: null }, { reviewId: "r", project: "p", when: null, apps: ["tiktok"], videoFile: "f" }), /video/);
});

test("post records: one post per app and video, failures free the app, a second send needs Post again", async (t) => {
  const dir = await folder(t);
  await recordPost(dir, ref("r1", ["youtube", "tiktok"]), { app: "youtube", status: "scheduled", scheduledAt: "2099-01-01T09:00:00Z", externalId: "b-1" });
  const live = await recordPost(dir, ref("r1", ["youtube", "tiktok"]), { app: "youtube", status: "live", url: "https://youtu.be/x" });
  assert.equal((await readPosts(dir)).posts.length, 1, "the same review and app updates one record");
  assert.equal(live.externalId, "b-1");
  await assert.rejects(recordPost(dir, ref("r2", ["youtube"]), { app: "youtube", status: "live" }), /already has a post/);
  await recordPost(dir, ref("r3", ["youtube"], true), { app: "youtube", status: "sent" });
  await recordPost(dir, ref("r1", ["youtube", "tiktok"]), { app: "tiktok", status: "failed", error: "Token expired. Reconnect TikTok in Blotato." });
  assert.ok(!sentRows((await readPosts(dir)).posts, "exp1").has("tiktok"), "a failed app can be sent again");
  await recordPost(dir, ref("r4", ["tiktok"]), { app: "tiktok", status: "live" });
  await assert.rejects(recordPost(dir, ref("r1", ["youtube"]), { app: "instagram", status: "live" }), /isn't part of review/);
  await assert.rejects(recordPost(dir, ref("r5", ["x"]), { app: "x", status: "failed" }), /Say why/);
  await assert.rejects(recordPost(dir, ref("r5", ["x"]), { app: "x", status: "live", url: "javascript:alert(1)" }), /http/);
  await assert.rejects(recordPost(dir, ref("r5", ["x"]), { app: "x", status: "done" as any }), /Status must be/);
  const posts = (await readPosts(dir)).posts;
  assert.deepEqual(latestByApp(posts).map((p) => [p.app, p.status]), [["youtube", "sent"], ["tiktok", "live"]]);
  assert.equal(posts.find((p) => p.reviewId === "r1" && p.app === "youtube")?.agent, "Claude");
  // Two agents recording at once: both land.
  await Promise.all([
    recordPost(dir, ref("r6", ["x"]), { app: "x", status: "live" }),
    recordPost(dir, ref("r7", ["threads"]), { app: "threads", status: "live" }),
  ]);
  assert.equal((await readPosts(dir)).posts.length, 6);
});

test("stage facts come from post records: posted once any app went out; the soonest schedule waits; failures don't count", () => {
  const base = { reviewId: "r", packVersion: 1, exportId: "e", senderKind: "agent" as const, by: "agent" as const, createdAt: "", updatedAt: "2026-01-01" };
  const now = Date.parse("2026-06-01T00:00:00Z");
  assert.deepEqual(postFacts([], now), { posted: false });
  assert.deepEqual(postFacts([{ ...base, id: "a", app: "youtube", status: "failed", error: "x" }], now), { posted: false });
  const later = { ...base, id: "b", app: "tiktok" as const, status: "scheduled" as const, scheduledAt: "2026-07-01T00:00:00Z" };
  const sooner = { ...base, id: "c", app: "x" as const, status: "scheduled" as const, scheduledAt: "2026-06-02T09:00:00Z" };
  assert.deepEqual(postFacts([later, sooner], now), { posted: false, scheduledAt: "2026-06-02T09:00:00Z" });
  assert.deepEqual(postFacts([{ ...base, id: "a", app: "youtube", status: "live" }, later], now), { posted: true, scheduledAt: "2026-07-01T00:00:00Z" });
  assert.equal(postFacts([later], Date.parse("2026-08-01T00:00:00Z")).posted, false, "passing the scheduled time does not confirm delivery");
  for (const status of ["sending", "sent", "unknown"] as const) {
    assert.equal(postFacts([{ ...base, id: "s", app: "youtube", status }], now).posted, false);
  }
});

test("send tools: agents ask, poll and record; the guide says chat yeses don't count", () => {
  for (const [name, method] of [["editor_publish_send", "publishSend"], ["editor_publish_review_status", "publishReviewStatus"], ["editor_post_record", "postRecord"], ["editor_posts", "posts"]]) {
    assert.ok(TOOLS.some((x) => x.name === name), name);
    assert.equal(TOOL_METHODS[name], method);
    assert.ok(PROJECT_METHODS.has(method));
    assert.ok(!WRITE_METHODS.has(method));
  }
  assert.ok(!Object.values(TOOL_METHODS).includes("reviewApprove"), "no tool can approve a send");
  assert.match(AGENT_GUIDE, /"yes" in chat is not approval/);
});

test("first comment: kept per app with each app's limit, carried in the payload and the text copy; Pinterest has none", () => {
  const p = applyPackOps(pack(), [{ op: "app.set", app: "youtube", extra: { tags: "claude", comment: "Comment LIST for the guide" } }], user);
  assert.equal(p.apps.find((a) => a.app === "youtube")!.extra?.comment, "Comment LIST for the guide");
  const pay = buildPayload(p, { reviewId: "r1", project: "p", when: null, apps: ["youtube", "tiktok"], videoFile: "f.mp4" });
  assert.equal(pay.posts[0].comment, "Comment LIST for the guide");
  assert.equal(pay.posts[1].comment, undefined);
  assert.match(packText(p, { vertical: false }), /First comment: Comment LIST for the guide/);
  assert.throws(() => applyPackOps(p, [{ op: "app.set", app: "x", text: "hi", extra: { comment: "x".repeat(281) } }], user), /X first comment is too long/);
  assert.throws(() => applyPackOps(p, [{ op: "app.set", app: "pinterest", text: "hi", extra: { comment: "nice" } }], user), /Pinterest has no first comment/);
  assert.match(TOOLS.find((t) => t.name === "editor_publish_write")!.description, /comment\?/);
});
