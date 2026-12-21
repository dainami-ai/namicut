import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { promises as fs } from "node:fs";
import path from "node:path";
import os from "node:os";
import { readPost, sentRows, storedPost, validPost, type Post, type ReviewPayload, type ReviewRef } from "../packages/project-core/posts";
import { postFacts } from "../packages/project-core/project-stage";
import { readPosts, recordPost } from "../packages/project-core/project-home";
import { groupItems, pendingApps, postItems, scheduledParts } from "../packages/project-core/post-queue";
import { blotatoDraft, can, cancelScheduled, editScheduled, listScheduled, manageOf, matchBlotato, moveScheduled, uploadPostPatch } from "../apps/desktop/provider-manage";
import type { ProviderSender } from "../apps/desktop/providers";

const post = (over: Partial<Post> = {}): Post => ({
  id: "p1", app: "youtube", reviewId: "r1", packVersion: 1, exportId: "e1", senderKind: "blotato", senderName: "Blotato", senderId: "b1", by: "user",
  status: "scheduled", scheduledAt: "2027-01-02T10:00:00.000Z", createdAt: "2026-12-20T10:00:00.000Z", updatedAt: "2026-12-20T10:00:00.000Z", ...over,
});
/** The post check of the NamiCut version before this one (0.8.x): only these statuses existed. */
const OLD_STATUSES = ["sending", "scheduled", "live", "failed", "sent", "unknown"];
const oldValid = (p: any) => { validPost(p); if (!OLD_STATUSES.includes(p.status)) throw new Error("Invalid post record"); return p; };

test("cancelled: stored so an older NamiCut still opens the posts file, and read back as cancelled", () => {
  const stored = storedPost(post({ status: "cancelled", error: "Unscheduled at Blotato." }));
  assert.equal(stored.status, "failed");
  assert.equal(stored.cancelled, true);
  assert.doesNotThrow(() => oldValid(stored), "an older version reads it (as failed, which also unlocks the app there)");
  assert.equal(readPost(stored).status, "cancelled");
  assert.equal(readPost(storedPost(post({ status: "cancelled" }))).error, "Unscheduled in NamiCut.", "an older version still has a reason to show");
});

test("a status from a newer NamiCut reads as unknown and is written back unchanged", () => {
  const p = readPost({ ...post(), status: "archived-later" });
  assert.equal(p.status, "unknown");
  assert.equal(storedPost(p).status, "archived-later");
  assert.throws(() => readPost({ ...post(), status: 7 }), /Invalid/);
});

test("unscheduling unlocks the app and the Board card leaves Ready's scheduled time", () => {
  const now = Date.parse("2026-12-21T10:00:00Z");
  assert.equal(sentRows([post()], "e1").has("youtube"), true);
  assert.equal(sentRows([post({ status: "cancelled", updatedAt: "2026-12-21T10:00:00.000Z" })], "e1").has("youtube"), false);
  assert.equal(postFacts([post()], now).scheduledAt, "2027-01-02T10:00:00.000Z");
  assert.deepEqual(postFacts([post({ status: "cancelled" })], now), { posted: false });
});

test("recordPost saves cancelled in the stored form and keeps a Blotato schedule id", async (t) => {
  const dir = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "nami-manage-")));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const ref: ReviewRef = { id: "r1", packVersion: 1, exportId: "e1", apps: ["youtube"], again: false, senderKind: "blotato", senderName: "Blotato", senderId: "b1", by: "user" };
  await recordPost(dir, ref, { app: "youtube", status: "scheduled", scheduledAt: "2027-01-02T10:00:00.000Z", externalId: "sub-1", scheduleId: "sch_1" });
  await recordPost(dir, { ...ref, again: true }, { app: "youtube", status: "cancelled", error: "Unscheduled at Blotato." });
  const raw = JSON.parse(await fs.readFile(path.join(dir, "posts.nami.json"), "utf8"));
  assert.equal(raw.posts[0].status, "failed");
  assert.equal(raw.posts[0].cancelled, true);
  assert.doesNotThrow(() => raw.posts.map(oldValid));
  const [p] = (await readPosts(dir)).posts;
  assert.equal(p.status, "cancelled");
  assert.equal(p.scheduleId, "sch_1");
});

