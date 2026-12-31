import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { promises as fs } from "node:fs";
import path from "node:path";
import os from "node:os";
import { connect, deliverProvider, pollProvider, nextCheck, previewRequest, providerBase, blotatoBody, fitCover, type ProviderSender } from "../apps/desktop/providers";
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
const bl: ProviderSender = {
  kind: "blotato", name: "Blotato", apps: ["youtube", "tiktok", "facebook"],
  targets: { youtube: [{ account: "1001", label: "Sam Tester" }], tiktok: [{ account: "1002", label: "tester" }], facebook: [{ account: "1003", label: "fb", page: "777", pageLabel: "Page" }] },
};
const vault: Vault = { available: () => true, encrypt: (s) => Buffer.from([...Buffer.from(s)].map((b) => b ^ 0x5a)), decrypt: (b) => Buffer.from([...b].map((x) => x ^ 0x5a)).toString() };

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
    if (u.pathname === "/integrations/oauth2/discord/channels") return { body: { items: [
      { id: "d1", name: "general", kind: "text", isActive: true }, { id: "d2", name: "ideas", kind: "forum", isActive: true }, { id: "d3", name: "off", kind: "text", isActive: false }] } };
    if (u.pathname === "/integrations/oauth2/googlebusiness/locations") return { body: { items: [{ id: "accounts/1/locations/2", name: "Sam's Cafe", isActive: true }] } };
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
  assert.equal(puts.length, 2, "video uploaded once for all apps, then the cover as YouTube's thumbnail");
  assert.equal(puts[0].raw.length, 250_000);
  assert.equal(puts[0].headers["content-type"], "video/mp4");
  assert.equal(puts[1].headers["content-type"], "image/jpeg");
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
    target: { targetType: "youtube", title: "Claude made me $10K", thumbnailUrl: "https://database.blotato.io/public/2-namicut-rev-abc123-cover-1.jpg", privacyStatus: "private", shouldNotifySubscribers: false, isMadeForKids: false, containsSyntheticMedia: false },
  });
  assert.deepEqual(bodies[1].post.target, { targetType: "tiktok", privacyLevel: "SELF_ONLY", disabledComments: false, disabledDuet: false, disabledStitch: false, isBrandedContent: false, isYourBrand: false, isAiGenerated: false });
  assert.deepEqual(bodies[2].post.target, { targetType: "facebook", pageId: "777", mediaType: "reel" });
  assert.deepEqual(r.posts.map((p) => [p.app, p.status, p.id, p.scheduledAt]), [["youtube", "scheduled", "sub-youtube", WHEN], ["tiktok", "scheduled", "sub-tiktok", WHEN], ["facebook", "scheduled", "sub-facebook", WHEN]]);
});

