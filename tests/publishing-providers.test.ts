import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { promises as fs } from "node:fs";
import path from "node:path";
import os from "node:os";
import { connect, deliverProvider, pollProvider, nextCheck, previewRequest, providerBase, uploadPostFields, blotatoBody, type ProviderSender } from "../apps/desktop/providers";
import { SenderStore, cleanSender, type Vault } from "../apps/desktop/publishing";
import type { ReviewPayload } from "../packages/project-core/posts";

/** A fake provider API on this Mac. route() answers each request; every request is recorded. */
type Req = { method: string; url: string; headers: http.IncomingHttpHeaders; raw: Buffer; form: FormData | null; json: any };
type Ans = { status?: number; body?: unknown; drop?: boolean };
async function api(t: any, route: (r: Req, base: string) => Ans | Promise<Ans>) {
  const seen: Req[] = [];
  let base = "";
  const server = http.createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const c of req) chunks.push(c as Buffer);
    const raw = Buffer.concat(chunks);
    const type = String(req.headers["content-type"] ?? "");
    const form = type.startsWith("multipart/") ? await new Response(raw, { headers: { "content-type": type } }).formData().catch(() => null) : null;
    let json: any = null;
    try { json = type.includes("json") ? JSON.parse(raw.toString()) : null; } catch {}
    const r: Req = { method: req.method!, url: req.url!, headers: req.headers, raw, form, json };
    seen.push(r);
    const a = await route(r, base);
    if (a.drop) { req.socket.destroy(); return; }
    res.writeHead(a.status ?? 200, { "content-type": "application/json" });
    res.end(JSON.stringify(a.body ?? {}));
  });
  await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok));
  t.after(() => new Promise((ok) => server.close(ok)));
  base = `http://127.0.0.1:${(server.address() as any).port}`;
  return { base, seen };
}
async function files(t: any) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "nami-prov-"));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  await fs.writeFile(path.join(dir, "final.mp4"), Buffer.alloc(250_000, 7));
  await fs.writeFile(path.join(dir, "cover.jpg"), Buffer.alloc(3_000, 9));
  return { video: path.join(dir, "final.mp4"), cover: path.join(dir, "cover.jpg") };
}
const WHEN = "2099-01-01T09:00:00.000Z";
const payload = (when: string | null = WHEN): ReviewPayload => ({
  reviewId: "rev-abc123", project: "Claude made me $10K", when,
  video: { exportId: "e1", file: "final.mp4" }, cover: "publish-files/cover.jpg",
  posts: [
    { app: "youtube", title: "Claude made me $10K", text: "Line one\nLine two", privacy: "Private", aiLabel: false, tags: "ai, claude" },
    { app: "tiktok", text: "Caption #ai", privacy: "Only me" },
    { app: "facebook", text: "FB text" },
  ],
});
const up: ProviderSender = {
  kind: "upload-post", name: "Upload-Post", apps: ["youtube", "tiktok", "facebook"],
  targets: { youtube: [{ account: "UC1", label: "@sam", profile: "sam" }], tiktok: [{ account: "tt1", label: "@sam", profile: "sam" }], facebook: [{ account: "fb1", label: "Sam", page: "pg1", pageLabel: "Sam AI", profile: "sam" }] },
};
const bl: ProviderSender = {
  kind: "blotato", name: "Blotato", apps: ["youtube", "tiktok", "facebook"],
  targets: { youtube: [{ account: "1001", label: "Sam Tester" }], tiktok: [{ account: "1002", label: "tester" }], facebook: [{ account: "1003", label: "fb", page: "777", pageLabel: "Page" }] },
};
const vault: Vault = { available: () => true, encrypt: (s) => Buffer.from([...Buffer.from(s)].map((b) => b ^ 0x5a)), decrypt: (b) => Buffer.from([...b].map((x) => x ^ 0x5a)).toString() };

/* ---------- Upload-Post ---------- */

