import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { promises as fs } from "node:fs";
import path from "node:path";
import os from "node:os";
import { SenderStore, deliver, multipartCover, checkStatus, cleanSender, readReply, type Sender, type Vault } from "../apps/desktop/publishing";
import type { ReviewPayload } from "../packages/project-core/posts";

/** A fake sender on this Mac: records each request and answers however the test says. */
async function mock(t: any, answer: (req: { headers: http.IncomingHttpHeaders; form: FormData | null; url: string }) => { status?: number; body?: unknown; delay?: number; location?: string }) {
  const seen: { headers: http.IncomingHttpHeaders; form: FormData | null; url: string }[] = [];
  const server = http.createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const c of req) chunks.push(c as Buffer);
    const raw = Buffer.concat(chunks);
    const form = req.method === "POST" ? await new Response(raw, { headers: { "content-type": String(req.headers["content-type"]) } }).formData().catch(() => null) : null;
    const r = { headers: req.headers, form, url: req.url || "" };
    seen.push(r);
    const a = answer(r);
    if (a.delay) await new Promise((ok) => setTimeout(ok, a.delay));
    if (a.location) res.setHeader("location", a.location);
    res.writeHead(a.status ?? 200, { "content-type": "application/json" });
    res.end(typeof a.body === "string" ? a.body : JSON.stringify(a.body ?? {}));
  });
  await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok));
  t.after(() => new Promise((ok) => server.close(ok)));
  const port = (server.address() as any).port;
  return { url: `http://127.0.0.1:${port}/publish`, seen };
}
const vault: Vault = { available: () => true, encrypt: (s) => Buffer.from([...Buffer.from(s)].map((b) => b ^ 0x5a)), decrypt: (b) => Buffer.from([...b].map((x) => x ^ 0x5a)).toString() };
const sender = (url: string, extra: Partial<Sender> = {}): Sender => cleanSender({ kind: "custom", name: "My poster", url, authKind: "bearer", apps: ["youtube", "tiktok"], ...extra });
const payload: ReviewPayload = {
  reviewId: "rev-1", project: "Claude made me $10K", when: "2099-01-01T09:00:00.000Z",
  video: { exportId: "e1", file: "final.mp4" }, cover: "publish-files/cover.jpg",
  posts: [{ app: "youtube", title: "T", text: "Desc", privacy: "Private" }, { app: "tiktok", text: "Cap" }],
};
async function files(t: any) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "nami-send-"));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  await fs.writeFile(path.join(dir, "final.mp4"), Buffer.alloc(300_000, 7));
  await fs.writeFile(path.join(dir, "cover.jpg"), Buffer.alloc(2_000, 9));
  return { dir, video: path.join(dir, "final.mp4"), cover: path.join(dir, "cover.jpg") };
}

test("sender settings: https or this Mac only, a name, apps, and a valid header name", () => {
  assert.throws(() => sender("http://example.com/x"), /https/);
  assert.throws(() => sender("https://user:pw@example.com/x"), /key in Sign in with/);
  assert.throws(() => sender("not a url"), /full web address/);
  assert.throws(() => cleanSender({ kind: "custom", name: "", url: "https://a.b/c", authKind: "none", apps: ["x"] }), /name/);
  assert.throws(() => cleanSender({ kind: "custom", name: "a", url: "https://a.b/c", authKind: "none", apps: [] }), /at least one app/);
  assert.throws(() => cleanSender({ kind: "custom", name: "a", url: "https://a.b/c", authKind: "header", headerName: "bad header", apps: ["x"] }), /Header name/);
  assert.equal(sender("http://localhost:5678/webhook").url, "http://localhost:5678/webhook");
});