test("Blotato next free slot: useNextFreeSlot and no time go out; each row records the time Blotato gives back", async (t) => {
  const f = await files(t);
  const at: Record<string, string> = { youtube: "2099-01-02T09:00:00Z", tiktok: "2099-01-02T10:30:00Z", facebook: "2099-01-03T08:00:00Z" };
  const m = await api(t, blotatoRoute({ post: (r) => ({ status: 201, body: { postSubmissionId: `sub-${r.json.post.content.platform}`, scheduledTime: at[r.json.post.content.platform] } }) }));
  const r = await deliverProvider(bl, "good-key", { ...payload(null), slot: true }, f, { base: m.base });
  const bodies = m.seen.filter((x) => x.url === "/posts").map((x) => x.json);
  assert.ok(bodies.length === 3 && bodies.every((b) => b.useNextFreeSlot === true && b.scheduledTime === undefined));
  assert.deepEqual(r.posts.map((p) => [p.app, p.status, p.scheduledAt]), Object.entries(at).map(([app, t]) => [app, "scheduled", new Date(t).toISOString()]));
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
  assert.match(by.facebook.error!, /Facebook needs a Page\. Pick one in Settings → Integrations → Blotato\. Nothing was posted/);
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
      : id === "e" ? { body: { postSubmissionId: "e", status: "failed", errorMessage: "Failed to upload video to Bluesky: Unauthorized" } }
      : { body: { postSubmissionId: id, status: "in-progress" } },
  }));
  const out = await pollProvider("blotato", "good-key", [{ app: "youtube", id: "a" }, { app: "tiktok", id: "b" }, { app: "instagram", id: "c" }, { app: "facebook", id: "d" }, { app: "bluesky", id: "e" }], { base: m.base });
  assert.deepEqual(out.map((p) => [p.app, p.status]), [["youtube", "live"], ["tiktok", "failed"], ["instagram", "failed"], ["facebook", "sending"], ["bluesky", "failed"]]);
  // The app refused the file: Blotato's own words, not "reconnect" (seen with the real test account on 2026-12-31).
  assert.equal(out[4].error, "Blotato: Failed to upload video to Bluesky: Unauthorized");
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
  assert.throws(() => cleanSender({ kind: "retired-service", name: "U", targets: { youtube: { account: "UC1", label: "y" } } }), /Sender type must be/);
});

test("the preview shows the real request, and real addresses are used unless a mock on this Mac is set", () => {
  const b = previewRequest(bl, payload());
  assert.match(b, /"scheduledTime": "2099-01-01T09:00:00.000Z"/);
  assert.match(b, /"pageId": "777"/);
  assert.equal(providerBase("blotato", undefined), "https://backend.blotato.com/v2");
  assert.equal(providerBase("blotato", "http://127.0.0.1:5800/v2"), "http://127.0.0.1:5800/v2");
  assert.equal(providerBase("blotato", "http://evil.example.com/v2"), "https://backend.blotato.com/v2");
});

test("first comment: Blotato posts it only on Instagram and Facebook (the field table)", () => {
  const pay: ReviewPayload = { ...payload(), posts: [
    { app: "youtube", title: "T", text: "d", privacy: "Private", comment: "Comment LIST" },
    { app: "instagram", text: "c", comment: "Link in bio" },
    { app: "pinterest", title: "P", text: "p", comment: "ignored" } as any,
  ] };
  const b = { ...bl, targets: { ...bl.targets, instagram: [{ account: "52738", label: "ig" }] } };
  assert.equal((blotatoBody(b, pay, pay.posts[1], { video: "v" }).post.target as any).firstComment, "Link in bio");
  assert.equal((blotatoBody(b, pay, pay.posts[0], { video: "v" }).post.target as any).firstComment, undefined);
});

test("a YouTube thumbnail over Blotato's 2 MB is made smaller as a JPEG; a small JPEG or PNG is sent as it is", async (t) => {
  const sharp = (await import("sharp")).default;
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "nami-cover-"));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const big = path.join(dir, "big.png");
  const noise = (await import("node:crypto")).randomBytes(1600 * 1600 * 3);
  await sharp(noise, { raw: { width: 1600, height: 1600, channels: 3 } }).png().toFile(big);
  assert.ok((await fs.stat(big)).size > 2e6, "the test picture is over 2 MB");
  const fit = (await fitCover(big, 2e6))!;
  assert.match(fit, /\.jpg$/);
  assert.ok((await fs.stat(fit)).size <= 2e6);
  assert.equal((await sharp(fit).metadata()).format, "jpeg");
  const small = path.join(dir, "small.png");
  await sharp({ create: { width: 64, height: 36, channels: 3, background: "#f00" } }).png().toFile(small);
  assert.equal(await fitCover(small, 2e6), small);
  const webp = path.join(dir, "c.webp");
  await sharp({ create: { width: 64, height: 36, channels: 3, background: "#0f0" } }).webp().toFile(webp);
  assert.match((await fitCover(webp, 2e6))!, /\.jpg$/, "another format becomes a JPEG");
  await fs.rm(fit, { force: true });
});