test("Posts items: manage flags come from the contract, only for future scheduled sends; cancelled sends group apart", () => {
  const now = Date.parse("2026-12-21T10:00:00Z");
  const items = postItems([{ id: "A", name: "A", posts: [
    post(),
    post({ id: "p2", reviewId: "hook", senderKind: "webhook", senderName: "Zapier" }),
    post({ id: "p3", reviewId: "gone", status: "cancelled" }),
    post({ id: "p4", reviewId: "soon", scheduledAt: "2026-12-21T10:00:30.000Z" }),
  ] }], [{ id: "c1", projectId: "A", projectName: "A", apps: ["youtube"], when: "2027-01-03T10:00:00.000Z", packVersion: 1, status: "waiting", createdAt: "x",
    change: { action: "move", target: "r1", from: "2027-01-02T10:00:00.000Z", to: "2027-01-03T10:00:00.000Z" } }], now, manageOf);
  const by = (id: string) => items.find((x) => x.id === id)!;
  assert.deepEqual(by("r1").manage, { move: true, edit: true, cancel: true });
  assert.equal(by("r1").service, "Blotato");
  assert.equal(by("hook").manage, undefined, "a webhook post can't be changed after it's sent");
  assert.equal(by("soon").manage, undefined, "one about to go out is left alone");
  assert.equal(by("gone").state, "cancelled");
  assert.equal(by("c1").change?.action, "move");
  assert.deepEqual(groupItems(items, now).cancelled.map((x) => x.id), ["gone"]);
});

test("Posts items: an unscheduled send leaves the list once its apps are scheduled again", () => {
  const now = Date.parse("2026-12-21T10:00:00Z");
  const off = post({ id: "p1", reviewId: "old", status: "cancelled", createdAt: "2026-12-21T08:00:00.000Z" });
  const ids = (posts: Post[]) => postItems([{ id: "A", name: "A", posts }], [], now, manageOf).map((x) => `${x.id}:${x.state}`);
  assert.deepEqual(ids([off]), ["old:cancelled"], "still off: it shows");
  assert.deepEqual(ids([off, post({ id: "p2", reviewId: "new", createdAt: "2026-12-21T09:00:00.000Z" })]), ["new:scheduled"], "scheduled again: one row, not two");
  assert.deepEqual(ids([off, post({ id: "p2", reviewId: "new", app: "tiktok", createdAt: "2026-12-21T09:00:00.000Z" })]), ["old:cancelled", "new:scheduled"], "another app scheduled: the unscheduled one still shows");
  assert.deepEqual(ids([off, post({ id: "p2", reviewId: "new", status: "cancelled", createdAt: "2026-12-21T09:00:00.000Z" })]), ["new:cancelled"], "unscheduled twice: only the latest shows");
});