const profile = (tiktokExpired = false) => ({
  username: "sam", display_name: "Sam",
  social_accounts: {
    youtube: { username: "UC1", handle: "sam", display_name: "Sam" },
    tiktok: { username: "tt1", handle: "sam.tt", display_name: "Sam", ...(tiktokExpired ? { reauth_required: true } : {}) },
    facebook: { username: "fb1", display_name: "Sam" }, instagram: "",
  },
});
function uploadPostRoute(o: { tiktokExpired?: boolean; upload?: (r: Req) => Ans; status?: (r: Req) => Ans } = {}) {
  return (r: Req): Ans => {
    if (r.headers.authorization !== "Apikey good-key") return { status: 401, body: { success: false, message: "Invalid or expired token" } };
    const u = new URL(r.url, "http://x");
    if (u.pathname === "/uploadposts/me") return { body: { success: true, plan: "Basic" } };
    if (u.pathname === "/uploadposts/users") return { body: { success: true, profiles: [profile(o.tiktokExpired)] } };
    if (u.pathname === "/uploadposts/users/sam") return { body: { success: true, profile: profile(o.tiktokExpired) } };
    if (u.pathname === "/uploadposts/users/gone") return { status: 404, body: { success: false, message: "Profile not found" } };
    if (u.pathname === "/uploadposts/facebook/pages") return { body: { success: true, pages: [{ id: "pg1", name: "Sam AI" }] } };
    if (u.pathname === "/upload" && r.method === "POST") return o.upload?.(r) ?? (r.form?.get("scheduled_date") ? { status: 202, body: { success: true, job_id: "job-9", scheduled_date: r.form.get("scheduled_date") } } : { body: { success: true, request_id: r.form?.get("request_id") } });
    if (u.pathname === "/uploadposts/status") return o.status?.(r) ?? { body: { status: "pending", results: [] } };
    return { status: 404, body: { message: "no route" } };
  };
}

test("Upload-Post connect: a bad key in plain words; a good key loads profiles, accounts, expired ones and Facebook Pages", async (t) => {
  const m = await api(t, uploadPostRoute({ tiktokExpired: true }));
  const bad = await connect("upload-post", "nope", { base: m.base });
  assert.equal(bad.ok, false);
  assert.match(bad.error!, /refused the key/);
  const ok = await connect("upload-post", "good-key", { base: m.base });
  assert.equal(ok.ok, true);
  assert.deepEqual(ok.profiles, [{ id: "sam", label: "Sam" }]);
  assert.deepEqual(ok.accounts.map((a) => [a.app, a.label, !!a.expired]), [["youtube", "@sam", false], ["tiktok", "@sam.tt", true], ["facebook", "Sam", false]]);
  assert.deepEqual(ok.accounts.find((a) => a.app === "facebook")!.pages, [{ id: "pg1", label: "Sam AI" }]);
  assert.ok(m.seen.every((r) => r.method === "GET"), "connecting never posts");
});

