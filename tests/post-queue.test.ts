import test from "node:test";
import assert from "node:assert/strict";
import { promises as fs } from "node:fs";
import path from "node:path";
import os from "node:os";
import { groupItems, monthDays, moveToDay, postItems, weekStart, itemDate, type WaitingSend } from "../packages/project-core/post-queue";
import type { Post } from "../packages/project-core/posts";
import { checkReviewApproval, outstandingAgentPosts, PostQueue, reviewView, type Review } from "../apps/desktop/post-queue";

const post = (o: Partial<Post>): Post => ({ id: "p" + Math.random().toString(36).slice(2, 8), app: "youtube", reviewId: "r1", packVersion: 1, exportId: "e1",
  senderKind: "blotato", by: "user", status: "live", createdAt: "2026-12-01T10:00:00.000Z", updatedAt: "2026-12-01T10:00:00.000Z", ...o });
const wait = (o: Partial<WaitingSend>): WaitingSend => ({ id: "w1", projectId: "A", projectName: "Video A", apps: ["youtube"], when: null, packVersion: 3, status: "waiting", createdAt: "2026-12-21T08:00:00.000Z", ...o });

test("Posts: one item per send, waiting ones from the queue, failed apps left out", () => {
  const items = postItems([
    { id: "A", name: "Video A", posts: [
      post({ reviewId: "s1", app: "youtube", status: "scheduled", scheduledAt: "2026-12-24T10:00:00.000Z" }),
      post({ reviewId: "s1", app: "tiktok", status: "scheduled", scheduledAt: "2026-12-24T09:00:00.000Z" }),
      post({ reviewId: "s1", app: "x", status: "failed" }),
      post({ reviewId: "f1", app: "x", status: "failed" }),
    ] },
    { id: "B", name: "Video B", posts: [post({ reviewId: "h1", app: "linkedin", senderKind: "manual", createdAt: "2026-12-02T09:00:00.000Z" })] },
  ], [wait({ id: "w1" }), wait({ id: "w2", projectId: "B", status: "stale" }), wait({ id: "w3", status: "skipped" }), wait({ id: "w4", status: "approved", senderKind: "manual" })], Date.parse("2026-12-21T00:00:00Z"));
  const by = Object.fromEntries(items.map((x) => [x.id, x]));
  assert.deepEqual(Object.keys(by).sort(), ["h1", "s1", "w1", "w2"], "skipped/approved sends aren't waiting; an all-failed send isn't shown");
  assert.equal(by.s1.state, "scheduled");
  assert.deepEqual(by.s1.apps, ["youtube", "tiktok"]);
  assert.equal(by.s1.when, "2026-12-24T09:00:00.000Z", "the soonest app's time");
  assert.equal(by.h1.state, "posted");
  assert.equal(by.h1.byHand, true, "Mark posted / by-hand posts show, tagged By hand");
  assert.equal(by.w1.state, "waiting");
  assert.equal(by.w1.packVersion, 3);
  assert.equal(by.w2.stale, true);
});

test("Posts: pending or uncertain delivery stays out of Posted", () => {
  const now = Date.parse("2026-12-21T00:00:00Z");
  const items = postItems([{ id: "A", name: "A", posts: [
    post({ reviewId: "done" }),
    post({ reviewId: "sending", status: "sending" }),
    post({ reviewId: "sent", status: "sent" }),
    post({ reviewId: "unknown", status: "unknown" }),
    post({ reviewId: "overdue", status: "scheduled", scheduledAt: "2026-12-20T01:00:00.000Z" }),
  ] }], [
    wait({ id: "ok", status: "approved", senderKind: "manual", when: "2026-12-22T01:00:00.000Z" }),
    wait({ id: "done", status: "approved", senderKind: "agent" }),
    wait({ id: "now", status: "approved", senderKind: "agent" }),
    wait({ id: "past", status: "approved", senderKind: "manual", when: "2026-12-20T01:00:00.000Z" }),
  ], now);
  assert.deepEqual(items.map((x) => `${x.id}:${x.state}`).sort(), [
    "done:posted", "now:unconfirmed", "ok:scheduled", "overdue:unconfirmed", "sending:sending", "sent:unconfirmed", "unknown:unconfirmed",
  ]);
});

test("Posts list: To approve and Scheduled soonest first, Posted newest first", () => {
  const now = Date.parse("2026-12-21T12:00:00Z");
  const items = postItems([{ id: "A", name: "A", posts: [
    post({ reviewId: "old", createdAt: "2026-12-01T10:00:00.000Z" }), post({ reviewId: "new", createdAt: "2026-12-10T10:00:00.000Z" }),
    post({ reviewId: "late", status: "scheduled", scheduledAt: "2026-12-30T10:00:00.000Z" }), post({ reviewId: "soon", status: "scheduled", scheduledAt: "2026-12-22T10:00:00.000Z" }),
  ] }], [wait({ id: "later", when: "2026-12-25T09:00:00.000Z" }), wait({ id: "asap", when: null })], now);
  const g = groupItems(items, now);
  assert.deepEqual(g.waiting.map((x) => x.id), ["asap", "later"], "one that goes on approval counts as now");
  assert.deepEqual(g.scheduled.map((x) => x.id), ["soon", "late"]);
  assert.deepEqual(g.posted.map((x) => x.id), ["new", "old"]);
  assert.equal(+itemDate(g.waiting[0], now), now);
});

