/* Many accounts per app: rows per account, list targets, per-account locks and sends, Posts ×N, copy on add. */
import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { promises as fs } from "node:fs";
import path from "node:path";
import os from "node:os";
import { applyPackOps, startPack, validatePack, rowOf } from "../packages/project-core/publish-pack";
import { buildPayload, sentFor, sentRows, type Post, type ReviewRef } from "../packages/project-core/posts";
import { postItems } from "../packages/project-core/post-queue";
import { readPosts, recordPost } from "../packages/project-core/project-home";
import { deliverProvider, targetFor, type ProviderSender } from "../apps/desktop/providers";
import { cleanSender, connectionInfo } from "../apps/desktop/publishing";
import { channelList } from "../packages/project-core/posting";

const user = { by: "user" as const };
const IG1 = "b1:instagram:1001", IG2 = "b1:instagram:1002";

test("a sender saved before accounts reads as a list of one (Upload-Post's profile moves onto it)", () => {
  const s = cleanSender({ id: "u1", kind: "upload-post", name: "Upload-Post", profile: "sam", apps: ["instagram"], targets: { instagram: { account: "sample.creator", label: "@sample.creator" } } });
  assert.deepEqual(s.targets, { instagram: [{ account: "sample.creator", label: "@sample.creator", profile: "sam" }] });
  assert.equal("profile" in s, false);
  const b = cleanSender({ id: "b1", kind: "blotato", name: "Blotato", targets: { instagram: [{ account: "1001", label: "Sample (@sample.creator)" }, { account: "1002", label: "Example Studio (@example.studio)" }, { account: "1001", label: "dupe" }] } });
  assert.equal(b.targets!.instagram!.length, 2, "the same account is ticked once");
  // Upload-Post: one account per app in each profile; accounts across profiles are fine.
  const u = cleanSender({ kind: "upload-post", name: "U", targets: { instagram: [{ account: "a", label: "@a", profile: "p1" }, { account: "b", label: "@b", profile: "p1" }, { account: "c", label: "@c", profile: "p2" }] } });
  assert.deepEqual(u.targets!.instagram!.map((t) => t.account), ["a", "c"]);
  // Channels show the handle; keys name the account.
  const list = channelList([connectionInfo(b)]);
  assert.deepEqual(list.map((c) => [c.key, c.handle, c.on]), [[IG1, "@sample.creator", true], [IG2, "@example.studio", false]]);
  assert.equal(targetFor({ targets: b.targets! }, { app: "instagram", account: IG2 })?.account, "1002");
  assert.equal(targetFor({ targets: b.targets! }, { app: "instagram" })?.account, "1001", "no account: the app's first");
  assert.equal(targetFor({ targets: b.targets! }, { app: "instagram", account: "b1:instagram" })?.account, "1001", "an old key: the first");
  assert.equal(targetFor({ targets: b.targets! }, { app: "instagram", account: "b1:instagram:9" }), undefined, "unticked: missing");
});