test("Posts items: one press of Schedule is one post, however many connections it goes through", () => {
  const now = Date.parse("2026-12-21T10:00:00Z");
  const at = "2027-01-02T10:00:00.000Z";
  const hand = { id: "h1", projectId: "A", projectName: "A", apps: ["linkedin" as const], when: at, packVersion: 1, status: "approved", createdAt: "2026-12-20T10:00:00.000Z", senderKind: "manual", batch: "b1" };
  const posts = [
    post({ id: "p1", reviewId: "r1", app: "tiktok", batch: "b1" }),
    post({ id: "p2", reviewId: "r1", app: "youtube", batch: "b1" }),
    post({ id: "p3", reviewId: "r2", app: "instagram", senderKind: "upload-post", senderName: "Upload-Post", senderId: "u1", batch: "b1" }),
    post({ id: "p4", reviewId: "r3", app: "x", senderKind: "webhook", senderName: "Zapier", senderId: "w1", batch: "b1" }),
    post({ id: "p5", reviewId: "other", app: "youtube", exportId: "e2" }),
  ];
  const items = postItems([{ id: "A", name: "A", posts }], [hand], now, manageOf);
  assert.deepEqual(items.map((x) => [x.id, x.parts ?? null, x.apps.join()]), [
    ["h1", ["h1", "r1", "r2"], "youtube,tiktok,instagram,linkedin"],
    ["r3", null, "x"],
    ["other", null, "youtube"],
  ], "the press is one row; the part no service can change stays its own row; another press is another row");
  assert.deepEqual(items[0].manage, { move: true, edit: true, cancel: true });
  assert.equal(items[0].service, "Blotato and Upload-Post");
  assert.equal(items[0].byHand, undefined, "only partly by hand");
  assert.equal(items[0].when, at);
  assert.equal(items[1].manage, undefined);
  // The same press once it's out: still one row.
  const live = posts.slice(0, 3).map((x) => ({ ...x, status: "live" as const }));
  assert.deepEqual(postItems([{ id: "A", name: "A", posts: live }], [], now, manageOf).map((x) => [x.state, x.parts, x.apps.join()]), [["posted", ["r1", "r2"], "youtube,tiktok,instagram"]]);
  // Sends from before this version (no batch) stay one row per send.
  assert.equal(postItems([{ id: "A", name: "A", posts: posts.map(({ batch: _b, ...x }) => x) }], [], now, manageOf).length, 4);
  // A by-hand post alone can be moved, edited and unscheduled too (it lives only in NamiCut).
  const alone = postItems([], [{ ...hand, batch: undefined }], now, manageOf)[0];
  assert.deepEqual([alone.byHand, alone.manage, alone.service], [true, { move: true, edit: true, cancel: true }, undefined]);
});

test("every part of one press is found from any of its sends", () => {
  const now = Date.parse("2026-12-21T10:00:00Z");
  const hand = { id: "h1", projectId: "A", status: "approved", apps: ["linkedin"], when: "2027-01-02T10:00:00.000Z", senderKind: "manual", batch: "b1" };
  const posts = [
    post({ id: "p1", reviewId: "r1", batch: "b1" }),
    post({ id: "p2", reviewId: "r2", app: "instagram", senderKind: "upload-post", batch: "b1" }),
    post({ id: "p3", reviewId: "r2", app: "tiktok", senderKind: "upload-post", status: "cancelled", batch: "b1" }),
    post({ id: "p4", reviewId: "r9", app: "x", batch: "b2" }),
  ];
  const ids = (id: string, sends = [hand]) => { const p = scheduledParts(posts, sends, "A", id, now); return [p.records.map((x) => x.id).join(), p.hand.map((x) => x.id).join()]; };
  assert.deepEqual(ids("r1"), ["p1,p2", "h1"]);
  assert.deepEqual(ids("h1"), ["p1,p2", "h1"], "from the by-hand part too");
  assert.deepEqual(ids("r9"), ["p4", ""], "another press");
  assert.deepEqual(ids("r1", [{ ...hand, projectId: "B" }]), ["p1,p2", ""], "another video's send is never touched");
  assert.deepEqual(ids("r1", [{ ...hand, when: "2026-12-20T10:00:00.000Z" }]), ["p1,p2", ""], "a by-hand part whose day has passed is left alone");
  assert.deepEqual(scheduledParts([post({ reviewId: "old" })], [], "A", "old", now).records.length, 1, "a send from before this version is its own press");
});