test("calendar: weeks start Monday, a month covers whole weeks, a move keeps the time of day", () => {
  assert.equal(weekStart(new Date(2026, 11, 24)).getDate(), 21, "Thu 24 Dec 2026 → Mon 21");
  assert.equal(weekStart(new Date(2026, 11, 27)).getDate(), 21, "Sunday belongs to the week before");
  const dec = monthDays(2026, 11);
  assert.equal(dec.length, 35);
  assert.deepEqual([dec[0].getMonth(), dec[0].getDate()], [10, 30], "Mon 30 Nov");
  assert.deepEqual([dec.at(-1)!.getMonth(), dec.at(-1)!.getDate()], [0, 3], "Sun 3 Jan");
  const at = new Date(2026, 11, 22, 9, 30).toISOString();
  const moved = new Date(moveToDay(at, new Date(2026, 11, 28)));
  assert.deepEqual([moved.getDate(), moved.getHours(), moved.getMinutes()], [28, 9, 30]);
});

test("the queue is kept on disk: waiting posts survive a restart, old decided ones are dropped, the screen never sees paths", async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "nami-queue-"));
  try {
    const base = { projectId: "A", directory: "/private/A", projectName: "A", senderKind: "agent", by: "agent", requestedBy: "agent", apps: ["youtube"], skipped: [], when: null, again: false,
      packVersion: 1, exportId: "e1", payload: { reviewId: "x", project: "A", when: null, video: { exportId: "e1", file: "v.mp4" }, cover: null, posts: [] }, videoPath: "/private/A/v.mp4", coverPath: null } as unknown as Omit<Review, "id" | "status" | "createdAt">;
    const q = new PostQueue(dir);
    q.reviews.set("w", { ...base, id: "w", status: "waiting", createdAt: "2020-01-01T00:00:00.000Z" });
    q.reviews.set("old", { ...base, id: "old", status: "approved", createdAt: "2020-01-01T00:00:00.000Z", approvedAt: "2020-01-01T00:00:00.000Z" });
    q.reviews.set("new", { ...base, id: "new", status: "skipped", createdAt: new Date().toISOString() });
    await q.save();
    const again = new PostQueue(dir);
    await again.load();
    assert.deepEqual([...again.reviews.keys()].sort(), ["new", "w"]);
    assert.deepEqual(again.waiting().map((r) => r.id), ["w"]);
    const view = reviewView(again.reviews.get("w")!);
    assert.ok(!JSON.stringify(view).includes("/private"));
    const reopened = again.reviews.get("w")!;
    assert.doesNotThrow(() => checkReviewApproval(reopened, view.approvalKey));
    const hook = { ...reopened, senderKind: "webhook" as const, senderId: "hook", destinationVersion: "original" };
    const shown = reviewView(hook);
    assert.ok(!("destinationVersion" in shown));
    assert.throws(() => checkReviewApproval({ ...hook, destinationVersion: "changed" }, shown.approvalKey), /changed/);
    assert.throws(() => checkReviewApproval({ ...reopened, packVersion: reopened.packVersion + 1 }, view.approvalKey), /changed/);
    assert.throws(() => checkReviewApproval({ ...reopened, payload: { ...reopened.payload, when: "2099-04-05T09:00:00Z" } }, view.approvalKey), /changed/);
    assert.throws(() => checkReviewApproval({ ...reopened, apps: ["instagram"] }, view.approvalKey), /changed/);
    assert.throws(() => checkReviewApproval({ ...reopened, status: "skipped" }, view.approvalKey), /skipped/);
    const agentSend: Review = { ...reopened, status: "approved", payload: { ...reopened.payload, posts: [
      { app: "instagram", account: "first", text: "One" }, { app: "instagram", account: "second", text: "Two" },
    ] } };
    const recorded = post({ reviewId: agentSend.id, app: "instagram", account: "first" });
    assert.equal(outstandingAgentPosts(agentSend, [{ ...recorded, account: undefined }]).length, 2);
    assert.deepEqual(outstandingAgentPosts(agentSend, [recorded]).map((p) => p.account), ["second"]);
    assert.deepEqual(outstandingAgentPosts(agentSend, [recorded, { ...recorded, account: "second", status: "failed" }]), []);
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
});

test("a slot without a verified time never uses the creation or preview time in Posts", () => {
  for (const scheduledAt of [undefined, "2099-01-02T10:00:00Z"]) {
    const record = post({ status: "scheduled", externalId: "sub", scheduledAt });
    const [item] = postItems([{ id: "P", name: "Test", posts: [record] }], []);
    assert.equal(item.state, "unconfirmed");
    assert.equal(item.when, null);
    assert.equal(item.manage, undefined);
    assert.equal(item.needsScheduleCheck, true);
  }
});