test("rows per account: a new row copies its app's row; Copy from…; ops by app alone touch every row", () => {
  let p = startPack("e1", [{ app: "instagram", account: IG1 }]);
  p = applyPackOps(p, [{ op: "app.set", app: "instagram", account: IG1, text: "First caption", titleId: p.titles[0].id }], user);
  p = applyPackOps(p, [{ op: "app.set", app: "instagram", account: IG2, on: true }], user);
  assert.deepEqual(p.apps.map((a) => [rowOf(a), a.text, a.on]), [[`instagram|${IG1}`, "First caption", true], [`instagram|${IG2}`, "First caption", true]], "the new row starts as a copy");
  p = applyPackOps(p, [{ op: "app.set", app: "instagram", account: IG2, text: "Second" }], user);
  assert.equal(p.apps[0].text, "First caption", "editing one row leaves the other");
  p = applyPackOps(p, [{ op: "app.set", app: "tiktok", text: "TT" }, { op: "app.copy", app: "instagram", account: IG1, fromApp: "instagram", fromAccount: IG2 }], user);
  assert.equal(p.apps[0].text, "Second");
  p = applyPackOps(p, [{ op: "app.set", app: "instagram", aiLabel: true }], user);
  assert.ok(p.apps.filter((a) => a.app === "instagram").every((a) => a.aiLabel), "app alone: every row of the app");
  assert.throws(() => validatePack({ ...p, apps: [...p.apps, { ...p.apps[0] }] }), /Each account appears once/);
  p = applyPackOps(p, [{ op: "app.remove", app: "instagram", account: IG1 }], user);
  assert.deepEqual(p.apps.map(rowOf), [`instagram|${IG2}`, "tiktok"]);
  // Old packs: one row per app, no account, unchanged.
  const old = validatePack({ ...startPack("e1", ["youtube"]), version: 1 });
  assert.deepEqual(old.apps, [{ app: "youtube", on: true, text: "" }]);
  // Each row goes out with its own text and account.
  const two = applyPackOps(startPack("e1", [{ app: "instagram", account: IG1 }, { app: "instagram", account: IG2 }]), [
    { op: "app.set", app: "instagram", account: IG1, text: "A" }, { op: "app.set", app: "instagram", account: IG2, text: "B" }], user);
  const pay = buildPayload(two, { reviewId: "r1", project: "P", when: null, apps: two.apps.map(rowOf), videoFile: "v.mp4" });
  assert.deepEqual(pay.posts.map((x) => [x.account, x.text]), [[IG1, "A"], [IG2, "B"]]);
  const plain = buildPayload(applyPackOps(startPack("e1", ["instagram"]), [{ op: "app.set", app: "instagram", text: "C" }], user), { reviewId: "r2", project: "P", when: null, apps: ["instagram"], to: { instagram: IG1 }, videoFile: "v.mp4" });
  assert.equal(plain.posts[0].account, IG1, "a row without an account carries where it posts");
});

test("locks are per account; an old record (no account) locks the row without one", async (t) => {
  const dir = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "nami-acc-")));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const ref = (id: string, apps: string[]): ReviewRef => ({ id, packVersion: 1, exportId: "e1", apps, again: false, senderKind: "blotato", senderName: "Blotato", senderId: "b1", by: "user" });
  await recordPost(dir, ref("r1", [`instagram|${IG1}`]), { app: "instagram", account: IG1, status: "live" });
  let sent = sentRows((await readPosts(dir)).posts, "e1");
  assert.ok(sentFor(sent, { app: "instagram", account: IG1 }), "@a is locked");
  assert.equal(sentFor(sent, { app: "instagram", account: IG2 }), undefined, "posting to @a doesn't lock @b");
  assert.ok(sentFor(sent, { app: "instagram" }, IG1), "a plain row posting to @a is locked too");
  await recordPost(dir, ref("r2", [`instagram|${IG2}`]), { app: "instagram", account: IG2, status: "scheduled", scheduledAt: "2099-01-01T00:00:00.000Z" });
  const retry = (id: string) => ({ ...ref(id, [`instagram|${IG1}`]), again: true });
  await recordPost(dir, retry("failed"), { app: "instagram", account: IG1, status: "failed", error: "Provider did not accept it" });
  await recordPost(dir, retry("cancelled"), { app: "instagram", account: IG1, status: "scheduled", scheduledAt: "2099-01-01T00:00:00.000Z" });
  await recordPost(dir, retry("cancelled"), { app: "instagram", account: IG1, status: "cancelled" });
  assert.equal(sentRows((await readPosts(dir)).posts, "e1").get(`instagram|${IG1}`)?.reviewId, "r1");
  await assert.rejects(recordPost(dir, ref("r3", [`instagram|${IG1}`]), { app: "instagram", account: IG1, status: "live" }), /already has a post/);
  // From before accounts: a record without one.
  await recordPost(dir, ref("old", ["tiktok"]), { app: "tiktok", status: "live" });
  sent = sentRows((await readPosts(dir)).posts, "e1");
  assert.ok(sentFor(sent, { app: "tiktok" }, "b1:tiktok:77"), "the old record locks the plain row");
  assert.equal(sentFor(sent, { app: "tiktok", account: "b1:tiktok:88" }), undefined);
  // A result for a send from before accounts updates its record instead of adding one.
  await recordPost(dir, { ...ref("old", ["tiktok"]), again: true }, { app: "tiktok", account: "b1:tiktok:77", status: "live", url: "https://t.co/x" });
  assert.equal((await readPosts(dir)).posts.filter((p) => p.reviewId === "old").length, 1);
});