test("Posts items: an unscheduled by-hand app leaves the list once it's scheduled by hand again", () => {
  const now = Date.parse("2026-12-21T10:00:00Z");
  const off = post({ id: "p1", reviewId: "h1", app: "linkedin", senderKind: "manual", senderName: undefined, senderId: undefined, status: "cancelled", createdAt: "2026-12-21T08:00:00.000Z" });
  const again = { id: "h2", projectId: "A", projectName: "A", apps: ["linkedin"] as ("linkedin" | "x")[], when: "2026-12-23T10:00:00.000Z", packVersion: 1, status: "approved", createdAt: "2026-12-21T09:00:00.000Z", senderKind: "manual" };
  const ids = (sends: typeof again[]) => postItems([{ id: "A", name: "A", posts: [off] }], sends, now, manageOf).map((x) => `${x.id}:${x.state}`);
  assert.deepEqual(ids([]), ["h1:cancelled"]);
  assert.deepEqual(ids([again]), ["h2:scheduled"], "one row, not two");
  assert.deepEqual(ids([{ ...again, apps: ["x"] }]), ["h2:scheduled", "h1:cancelled"], "another app: the unscheduled one still shows");
});

test("a by-hand post already scheduled counts as scheduled, so Schedule never adds it twice", () => {
  const now = Date.parse("2026-12-21T10:00:00Z");
  const send = { id: "h1", projectId: "A", status: "approved", when: "2026-12-23T10:00:00.000Z", apps: ["linkedin" as const], exportId: "e1" };
  assert.deepEqual([...pendingApps([send], "A", "e1", [], now)], [["linkedin", "2026-12-23T10:00:00.000Z"]]);
  assert.equal(pendingApps([send], "B", "e1", [], now).size, 0, "another video");
  assert.equal(pendingApps([send], "A", "e2", [], now).size, 0, "another export");
  assert.equal(pendingApps([{ ...send, when: "2026-12-20T10:00:00.000Z" }], "A", "e1", [], now).size, 0, "its day has passed");
  assert.equal(pendingApps([{ ...send, status: "waiting" }], "A", "e1", [], now).size, 0, "not approved yet");
  assert.equal(pendingApps([send], "A", "e1", [{ reviewId: "h1", app: "linkedin" }], now).size, 0, "marked posted: the record takes over");
  const partial = { ...send, projectName: "A", packVersion: 1, createdAt: "2026-12-20T10:00:00Z", senderKind: "manual", apps: ["instagram|a", "instagram|b"] };
  const records = [post({ reviewId: "h1", app: "instagram", account: "a", status: "live", senderKind: "manual" })];
  assert.deepEqual([...pendingApps([partial], "A", "e1", records, now)], [["instagram|b", send.when]]);
  const defaultAccount = { ...partial, apps: ["instagram", "instagram|b"], payload: { posts: [
    { app: "instagram" as const, account: "a", text: "A" }, { app: "instagram" as const, account: "b", text: "B" },
  ] } };
  assert.deepEqual([...pendingApps([defaultAccount], "A", "e1", records, now)], [["instagram|b", send.when]]);
  assert.deepEqual(scheduledParts(records, [partial], "A", "h1", now).hand, [partial]);
  assert.deepEqual(postItems([{ id: "A", name: "A", posts: records }], [partial], now).map((x) => x.state), ["scheduled"]);
});

test("connection contract: Blotato and Upload-Post can do everything, webhook and own API only send, by hand and agent nothing", () => {
  for (const k of ["blotato", "upload-post"] as const) for (const c of ["accounts", "send", "schedule", "status", "move", "edit", "cancel", "list"] as const) assert.equal(can(k, c), true, `${k} ${c}`);
  for (const k of ["webhook", "custom"] as const) { assert.equal(can(k, "send"), true); assert.equal(can(k, "schedule"), true); assert.equal(can(k, "move"), false); assert.equal(can(k, "cancel"), false); }
  for (const k of ["manual", "agent"] as const) assert.deepEqual(manageOf(k), { move: false, edit: false, cancel: false });
});