test("the one request: payload JSON + video + cover, signed in, with the review id as Idempotency-Key", async (t) => {
  const f = await files(t);
  const m = await mock(t, (req) => ({ body: { posts: [{ app: "youtube", id: "yt-9", status: "scheduled" }, { app: "tiktok", status: "live", url: "https://tiktok.com/@x/1" }], statusUrl: `http://${req.headers.host}/status/1` } }));
  const r = await deliver(sender(m.url), "secret-key", payload, { video: f.video, cover: f.cover });
  assert.equal(r.ok, true);
  const req = m.seen[0];
  assert.equal(req.headers.authorization, "Bearer secret-key");
  assert.equal(req.headers["idempotency-key"], "rev-1");
  const sent = JSON.parse(String(req.form!.get("payload")));
  assert.deepEqual({ ...sent, contract: undefined }, { ...payload, contract: undefined });
  assert.equal(sent.contract, 1);
  assert.equal(((req.form!.get("video") as File).size), 300_000);
  assert.equal((req.form!.get("video") as File).name, "final.mp4");
  assert.equal((req.form!.get("cover") as File).size, 2_000);
  assert.deepEqual(r.posts, [{ app: "youtube", status: "scheduled", id: "yt-9" }, { app: "tiktok", status: "live", url: "https://tiktok.com/@x/1" }]);
  assert.equal(r.statusUrl, new URL("/status/1", m.url).href);
  const h = await mock(t, () => ({ body: { posts: [] } }));
  await deliver(sender(h.url, { authKind: "header", headerName: "X-Api-Key" }), "k2", payload, {});
  assert.equal(h.seen[0].headers["x-api-key"], "k2");
  assert.equal(h.seen[0].headers.authorization, undefined);
});