test("Posts shows one row per press with Instagram ×2", () => {
  const post = (o: Partial<Post>): Post => ({ id: Math.random().toString(36).slice(2), app: "instagram", reviewId: "r1", packVersion: 1, exportId: "e1", senderKind: "blotato", senderName: "Blotato", senderId: "b1", by: "user", status: "scheduled", scheduledAt: "2099-01-01T09:00:00.000Z", batch: "B", createdAt: "2026-12-21T00:00:00.000Z", updatedAt: "2026-12-21T00:00:00.000Z", ...o });
  const items = postItems([{ id: "P", name: "Video", posts: [post({ account: IG1 }), post({ account: IG2 }), post({ app: "tiktok", reviewId: "r2", senderKind: "upload-post", senderId: "u1" })] }], [], Date.parse("2026-12-21T00:00:00Z"));
  assert.equal(items.length, 1, "one press, one row");
  assert.deepEqual(items[0].apps, ["tiktok", "instagram"]);
  assert.deepEqual(items[0].counts, { instagram: 2 });
  const single = postItems([{ id: "P", name: "Video", posts: [post({})] }], []);
  assert.equal(single[0].counts, undefined, "one account per app: as before");
});

/* ---------- Sends: Blotato once per account, Upload-Post once per profile ---------- */

async function api(t: any, route: (url: string, method: string, body: any, form: FormData | null) => { status?: number; body?: unknown }) {
  const seen: { url: string; method: string; json: any; form: FormData | null }[] = [];
  let base = "";
  const server = http.createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const c of req) chunks.push(c as Buffer);
    const raw = Buffer.concat(chunks), type = String(req.headers["content-type"] ?? "");
    const form = type.startsWith("multipart/") ? await new Response(raw, { headers: { "content-type": type } }).formData().catch(() => null) : null;
    let json: any = null;
    try { json = type.includes("json") ? JSON.parse(raw.toString()) : null; } catch {}
    seen.push({ url: req.url!, method: req.method!, json, form });
    const a = route(req.url!, req.method!, json, form);
    res.writeHead(a.status ?? 200, { "content-type": "application/json" });
    res.end(JSON.stringify(a.body ?? {}));
  });
  await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok));
  t.after(() => new Promise((ok) => server.close(ok)));
  base = `http://127.0.0.1:${(server.address() as any).port}`;
  return { base, seen, url: () => base };
}