test("Blotato schedule ids: only a single match by account, platform, time and text counts", () => {
  const list = [
    { id: "sch_a", at: "2027-01-02T10:00:00.000Z", app: "youtube" as const, accountId: "yt1", text: "Hello" },
    { id: "sch_b", at: "2027-01-02T10:00:00.000Z", app: "tiktok" as const, accountId: "tt1", text: "Hi" },
    { id: "sch_c", at: "2027-01-05T10:00:00.000Z", app: "x" as const, accountId: "x1", text: "Same" },
    { id: "sch_d", at: "2027-01-05T10:00:00.000Z", app: "x" as const, accountId: "x1", text: "Same" },
  ];
  const m = matchBlotato(list, [
    { app: "youtube", accountId: "yt1", at: "2027-01-02T10:00:00Z", text: "Hello" },
    { app: "tiktok", accountId: "tt1", at: "2027-01-02T10:00:00Z", text: "Other text" },
    { app: "x", accountId: "x1", at: "2027-01-05T10:00:00Z" },
  ]);
  assert.equal(m[0], "sch_a");
  assert.equal(m[1], undefined, "a different text is a different post");
  assert.equal(m[2], undefined, "two look-alikes stay unresolved");
});

const sender: ProviderSender = { kind: "blotato", name: "Blotato", targets: { youtube: [{ account: "yt1", label: "@me", profile: "me" }], facebook: [{ account: "fb1", label: "Me", page: "pg1", profile: "me" }] }, apps: ["youtube", "facebook"] };
const payload: ReviewPayload = { reviewId: "r1", project: "P", when: "2027-01-02T10:00:00.000Z", video: { exportId: "e1", file: "v.mp4" }, cover: null,
  posts: [{ app: "youtube", title: "New title", text: "New description", privacy: "Unlisted" }, { app: "facebook", text: "FB text" }] };

test("edit bodies: Blotato gets the whole rebuilt draft with its own media; Upload-Post only the text fields", () => {
  const d = blotatoDraft(sender, payload, { app: "youtube" }, { accountId: "yt9", content: { text: "old", mediaUrls: ["https://database.blotato.com/v.mp4"], platform: "youtube" }, target: { targetType: "youtube" } });
  assert.equal(d.accountId, "yt9", "the account Blotato holds is kept");
  assert.deepEqual(d.content, { text: "New description", mediaUrls: ["https://database.blotato.com/v.mp4"], platform: "youtube" });
  assert.equal(d.target.title, "New title");
  assert.equal(d.target.privacyStatus, "unlisted");
  assert.throws(() => blotatoDraft(sender, payload, { app: "youtube" }, { content: { mediaUrls: [] } }), /no video/);
  const up = uploadPostPatch({ ...sender, kind: "upload-post" }, payload, "2027-01-04T10:00:00Z");
  assert.equal(up.scheduled_date, "2027-01-04T10:00:00.000Z");
  assert.equal(up.fields.youtube_title, "New title");
  assert.equal(up.fields.facebook_description, "FB text");
  for (const k of ["user", "platform[]", "facebook_page_id", "scheduled_date", "external_id", "title"]) assert.equal(k in up.fields, false, k);
});

async function api(t: any, route: (m: string, u: string, json: any) => { status?: number; body?: unknown }) {
  const seen: { method: string; url: string; json: any; headers: http.IncomingHttpHeaders }[] = [];
  const server = http.createServer(async (req, res) => {
    let raw = "";
    for await (const c of req) raw += c;
    const json = raw ? JSON.parse(raw) : null;
    seen.push({ method: req.method!, url: req.url!, json, headers: req.headers });
    const a = route(req.method!, req.url!, json);
    res.writeHead(a.status ?? 200, { "content-type": "application/json" });
    res.end(a.status === 204 ? undefined : JSON.stringify(a.body ?? {}));
  });
  await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok));
  t.after(() => new Promise((ok) => server.close(ok)));
  return { base: `http://127.0.0.1:${(server.address() as any).port}`, seen };
}