test("replies in plain words: refused key, server error, bad shape, missing app, slow, unreachable", async (t) => {
  const s401 = await mock(t, () => ({ status: 401, body: { error: "nope" } }));
  let r = await deliver(sender(s401.url), "k", payload, {});
  assert.equal(r.posts[0].status, "failed");
  assert.match(r.posts[0].error!, /refused the key/);
  const s500 = await mock(t, () => ({ status: 502, body: "upstream down" }));
  r = await deliver(sender(s500.url), "k", payload, {});
  assert.match(r.error!, /had an error \(502\).*upstream down/);
  const odd = await mock(t, () => ({ body: { ok: true } }));
  r = await deliver(sender(odd.url), "k", payload, {});
  assert.deepEqual(r.posts.map((p) => p.status), ["unknown", "unknown"], "a 2xx in the wrong shape is unknown, never assumed posted");
  const half = await mock(t, () => ({ body: { posts: [{ app: "youtube", status: "failed" }] } }));
  r = await deliver(sender(half.url), "k", payload, {});
  assert.equal(r.posts[0].error, "The sender said it failed but gave no reason");
  assert.equal(r.posts[1].status, "unknown");
  const slow = await mock(t, () => ({ delay: 1500, body: { posts: [] } }));
  r = await deliver(sender(slow.url), "k", payload, {}, { timeoutMs: 300 });
  assert.deepEqual(r.posts.map((p) => p.status), ["unknown", "unknown"], "a timeout may have posted: unknown, so it's never resent by itself");
  assert.match(r.error!, /may or may not have posted/);
  r = await deliver(sender("http://127.0.0.1:9/publish"), "k", payload, {});
  assert.deepEqual(r.posts.map((p) => p.status), ["failed", "failed"]);
  assert.match(r.error!, /Couldn't reach.*Nothing was sent/);
  const closed = http.createServer();
  await new Promise<void>((ok) => closed.listen(0, "127.0.0.1", ok));
  const port = (closed.address() as any).port;
  await new Promise((ok) => closed.close(ok));
  r = await deliver(sender(`http://127.0.0.1:${port}/publish`), "k", payload, {});
  assert.deepEqual(r.posts.map((p) => p.status), ["failed", "failed"], "a refused connection sent nothing");
  assert.equal(readReply({ posts: [{ app: "x", status: "live" }] }, ["youtube"])!.posts.length, 0, "apps not in the send are ignored");
});

test("webhooks: any 2xx is Sent with the result unknown, unless the workflow answers in the format", async (t) => {
  const plain = await mock(t, () => ({ body: "Workflow was started" }));
  let r = await deliver(sender(plain.url, { kind: "webhook", authKind: "none" }), "", payload, {});
  assert.deepEqual(r.posts.map((p) => p.status), ["sent", "sent"]);
  const smart = await mock(t, () => ({ body: { posts: [{ app: "tiktok", status: "scheduled", id: "n8n-1" }] } }));
  r = await deliver(sender(smart.url, { kind: "webhook", authKind: "none" }), "", payload, {});
  assert.deepEqual(r.posts.map((p) => p.status), ["sent", "scheduled"]);
});

test("status follow-up stays on the saved origin and preserves a scheduled post", async (t) => {
  const other = await mock(t, () => ({ body: { posts: [] } }));
  const post = { app: "youtube", status: "scheduled", id: "yt-9" };
  const service = await mock(t, () => ({ body: { posts: [post], statusUrl: other.url } }));
  for (const options of [
    { kind: "custom", authKind: "bearer" },
    { kind: "webhook", authKind: "header", headerName: "X-Api-Key" },
    { kind: "webhook", authKind: "none" },
  ] as const) {
    const saved = sender(service.url, options);
    const result = await deliver(saved, "fixture", payload, {});
    assert.equal(result.ok, true);
    assert.deepEqual(result.posts[0], post);
    if (result.statusUrl) await checkStatus(saved, "fixture", result.statusUrl, ["youtube"]);
    assert.equal(other.seen.length, 0, "the second server must receive no request");
    assert.equal(result.statusUrl, undefined);
    assert.equal(await checkStatus(saved, "fixture", other.url, ["youtube"]), null);
    assert.equal(other.seen.length, 0);
  }
  assert.equal(service.seen.length, 3, "one send per connection, no retries");
});

test("status links compare normalized origins and reject invalid or embedded sign-in details", () => {
  const saved = sender("https://example.com/publish");
  const link = (statusUrl: unknown) => readReply({ posts: [], statusUrl }, ["youtube"], saved)?.statusUrl;
  assert.equal(link("https://EXAMPLE.com:443/status?id=1"), "https://example.com/status?id=1");
  for (const value of ["https://other.example.com/status", "https://example.com:444/status",
    "http://example.com/status", "https://user@example.com/status", "https://", "/status", 42]) {
    assert.equal(link(value), undefined);
  }
});

test("status requests do not follow redirects", async (t) => {
  const other = await mock(t, () => ({ body: { posts: [] } }));
  const service = await mock(t, () => ({ status: 307, location: other.url }));
  assert.equal(await checkStatus(sender(service.url), "fixture", service.url, ["youtube"]), null);
  assert.equal(service.seen.length, 1);
  assert.equal(other.seen.length, 0);
});

test("status follow-up reads the same shape", async (t) => {
  const st = await mock(t, (req) => ({ body: req.url.includes("status") ? { posts: [{ app: "youtube", status: "live", url: "https://youtu.be/1" }] } : {} }));
  const posts = await checkStatus(sender(st.url), "k", st.url.replace("publish", "status?id=1"), ["youtube"]);
  assert.equal(st.seen[0].url, "/status?id=1");
  assert.equal(st.seen[0].headers.authorization, "Bearer k");
  assert.deepEqual(posts, [{ app: "youtube", status: "live", url: "https://youtu.be/1" }]);
});

test("saved senders: Save needs a passing test of these exact settings; keys are encrypted and never shown", async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "nami-senders-"));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const good = await mock(t, (req) => {
    const p = JSON.parse(String(req.form?.get("payload") ?? "{}"));
    return { body: { posts: p.posts.map((x: any) => ({ app: x.app, status: "sent" })) } };
  });
  const store = new SenderStore(dir, vault);
  const s = { id: "s1", kind: "custom", name: "My poster", url: good.url, authKind: "bearer", apps: ["youtube"] };
  await assert.rejects(store.save(s, "very-secret"), /Send a test first/);
  const tr = await store.test(s, "very-secret");
  assert.equal(tr.ok, true);
  assert.equal(JSON.parse(String(good.seen[0].form!.get("payload"))).test, true, "the test is marked test:true");
  assert.equal(good.seen[0].form!.get("video"), null, "a test carries no files");
  await store.save(s, "very-secret");
  const listed = await store.list();
  assert.equal(listed[0].hasKey, true);
  assert.ok(!JSON.stringify(listed).includes("very-secret"));
  const onDisk = (await fs.readFile(path.join(dir, "publishing.json"), "utf8")) + (await fs.readFile(path.join(dir, "publishing-secrets.bin"), "utf8"));
  assert.ok(!onDisk.includes("very-secret"), "the key never sits in plain text");
  assert.equal(await store.key("s1"), "very-secret");
  await store.save({ ...s, name: "Renamed", apps: ["youtube", "x"] });
  assert.equal((await store.get("renamed")).apps.length, 2, "renaming or changing apps needs no new test");
  await assert.rejects(store.save({ ...s, url: good.url.replace("publish", "other") }), /Send a test first/, "a new address needs a new test");
  const sender = await store.get("s1");
  const original = await store.destination(sender);
  assert.notEqual((await store.destination({ ...sender, url: sender.url + "?new" })).version, original.version);
  assert.equal((await store.test(s, "new-key")).ok, true);
  await store.save(s, "new-key");
  const updated = await store.destination(sender);
  assert.notEqual(updated.version, original.version);
  assert.equal(original.key(), "very-secret");
  assert.equal(updated.key(), "new-key");
  const offline: Vault = { ...vault, available: () => false };
  // No keychain: the test may pass, but Save refuses in plain words and nothing is written.
  const offDir = await fs.mkdtemp(path.join(os.tmpdir(), "nami-s2-"));
  const offStore = new SenderStore(offDir, offline);
  assert.equal((await offStore.test({ ...s, id: "s9" }, "very-secret")).ok, true);
  await assert.rejects(offStore.save({ ...s, id: "s9" }, "very-secret"), /isn't available, so NamiCut can't store the key safely/);
  assert.deepEqual(await offStore.list(), [], "nothing saved without the keychain");
  // A brand-new sender has no id: the test and the save must still match up.
  const fresh = { kind: "custom", name: "New one", url: good.url, authKind: "bearer", apps: ["tiktok"] };
  assert.equal((await store.test(fresh, "other-key")).ok, true);
  const saved = await store.save(fresh, "other-key");
  assert.equal(saved.hasKey, true);
  await assert.rejects(store.save({ ...fresh }, "third-key"), /Send a test first/, "a different key needs its own test");
  await store.remove(saved.id);
  await store.remove("s1");
  assert.deepEqual(await store.list(), []);
  assert.equal(await store.key("s1"), "");
});