test("one press to two Instagrams: Blotato gets one post per account with its own caption; Upload-Post one upload per profile", async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "nami-acc-send-"));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const video = path.join(dir, "v.mp4");
  await fs.writeFile(video, Buffer.alloc(10_000, 1));
  let n = 0;
  const m = await api(t, (url, method, json) => {
    if (url === "/users/me/accounts") return { body: { items: [{ id: "1001", platform: "instagram" }, { id: "1002", platform: "instagram" }] } };
    if (url === "/media/uploads") { n++; return { status: 201, body: { presignedUrl: `${m.url()}/put/${n}`, publicUrl: `https://database.blotato.io/${n}.mp4` } }; }
    if (url.startsWith("/put/")) return {};
    if (url === "/posts" && method === "POST") return { status: 201, body: { postSubmissionId: `sub-${json.post.accountId}` } };
    if (url === "/uploadposts/users/p1") return { body: { profile: { social_accounts: { instagram: { username: "sample.creator" } } } } };
    if (url === "/uploadposts/users/p2") return { body: { profile: { social_accounts: { instagram: { username: "demovideo" } } } } };
    if (url === "/upload") return { body: { success: true, request_id: "req" } };
    return { status: 404 };
  });
  const bl: ProviderSender = { kind: "blotato", name: "Blotato", apps: ["instagram"], targets: { instagram: [{ account: "1001", label: "@sample.creator" }, { account: "1002", label: "@example.studio" }] } };
  const payload = (posts: any[]) => ({ reviewId: "rev1", project: "P", when: null, video: { exportId: "e1", file: "v.mp4" }, cover: null, posts });
  const r = await deliverProvider(bl, "k", payload([{ app: "instagram", account: IG1, text: "For Sample" }, { app: "instagram", account: IG2, text: "For Example Studio" }]), { video }, { base: m.base });
  const posts = m.seen.filter((x) => x.url === "/posts");
  assert.deepEqual(posts.map((x) => [x.json.post.accountId, x.json.post.content.text]), [["1001", "For Sample"], ["1002", "For Example Studio"]]);
  assert.equal(m.seen.filter((x) => x.url === "/media/uploads").length, 1, "the video uploads once");
  assert.deepEqual(r.posts.map((p) => [p.account, p.status, p.id]), [[IG1, "sending", "sub-1001"], [IG2, "sending", "sub-1002"]]);
  // Upload-Post: accounts from two profiles → one upload each, each with its own profile and caption.
  const up: ProviderSender = { kind: "upload-post", name: "Upload-Post", apps: ["instagram"], targets: { instagram: [{ account: "sample.creator", label: "@sample.creator", profile: "p1" }, { account: "demovideo", label: "@example.video", profile: "p2" }] } };
  const u = await deliverProvider(up, "k", payload([{ app: "instagram", account: "u1:instagram:p1/sample.creator", text: "One" }, { app: "instagram", account: "u1:instagram:p2/demovideo", text: "Two" }]), { video }, { base: m.base });
  const uploads = m.seen.filter((x) => x.url === "/upload");
  assert.deepEqual(uploads.map((x) => [x.form!.get("user"), x.form!.get("instagram_title"), x.form!.get("request_id")]), [["p1", "One", "rev1"], ["p2", "Two", "rev1-p2"]]);
  assert.deepEqual(u.posts.map((p) => [p.account, p.status]), [["u1:instagram:p1/sample.creator", "sending"], ["u1:instagram:p2/demovideo", "sending"]]);
  const previousAccount: ProviderSender = { ...up, targets: { instagram: [{ account: "old-account", label: "@old-account", profile: "p1" }] } };
  const changed = await deliverProvider(previousAccount, "k", payload([{ app: "instagram", text: "Private draft" }]), { video }, { base: m.base });
  assert.equal(changed.posts[0].status, "failed");
  assert.match(changed.posts[0].error!, /couldn't be matched/);
  assert.equal(m.seen.filter((x) => x.url === "/upload").length, uploads.length, "an account mismatch prevents upload");
  // An account that's no longer ticked fails alone; the other still goes.
  const gone = await deliverProvider(bl, "k", payload([{ app: "instagram", account: "b1:instagram:9", text: "x" }, { app: "instagram", account: IG2, text: "y" }]), { video }, { base: m.base });
  assert.match(gone.posts[0].error!, /isn't ticked in Blotato/);
  assert.equal(gone.posts[1].status, "sending");
});

test("a new account row sits right under its app's other rows", () => {
  let p = startPack("e1", [{ app: "instagram", account: IG1 }, { app: "tiktok" }]);
  p = applyPackOps(p, [{ op: "app.set", app: "instagram", account: IG2, on: true }], user);
  assert.deepEqual(p.apps.map(rowOf), [`instagram|${IG1}`, `instagram|${IG2}`, "tiktok"]);
});