test("Blotato: list pages, move, edit (GET then whole-draft PATCH) and cancel send the documented calls", async (t) => {
  const draft = { accountId: "yt1", content: { text: "old", mediaUrls: ["https://database.blotato.com/v.mp4"], platform: "youtube" }, target: { targetType: "youtube" } };
  const { base, seen } = await api(t, (m, u) => {
    if (u === "/schedules?limit=50") return { body: { items: [{ id: "sch_1", scheduledAt: "2027-01-02T10:00:00.000Z", draft }], cursor: "c2", count: "2" } };
    if (u === "/schedules?limit=50&cursor=c2") return { body: { items: [{ id: "sch_2", scheduledAt: "2027-01-03T10:00:00.000Z", draft }], count: "2" } };
    if (m === "GET" && u === "/schedules/sch_1") return { body: { schedule: { id: "sch_1", draft } } };
    if (u === "/schedules/sch_bad") return { status: 422, body: { message: "scheduled time past your plan's scheduling horizon" } };
    return { status: 204 };
  });
  const list = await listScheduled("blotato", "k", undefined, { base });
  assert.deepEqual(list.map((x) => [x.id, x.app, x.accountId]), [["sch_1", "youtube", "yt1"], ["sch_2", "youtube", "yt1"]]);
  assert.deepEqual(await moveScheduled("blotato", "k", ["sch_1"], "2027-01-04T10:00:00Z", { base }), { done: ["sch_1"] });
  assert.deepEqual(seen.at(-1)!.json, { patch: { scheduledTime: "2027-01-04T10:00:00.000Z" } });
  assert.equal(seen.at(-1)!.headers["blotato-api-key"], "k");
  await editScheduled("blotato", sender, "k", [{ app: "youtube", id: "sch_1" }], payload, undefined, { base });
  assert.equal(seen.at(-1)!.method, "PATCH");
  assert.equal(seen.at(-1)!.json.patch.draft.content.text, "New description");
  assert.equal(seen.at(-1)!.json.patch.scheduledTime, undefined);
  const bad = await moveScheduled("blotato", "k", ["sch_bad"], "2027-01-04T10:00:00Z", { base });
  assert.equal(bad.done.length, 0);
  assert.match(bad.error!, /refused the change: scheduled time past/);
  assert.deepEqual(await cancelScheduled("blotato", "k", ["sch_1"], { base }), { done: ["sch_1"] });
  assert.equal(seen.at(-1)!.method, "DELETE");
});

test("Upload-Post: one PATCH per job, 409 in progress refused in plain words, a failed list throws", async (t) => {
  let fail = false;
  const { base, seen } = await api(t, (m, u) => {
    if (u.startsWith("/uploadposts/schedule?")) return fail ? { status: 500, body: { error: "down" } } : { body: { scheduled_posts: [{ job_id: "j1", scheduled_date: "2027-01-02T10:00:00Z", external_id: "r1" }], total: 1 } };
    if (u === "/uploadposts/schedule/j9") return { status: 409, body: { success: false, error: "Post is being published", error_code: "scheduled_post_in_progress" } };
    return { body: { success: true } };
  });
  const list = await listScheduled("upload-post", "k", ["me"], { base });
  assert.deepEqual(list, [{ id: "j1", at: "2027-01-02T10:00:00.000Z", externalId: "r1" }]);
  assert.equal(seen[0].url, "/uploadposts/schedule?profile_username=me");
  const r = await moveScheduled("upload-post", "k", ["j1", "j1"], "2027-01-04T10:00:00Z", { base });
  assert.deepEqual(r, { done: ["j1"] }, "two apps of one job: one call");
  assert.deepEqual(seen.at(-1)!.json, { scheduled_date: "2027-01-04T10:00:00.000Z" });
  assert.equal(seen.at(-1)!.headers.authorization, "Apikey k");
  const busy = await moveScheduled("upload-post", "k", ["j9"], "2027-01-04T10:00:00Z", { base });
  assert.equal(busy.status, 409);
  assert.match(busy.error!, /already posting it/);
  fail = true;
  await assert.rejects(listScheduled("upload-post", "k", ["me"], { base }), /error \(500\)/);
});

