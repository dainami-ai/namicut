/* A refused Blotato key or an unlinked account (Reconnect), and the real time of a next-free-slot post. */
import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { promises as fs } from "node:fs";
import path from "node:path";
import os from "node:os";
import { SenderStore, connected, connectionInfo, type Vault } from "../apps/desktop/publishing";
import { deliverProvider, pollProvider, type ProviderSender } from "../apps/desktop/providers";
import { channelList } from "../packages/project-core/posting";

const vault: Vault = { available: () => true, encrypt: (s) => Buffer.from(s), decrypt: (b) => b.toString() };
const sender = { id: "b1", kind: "blotato", name: "Blotato", authKind: "header", apps: ["youtube"], targets: { youtube: [{ account: "1001", label: "@me" }] } };

test("a refused key: the connection needs its key again (chips say Reconnect) until a good check", async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "nami-dead-key-"));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  let answer = { ok: true, status: 200 };
  const fake = (async () => ({ ...answer, ms: 1, accounts: answer.ok ? [{ app: "youtube", id: "1001", label: "@me" }] : [], ...(answer.ok ? {} : { error: "Blotato refused the key." }) })) as any;
  const store = new SenderStore(dir, vault, undefined, fake);
  await store.test(sender, "good");
  await store.save(sender, "good");
  const read = async () => (await store.list())[0];
  assert.equal((await read()).keyDead, undefined);

  // Blotato answers 401 to a check with the saved key: remembered, never the key itself.
  answer = { ok: false, status: 401 };
  const r = await store.test({ id: "b1", kind: "blotato", name: "Blotato" });
  assert.equal(r.ok, false);
  assert.equal((await read()).keyDead, true);
  assert.equal(connected(await read()), false, "a dead key can't post");
  assert.equal(channelList([connectionInfo(await read())])[0].keyDead, true, "its rows' chips say Reconnect");
  // The screen can't set or clear it, and a save without a new key keeps it.
  await store.save({ ...sender, keyDead: false } as any);
  assert.equal((await read()).keyDead, true);
  // 403 counts too; another failure (Blotato down) says nothing about the key.
  assert.equal(await store.markKey("b1", false), true);
  answer = { ok: false, status: 403 };
  await store.test({ id: "b1", kind: "blotato", name: "Blotato" });
  assert.equal((await read()).keyDead, true);
  answer = { ok: false, status: 0 };
  await store.markKey("b1", false);
  await store.test({ id: "b1", kind: "blotato", name: "Blotato" });
  assert.equal((await read()).keyDead, undefined);

  // A good check clears it (the saved key, or a new key once it is saved).
  await store.markKey("b1", true);
  answer = { ok: true, status: 200 };
  await store.test({ id: "b1", kind: "blotato", name: "Blotato" });
  assert.equal((await read()).keyDead, undefined);
  await store.markKey("b1", true);
  await store.test(sender, "new");
  assert.equal((await read()).keyDead, true, "a new key only counts once saved");
  await store.save(sender, "new");
  assert.equal((await read()).keyDead, undefined);
  assert.equal(JSON.stringify(await store.list()).includes("new"), false, "the key is never in the list");

  // An account unlinked at Blotato: its rows say Reconnect until a check with the saved key lists it again.
  assert.equal(await store.markAccounts("b1", ["other"]), true);
  assert.deepEqual((await read()).gone, ["1001"]);
  assert.equal(channelList([connectionInfo(await read())])[0].gone, true);
  await store.save(sender);
  assert.deepEqual((await read()).gone, ["1001"], "a save keeps it");
  await store.test({ id: "b1", kind: "blotato", name: "Blotato" });
  assert.equal((await read()).gone, undefined);
});

test("next free slot: only a submission status can confirm a different time after an ID-only reply", async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "nami-slot-time-"));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const video = path.join(dir, "v.mp4");
  await fs.writeFile(video, Buffer.alloc(1000, 1));
  const seen: string[] = [];
  let base = "";
  const server = http.createServer(async (req, res) => {
    let raw = "";
    for await (const c of req) raw += c;
    seen.push(`${req.method} ${req.url} ${raw}`);
    const send = (status: number, body: unknown) => { res.writeHead(status, { "content-type": "application/json" }); res.end(JSON.stringify(body)); };
    if (req.url === "/users/me/accounts") return send(200, { items: [{ id: "1001", platform: "youtube" }] });
    if (req.url === "/media/uploads") return send(201, { presignedUrl: `${base}/put`, publicUrl: "https://database.blotato.io/v.mp4" });
    if (req.url === "/put") return send(200, {});
    if (req.url === "/schedule/slots/next-available") return send(201, { slot: { slotId: "s1", slotTime: "2027-01-01T09:00:00Z" } });
    if (req.url === "/posts/sub-1") return send(200, { status: "scheduled", scheduledTime: "2027-01-01T10:00:00Z" });
    if (req.url === "/posts") return send(201, { postSubmissionId: "sub-1" });
    send(404, {});
  });
  await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok));
  t.after(() => new Promise((ok) => server.close(ok)));
  base = `http://127.0.0.1:${(server.address() as any).port}`;
  const bl: ProviderSender = { kind: "blotato", name: "Blotato", apps: ["youtube"], targets: { youtube: [{ account: "1001", label: "@me" }] } };
  const payload = { reviewId: "rev1", project: "P", when: null, slot: true as const, video: { exportId: "e1", file: "v.mp4" }, cover: null, posts: [{ app: "youtube" as const, account: "b1:youtube:1001", text: "Blotato integration testing", title: "Blotato integration testing" }] };
  const r = await deliverProvider(bl, "k", payload, { video }, { base });
  assert.equal(r.posts[0].scheduledAt, undefined);
  const [actual] = await pollProvider("blotato", "k", [{ app: "youtube", id: r.posts[0].id! }], { base });
  assert.equal(actual.scheduledAt, "2027-01-01T10:00:00.000Z");
  const post = seen.find((x) => x.startsWith("POST /posts "))!;
  assert.match(post, /"useNextFreeSlot":true/);
  assert.doesNotMatch(post, /scheduledTime/);
});