test("Upload-Post schedule: one multipart request with the exact fields, video and cover; expired TikTok fails first in plain words", async (t) => {
  const f = await files(t);
  const m = await api(t, uploadPostRoute({ tiktokExpired: true }));
  const r = await deliverProvider(up, "good-key", payload(), f, { base: m.base });
  const posts = m.seen.filter((x) => x.url === "/upload");
  assert.equal(posts.length, 1);
  const req = posts[0];
  assert.equal(req.headers.authorization, "Apikey good-key");
  assert.equal(req.headers["idempotency-key"], "rev-abc123");
  const form = req.form!;
  assert.equal(form.get("user"), "sam");
  assert.deepEqual(form.getAll("platform[]"), ["youtube", "facebook"], "expired TikTok isn't sent");
  assert.equal(form.get("youtube_title"), "Claude made me $10K");
  // Multipart text sends line breaks as CRLF (the form-data rule); the lines themselves are kept.
  assert.equal(String(form.get("youtube_description")).replace(/\r\n/g, "\n"), "Line one\nLine two", "line breaks kept");
  assert.equal(form.get("privacyStatus"), "private");
  assert.deepEqual(form.getAll("tags[]"), ["ai", "claude"]);
  assert.equal(form.get("facebook_page_id"), "pg1");
  assert.equal(form.get("facebook_description"), "FB text");
  assert.equal(form.get("scheduled_date"), WHEN);
  assert.equal(form.get("async_upload"), null);
  assert.equal(form.get("request_id"), "rev-abc123");
  assert.equal((form.get("video") as File).size, 250_000);
  assert.equal((form.get("cover_image") as File).size, 3_000, "cover for the Facebook/Instagram reel");
  assert.equal((form.get("thumbnail") as File).size, 3_000, "cover as the YouTube thumbnail");
  const by = Object.fromEntries(r.posts.map((p) => [p.app, p]));
  assert.equal(by.youtube.status, "scheduled");
  assert.equal(by.youtube.id, "job:job-9");
  assert.equal(by.youtube.scheduledAt, WHEN);
  assert.equal(by.tiktok.status, "failed");
  assert.match(by.tiktok.error!, /TikTok's connection in Upload-Post has expired.*Reconnect it in Upload-Post → Manage Users/);
});

test("Upload-Post now: posts in the background, then status polling walks to Live and Failed", async (t) => {
  const f = await files(t);
  let phase = 0;
  const m = await api(t, uploadPostRoute({
    status: (r) => {
      assert.equal(new URL(r.url, "http://x").searchParams.get("request_id"), "rev-abc123");
      return phase === 0 ? { body: { status: "processing", results: [{ platform: "youtube", success: true, status: "processing" }] } }
        : { body: { status: "completed", results: [
          { platform: "youtube", success: true, post_url: "https://youtube.com/watch?v=abc" },
          { platform: "tiktok", success: false, error: "token revoked", error_code: "account_reauth_required" },
          { platform: "facebook", success: true, post_url: null },
        ] } };
    },
  }));
  const r = await deliverProvider(up, "good-key", payload(null), f, { base: m.base });
  const form = m.seen.find((x) => x.url === "/upload")!.form!;
  assert.equal(form.get("async_upload"), "true");
  assert.equal(form.get("scheduled_date"), null);
  assert.deepEqual(r.posts.map((p) => p.status), ["sending", "sending", "sending"]);
  const items = r.posts.map((p) => ({ app: p.app, id: p.id! }));
  assert.deepEqual((await pollProvider("upload-post", "good-key", items, { base: m.base })).map((p) => p.status), ["sending", "sending", "sending"]);
  phase = 1;
  const done = await pollProvider("upload-post", "good-key", items, { base: m.base });
  assert.equal(m.seen.filter((x) => x.url.startsWith("/uploadposts/status")).length, 2, "one status call per poll for the whole send");
  assert.deepEqual(done.map((p) => [p.app, p.status, p.url ?? null]), [["youtube", "live", "https://youtube.com/watch?v=abc"], ["tiktok", "failed", null], ["facebook", "live", null]]);
  assert.match(done[1].error!, /expired or was removed. Reconnect it in Upload-Post/);
});

test("Upload-Post errors: refused requests say nothing was posted; a dropped connection is never re-sent", async (t) => {
  const f = await files(t);
  let answer: Ans = { status: 429, body: { success: false, message: "You have reached your monthly limit of 10 uploads" } };
  const m = await api(t, uploadPostRoute({ upload: () => answer }));
  let r = await deliverProvider(up, "good-key", payload(), f, { base: m.base });
  assert.ok(r.posts.every((p) => p.status === "failed" && /this month's uploads.*Nothing was posted/.test(p.error!)), JSON.stringify(r.posts));
  answer = { status: 400, body: { success: false, message: "Pinterest board required" } };
  r = await deliverProvider(up, "good-key", payload(), f, { base: m.base });
  assert.match(r.posts[0].error!, /refused it \(400\): Pinterest board required\. Nothing was posted/);
  assert.match((await deliverProvider(up, "bad", payload(), f, { base: m.base })).posts[0].error!, /refused the key/);
  assert.match((await deliverProvider({ ...up, targets: Object.fromEntries(Object.entries(up.targets).map(([a, l]) => [a, l!.map((t) => ({ ...t, profile: "gone" }))])) }, "good-key", payload(), f, { base: m.base })).posts[0].error!, /no profile called "gone"/);
  answer = { drop: true };
  const before = m.seen.filter((x) => x.url === "/upload").length;
  r = await deliverProvider(up, "good-key", payload(null), f, { base: m.base });
  assert.equal(m.seen.filter((x) => x.url === "/upload").length, before + 1, "sent once");
  assert.ok(r.posts.every((p) => p.status === "sending" && p.id === "req:rev-abc123"), "it asks Upload-Post with our own request id instead of resending");
  r = await deliverProvider(up, "good-key", payload(), f, { base: m.base });
  assert.ok(r.posts.every((p) => p.status === "unknown" && /may have been scheduled/.test(p.error!)));
});

/* ---------- Blotato ---------- */

function blotatoRoute(o: { accounts?: any[]; post?: (r: Req) => Ans; status?: (id: string) => Ans } = {}) {
  let n = 0;
  return (r: Req, base: string): Ans => {
    if (r.method === "PUT" && r.url.startsWith("/put/")) return { status: 200, body: {} };
    if (r.headers["blotato-api-key"] !== "good-key") return { status: 401, body: { message: "Invalid API key" } };
    const u = new URL(r.url, "http://x");
    if (u.pathname === "/users/me/accounts") return { body: { items: o.accounts ?? [
      { id: "1001", platform: "youtube", fullname: "Sam Tester", username: "tester1" },
      { id: "1002", platform: "tiktok", fullname: "tester50000k", username: "tester50000k" },
      { id: "1003", platform: "facebook", fullname: "Sam", username: "sam" },
      { id: "55", platform: "twitter", fullname: "Sam", username: "samx" },
      { id: "66", platform: "pinterest", fullname: "Sam", username: "samp" },
    ] } };
    if (u.pathname === "/users/me/accounts/1003/subaccounts") return { body: { items: [{ id: "777", accountId: "1003", name: "Sam AI Page" }] } };
    if (u.pathname === "/social/pinterest/boards") return { body: { items: [{ id: "b1", name: "Videos" }] } };
    if (u.pathname === "/media/uploads") { n++; return { status: 201, body: { presignedUrl: `${base}/put/${n}-${r.json.filename}`, publicUrl: `https://database.blotato.io/public/${n}-${r.json.filename}` } }; }
    if (u.pathname === "/posts" && r.method === "POST") return o.post?.(r) ?? { status: 201, body: { postSubmissionId: `sub-${r.json.post.content.platform}`, ...(r.json.scheduledTime ? { scheduledTime: r.json.scheduledTime } : {}) } };
    if (u.pathname.startsWith("/posts/")) return o.status?.(decodeURIComponent(u.pathname.slice(7))) ?? { body: { status: "in-progress" } };
    return { status: 404, body: { message: "no route" } };
  };
}

test("Blotato connect: accounts by app (twitter is X), Facebook Pages and Pinterest boards; a bad key in plain words", async (t) => {
  const m = await api(t, blotatoRoute());
  assert.match((await connect("blotato", "nope", { base: m.base })).error!, /Blotato refused the key/);
  const ok = await connect("blotato", "good-key", { base: m.base });
  assert.deepEqual(ok.accounts.map((a) => [a.app, a.id]), [["youtube", "1001"], ["tiktok", "1002"], ["facebook", "1003"], ["x", "55"], ["pinterest", "66"]]);
  assert.equal(ok.accounts[0].label, "Sam Tester (@tester1)");
  assert.deepEqual(ok.accounts[2].pages, [{ id: "777", label: "Sam AI Page" }]);
  assert.deepEqual(ok.accounts[4].pages, [{ id: "b1", label: "Videos" }]);
  assert.ok(m.seen.every((r) => r.method === "GET"), "connecting never posts");
});

test("Blotato schedule: presigned upload, then one post per app with scheduledTime at the root and every required field", async (t) => {
  const f = await files(t);
  const m = await api(t, blotatoRoute());
  const r = await deliverProvider(bl, "good-key", payload(), f, { base: m.base });
  const puts = m.seen.filter((x) => x.method === "PUT");
  assert.equal(puts.length, 1, "video uploaded once for all apps (no Instagram, so no cover)");
  assert.equal(puts[0].raw.length, 250_000);
  assert.equal(puts[0].headers["content-type"], "video/mp4");
  const bodies = m.seen.filter((x) => x.url === "/posts").map((x) => x.json);
  assert.equal(bodies.length, 3);
  for (const b of bodies) {
    assert.equal(b.scheduledTime, WHEN, "root level");
    assert.equal(b.post.scheduledTime, undefined, "never nested (Blotato would post right away)");
    assert.equal(b.post.content.platform, b.post.target.targetType);
    assert.deepEqual(b.post.content.mediaUrls, [`https://database.blotato.io/public/1-namicut-rev-abc123.mp4`]);
  }
  assert.deepEqual(bodies[0].post, {
    accountId: "1001",
    content: { text: "Line one\nLine two", mediaUrls: ["https://database.blotato.io/public/1-namicut-rev-abc123.mp4"], platform: "youtube" },
    target: { targetType: "youtube", title: "Claude made me $10K", privacyStatus: "private", shouldNotifySubscribers: false, isMadeForKids: false, containsSyntheticMedia: false },
  });
  assert.deepEqual(bodies[1].post.target, { targetType: "tiktok", privacyLevel: "SELF_ONLY", disabledComments: false, disabledDuet: false, disabledStitch: false, isBrandedContent: false, isYourBrand: false, isAiGenerated: false });
  assert.deepEqual(bodies[2].post.target, { targetType: "facebook", pageId: "777", mediaType: "reel" });
  assert.deepEqual(r.posts.map((p) => [p.app, p.status, p.id, p.scheduledAt]), [["youtube", "scheduled", "sub-youtube", WHEN], ["tiktok", "scheduled", "sub-tiktok", WHEN], ["facebook", "scheduled", "sub-facebook", WHEN]]);
});

test("Blotato: a stale account id, a missing Page, a refused field and a dropped connection each fail alone and are never re-sent", async (t) => {
  const f = await files(t);
  let n = 0;
  const m = await api(t, blotatoRoute({
    accounts: [{ id: "1001", platform: "youtube" }, { id: "1003", platform: "facebook" }],
    post: (r) => (r.json.post.content.platform === "youtube" ? (n++ === 0 ? { drop: true } : { status: 201, body: { postSubmissionId: "x" } }) : { status: 422, body: { message: "pageId is required" } }),
  }));
  const r = await deliverProvider({ ...bl, targets: { ...bl.targets, facebook: [{ account: "1003", label: "fb" }] } }, "good-key", payload(null), f, { base: m.base });
  const by = Object.fromEntries(r.posts.map((p) => [p.app, p]));
  assert.match(by.facebook.error!, /Facebook needs a Page\. Pick one in Settings → Posting → Blotato\. Nothing was posted/);
  assert.match(by.tiktok.error!, /doesn't know that TikTok account any more/);
  assert.equal(by.youtube.status, "unknown");
  assert.match(by.youtube.error!, /may have posted: check Blotato → Posts/);
  assert.equal(m.seen.filter((x) => x.url === "/posts").length, 1, "only YouTube reached /posts, once");
  // A refused field (422) is failed with Blotato's words.
  const r2 = await deliverProvider({ ...bl, apps: ["facebook"] }, "good-key", { ...payload(null), posts: [payload().posts[2]] }, f, { base: m.base });
  assert.match(r2.posts[0].error!, /Blotato refused the Facebook post: pageId is required\. Nothing was posted/);
});

test("Blotato status: published → Live with its link, failed → plain reason (expired connection says reconnect), in-progress keeps going", async (t) => {
  const m = await api(t, blotatoRoute({
    status: (id) => id === "a" ? { body: { postSubmissionId: "a", status: "published", publicUrl: "https://www.youtube.com/watch?v=iH7" } }
      : id === "b" ? { body: { postSubmissionId: "b", status: "failed", errorMessage: "invalid_grant" } }
      : id === "c" ? { body: { postSubmissionId: "c", status: "failed", errorMessage: "Video too long for Reels" } }
      : { body: { postSubmissionId: id, status: "in-progress" } },
  }));
  const out = await pollProvider("blotato", "good-key", [{ app: "youtube", id: "a" }, { app: "tiktok", id: "b" }, { app: "instagram", id: "c" }, { app: "facebook", id: "d" }], { base: m.base });
  assert.deepEqual(out.map((p) => [p.app, p.status]), [["youtube", "live"], ["tiktok", "failed"], ["instagram", "failed"], ["facebook", "sending"]]);
  assert.equal(out[0].url, "https://www.youtube.com/watch?v=iH7");
  assert.equal(out[1].error, "TikTok's connection in Blotato has expired or was removed. Reconnect it in Blotato → Accounts, then press Retry.");
  assert.equal(out[2].error, "Blotato: Video too long for Reels");
});

test("status timing: every 15 s while sending (Blotato wants ≥10 s), just after a scheduled time, stop when done or after a day", () => {
  const now = Date.parse("2026-11-26T10:00:00Z");
  assert.equal(nextCheck([{ status: "sending" }], 0, now), 15_000);
  assert.equal(nextCheck([{ status: "sending" }], 20 * 60e3, now), 60_000);
  assert.equal(nextCheck([{ status: "scheduled", scheduledAt: "2026-11-26T10:20:00Z" }], 0, now), 20 * 60e3 + 30_000);
  assert.equal(nextCheck([{ status: "scheduled", scheduledAt: "2026-11-26T09:59:00Z" }], 0, now), 60_000);
  assert.equal(nextCheck([], 0, now), null);
  assert.equal(nextCheck([{ status: "sending" }], 25 * 3600e3, now), null);
});

test("provider senders: saved only after the key works, the key stays encrypted, accounts can change without a new check", async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "nami-prov-store-"));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  let calls = 0;
  const fake = (async (kind: string, key: string) => { calls++; return key === "good-key" ? { ok: true, status: 200, ms: 5, accounts: [{ app: "youtube", id: "1001", label: "Tester1" }] } : { ok: false, status: 401, ms: 5, error: "Blotato refused the key.", accounts: [] }; }) as any;
  const store = new SenderStore(dir, vault, undefined, fake);
  const raw = { kind: "blotato", name: "Blotato", targets: { youtube: { account: "1001", label: "Tester1" } } };
  await assert.rejects(store.save(raw, "good-key"), /Send a test first/);
  const bad = await store.test(raw, "wrong");
  assert.equal(bad.ok, false);
  await assert.rejects(store.save(raw, "wrong"), /Send a test first/);
  const ok = await store.test(raw, "good-key");
  assert.equal(ok.ok, true);
  assert.deepEqual(ok.found!.accounts.map((a) => a.id), ["1001"]);
  const saved = await store.save(raw, "good-key");
  assert.equal(saved.hasKey, true);
  assert.deepEqual(saved.apps, ["youtube"]);
  const onDisk = await fs.readFile(path.join(dir, "publishing.json"), "utf8") + (await fs.readFile(path.join(dir, "publishing-secrets.bin"), "utf8"));
  assert.ok(!onDisk.includes("good-key"), "key never in plain text");
  assert.equal(await store.key(saved.id), "good-key");
  // Adding TikTok with the same key needs no new check.
  const more = await store.save({ ...saved, targets: { ...saved.targets, tiktok: { account: "1002", label: "tt" } }, apps: ["youtube", "tiktok"] });
  assert.deepEqual(more.apps, ["youtube", "tiktok"]);
  assert.equal(calls, 2);
  // Required picks are enforced on save.
  assert.throws(() => cleanSender({ kind: "blotato", name: "B", targets: { facebook: { account: "1003", label: "fb" } } }), /Pick the Facebook Page/);
  assert.throws(() => cleanSender({ kind: "upload-post", name: "U", targets: { youtube: { account: "UC1", label: "y" } } }), /Upload-Post profile/);
});

test("the preview shows the real request, and real addresses are used unless a mock on this Mac is set", () => {
  const b = previewRequest(bl, payload());
  assert.match(b, /"scheduledTime": "2099-01-01T09:00:00.000Z"/);
  assert.match(b, /"pageId": "777"/);
  assert.match(previewRequest(up, payload()), /privacyStatus = private/);
  assert.equal(providerBase("blotato", undefined), "https://backend.blotato.com/v2");
  assert.equal(providerBase("blotato", "http://127.0.0.1:5800/v2"), "http://127.0.0.1:5800/v2");
  assert.equal(providerBase("upload-post", "http://evil.example.com/api"), "https://api.upload-post.com/api");
});

test("first comment: Upload-Post gets <app>_first_comment on the apps it supports; Blotato only on Instagram and Facebook", () => {
  const pay: ReviewPayload = { ...payload(), posts: [
    { app: "youtube", title: "T", text: "d", privacy: "Private", comment: "Comment LIST" },
    { app: "instagram", text: "c", comment: "Link in bio" },
    { app: "pinterest", title: "P", text: "p", comment: "ignored" } as any,
  ] };
  const s: ProviderSender = { ...up, apps: ["youtube", "instagram", "pinterest"], targets: { ...up.targets, instagram: [{ account: "ig", label: "ig", profile: "sam" }], pinterest: [{ account: "pi", label: "pi", page: "b1", profile: "sam" }] } };
  const f = uploadPostFields(s, pay, pay.posts);
  assert.deepEqual(f.filter(([k]) => k.endsWith("_first_comment")), [["youtube_first_comment", "Comment LIST"], ["instagram_first_comment", "Link in bio"]]);
  const b = { ...bl, targets: { ...bl.targets, instagram: [{ account: "52738", label: "ig" }] } };
  assert.equal((blotatoBody(b, pay, pay.posts[1], { video: "v" }).post.target as any).firstComment, "Link in bio");
  assert.equal((blotatoBody(b, pay, pay.posts[0], { video: "v" }).post.target as any).firstComment, undefined);
});

test("Upload-Post status: a queued app (success:false) is still waiting, not failed; completed → Live with its link; a real failure keeps its reason", async (t) => {
  // Shapes from a real scheduled Instagram post on 2026-11-30.
  let phase = 0;
  const { base } = await api(t, uploadPostRoute({ status: () => [
    { body: { status: "queued", results: [{ platform: "instagram", status: "queued", attempts: 0, success: false }] } },
    { body: { status: "processing", results: [{ platform: "instagram", status: "processing", success: false }] } },
    { body: { status: "completed", results: [{ platform: "instagram", success: true, post_url: "https://www.instagram.com/reel/DgW69S_BbkH/", error_message: null, error_code: null }] } },
    { body: { status: "failed", results: [{ platform: "instagram", success: false, error_message: "Media upload failed: unsupported aspect ratio", error_code: null }] } },
  ][phase++] }));
  const ask = () => pollProvider("upload-post", "good-key", [{ app: "instagram", id: "job:2308e1a0" }], { base });
  assert.deepEqual((await ask()).map((r) => r.status), ["scheduled"], "queued before its time stays Scheduled");
  assert.deepEqual((await ask()).map((r) => r.status), ["sending"]);
  assert.deepEqual(await ask(), [{ app: "instagram", status: "live", id: "job:2308e1a0", url: "https://www.instagram.com/reel/DgW69S_BbkH/" }]);
  const [f] = await ask();
  assert.equal(f.status, "failed");
  assert.match(f.error!, /unsupported aspect ratio/);
});