test("a saved key only goes to the service and web address it was saved for", async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "nami-home-"));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const ok = () => ({ body: { posts: [{ app: "youtube", status: "sent" }] } });
  const home = await mock(t, ok), other = await mock(t, ok);
  const connect = async () => ({ ok: true, status: 200, ms: 1, accounts: [] });
  const store = new SenderStore(dir, vault, undefined, connect);
  const api = { id: "s1", kind: "custom", name: "My poster", url: home.url, authKind: "bearer", apps: ["youtube"] };
  const blotato = { id: "b1", kind: "blotato", name: "Blotato", apps: ["youtube"], targets: { youtube: [{ account: "1", label: "Test" }] } };
  await store.test(api, "api-key");
  await store.save(api, "api-key");
  await store.test(blotato, "blotato-key");
  await store.save(blotato, "blotato-key");
  for (const moved of [{ ...api, url: other.url }, { ...api, id: "b1", url: other.url }, { ...api, kind: "webhook" }, { ...blotato, id: "s1" }]) {
    await assert.rejects(store.test(moved), /belongs to another address/);
    await assert.rejects(store.save(moved), /belongs to another address/);
  }
  assert.equal(other.seen.length, 0, "nothing was sent to the other address");
  assert.equal(home.seen.length, 1);
  // Another page of the same address keeps the key; a new address works with its own key, or with none.
  assert.equal((await store.test({ ...api, url: home.url + "/v2" })).ok, true);
  assert.equal(home.seen[1].headers.authorization, "Bearer api-key");
  assert.equal((await store.test({ ...api, url: other.url, authKind: "none" })).ok, true);
  assert.equal(other.seen[0].headers.authorization, undefined);
  assert.equal((await store.test({ ...api, url: other.url }, "other-key")).ok, true);
  await store.save({ ...api, url: other.url }, "other-key");
  assert.equal(await store.key("s1"), "other-key");
});