test("a partial schedule edit updates the queue for the account the provider changed", async (t) => {
  const { postManager } = await import("../apps/desktop/post-manage-service");
  const dir = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "nami-partial-edit-")));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const { base } = await api(t, (_method, url) => url.endsWith("/j2")
    ? { status: 409, body: { error: "Already publishing", error_code: "scheduled_post_in_progress" } }
    : { body: { success: true } });
  const before = process.env.NAMI_UPLOAD_POST_URL;
  process.env.NAMI_UPLOAD_POST_URL = base;
  t.after(() => { if (before === undefined) delete process.env.NAMI_UPLOAD_POST_URL; else process.env.NAMI_UPLOAD_POST_URL = before; });

  const accounts = ["u1:instagram:first", "u1:instagram:second"];
  const scheduledAt = new Date(Date.now() + 3600_000).toISOString();
  const at = new Date(Date.now() + 7200_000).toISOString();
  const ref: ReviewRef = { id: "r1", packVersion: 1, exportId: "e1", apps: accounts.map((a) => `instagram|${a}`), again: false, senderKind: "upload-post", senderName: "Upload-Post", senderId: "u1", by: "user" };
  for (const [i, account] of accounts.entries()) {
    await recordPost(dir, ref, { app: "instagram", account, status: "scheduled", scheduledAt, externalId: `job:j${i + 1}` });
  }
  const requested = { ...payload, posts: accounts.map((account) => ({ app: "instagram" as const, account, text: `New ${account}` })) };
  const updates: unknown[] = [];
  const m = postManager({
    senders: { get: async () => ({ id: "u1", kind: "upload-post", name: "Upload-Post", url: "", authKind: "header", apps: ["instagram"] }), key: async () => "k", list: async () => [] },
    emit: () => {}, payloadFor: async () => ({ payload: requested, packVersion: 2 }), sentText: () => undefined, updated: (_id, change) => updates.push(change),
  });
  await assert.rejects(m.edit(dir, "P", "Video", "r1", at), /already posting it/);
  assert.deepEqual(updates, [{ posts: [requested.posts[0]] }]);
  assert.deepEqual((await readPosts(dir)).posts.map((p) => p.scheduledAt), [at, scheduledAt]);
});