test("Blotato connect: the four new apps; Discord channels and Google locations, only those connected in Blotato; a Slack account is left out (Blotato takes no video for Slack)", async (t) => {
  const m = await api(t, blotatoRoute({ accounts: [
    { id: "7", platform: "bluesky", fullname: "Sam", username: "sam.bsky.social" },
    { id: "8", platform: "telegram", fullname: "Sam news", username: "samnews" },
    { id: "9", platform: "discord", fullname: "Sam server", username: "samserver" },
    { id: "10", platform: "slack", fullname: "Sam team", username: "samteam" },
    { id: "11", platform: "googlebusiness", fullname: "Sam's Cafe", username: "samscafe" },
  ] }));
  const ok = await connect("blotato", "good-key", { base: m.base });
  assert.deepEqual(ok.accounts.map((a) => [a.app, a.pages]), [
    ["bluesky", undefined], ["telegram", undefined],
    ["discord", [{ id: "d1", label: "#general" }]],
    ["googlebusiness", [{ id: "accounts/1/locations/2", label: "Sam's Cafe" }]],
  ]);
  assert.deepEqual(m.seen.filter((r) => r.url.includes("integrations")).map((r) => r.url), [
    "/integrations/oauth2/discord/channels?accountId=9", "/integrations/oauth2/googlebusiness/locations?accountId=11"]);
  assert.ok(m.seen.every((r) => r.method === "GET"), "connecting never posts");
});

test("a rejected thumbnail stops YouTube only, without submitting the affected row", async t => {
  const normal = blotatoRoute();
  const m = await api(t, (r, base) => r.method === "PUT" && r.headers["content-type"]?.startsWith("image/") ? { status: 503 } : normal(r, base));
  const r = await deliverProvider(bl, "good-key", payload(null), await files(t), { base: m.base });
  assert.equal(r.posts[0].status, "failed");
  assert.match(r.posts[0].error!, /cover|thumbnail/i);
  assert.deepEqual(m.seen.filter(x => x.url === "/posts").map(x => x.json.post.accountId), ["1002", "1003"]);
});

test("a slot preview is never saved as an assigned time", async t => {
  const normal = blotatoRoute();
  const m = await api(t, (r, base) => r.url.includes("next-available") ? { body: { slot: { slotTime: WHEN } } } : normal(r, base));
  const r = await deliverProvider(bl, "good-key", { ...payload(null), slot: true }, await files(t), { base: m.base });
  assert.ok(r.posts.every(p => p.status === "scheduled" && p.id && !p.scheduledAt));
});

test("a missing Facebook page stops delivery even when the account still exists", async t => {
  const normal = blotatoRoute();
  const m = await api(t, (r, base) => r.url.endsWith("/subaccounts") ? { body: { items: [{ id: "other" }] } } : normal(r, base));
  const v = payload(null);
  const r = await deliverProvider(bl, "good-key", { ...v, posts: [v.posts[2]] }, await files(t), { base: m.base });
  assert.equal(r.posts[0].status, "failed");
  assert.equal(m.seen.filter(x => x.method === "POST").length, 0);
});

test("unreadable and missing covers block only the posts that require them", async t => {
  const f = await files(t);
  const m = await api(t, blotatoRoute());
  const v = payload(null);
  const r = await deliverProvider(bl, "good-key", v, { ...f, cover: null }, { base: m.base });
  assert.equal(r.posts[0].status, "failed");
  assert.equal(r.posts[1].status, "sending");
  const retry = await deliverProvider(bl, "good-key", { ...v, posts: [v.posts[0]] }, f, { base: m.base });
  assert.equal(retry.posts[0].status, "sending");
  assert.deepEqual(m.seen.filter(x => x.url === "/posts").map(x => x.json.post.accountId), ["1002", "1003", "1001"]);
});