test("a new address and key saved while a test starts: the old address never gets the new key", async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "nami-race-"));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const ok = () => ({ body: { posts: [{ app: "youtube", status: "sent" }] } });
  const old = await mock(t, ok), next = await mock(t, ok);
  const store = new SenderStore(dir, vault);
  const at = (url: string) => ({ id: "s1", kind: "custom", name: "My poster", url, authKind: "bearer", apps: ["youtube"] });
  await store.test(at(old.url), "old-key");
  await store.save(at(old.url), "old-key");
  await store.test(at(next.url), "new-key");
  // The first read of the keys is slow, so the save lands in the middle of the test's reads.
  const read = fs.readFile;
  let slow = true;
  t.mock.method(fs, "readFile", async (...a: any[]) => {
    if (slow && String(a[0]).endsWith("publishing-secrets.bin")) { slow = false; await new Promise((r) => setTimeout(r, 100)); }
    return (read as any).apply(fs, a);
  });
  const testing = store.test(at(old.url));
  await new Promise((r) => setTimeout(r, 20));
  await Promise.all([testing, store.save(at(next.url), "new-key")]);
  assert.deepEqual(old.seen.map((r) => r.headers.authorization), ["Bearer old-key", "Bearer old-key"]);
  assert.equal(await store.key("s1"), "new-key");
});

test("an account check running during Disconnect does not bring the connection back", async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "nami-gone-"));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const store = new SenderStore(dir, vault, undefined, async () => ({ ok: true, status: 200, ms: 1, accounts: [] }));
  const s = { id: "b1", kind: "blotato", name: "Blotato", apps: ["x"], targets: { x: [{ account: "1", label: "Test" }] } };
  await store.test(s, "key");
  await store.save(s, "key");
  // The check has read the list and is slow to go on, so Disconnect lands before it writes.
  const read = fs.readFile;
  let slow = true;
  t.mock.method(fs, "readFile", async (...a: any[]) => {
    const data = await (read as any).apply(fs, a);
    if (slow && String(a[0]).endsWith("publishing.json")) { slow = false; await new Promise((r) => setTimeout(r, 100)); }
    return data;
  });
  const checking = store.markAccounts("b1", []);
  await new Promise((r) => setTimeout(r, 20));
  await Promise.all([checking, store.remove("b1")]);
  assert.deepEqual(await store.list(), []);
});

test("disconnecting one of two Blotato connections deletes its key and leaves the other", async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "nami-two-"));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const store = new SenderStore(dir, vault, undefined, async () => ({ ok: true, status: 200, ms: 1, accounts: [] }));
  const two = (id: string) => ({ id, kind: "blotato", name: "Blotato", apps: ["x"], targets: { x: [{ account: id, label: id }] } });
  for (const id of ["a", "b"]) { await store.test(two(id), "key-" + id); await store.save(two(id), "key-" + id); }
  await store.remove("a");
  assert.deepEqual((await store.list()).map((s) => [s.id, s.hasKey]), [["b", true]]);
  assert.deepEqual(Object.keys(JSON.parse(await fs.readFile(path.join(dir, "publishing-secrets.bin"), "utf8"))), ["b"]);
  assert.equal(await store.key("b"), "key-b");
});

test("one multipart request must use the approved cover for every row", async t => {
  const f = await files(t);
  const m = await mock(t, () => ({ body: { posts: [{ app: "youtube", status: "sent" }] } }));
  const other = { ...payload.posts[0], cover: "publish-files/other.jpg" };
  for (const kind of ["custom", "webhook"] as const) {
    const s = sender(m.url, { kind, authKind: "none" });
    await assert.rejects(deliver(s, "", { ...payload, posts: [other, payload.posts[1]] }, f), /cover/i);
    await assert.rejects(deliver(s, "", { ...payload, posts: [other] }, f), /cover/i);
  }
  assert.equal(m.seen.length, 0);
});

test("the shared attachment and row metadata agree on the selected override bytes", async t => {
  const f = await files(t);
  const m = await mock(t, () => ({ body: { posts: [{ app: "youtube", status: "sent" }] } }));
  const b = path.join(f.dir, "other.png");
  await fs.writeFile(b, "second image");
  for (const kind of ["custom", "webhook"] as const) {
    const request = { ...payload, posts: [{ ...payload.posts[0], cover: "publish-files/other.png" }] };
    request.cover = multipartCover(request);
    await deliver(sender(m.url, { kind, authKind: "none" }), "", request, { video: f.video, cover: b });
    const form = m.seen.at(-1)!.form!;
    const meta = JSON.parse(String(form.get("payload")));
    const part = form.get("cover") as File;
    assert.equal(meta.cover, "publish-files/other.png");
    assert.equal(meta.posts[0].cover, meta.cover);
    assert.equal(part.name, "other.png");
    assert.equal(part.type, "image/png");
    assert.equal(await part.text(), "second image");
  }
  assert.equal(m.seen.length, 2);
});