test("sync: a new time at the service shows, a post gone there is cancelled, foreign posts are ignored, a failed list changes nothing", async (t) => {
  const { postManager } = await import("../apps/desktop/post-manage-service");
  const dir = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "nami-sync-")));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  let fail = false;
  const { base } = await api(t, (_m, u) => {
    if (fail) return { status: 503, body: { error: "maintenance" } };
    if (u.startsWith("/uploadposts/schedule?")) return { body: { scheduled_posts: [
      { job_id: "j1", scheduled_date: "2027-01-09T08:00:00Z", external_id: "r1" },
      { job_id: "foreign", scheduled_date: "2027-01-01T08:00:00Z", external_id: "someone-else" },
    ] } };
    if (u === "/uploadposts/schedule/j3") return { body: { success: true, job_id: "j3", scheduled_date: "2027-01-04T10:00:00Z" } };
    return { status: 404 };
  });
  const before = process.env.NAMI_UPLOAD_POST_URL;
  process.env.NAMI_UPLOAD_POST_URL = base;
  t.after(() => { if (before === undefined) delete process.env.NAMI_UPLOAD_POST_URL; else process.env.NAMI_UPLOAD_POST_URL = before; });
  const ref = (id: string): ReviewRef => ({ id, packVersion: 1, exportId: "e1", apps: ["instagram", "tiktok"], again: true, senderKind: "upload-post", senderName: "Upload-Post", senderId: "u1", by: "user" });
  await recordPost(dir, ref("r1"), { app: "instagram", status: "scheduled", scheduledAt: "2027-01-02T10:00:00.000Z", externalId: "job:j1" });
  await recordPost(dir, ref("r2"), { app: "tiktok", status: "scheduled", scheduledAt: "2027-01-03T10:00:00.000Z", externalId: "job:j2" });
  // j3 is missing from the list (a list can be cut short) but the service still has it when asked by id.
  await recordPost(dir, ref("r3"), { app: "instagram", status: "scheduled", scheduledAt: "2027-01-04T10:00:00.000Z", externalId: "job:j3" });
  const events: any[] = [], updates: any[] = [];
  let kind: ProviderSender["kind"] = "upload-post";
  let keyReads = 0;
  const m = postManager({
    senders: { get: async () => ({ id: "u1", kind, name: "Upload-Post", url: "", authKind: "header", apps: ["instagram", "tiktok"], targets: { instagram: [{ account: "ig", label: "ig", profile: "me" }], tiktok: [{ account: "tt", label: "tt", profile: "me" }] } }), key: async () => { keyReads++; return "k"; }, list: async () => [] },
    emit: (e) => events.push(e), payloadFor: async () => { throw new Error("unused"); }, sentText: () => undefined, updated: (id, c) => updates.push([id, c]),
  });
  fail = true;
  const failed = await m.sync([{ id: "P", directory: dir }], Date.parse("2026-12-21T10:00:00Z"));
  assert.match(failed.error!, /503/);
  assert.deepEqual((await readPosts(dir)).posts.map((p) => [p.status, p.scheduledAt]), [["scheduled", "2027-01-02T10:00:00.000Z"], ["scheduled", "2027-01-03T10:00:00.000Z"], ["scheduled", "2027-01-04T10:00:00.000Z"]], "nothing changed");
  fail = false;
  const ok = await m.sync([{ id: "P", directory: dir }], Date.parse("2026-12-21T10:00:00Z"));
  assert.equal(ok.error, undefined);
  const after = (await readPosts(dir)).posts;
  assert.equal(after.find((p) => p.reviewId === "r1")!.scheduledAt, "2027-01-09T08:00:00.000Z");
  assert.equal(after.find((p) => p.reviewId === "r2")!.status, "cancelled");
  assert.equal(after.find((p) => p.reviewId === "r3")!.status, "scheduled", "missing from the list but still there by id: left alone");
  assert.equal(after.length, 3, "the foreign post is never imported");
  assert.deepEqual(updates, [["r1", { when: "2027-01-09T08:00:00.000Z" }]]);
  assert.deepEqual(events, [{ type: "posts", projectId: "P" }]);

  const soon = new Date(Date.now() + 90_000).toISOString();
  await recordPost(dir, ref("r4"), { app: "instagram", status: "scheduled", scheduledAt: soon, externalId: "job:j4" });
  await assert.rejects(m.cancel(dir, "P", "r4"), /within two minutes/);
  const soonItem = postItems([{ id: "P", name: "Test", posts: (await readPosts(dir)).posts }], [], Date.now(), manageOf)
    .find((item) => item.id === "r4");
  assert.equal(soonItem?.state, "scheduled");
  assert.equal(soonItem?.manage, undefined);
  const future = new Date(Date.now() + 3600_000).toISOString();
  await recordPost(dir, ref("r5"), { app: "instagram", status: "scheduled", scheduledAt: future, externalId: "job:j5" });
  kind = "blotato";
  const previousReads = keyReads;
  await assert.rejects(m.cancel(dir, "P", "r5"), /saved connection no longer matches/);
  await m.sync([{ id: "P", directory: dir }]);
  assert.equal(keyReads, previousReads, "mismatched records never read credentials");
});
